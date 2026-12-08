import { directoryVendors, vendorEnquiries, vendors, weddings } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { parseEnquiryPage } from "../lib/enquiry-page";
import { isServiceCategory } from "../lib/service-categories";
import type { ServiceCategory } from "../lib/service-categories";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import type { createDirectoryService, DirectoryVendorRow } from "../services/directory";
import { type createEnquiryService, type EnquiryRow, routesByEmail } from "../services/enquiries";

// Sentinel parse hook: stops Elysia from consuming the body so the handler can
// parse it by hand — a malformed payload degrades to the schema's 400 instead
// of Elysia's parser error. Same idiom as the other organiser routes.
const manualParse = { parse: () => ({}) };

/**
 * POST /enquiries — open a thread. `repliesByEmailShown`: the composer told
 * the couple this vendor replies by email and gets their address; absent
 * reads as not shown.
 */
const OpenBody = Schema.Struct({
  directoryVendorId: Schema.String.check(Schema.isMinLength(1)),
  category: Schema.String.check(Schema.isMinLength(1)),
  message: Schema.String.check(Schema.isMinLength(1)),
  repliesByEmailShown: Schema.optional(Schema.Boolean),
});

/** POST /enquiries/:id/messages — reply. */
const ReplyBody = Schema.Struct({
  message: Schema.String.check(Schema.isMinLength(1)),
});

export interface EnquiryRoutesDeps {
  enquiryService: ReturnType<typeof createEnquiryService>;
  /** Per-user budget of the enquiry writes: open, reply, add-to-budget. */
  limiter: RateLimiterBackend;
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

/**
 * Re-load an enquiry by id AND assert it belongs to `weddingId` (from the gate).
 * A cross-tenant id (another wedding's enquiry, or a missing one) resolves to
 * `null` → the caller maps it to 404, never leaking that the row exists.
 */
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

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Couple-side vendor-enquiry routes (Vendors S4), mounted under /api/organiser.
 * osnAuth() gates every route. The per-wedding subtree splits by authorisation:
 *  - READS (`GET /enquiries`, one page at a time; `GET /enquiries/:id/messages`) use
 *    `weddingMember()` — owner OR any co-host (editor AND viewer).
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
 * `awaiting_vendor`, ZapUnavailable→503, EmailNotDisclosed→409
 * `replies_by_email`.
 */
export const createOrganiserEnquiriesRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: EnquiryRoutesDeps,
) => {
  const { enquiryService, limiter, reachLimiter, directoryService } = deps;

  return (
    new Elysia({ prefix: "/api/organiser" })
      .use(osnAuth(osnAuthOptions))
      // Reads — owner OR any co-host (weddingMember).
      .group("/weddings/:weddingId", (group) =>
        group
          .use(weddingMember(db))
          .use(weddingTier(db, "crimson"))
          // One page, newest first: `?limit=` (at most ENQUIRY_PAGE_MAX) and
          // `?cursor=` from the previous page's `nextCursor`.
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
          .get("/enquiries/:id/messages", ({ weddingId, params, set }) => {
            if (!weddingId) return internalSync(set);
            return runCire(
              Effect.gen(function* () {
                const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
                if (!enquiry) return yield* notFound(set);
                const messages = yield* enquiryService.getMessages(enquiry);
                return { messages };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  ZapUnavailable: () =>
                    Effect.sync(() => {
                      set.status = 503;
                      return { error: "vendor_chat_unavailable" };
                    }),
                  // getMessages never fails EnquiryNotFound/AwaitingVendor, but
                  // the union requires exhaustive tags — map defensively.
                  EnquiryNotFound: () => notFound(set),
                  EnquiryAwaitingVendor: () => notFound(set),
                }),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          }),
      )
      // What the composer tells the couple before they send: whether this
      // vendor replies by email, and so gets their address, and whether it
      // can take an enquiry at all. One gate answer, asked as `open` asks it,
      // so the notice shows exactly when `open` would route by email. Live
      // listings only; anything else is 404 and asks billing nothing.
      //
      // A POST, though it writes nothing: each read may cost a billing call,
      // organiser auth is a `SameSite=Lax` cookie, and `originGuard` checks
      // the `Origin` of every POST, so no other page can make the request
      // with the editor's cookie. Its own group for its own per-user limiter,
      // so opening the composer never spends the budget sending takes.
      .group("/weddings/:weddingId", (group) =>
        group
          .use(weddingEditor(db))
          .use(weddingTier(db, "crimson"))
          .use(rateLimitMiddlewareByUser(reachLimiter))
          .post(
            "/directory/:directoryVendorId/reach",
            ({ weddingId, params, set }) => {
              if (!weddingId) return internalSync(set);
              return runCire(
                Effect.gen(function* () {
                  const listing = yield* directoryService.getLiveListingReach(
                    params.directoryVendorId,
                  );
                  if (!listing) return yield* listingNotFound(set);
                  const gate = yield* enquiryService.gateFor(listing);
                  yield* Effect.annotateCurrentSpan("gate", gate);
                  const byEmail = routesByEmail(gate);
                  // An enquiry routed by email needs the listing's address; a
                  // thread or a buffer does not.
                  const canReceive = !byEmail || Boolean(listing.email);
                  return {
                    listing: {
                      id: listing.id,
                      repliesByEmail: byEmail && canReceive,
                      canReceive,
                    },
                  };
                }).pipe(
                  Effect.withSpan("cire.directory.enquiryRouting"),
                  Effect.provideService(DbService, db),
                  Effect.catchDefect(() => internal(set)),
                ),
              );
            },
            manualParse,
          ),
      )
      // Writes — owner or editor (weddingEditor; viewer → 403 read_only_role),
      // behind a per-user limiter. Split into a sibling group so the write
      // limiter never gates the reads above.
      .group("/weddings/:weddingId", (group) =>
        group
          .use(weddingEditor(db))
          .use(weddingTier(db, "crimson"))
          .use(rateLimitMiddlewareByUser(limiter))
          .post(
            "/enquiries",
            async ({ weddingId, osnProfileId, request, set }) => {
              if (!weddingId || !osnProfileId) return internalSync(set);
              const raw: unknown = await request.json().catch(() => null);
              return runCire(
                Effect.gen(function* () {
                  const body = yield* Schema.decodeUnknownEffect(OpenBody)(raw);
                  // Single read of the listing — the union of what the claim
                  // gate, enquiry-open, and the email fields each need. The row
                  // is passed down; the claim-mint gate (owned or pending)
                  // stays inside issueClaimForListing, not decided here.
                  const db_ = yield* DbService;
                  const [dv] = yield* dbQuery(() =>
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
                  );
                  const dvRow = (dv as DirectoryVendorRow | undefined) ?? null;
                  const [wedding] = yield* dbQuery(() =>
                    db_
                      .select({ displayName: weddings.displayName })
                      .from(weddings)
                      .where(eq(weddings.id, weddingId))
                      .all(),
                  );
                  // Claim CTA: mint a single-use token on the listing via the
                  // canonical directory flow → `${vendorPortalOrigin}/claim/?token=…`,
                  // consumable by `POST /api/vendor/claims/:token/consume`. Returns
                  // null for an already-claimed (or unknown) listing, in which case
                  // the enquiry-new email omits the CTA anyway (open() only sends it
                  // when unclaimed). Never hand-roll a `?listing=` URL. A listing
                  // that is not live gets no new enquiry, so no token either.
                  const claim =
                    dvRow?.listed === "live"
                      ? yield* directoryService.issueClaimForListing(dvRow)
                      : null;
                  const enquiry = yield* enquiryService.open({
                    weddingId,
                    weddingName:
                      (wedding as { displayName: string } | undefined)?.displayName ?? "A couple",
                    directoryVendorId: body.directoryVendorId,
                    category: body.category,
                    message: body.message,
                    createdBy: osnProfileId,
                    listing: dvRow,
                    claimUrl: claim?.claimUrl ?? "",
                    repliesByEmailShown: body.repliesByEmailShown === true,
                  });
                  set.status = 201;
                  return { enquiry };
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
                    ZapUnavailable: () =>
                      Effect.sync(() => {
                        set.status = 503;
                        return { error: "vendor_chat_unavailable" };
                      }),
                    // The vendor receives enquiries by email and its listing
                    // has no address to send one to.
                    EnquiryNoReplyAddress: () =>
                      Effect.sync(() => {
                        set.status = 409;
                        return { error: "vendor_cannot_receive" };
                      }),
                    // The couple's address, which the vendor's Reply goes
                    // to, could not be had: worth a retry.
                    CoupleEmailUnavailable: () =>
                      Effect.sync(() => {
                        set.status = 503;
                        return { error: "couple_email_unavailable" };
                      }),
                    // The couple's account holds no address: a retry would
                    // fail the same way.
                    CoupleEmailMissing: () =>
                      Effect.sync(() => {
                        set.status = 409;
                        return { error: "couple_email_missing" };
                      }),
                    // It would go by email with the couple's address, and the
                    // composer did not say so: it says so now, and the couple
                    // sends again.
                    EmailNotDisclosed: () =>
                      Effect.sync(() => {
                        set.status = 409;
                        return { error: "replies_by_email" };
                      }),
                  }),
                  Effect.catchDefect(() => internal(set)),
                ),
              );
            },
            manualParse,
          )
          .post(
            "/enquiries/:id/messages",
            async ({ weddingId, osnProfileId, params, request, set }) => {
              if (!weddingId || !osnProfileId) return internalSync(set);
              const raw: unknown = await request.json().catch(() => null);
              return runCire(
                Effect.gen(function* () {
                  const body = yield* Schema.decodeUnknownEffect(ReplyBody)(raw);
                  const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
                  if (!enquiry) return yield* notFound(set);
                  const message = yield* enquiryService.reply({
                    enquiry,
                    senderProfileId: osnProfileId,
                    senderName: "The couple",
                    // The reply email targets the vendor; the route has the
                    // listing email but leaves recipient resolution to the couple
                    // UI later — null suppresses the notify without failing.
                    recipientEmail: null,
                    recipientName: "there",
                    message: body.message,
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
            manualParse,
          )
          .post("/enquiries/:id/add-to-budget", ({ weddingId, params, set }) => {
            if (!weddingId) return internalSync(set);
            return runCire(
              Effect.gen(function* () {
                const enquiry = yield* loadEnquiryInWedding(weddingId, params.id);
                if (!enquiry) return yield* notFound(set);
                // Resolve the CRM vendor's name + category for the budget item.
                const db_ = yield* DbService;
                const [vendorRow] = yield* dbQuery(() =>
                  db_
                    .select({ name: vendors.name, category: vendors.category })
                    .from(vendors)
                    .where(eq(vendors.id, enquiry.vendorId))
                    .all(),
                );
                const row = vendorRow as { name: string; category: string } | undefined;
                const vendorName = row?.name ?? "Vendor";
                // The stored category is already from the closed set, but guard
                // against drift — an unknown value maps to the `other` catch-all.
                const category: ServiceCategory =
                  row && isServiceCategory(row.category) ? row.category : "other";
                const result = yield* enquiryService.addToBudget({
                  enquiry,
                  vendorName,
                  category,
                });
                set.status = 201;
                return result;
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  EnquiryNotFound: () => notFound(set),
                  EnquiryAwaitingVendor: () => notFound(set),
                  ZapUnavailable: () =>
                    Effect.sync(() => {
                      set.status = 503;
                      return { error: "vendor_chat_unavailable" };
                    }),
                }),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          }),
      )
  );
};

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

function invalidCursorSync(set: { status?: number | string }) {
  set.status = 400;
  return { error: "invalid_cursor" };
}
