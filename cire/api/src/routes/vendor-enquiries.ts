import { directoryVendors, vendorEnquiries } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { weddingIdIsLive } from "../db/live-wedding";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { parseEnquiryPage } from "../lib/enquiry-page";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { MAX_ENQUIRY_BODY_BYTES, MessageKey, ReplyBody } from "../schemas/enquiry-message";
import { Currency } from "../schemas/settings";
import { Minor } from "../schemas/vendors";
import type { createEnquiryService, EnquiryRow, QuoteEnquiryInput } from "../services/enquiries";
import type { OsnOrgMembershipResolver, OsnProfileOrgsResolver } from "../services/osn-bridge";

const manualParse = { parse: () => ({}) };

const QuoteBody = Schema.Struct({
  amountMinor: Minor.check(Schema.isGreaterThan(0)),
  currency: Currency,
  seenMinor: Schema.NullOr(Minor),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(2000))),
  key: Schema.optional(MessageKey),
});

export interface VendorEnquiryRoutesDeps {
  enquiryService: ReturnType<typeof createEnquiryService>;
  /**
   * Resolves whether a profile is a member of the org that owns a listing.
   * Null membership → 404 (cross-tenant, no enumeration) — mirrors the vendor
   * portal org-gate but resolves the org from the enquiry's listing.
   */
  orgMembership: OsnOrgMembershipResolver;
  /**
   * Resolves the org ids a profile belongs to, used to SCOPE the list query to
   * the caller's own tenants BEFORE the scan (no cross-tenant full-table read,
   * no per-org membership fan-out). Fail-soft (empty array) on any ARC/infra
   * failure — the list then degrades to empty rather than falling back to an
   * unscoped scan.
   */
  profileOrgs: OsnProfileOrgsResolver;
  /** Per-user budget of the writes: reply and quote. */
  limiter: RateLimiterBackend;
  /** Per-user budget of the inbox and the threads, apart from the writes'. */
  readLimiter: RateLimiterBackend;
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

function unauthorisedSync(set: { status?: number | string }) {
  set.status = 401;
  return { error: "unauthorised" };
}

function tooLarge(set: { status?: number | string }) {
  set.status = 413;
  return PAYLOAD_TOO_LARGE;
}

function invalidCursorSync(set: { status?: number | string }) {
  set.status = 400;
  return { error: "invalid_cursor" };
}

const zapUnavailable = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 503;
    return { error: "vendor_chat_unavailable" };
  });

const awaitingVendor = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "awaiting_vendor" };
  });

const quoteCurrencyChanged = (set: { status?: number | string }, currency: string) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "quote_currency_changed", currency };
  });

const quoteChanged = (set: { status?: number | string }, quotedMinor: number) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "quote_changed", quotedMinor };
  });

const conversationEnded = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "conversation_ended" };
  });

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const catchEnquiryTags = (set: { status?: number | string }) => ({
  EnquiryNotFound: () => notFound(set),
  EnquiryAwaitingVendor: () => awaitingVendor(set),
  ConversationEnded: () => conversationEnded(set),
  ZapUnavailable: () => zapUnavailable(set),
});

interface OwnedEnquiry {
  readonly enquiry: EnquiryRow;
  readonly ownerOrgId: string;
}

const ownedEnquiry = (
  db: Db,
  enquiryId: string,
): Effect.Effect<OwnedEnquiry | null, never, DbService> =>
  Effect.gen(function* () {
    const [found] = yield* dbQuery(() =>
      db
        .select({ enquiry: vendorEnquiries, ownerOrgId: directoryVendors.ownerOrgId })
        .from(vendorEnquiries)
        .innerJoin(directoryVendors, eq(vendorEnquiries.directoryVendorId, directoryVendors.id))
        .where(and(eq(vendorEnquiries.id, enquiryId), weddingIdIsLive(vendorEnquiries.weddingId)))
        .all(),
    );
    return found?.ownerOrgId ? { enquiry: found.enquiry, ownerOrgId: found.ownerOrgId } : null;
  });

const holdsARole = (
  orgMembership: OsnOrgMembershipResolver,
  { ownerOrgId }: OwnedEnquiry,
  profileId: string,
): Effect.Effect<boolean> =>
  Effect.promise(() => orgMembership(ownerOrgId, profileId)).pipe(Effect.map(Boolean));

const loadEnquiryForVendor = (
  db: Db,
  orgMembership: OsnOrgMembershipResolver,
  enquiryId: string,
  profileId: string,
): Effect.Effect<EnquiryRow | null, never, DbService> =>
  Effect.gen(function* () {
    const found = yield* ownedEnquiry(db, enquiryId);
    if (!found) return null;
    return (yield* holdsARole(orgMembership, found, profileId)) ? found.enquiry : null;
  });

/**
 * Vendor-facing enquiry routes (Vendors S4), mounted at /api/vendor. Every route
 * is osnAuth()-gated; the per-enquiry org gate resolves the owning org from the
 * enquiry's listing and 404s on a cross-tenant id (no enumeration). Writes
 * (reply / quote) run behind a per-user limiter (spam control §96), and reads
 * behind another. A body past `MAX_ENQUIRY_BODY_BYTES` is a 413.
 *
 *   GET  /api/vendor/enquiries                — a page of enquiries across the listings the caller's organisations own
 *   GET  /api/vendor/enquiries/:id/messages   — thread (org-scoped; 404 cross-tenant)
 *   POST /api/vendor/enquiries/:id/messages   — reply (limiter) → 201
 *   POST /api/vendor/enquiries/:id/quote      — structured quote (limiter) → 201
 *
 * Tagged-error mapping (as on the couple-side routes, but for ListingGone, a 409
 * there): EnquiryNotFound→404 and ListingGone→404, both `enquiry_not_found`,
 * EnquiryAwaitingVendor→409 `awaiting_vendor`, ConversationEnded→409
 * `conversation_ended`, ZapUnavailable→503 `vendor_chat_unavailable`, parse→400
 * (a message is at most `MAX_MESSAGE_LENGTH` characters, which is all Zap takes).
 * A quote names the `currency` its amount is in and, in `seenMinor`, the price
 * its sender was shown (null for none). QuoteCurrencyChanged→409
 * `quote_currency_changed` with the wedding's `currency`, and QuoteChanged→409
 * `quote_changed` with the stored price, when that is neither the amount sent
 * nor `seenMinor`; neither stores anything.
 * Any member of the owning org reads a thread, replies and quotes; someone new
 * to the chat joins it with their first message. Each inbox row's `canReply`
 * says whether the enquiry has a chat to reply in, and its `willEmail` whether
 * an email will tell the vendor when it does. A thread answers
 * `{ messages, ended, quotedMinor }`, where `quotedMinor` is the price a quote's
 * `seenMinor` names, and nothing here carries a chat's id or the profile id
 * of who wrote for the couple.
 */
export function createVendorEnquiriesRoutes(
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: VendorEnquiryRoutesDeps,
) {
  const { enquiryService, orgMembership, profileOrgs, limiter, readLimiter } = deps;

  return new Elysia({ prefix: "/api/vendor" })
    .use(osnAuth(osnAuthOptions))
    .group("", (reads) =>
      reads
        .use(rateLimitMiddlewareByUser(readLimiter))
        .get("/enquiries", async ({ query, set, osnProfileId: profileId }) => {
          if (!profileId) return unauthorisedSync(set);
          const page = parseEnquiryPage(query);
          if (!page) return invalidCursorSync(set);

          return runCire(
            Effect.gen(function* () {
              const callerOrgs = yield* Effect.promise(() => profileOrgs(profileId));
              if (callerOrgs.length === 0) return { enquiries: [], nextCursor: null };
              return yield* enquiryService.vendorInbox(
                callerOrgs.map((o) => o.id),
                page,
              );
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .get("/enquiries/:id/messages", async ({ params, set, osnProfileId: profileId }) => {
          if (!profileId) return unauthorisedSync(set);

          return runCire(
            Effect.gen(function* () {
              const found = yield* ownedEnquiry(db, params.id);
              if (!found) return yield* notFound(set);
              return yield* enquiryService.getMessagesForVendor(
                found.enquiry,
                profileId,
                holdsARole(orgMembership, found, profileId),
              );
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("EnquiryNotFound", () => notFound(set)),
              Effect.catchTag("ZapUnavailable", () => zapUnavailable(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    )
    .use(rateLimitMiddlewareByUser(limiter))
    .post(
      "/enquiries/:id/messages",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        if (!profileId) return unauthorisedSync(set);
        const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(ReplyBody)(raw.value);
            const enquiry = yield* loadEnquiryForVendor(db, orgMembership, params.id, profileId);
            if (!enquiry) return yield* notFound(set);
            const message = yield* enquiryService.reply({
              enquiry,
              side: "vendor",
              senderProfileId: profileId,
              senderName: "The vendor",
              recipientEmail: null,
              recipientName: "there",
              message: body.message,
              key: body.key,
            });
            set.status = 201;
            return { message };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTags({ ...catchEnquiryTags(set), ListingGone: () => notFound(set) }),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    )
    .post(
      "/enquiries/:id/quote",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        if (!profileId) return unauthorisedSync(set);
        const raw = await readBoundedJson(request, MAX_ENQUIRY_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(QuoteBody)(raw.value);
            const enquiry = yield* loadEnquiryForVendor(db, orgMembership, params.id, profileId);
            if (!enquiry) return yield* notFound(set);
            const quoteInput: QuoteEnquiryInput = {
              enquiry,
              senderProfileId: profileId,
              amountMinor: body.amountMinor,
              seenMinor: body.seenMinor,
              coupleEmail: null,
              currency: body.currency,
              key: body.key,
            };
            if (body.note !== undefined) quoteInput.note = body.note;
            const quoted = yield* enquiryService.quote(quoteInput);
            set.status = 201;
            return quoted;
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTag("QuoteCurrencyChanged", ({ currency }) =>
              quoteCurrencyChanged(set, currency),
            ),
            Effect.catchTag("QuoteChanged", ({ quotedMinor }) => quoteChanged(set, quotedMinor)),
            Effect.catchTags(catchEnquiryTags(set)),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    );
}
