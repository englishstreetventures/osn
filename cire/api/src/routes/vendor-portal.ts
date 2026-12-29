import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
  withDeletionRecord,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { afterWrite, instrumentDeletionRecords, runToTheEnd } from "../lib/deletion-records";
import { metricVendorListingDeleted, type VendorListingDeletedResult } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { ConsumeClaimBody, SetAvailabilityBody, UpsertListingBody } from "../schemas/vendors";
import type { createDirectoryService } from "../services/directory";
import type { AssetsBucket } from "../services/invite-assets";
import type { OsnOrgMembershipResolver, OsnProfileOrgsResolver } from "../services/osn-bridge";
import { reapR2Objects } from "../services/r2-cleanup";
import { saveVendorCalendar, vendorCalendar } from "../services/vendor-availability";

const manualParse = { parse: () => ({}) };

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const claimInvalid = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 410;
    return { error: "claim_invalid" };
  });

const orgHasListing = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "org_has_listing" };
  });

const awaitingConfirmation = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "listing_awaiting_confirmation" };
  });

const listingNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "listing_not_found" };
  });

const listingGone = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "listing_gone" };
  });

const listingExists = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "listing_exists" };
  });

const notDeleted = (set: { status?: number | string }, status: 500 | 503, error: string) =>
  Effect.sync(() => {
    set.status = status;
    return { error };
  });

const countDelete =
  (result: VendorListingDeletedResult) =>
  <A, E, R>(answer: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.sync(() => metricVendorListingDeleted(result)).pipe(Effect.andThen(answer));

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

const availabilityFailed = (set: { status?: number | string }, action: "read" | "save") =>
  Effect.logError("vendor availability failed", { action }).pipe(Effect.andThen(internal(set)));

const MAX_AVAILABILITY_BYTES = 16 * 1024;
const MAX_BODY_BYTES = 64 * 1024;

function tooLarge(set: { status?: number | string }) {
  set.status = 413;
  return PAYLOAD_TOO_LARGE;
}

function unauthorisedSync(set: { status?: number | string }) {
  set.status = 401;
  return { error: "unauthorised" };
}

function notMember(set: { status?: number | string }) {
  set.status = 403;
  return { error: "not_org_member" };
}

function forbidden(set: { status?: number | string }) {
  set.status = 403;
  return { error: "forbidden" };
}

type OrgRole = "admin" | "member";

/** What {@link orgGate} found: the caller's role, or the refusal to answer with. */
type OrgGate =
  | { readonly role: OrgRole; readonly refused?: undefined }
  | { readonly refused: { readonly error: string } };

/**
 * The organisation part of a vendor route's gate. Sets the status and answers
 * the refusal for a caller with no session (401 `unauthorised`), one outside
 * the organisation (403 `not_org_member`), and a member who is not an admin
 * where the route needs one (403 `forbidden`). It asks osn-api over ARC, so a
 * per-person limiter goes before it.
 */
export async function orgGate(
  orgMembership: OsnOrgMembershipResolver,
  orgId: string,
  profileId: string | undefined,
  needs: OrgRole,
  set: { status?: number | string },
): Promise<OrgGate> {
  if (!profileId) return { refused: unauthorisedSync(set) };
  const role = await orgMembership(orgId, profileId);
  if (!role) return { refused: notMember(set) };
  if (needs === "admin" && role !== "admin") return { refused: forbidden(set) };
  return { role };
}

export interface VendorPortalDeps {
  directoryService: ReturnType<typeof createDirectoryService>;
  orgMembership: OsnOrgMembershipResolver;
  /**
   * The caller's OSN organisations, resolved over ARC. The portal cannot read
   * osn-api itself — it holds a cire session cookie, not an OSN token — so
   * `GET /orgs` proxies this.
   */
  profileOrgs: OsnProfileOrgsResolver;
  /** Where a listing's deletion is recorded. Without it no listing can be deleted. */
  deletionRecords?: DeletionRecordStore | undefined;
  /** `cire-assets` R2 binding, which holds a listing's photos. */
  assets?: AssetsBucket | undefined;
}

/**
 * Vendor-facing portal routes (Vendors Slice 1, platform Phase 2):
 *
 *   GET  /api/vendor/claims/:token              — preview (no auth required)
 *   POST /api/vendor/claims/:token/consume      — consume claim; held for an operator (osnAuth + org admin gate)
 *   GET  /api/vendor/orgs                       — the caller's OSN orgs (osnAuth)
 *   GET  /api/vendor/orgs/:orgId/listing        — read listing, with `canEdit` for an admin (osnAuth + org member gate)
 *   PUT  /api/vendor/orgs/:orgId/listing        — upsert listing; 409 while a claim is held, or when the listing its `listingId` says is not the one there (osnAuth + org admin gate)
 *   DELETE /api/vendor/orgs/:orgId/listing/:listingId — delete the listing for good, once its record is written; its enquiries close (osnAuth + org admin gate)
 *   GET  /api/vendor/orgs/:orgId/availability   — the listing's calendar, null with no listing (osnAuth + org member gate)
 *   PATCH /api/vendor/orgs/:orgId/availability  — mark or clear days; any member may (osnAuth + org member gate)
 *
 * Mounted at /api/vendor (NOT under the wedding group — these are org-scoped,
 * not wedding-scoped). The claim preview is deliberately unauthenticated so the
 * vendor claim page can render the listing name before the vendor signs in.
 *
 * Someone outside the organisation is answered 403 `not_org_member`, and a
 * member who is not an admin 403 `forbidden` where an admin is needed: a claim
 * refused this way leaves its token unspent.
 * When osn-api cannot be reached or does not answer in time, membership cannot
 * be read, so the caller is refused 403 `not_org_member` and nothing is written.
 *
 * The org gate for consume and org/* routes is applied inline in each
 * handler (rather than as a group middleware plugin) because:
 *  - For /consume: orgId comes from the request body, not a URL param, so it
 *    cannot be derived at group level.
 *  - For /orgs/:orgId/*: inline is consistent and avoids multiple osnAuth
 *    plugin instances on the same Elysia instance.
 */
export function createVendorPortalRoutes(
  db: Db,
  deps: VendorPortalDeps,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) {
  const { directoryService, orgMembership, profileOrgs, assets } = deps;
  const deletionRecords = deps.deletionRecords ?? missingDeletionRecordStore();

  return new Elysia({ prefix: "/api/vendor" })
    .use(rateLimitMiddleware(limiter))
    .get("/claims/:token", async ({ params, set }) => {
      return runCire(
        directoryService.getClaimPreview(params.token).pipe(
          Effect.provideService(DbService, db),
          Effect.map((preview) => {
            if (!preview) {
              set.status = 404;
              return { error: "claim_not_found" };
            }
            return { listing: preview };
          }),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    })
    .use(osnAuth(osnAuthOptions))
    .post(
      "/claims/:token/consume",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        if (!profileId) return unauthorisedSync(set);

        const raw = await readBoundedJson(request, MAX_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(ConsumeClaimBody)(raw.value);
            const { orgId } = body;

            const gate = yield* Effect.promise(() =>
              orgGate(orgMembership, orgId, profileId, "admin", set),
            );
            if (gate.refused) return gate.refused;

            const listing = yield* directoryService.consumeClaim(params.token, orgId, profileId);
            return { listing };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTag("ClaimInvalid", () => claimInvalid(set)),
            Effect.catchTag("OrgAlreadyHasListing", () => orgHasListing(set)),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    )
    .get("/orgs", async ({ set, osnProfileId: profileId }) => {
      if (!profileId) return unauthorisedSync(set);

      const organisations = await profileOrgs(profileId);
      return { organisations };
    })
    .get("/orgs/:orgId/listing", async ({ params, set, osnProfileId: profileId }) => {
      const gate = await orgGate(orgMembership, params.orgId, profileId, "member", set);
      if (gate.refused) return gate.refused;

      return runCire(
        directoryService.getListingByOrg(params.orgId).pipe(
          Effect.provideService(DbService, db),
          Effect.map((listing) => ({ listing, canEdit: gate.role === "admin" })),
          Effect.catchDefect(() => internal(set)),
        ),
      );
    })
    .put(
      "/orgs/:orgId/listing",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, profileId, "admin", set);
        if (gate.refused) return gate.refused;

        const raw = await readBoundedJson(request, MAX_BODY_BYTES);
        if (raw === null) return tooLarge(set);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(UpsertListingBody)(raw.value);
            const listing = yield* directoryService.upsertListingForOrg(params.orgId, {
              name: body.name,
              description: body.description ?? null,
              email: body.email ?? null,
              phone: body.phone ?? null,
              website: body.website ?? null,
              instagram: body.instagram ?? null,
              locationText: body.locationText ?? null,
              priceBand: body.priceBand ?? null,
              priceMinMinor: body.priceMinMinor ?? null,
              priceMaxMinor: body.priceMaxMinor ?? null,
              categories: [...body.categories],
              packages: body.packages,
              listingId: body.listingId,
            });
            return { listing };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTag("ListingAwaitingConfirmation", () => awaitingConfirmation(set)),
            Effect.catchTag("ListingGone", () => listingGone(set)),
            Effect.catchTag("ListingExists", () => listingExists(set)),
            Effect.catchDefect(() => internal(set)),
          ),
        );
      },
    )
    .delete(
      "/orgs/:orgId/listing/:listingId",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, profileId, "admin", set);
        if (gate.refused) return gate.refused;

        return runToTheEnd(
          request,
          withDeletionRecord(instrumentDeletionRecords(deletionRecords), {
            build: ({
              at,
              listingId,
            }: {
              readonly at: number;
              readonly listingId: string;
            }): DeletionRecord => ({ v: 1, kind: "vendor_listing_deleted", at, listingId }),
            perform: (beforeWrite) =>
              directoryService.deleteListingForOrg(params.orgId, params.listingId, { beforeWrite }),
            accepted: () => true,
            refused: (error) =>
              error._tag === "ListingNotFound" || error._tag === "ListingAwaitingConfirmation",
          }).pipe(
            Effect.tap(({ imageKeys }) =>
              Effect.promise(() =>
                afterWrite(request, Effect.asVoid(reapR2Objects(assets, "assets", imageKeys))),
              ),
            ),
            Effect.andThen(countDelete("ok")(Effect.succeed({ deleted: true }))),
            Effect.provideService(DbService, db),
            Effect.catchTags({
              ListingNotFound: () => countDelete("refused")(listingNotFound(set)),
              ListingAwaitingConfirmation: () => countDelete("refused")(awaitingConfirmation(set)),
              DeletionRecordWriteError: () =>
                countDelete("error")(notDeleted(set, 503, "Could not delete listing, try again")),
              DeletionRecordRefused: () =>
                countDelete("error")(notDeleted(set, 500, "Could not delete listing")),
            }),
            Effect.catchDefect((defect) =>
              Effect.logError("vendor listing delete failed", { reason: String(defect) }).pipe(
                Effect.andThen(countDelete("error")(internal(set))),
              ),
            ),
          ),
        );
      },
    )
    .get("/orgs/:orgId/availability", async ({ params, set, osnProfileId: profileId }) => {
      const gate = await orgGate(orgMembership, params.orgId, profileId, "member", set);
      if (gate.refused) return gate.refused;

      return runCire(
        vendorCalendar(params.orgId).pipe(
          Effect.provideService(DbService, db),
          Effect.map((availability) => ({ availability })),
          Effect.catchDefect(() => availabilityFailed(set, "read")),
        ),
      );
    })
    .patch(
      "/orgs/:orgId/availability",
      manualParse,
      async ({ params, request, set, osnProfileId: profileId }) => {
        const gate = await orgGate(orgMembership, params.orgId, profileId, "member", set);
        if (gate.refused) return gate.refused;

        const raw = await readBoundedJson(request, MAX_AVAILABILITY_BYTES);
        if (raw === null) return tooLarge(set);

        return runCire(
          Effect.gen(function* () {
            const body = yield* Schema.decodeUnknownEffect(SetAvailabilityBody)(raw.value);
            const { changes } = body;
            return { availability: yield* saveVendorCalendar(params.orgId, changes) };
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("SchemaError", () => badRequest(set)),
            Effect.catchTag("DayPastCalendar", () => badRequest(set)),
            Effect.catchTag("ListingNotFound", () => listingNotFound(set)),
            Effect.catchTag("ListingAwaitingConfirmation", () => awaitingConfirmation(set)),
            Effect.catchDefect(() => availabilityFailed(set, "save")),
          ),
        );
      },
    );
}
