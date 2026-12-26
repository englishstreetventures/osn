import { directoryVendors, vendorEnquiries, weddings } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { parseEnquiryPage } from "../lib/enquiry-page";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { EnquiryDetailsBody } from "../schemas/enquiry-details";
import { MAX_ENQUIRY_BODY_BYTES, MessageText, ReplyBody } from "../schemas/enquiry-message";
import type { createDirectoryService, DirectoryVendorRow } from "../services/directory";
import { type createEnquiryService, type EnquiryRow, routesByEmail } from "../services/enquiries";
import { offerDetails } from "../services/enquiry-details";

const manualParse = { parse: () => ({}) };

const OpenBody = Schema.Struct({
  directoryVendorId: Schema.String.check(Schema.isMinLength(1)),
  category: Schema.String.check(Schema.isMinLength(1)),
  message: MessageText,
  repliesByEmailShown: Schema.optional(Schema.Boolean),
  details: Schema.optionalKey(EnquiryDetailsBody),
  nameConsentVersion: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
});

export interface EnquiryRoutesDeps {
  enquiryService: ReturnType<typeof createEnquiryService>;
  /** Per-user budget of the enquiry writes: open, reply, add-to-budget. */
  limiter: RateLimiterBackend;
  /** Per-user budget of the inbox and the threads, apart from the writes'. */
  readLimiter: RateLimiterBackend;
  /** Per-user budget of the composer's read of a listing, apart from the writes'. */
  reachLimiter: RateLimiterBackend;
  /**
   * Directory service — used to mint the vendor's claim token for the
   * enquiry-new email via the canonical `${vendorPortalOrigin}/claim/?token=…`
   * flow (`issueClaimForListing`). Never hand-roll a claim URL here; the CTA
   * must be a real, consumable link on the vendor portal.
   */
  directoryService: ReturnType<typeof createDirectoryService>;
}

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

const notFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "enquiry_not_found" };
  });

const listingNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "listing_not_found" };
  });

const loadEnquiryInWedding = (
  weddingId: string,
  enquiryId: string,
): Effect.Effect<EnquiryRow | null, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select()
        .from(vendorEnquiries)
        .where(and(eq(vendorEnquiries.id, enquiryId), eq(vendorEnquiries.weddingId, weddingId)))
        .all(),
    );
    return (row as EnquiryRow | undefined) ?? null;
  });

/**
 * Couple-side vendor-enquiry routes (Vendors S4), mounted under /api/organiser.
 * osnAuth() gates every route. The per-wedding subtree splits by authorisation:
 *  - READS (`GET /enquiries`, one page at a time; `GET /enquiries/:id/messages`) use
 *    `weddingMember()` — owner OR any co-host (editor AND viewer) — behind a
 *    per-user limiter of their own.
 *  - WRITES (`POST /enquiries`, reply, add-to-budget) use `weddingEditor()`
 *    (owner or editor; a viewer co-host gets 403 `read_only_role`) behind a
 *    per-user limiter (spam control §96).
 *  - The composer's read of a listing
 *    (`POST /directory/:directoryVendorId/reach`), which may ask billing, is
 *    an editor's too, behind a per-user limiter of its own.
 *
 * Every group then requires the wedding to be on Crimson, like the vendor CRM
 * and directory routes beside them: a wedding below it gets 402
 * `payment_required`. The order is auth (401) → role (403) → tier (402) →
 * limiter (429), so a wedding below Crimson never sends a vendor email, opens a
 * chat or spends the limiter's budget. The role gates read the tier in the
 * query they already run, so the tier gate costs none of its own.
 *
 * Every handler that takes an `:id` re-loads the enquiry scoped to the gated
 * `weddingId` and answers 404 on a mismatch (cross-tenant hidden). Service
 * tagged errors map: EnquiryNotFound→404, EnquiryAwaitingVendor→409
 * `awaiting_vendor`, ConversationEnded→409 `conversation_ended`,
 * ZapUnavailable→503 `vendor_chat_unavailable`, EmailNotDisclosed→409
 * `replies_by_email`, AlreadyEnquired→409 `already_enquired`,
 * EventDetailsChanged→409 `event_details_changed`, AreaNamesPlace→400
 * `area_names_place`, NamesConsentOutdated→422 `event_names_consent_outdated`.
 *
 * A message is at most `MAX_MESSAGE_LENGTH` characters, which is all Zap takes;
 * a longer one is a 400, and a body past `MAX_ENQUIRY_BODY_BYTES` a 413:
 * nothing is written or sent.
 *
 * A send answers 201 with `created`: false when the wedding had already
 * written to this vendor, so the message in the request went nowhere. An
 * enquiry Zap does not take is kept, and answers 201 like any other. A thread
 * answers `{ messages, ended }`; a co-host new to the chat joins it with their
 * first reply.
 */
export const createOrganiserEnquiriesRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: EnquiryRoutesDeps,
) => {
  const { enquiryService, limiter, readLimiter, reachLimiter, directoryService } = deps;

  return new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(readLimiter))
        .get("/enquiries", ({ weddingId, query, set }) => {
          if (!weddingId) return internalSync(set);
          const page = parseEnquiryPage(query);
          if (!page) return invalidCursorSync(set);
          return runCire(
            enquiryService.list(weddingId, page).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .get("/enquiries/:id/messages", ({ weddingId, osnProfileId, params, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
              if (!enquiry) return yield* notFound(set);
              return yield* enquiryService.getMessages(enquiry, osnProfileId);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("ZapUnavailable", () =>
                Effect.sync(() => {
                  set.status = 503;
                  return { error: "vendor_chat_unavailable" };
                }),
              ),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(reachLimiter))
        .post("/directory/:directoryVendorId/reach", manualParse, ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const [listing, stored] = yield* Effect.all(
                [
                  directoryService.getListingReach(params.directoryVendorId),
                  enquiryService.storedEnquiry(weddingId, params.directoryVendorId),
                ],
                { concurrency: 2 },
              );
              if (!listing || (listing.listed !== "live" && !stored)) {
                return yield* listingNotFound(set);
              }
              const [gate, offer] = yield* Effect.all(
                [
                  enquiryService.gateFor(listing),
                  stored
                    ? Effect.succeed({ events: [], guestCountEstimate: null })
                    : offerDetails(weddingId),
                ],
                { concurrency: 2 },
              );
              yield* Effect.annotateCurrentSpan("gate", gate);
              const byEmail = routesByEmail(gate);
              const canReceive = !byEmail || Boolean(listing.email);
              return {
                listing: {
                  id: listing.id,
                  repliesByEmail: byEmail && canReceive,
                  canReceive,
                },
                sharing: {
                  enquired: stored ? enquiryService.secondSend(stored, listing, gate) : null,
                  ...offer,
                },
              };
            }).pipe(
              Effect.withSpan("cire.directory.enquiryRouting"),
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(limiter))
        .post("/enquiries", manualParse, async ({ weddingId, osnProfileId, request, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
          if (raw === null) return tooLarge(set);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(OpenBody)(raw.value);
              const db_ = yield* DbService;
              const [[dv], [wedding], stored] = yield* Effect.all(
                [
                  dbQuery(() =>
                    db_
                      .select({
                        id: directoryVendors.id,
                        ownerOrgId: directoryVendors.ownerOrgId,
                        reviewOrgId: directoryVendors.reviewOrgId,
                        email: directoryVendors.email,
                        name: directoryVendors.name,
                        phone: directoryVendors.phone,
                        claimedByProfileId: directoryVendors.claimedByProfileId,
                        leadForwardEmail: directoryVendors.leadForwardEmail,
                        listed: directoryVendors.listed,
                      })
                      .from(directoryVendors)
                      .where(eq(directoryVendors.id, body.directoryVendorId))
                      .all(),
                  ),
                  dbQuery(() =>
                    db_
                      .select({ displayName: weddings.displayName })
                      .from(weddings)
                      .where(eq(weddings.id, weddingId))
                      .all(),
                  ),
                  enquiryService.storedEnquiry(weddingId, body.directoryVendorId),
                ],
                { concurrency: 3 },
              );
              const dvRow = (dv as DirectoryVendorRow | undefined) ?? null;
              const details = yield* enquiryService.checkDetails({
                weddingId,
                listing: dvRow,
                stored,
                chosen: body.details,
                nameConsentVersion: body.nameConsentVersion,
              });
              const claim =
                dvRow?.listed === "live"
                  ? yield* directoryService.issueClaimForListing(dvRow)
                  : null;
              const { created, ...enquiry } = yield* enquiryService.open({
                weddingId,
                weddingName:
                  (wedding as { displayName: string } | undefined)?.displayName ?? "A couple",
                directoryVendorId: body.directoryVendorId,
                category: body.category,
                message: body.message,
                details,
                nameConsentVersion: body.nameConsentVersion,
                createdBy: osnProfileId,
                listing: dvRow,
                stored: stored ?? null,
                claimUrl: claim?.claimUrl ?? "",
                repliesByEmailShown: body.repliesByEmailShown === true,
              });
              set.status = 201;
              return { enquiry, created };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Missing or invalid fields" };
                }),
              ),
              Effect.catchTags({
                EnquiryNotFound: () => notFound(set),
                AlreadyEnquired: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "already_enquired" };
                  }),
                EventDetailsChanged: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "event_details_changed" };
                  }),
                AreaNamesPlace: () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "area_names_place" };
                  }),
                NamesConsentOutdated: () =>
                  Effect.sync(() => {
                    set.status = 422;
                    return { error: "event_names_consent_outdated" };
                  }),
                EnquiryNoReplyAddress: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "vendor_cannot_receive" };
                  }),
                CoupleEmailUnavailable: () =>
                  Effect.sync(() => {
                    set.status = 503;
                    return { error: "couple_email_unavailable" };
                  }),
                CoupleEmailMissing: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "couple_email_missing" };
                  }),
                EmailNotDisclosed: () =>
                  Effect.sync(() => {
                    set.status = 409;
                    return { error: "replies_by_email" };
                  }),
              }),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post(
          "/enquiries/:id/messages",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
            if (raw === null) return tooLarge(set);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReplyBody)(raw.value);
                const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
                if (!enquiry) return yield* notFound(set);
                const message = yield* enquiryService.reply({
                  enquiry,
                  side: "couple",
                  senderProfileId: osnProfileId,
                  senderName: "The couple",
                  recipientEmail: null,
                  recipientName: "there",
                  message: body.message,
                  key: body.key,
                });
                set.status = 201;
                return { message };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () =>
                  Effect.sync(() => {
                    set.status = 400;
                    return { error: "Missing or invalid fields" };
                  }),
                ),
                Effect.catchTags({
                  EnquiryNotFound: () => notFound(set),
                  EnquiryAwaitingVendor: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "awaiting_vendor" };
                    }),
                  ConversationEnded: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "conversation_ended" };
                    }),
                  ZapUnavailable: () =>
                    Effect.sync(() => {
                      set.status = 503;
                      return { error: "vendor_chat_unavailable" };
                    }),
                }),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .post("/enquiries/:id/add-to-budget", ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
              if (!enquiry) return yield* notFound(set);
              const { item, created } = yield* enquiryService.addToBudget({ enquiry });
              set.status = created ? 201 : 200;
              return { budgetItemId: item.id, created, item };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("VendorNotInWedding", () => notFound(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    );
};

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

function tooLarge(set: { status?: number | string }) {
  set.status = 413;
  return PAYLOAD_TOO_LARGE;
}

function invalidCursorSync(set: { status?: number | string }) {
  set.status = 400;
  return { error: "invalid_cursor" };
}
