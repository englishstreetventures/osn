import { directoryVendors, vendorEnquiries, vendors, weddings } from "@cire/db";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { and, eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { weddingIdIsLive } from "../db/live-wedding";
import { parseEnquiryPage } from "../lib/enquiry-page";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { runCire } from "../observability";
import type { createEnquiryService, EnquiryRow, QuoteEnquiryInput } from "../services/enquiries";
import type { OsnOrgMembershipResolver, OsnProfileOrgsResolver } from "../services/osn-bridge";

const manualParse = { parse: () => ({}) };

const ReplyBody = Schema.Struct({
  message: Schema.String.check(Schema.isMinLength(1)),
});

const QuoteBody = Schema.Struct({
  amountMinor: Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
  note: Schema.optional(Schema.String),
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
  limiter: RateLimiterBackend;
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

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const catchEnquiryTags = (set: { status?: number | string }) => ({
  EnquiryNotFound: () => notFound(set),
  EnquiryAwaitingVendor: () => awaitingVendor(set),
  ZapUnavailable: () => zapUnavailable(set),
});

const loadEnquiryForVendor = (
  db: Db,
  orgMembership: OsnOrgMembershipResolver,
  enquiryId: string,
  profileId: string,
): Effect.Effect<EnquiryRow | null, never, DbService> =>
  Effect.gen(function* () {
    const [row] = yield* dbQuery(() =>
      db
        .select({
          enquiry: vendorEnquiries,
          ownerOrgId: directoryVendors.ownerOrgId,
        })
        .from(vendorEnquiries)
        .innerJoin(directoryVendors, eq(vendorEnquiries.directoryVendorId, directoryVendors.id))
        .where(and(eq(vendorEnquiries.id, enquiryId), weddingIdIsLive(vendorEnquiries.weddingId)))
        .all(),
    );
    const found = row as { enquiry: EnquiryRow; ownerOrgId: string | null } | undefined;
    if (!found || !found.ownerOrgId) return null;
    const role = yield* Effect.promise(() => orgMembership(found.ownerOrgId!, profileId));
    if (!role) return null;
    return found.enquiry;
  });

/**
 * Vendor-facing enquiry routes (Vendors S4), mounted at /api/vendor. Every route
 * is osnAuth()-gated; the per-enquiry org gate resolves the owning org from the
 * enquiry's listing and 404s on a cross-tenant id (no enumeration). Writes
 * (reply / quote) run behind a per-user limiter (spam control §96).
 *
 *   GET  /api/vendor/enquiries                — a page of enquiries across the caller's claimed listings
 *   GET  /api/vendor/enquiries/:id/messages   — thread (org-scoped; 404 cross-tenant)
 *   POST /api/vendor/enquiries/:id/messages   — reply (limiter) → 201
 *   POST /api/vendor/enquiries/:id/quote      — structured quote (limiter) → 201
 *
 * Tagged-error mapping (same as the couple-side routes): EnquiryNotFound→404,
 * EnquiryAwaitingVendor→409 `awaiting_vendor`, ZapUnavailable→503, parse→400.
 */
export function createVendorEnquiriesRoutes(
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: VendorEnquiryRoutesDeps,
) {
  const { enquiryService, orgMembership, profileOrgs, limiter } = deps;

  return new Elysia({ prefix: "/api/vendor" })
    .use(osnAuth(osnAuthOptions))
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
          const enquiry = yield* loadEnquiryForVendor(db, orgMembership, params.id, profileId);
          if (!enquiry) return yield* notFound(set);
          const messages = yield* enquiryService.getMessages(enquiry);
          return { messages };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTags(catchEnquiryTags(set)),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    })
    .use(rateLimitMiddlewareByUser(limiter))
    .post(
      "/enquiries/:id/messages",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        if (!profileId) return unauthorisedSync(set);
        const raw: unknown = await request.json().catch(() => null);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(ReplyBody)(raw);
            const enquiry = yield* loadEnquiryForVendor(db, orgMembership, params.id, profileId);
            if (!enquiry) return yield* notFound(set);
            const message = yield* enquiryService.reply({
              enquiry,
              senderProfileId: profileId,
              senderName: "The vendor",
              recipientEmail: null,
              recipientName: "there",
              message: body.message,
            });
            set.status = 201;
            return { message };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTags(catchEnquiryTags(set)),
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
        const raw: unknown = await request.json().catch(() => null);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(QuoteBody)(raw);
            const enquiry = yield* loadEnquiryForVendor(db, orgMembership, params.id, profileId);
            if (!enquiry) return yield* notFound(set);
            const [[vendorRow], [weddingRow]] = yield* Effect.all(
              [
                dbQuery(() =>
                  db
                    .select({ name: vendors.name })
                    .from(vendors)
                    .where(eq(vendors.id, enquiry.vendorId))
                    .all(),
                ),
                dbQuery(() =>
                  db
                    .select({ currency: weddings.currency })
                    .from(weddings)
                    .where(eq(weddings.id, enquiry.weddingId))
                    .all(),
                ),
              ],
              { concurrency: "unbounded" },
            );
            const vendorName = (vendorRow as { name: string } | undefined)?.name ?? "Vendor";
            const currency = (weddingRow as { currency: string } | undefined)?.currency ?? "AUD";
            const quoteInput: QuoteEnquiryInput = {
              enquiry,
              senderProfileId: profileId,
              amountMinor: body.amountMinor,
              coupleEmail: null,
              vendorName,
              currency,
            };
            if (body.note !== undefined) quoteInput.note = body.note;
            const enquiryDto = yield* enquiryService.quote(quoteInput);
            set.status = 201;
            return { enquiry: enquiryDto };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTags(catchEnquiryTags(set)),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    );
}
