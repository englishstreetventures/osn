import { directoryVendors, vendorEnquiries, weddings } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia, type HTTPHeaders } from "elysia";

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
import { CategoryKey } from "../schemas/vendors";
import { type createDirectoryService, directoryVendorColumns } from "../services/directory";
import { type createEnquiryService, type EnquiryRow, routesByEmail } from "../services/enquiries";
import { offerDetails } from "../services/enquiry-details";
import {
  enquiryRefusal,
  type EnquiryRefused,
  REFUSED_AS,
  refuseEnquiry,
} from "../services/enquiry-limit";

const manualParse = { parse: () => ({}) };

const ReachBody = Schema.NullOr(
  Schema.Struct({ for: Schema.optionalKey(Schema.Literal("thread")) }),
);

const OpenBody = Schema.Struct({
  directoryVendorId: Schema.String.check(Schema.isMinLength(1)),
  category: CategoryKey,
  message: MessageText,
  repliesByEmailShown: Schema.optional(Schema.Boolean),
  details: Schema.optionalKey(EnquiryDetailsBody),
  nameConsentVersion: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
});

export interface EnquiryRoutesDeps {
  enquiryService: ReturnType<typeof createEnquiryService>;
  /** Per-user budget of the enquiry writes: open, move, reply, delete, add-to-budget. */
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

const badBody = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const refusalBody = ({ reason, nextAt }: EnquiryRefused) => {
  const { error, scope, limit } = REFUSED_AS[reason];
  const until = nextAt.toString();
  return limit === null ? { error, scope, nextAt: until } : { error, limit, scope, nextAt: until };
};

const mayNotOpenYet = (
  set: { status?: number | string; headers: HTTPHeaders },
  refused: EnquiryRefused,
) =>
  Effect.sync(() => {
    if (REFUSED_AS[refused.reason].limit === null) {
      set.status = 409;
      return refusalBody(refused);
    }
    const seconds = Math.ceil(
      (refused.nextAt.epochMilliseconds - Temporal.Now.instant().epochMilliseconds) / 1000,
    );
    set.status = 429;
    set.headers["retry-after"] = String(Math.max(1, seconds));
    return refusalBody(refused);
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
 *  - WRITES (`POST /enquiries`, move, reply, delete, add-to-budget) use `weddingEditor()`
 *    (owner or editor; a viewer co-host gets 403 `read_only_role`) behind a
 *    per-user limiter (spam control §96).
 *  - The composer's read of a listing
 *    (`POST /directory/:directoryVendorId/reach`), which may ask billing, is
 *    an editor's too, behind a per-user limiter of its own. `mustWait` holds
 *    the refusal a new enquiry to the listing would get now, or null, whether
 *    or not one is stored. A thread asks with the body `{ "for": "thread" }`,
 *    since it uses `sharing.enquired` alone: when no answer from billing could
 *    move its enquiry, billing is not asked and `listing` answers as while
 *    billing cannot say. Any other `for` is a 400. `sharing.enquired` is
 *    `sender_left` for an email enquiry whose sender has no seat that reads
 *    enquiries, whatever billing says.
 *
 * Every plan has these routes but one. `POST /enquiries/:id/add-to-budget`
 * needs Crimson, as the couple's vendor list does, and answers a wedding below
 * it 402 `payment_required`. It has a group of its own for that gate and spends
 * the `limiter` of the other writes. The order is auth (401) → role (403) →
 * tier (402), there alone → limiter (429), so a 402 spends none of the budget.
 * The role gate reads the tier in the query it already runs, so the tier gate
 * costs none of its own.
 *
 * On every plan a wedding opens at most `ENQUIRIES_PER_DAY` new enquiries in any
 * 24 hours, and at most one new enquiry to a listing in that time. What a
 * person sends from a wedding they made and still have a seat on is also held to
 * `SENDER_ENQUIRIES_PER_DAY`, and to one to a listing, across all such weddings.
 * Past any of these, `POST /enquiries` answers as `EnquiryRefused` below,
 * with nothing written or sent.
 *
 * Every handler that takes an `:id` re-loads the enquiry scoped to the gated
 * `weddingId` and answers 404 on a mismatch (cross-tenant hidden). Service
 * tagged errors map: EnquiryNotFound→404, EnquiryAwaitingVendor→409
 * `awaiting_vendor`, ConversationEnded→409 `conversation_ended`,
 * ListingGone→409 `listing_gone`,
 * ZapUnavailable→503 `vendor_chat_unavailable`, MoveUndecided→503
 * `move_undecided`, EmailNotDisclosed→409
 * `replies_by_email`, AlreadyEnquired→409 `already_enquired`,
 * EventDetailsChanged→409 `event_details_changed`, AreaNamesPlace→400
 * `area_names_place`, NamesConsentOutdated→422 `event_names_consent_outdated`,
 * EnquiryRefused→429 `enquiry_limit` with `limit`, or 409 `enquired_recently`,
 * each with its `scope`, `wedding` or `sender`, and the ISO instant `nextAt`
 * from which the same send opens.
 *
 * A message is at most `MAX_MESSAGE_LENGTH` characters, which is all Zap takes;
 * a longer one is a 400, and a body past `MAX_ENQUIRY_BODY_BYTES` a 413:
 * nothing is written or sent. A send's `category` is one of the service
 * categories, held by the listing or not, since a couple may file a vendor under
 * another; anything else is a 400.
 *
 * A send answers 201 with `created`: false when the wedding had already
 * written to this vendor, so the message in the request went nowhere. An
 * enquiry Zap does not take is kept, and answers 201 like any other. The
 * stored enquiry is looked for once more before a new one is refused, so a send
 * that another one overtook answers with that enquiry.
 * `POST /enquiries/:id/move` moves an enquiry that went by email to a thread
 * once its vendor takes threads. It takes no message, opens no enquiry, and
 * answers 201 with `{ enquiry, outcome }`, a `MoveOutcome`; the 503 above has
 * written nothing and may be tried again. `DELETE /enquiries/:id` answers
 * `{ ok: true }` and removes the enquiry with everything sent in it; the
 * vendor, its budget lines and the record that holds the next enquiry back
 * stay. A thread answers `{ messages, ended }`; a co-host new to the chat joins
 * it with their first reply. A reply answers 201 with `{ message, enquiry }`, a
 * `SentReply`: the message, and the enquiry as the reply left it, at the
 * server's time and without `vendorName` or `category`. When the enquiry was
 * deleted while the reply was on its way it answers 404, though the vendor chat
 * holds the message.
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
        .use(rateLimitMiddlewareByUser(reachLimiter))
        .post(
          "/directory/:directoryVendorId/reach",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
            if (raw === null) return tooLarge(set);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(ReachBody)(raw.value);
                const [listing, stored, refused] = yield* Effect.all(
                  [
                    directoryService.getListingReach(params.directoryVendorId),
                    enquiryService.storedEnquiry(weddingId, params.directoryVendorId),
                    enquiryRefusal(
                      {
                        weddingId,
                        directoryVendorId: params.directoryVendorId,
                        createdBy: osnProfileId,
                      },
                      Temporal.Now.instant(),
                    ),
                  ],
                  { concurrency: 3 },
                );
                if (!listing || (listing.listed !== "live" && !stored)) {
                  return yield* listingNotFound(set);
                }
                const settled =
                  body?.for === "thread" && stored && !enquiryService.couldMove(stored, listing);
                const [gate, offer] = yield* Effect.all(
                  [
                    settled
                      ? Effect.succeed("unavailable" as const)
                      : enquiryService.gateFor(listing),
                    stored
                      ? Effect.succeed({ events: [], guestCountEstimate: null })
                      : offerDetails(weddingId),
                  ],
                  { concurrency: 2 },
                );
                yield* Effect.annotateCurrentSpan("gate", settled ? "not_asked" : gate);
                const byEmail = routesByEmail(gate);
                const canReceive = !byEmail || Boolean(listing.email);
                return {
                  listing: {
                    id: listing.id,
                    repliesByEmail: byEmail && canReceive,
                    canReceive,
                  },
                  mustWait: refused && refusalBody(refused),
                  sharing: {
                    enquired: stored ? enquiryService.secondSend(stored, listing, gate) : null,
                    ...offer,
                  },
                };
              }).pipe(
                Effect.withSpan("cire.directory.enquiryRouting"),
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badBody(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        ),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .post("/enquiries", manualParse, async ({ weddingId, osnProfileId, request, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
          if (raw === null) return tooLarge(set);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(OpenBody)(raw.value);
              const db_ = yield* DbService;
              const [[dv], [wedding], found, refused] = yield* Effect.all(
                [
                  dbQuery(() =>
                    db_
                      .select(directoryVendorColumns)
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
                  enquiryRefusal(
                    {
                      weddingId,
                      directoryVendorId: body.directoryVendorId,
                      createdBy: osnProfileId,
                    },
                    Temporal.Now.instant(),
                  ),
                ],
                { concurrency: 4 },
              );
              const dvRow = dv ?? null;
              const live = dvRow?.listed === "live";
              const stored =
                found ??
                (refused && live
                  ? yield* enquiryService.storedEnquiry(weddingId, body.directoryVendorId)
                  : undefined);
              if (refused && live && !stored) return yield* refuseEnquiry(refused);
              const details = yield* enquiryService.checkDetails({
                weddingId,
                listing: dvRow,
                stored,
                chosen: body.details,
                nameConsentVersion: body.nameConsentVersion,
              });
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
                claimLink: directoryService
                  .issueClaimForListing(dvRow)
                  .pipe(Effect.map((claim) => claim?.claimUrl ?? "")),
                repliesByEmailShown: body.repliesByEmailShown === true,
              });
              set.status = 201;
              return { enquiry, created };
            }).pipe(
              Effect.withSpan("cire.enquiries.send"),
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badBody(set)),
              Effect.catchTags({
                EnquiryNotFound: () => notFound(set),
                EnquiryRefused: (refusal) => mayNotOpenYet(set, refusal),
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
        .post("/enquiries/:id/move", manualParse, ({ weddingId, osnProfileId, params, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          return runCire(
            enquiryService.move({ weddingId, enquiryId: params.id, askedBy: osnProfileId }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  set.status = 201;
                }),
              ),
              Effect.provideService(DbService, db),
              Effect.catchTags({
                EnquiryNotFound: () => notFound(set),
                MoveUndecided: () =>
                  Effect.sync(() => {
                    set.status = 503;
                    return { error: "move_undecided" };
                  }),
              }),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .delete("/enquiries/:id", ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            enquiryService.remove(weddingId, params.id).pipe(
              Effect.as({ ok: true }),
              Effect.provideService(DbService, db),
              Effect.catchTag("EnquiryNotFound", () => notFound(set)),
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
                const { message, enquiry: replied } = yield* enquiryService.replyFromCouple({
                  enquiry,
                  senderProfileId: osnProfileId,
                  senderName: "The couple",
                  recipientEmail: null,
                  recipientName: "there",
                  message: body.message,
                  key: body.key,
                });
                set.status = 201;
                return { message, enquiry: replied };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badBody(set)),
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
                  ListingGone: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "listing_gone" };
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
        ),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(limiter))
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
