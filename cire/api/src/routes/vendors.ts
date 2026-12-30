import { EmailService } from "@shared/email";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Data, Effect, Layer, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { sendClaimInviteEmail } from "../lib/vendor-email";
import type { VendorInviteTagger } from "../lib/vendor-invite-tags";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { AddVendorLineBody } from "../schemas/budget";
import {
  BookVendorBody,
  CreateVendorBody,
  InviteAgainBody,
  ReorderVendorsBody,
  SeedListingBody,
  UnbookVendorBody,
  UpdateVendorBody,
} from "../schemas/vendors";
import { bookingService } from "../services/booking";
import { budgetService } from "../services/budget";
import { createDirectoryService } from "../services/directory";
import type { WeddingSignals } from "../services/realtime";
import { vendorsService } from "../services/vendors";

const manualParse = { parse: () => ({}) };

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const vendorNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "vendor_not_found" };
  });

const vendorHasListing = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "vendor_has_listing" };
  });

const vendorNotListed = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "vendor_not_listed" };
  });

const vendorNotInvitable = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "vendor_not_invitable" };
  });

const bookingChanged = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "booking_changed" };
  });

const inviteLimit = (
  set: { status?: number | string },
  error: "invite_limit" | "invite_day_limit",
  addressChanged: boolean,
) =>
  Effect.sync(() => {
    set.status = 429;
    return addressChanged ? { error, addressChanged: true } : { error };
  });

class InvitesUnavailable extends Data.TaggedError("InvitesUnavailable") {}

const invitesUnavailable = (set: { status?: number | string }) =>
  Effect.logError("vendor invites are off: no secret to count them under").pipe(
    Effect.map(() => {
      set.status = 503;
      return { error: "invites_unavailable" };
    }),
  );

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

export interface VendorWriteDeps {
  directoryService: ReturnType<typeof createDirectoryService>;
  emailLayer: Layer.Layer<EmailService>;
  /** Spent by every write route, per signed-in profile. */
  limiter: RateLimiterBackend;
  /** Spent by the two routes that send email as well as `limiter`, per signed-in profile. */
  inviteLimiter: RateLimiterBackend;
  /** What the day's counts of invites are kept under. Null answers 503 on those two routes. */
  inviteTags: VendorInviteTagger | null;
  /** Told of a checklist task that a booking, or its undo, changed. */
  signals: WeddingSignals;
}

/**
 * Vendor CRM — READ surface (platform Phase 1):
 *
 *   GET /api/organiser/weddings/:weddingId/vendors  (weddingMember — any role incl. viewer)
 *
 * Split from the write factory so the read gate (weddingMember) never
 * cross-contaminates the write gates. Mirrors createBudgetReadRoutes.
 */
export const createVendorReadRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(weddingTier(db, "crimson"))
        .get("/vendors", async ({ weddingId, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            vendorsService.list(weddingId).pipe(
              Effect.map((vendors) => ({ vendors })),
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    );

/**
 * Vendor CRM — WRITE surface (platform Phase 1):
 *
 *   POST   /vendors                              (weddingEditor) — create
 *   POST   /vendors/reorder                      (weddingEditor) — reorder (BEFORE /:vendorId)
 *   PATCH  /vendors/:vendorId                    (weddingEditor) — update
 *   DELETE /vendors/:vendorId                    (weddingEditor) — remove
 *   POST   /vendors/:vendorId/book               (weddingEditor) — book, with the budget and checklist
 *   POST   /vendors/:vendorId/unbook             (weddingEditor) — take that booking back
 *   POST   /vendors/:vendorId/budget-lines       (weddingEditor) — a budget line for the vendor
 *   POST   /vendors/:vendorId/list-in-directory  (weddingEditor) — seed listing + claim invite
 *   POST   /vendors/:vendorId/invite             (weddingEditor) — send that invite again
 *
 * A viewer gets 403 `read_only_role` on all writes. The service re-scopes every
 * write by wedding_id, so a cross-tenant id 404s (`vendor_not_found`).
 *
 * Each organiser's requests, past both gates, spend `limiter`.
 * list-in-directory and invite send email, so they share one allowance of
 * `inviteLimiter` too. Past either, 429. The two have a group of their own, so
 * `inviteLimiter` covers no other route.
 *
 * NOTE `/vendors/reorder` is registered BEFORE `/vendors/:vendorId` so the
 * literal wins over the param.
 *
 * book writes the vendor's status, their budget line and the checklist task
 * about their service together or not at all. The body carries the quote the
 * page showed. It answers what it changed and a receipt, which unbook takes as
 * its body. Either refuses with 409 `booking_changed`, and nothing written, when
 * what the page showed no longer holds. A vendor booked already is answered 200
 * with `booked: false`. PATCH with `status: "booked"` changes the status alone.
 *
 * A vendor is listed once: for one that has a listing, added from the directory
 * included, list-in-directory answers 409 `vendor_has_listing`, with nothing
 * written or sent.
 *
 * invite sends a new claim link for a listing this wedding's organisers made
 * and nobody has claimed, to the address in the body, which becomes the
 * listing's. Links sent to another address stop working; links to the same
 * address keep working. It answers `{ invited }`, and refuses with nothing
 * written or sent: 409 `vendor_not_listed` for a vendor with no listing, and 409
 * `vendor_not_invitable` for any other listing.
 *
 * When the listing holds five links made in the last 24 hours, the first
 * included, invite answers 429 `invite_limit`: no link is made and nothing is
 * sent. An address that is not the listing's still becomes the listing's and
 * stops links sent to any other, and the answer adds `addressChanged: true`.
 *
 * Each invite takes a place from the mailbox's day and the organiser's, counted
 * over every wedding and vendor (`vendor-invite-counts.ts`). With either day
 * full, both routes answer 429 `invite_day_limit`, which does not say which.
 * list-in-directory then writes nothing; invite makes no link, and treats the
 * address as at `invite_limit`. An invite whose email the transport refuses, or
 * does not send, has taken its places. With no secret to count under, both
 * answer 503 `invites_unavailable` and write nothing. Every refusal about the
 * vendor comes before `invite_day_limit`, and `invite_limit` does too.
 *
 * The list-in-directory and invite handlers send the claim link by email only,
 * via `sendClaimInviteEmail` (error channel is `never`), to the address in the
 * request body. The response never carries the link. Nothing checks that the
 * address belongs to the vendor: a claim proves control of that inbox and no
 * more. list-in-directory returns `{ directoryVendorId, invited }`, where `invited`
 * says whether the email was handed to the transport.
 */
export const createVendorWriteRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  deps: VendorWriteDeps,
) => {
  const { directoryService, emailLayer, limiter, inviteLimiter, inviteTags, signals } = deps;
  const tagsFor = (osnProfileId: string, email: string) =>
    inviteTags === null
      ? Effect.fail(new InvitesUnavailable())
      : Effect.promise(() => inviteTags(osnProfileId, email));

  return new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(limiter))
        .post("/vendors", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(CreateVendorBody)(raw);
              const vendor = yield* vendorsService.create({
                weddingId,
                name: body.name,
                category: body.category,
                status: body.status,
                contactName: body.contactName ?? null,
                email: body.email ?? null,
                phone: body.phone ?? null,
                notes: body.notes ?? null,
                quotedMinor: body.quotedMinor ?? null,
              });
              return { vendor };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post("/vendors/reorder", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(ReorderVendorsBody)(raw);
              yield* vendorsService.reorder(weddingId, body.status, body.orderedIds);
              return { ok: true as const };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .patch("/vendors/:vendorId", manualParse, async ({ weddingId, params, request, set }) => {
          if (!weddingId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(UpdateVendorBody)(raw);
              const vendor = yield* vendorsService.update(weddingId, params.vendorId, {
                name: body.name,
                category: body.category,
                status: body.status,
                contactName: body.contactName,
                email: body.email,
                phone: body.phone,
                notes: body.notes,
                quotedMinor: body.quotedMinor,
              });
              return { vendor };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .delete("/vendors/:vendorId", async ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            vendorsService.remove(weddingId, params.vendorId).pipe(
              Effect.map(() => ({ ok: true as const })),
              Effect.provideService(DbService, db),
              Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post(
          "/vendors/:vendorId/book",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const { quotedMinor } = yield* Schema.decodeUnknownEffect(BookVendorBody)(raw);
                const booking = yield* bookingService.book({
                  weddingId,
                  vendorId: params.vendorId,
                  quotedMinor,
                });
                if (booking.task) yield* signals.tasksChanged(weddingId, request);
                return booking;
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
                Effect.catchTag("BookingChanged", () => bookingChanged(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .post(
          "/vendors/:vendorId/unbook",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const receipt = yield* Schema.decodeUnknownEffect(UnbookVendorBody)(raw);
                const undone = yield* bookingService.unbook({
                  weddingId,
                  vendorId: params.vendorId,
                  receipt,
                });
                if (undone.task) yield* signals.tasksChanged(weddingId, request);
                return undone;
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
                Effect.catchTag("BookingChanged", () => bookingChanged(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .post(
          "/vendors/:vendorId/budget-lines",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(AddVendorLineBody)(raw);
                const line = yield* budgetService.addVendorLine({
                  weddingId,
                  vendorId: params.vendorId,
                  name: body.name,
                });
                set.status = line.created ? 201 : 200;
                return line;
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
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
        .use(rateLimitMiddlewareByUser(inviteLimiter))
        .post(
          "/vendors/:vendorId/list-in-directory",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(SeedListingBody)(raw);
                const tags = yield* tagsFor(osnProfileId, body.email);
                const result = yield* directoryService.seedFromCrm(
                  weddingId,
                  params.vendorId,
                  {
                    name: body.name,
                    email: body.email,
                    description: body.description ?? null,
                    phone: body.phone ?? null,
                    website: body.website ?? null,
                    instagram: body.instagram ?? null,
                    locationText: body.locationText ?? null,
                    priceBand: null,
                    priceMinMinor: null,
                    priceMaxMinor: null,
                    categories: [...body.categories],
                  },
                  tags,
                );
                const invited = yield* sendClaimInviteEmail({
                  to: body.email,
                  claimUrl: result.claimUrl,
                  vendorName: body.name,
                }).pipe(Effect.provide(emailLayer));
                return { directoryVendorId: result.directoryVendorId, invited };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
                Effect.catchTag("VendorAlreadyHasListing", () => vendorHasListing(set)),
                Effect.catchTag("InvitesUnavailable", () => invitesUnavailable(set)),
                Effect.catchTag("VendorInviteDayLimitReached", ({ addressChanged }) =>
                  inviteLimit(set, "invite_day_limit", addressChanged),
                ),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .post(
          "/vendors/:vendorId/invite",
          manualParse,
          async ({ weddingId, osnProfileId, params, request, set }) => {
            if (!weddingId || !osnProfileId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const { email } = yield* Schema.decodeUnknownEffect(InviteAgainBody)(raw);
                const tags = yield* tagsFor(osnProfileId, email);
                const { claimUrl, vendorName } = yield* directoryService.inviteAgain(
                  weddingId,
                  params.vendorId,
                  email,
                  tags,
                );
                const invited = yield* sendClaimInviteEmail({
                  to: email,
                  claimUrl,
                  vendorName,
                }).pipe(Effect.provide(emailLayer));
                return { invited };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
                Effect.catchTag("VendorNotListed", () => vendorNotListed(set)),
                Effect.catchTag("VendorNotInvitable", () => vendorNotInvitable(set)),
                Effect.catchTag("VendorInviteLimitReached", ({ addressChanged }) =>
                  inviteLimit(set, "invite_limit", addressChanged),
                ),
                Effect.catchTag("InvitesUnavailable", () => invitesUnavailable(set)),
                Effect.catchTag("VendorInviteDayLimitReached", ({ addressChanged }) =>
                  inviteLimit(set, "invite_day_limit", addressChanged),
                ),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        ),
    );
};
