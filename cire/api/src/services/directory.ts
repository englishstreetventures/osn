import { directoryVendorCategories, directoryVendors, vendorClaims, vendors } from "@cire/db";
import { epochSecondsToInstant } from "@cire/db/instant";
import { likeContains } from "@shared/db-utils/search";
import { Temporal } from "@shared/temporal";
import { and, asc, count, eq, exists, gte, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { bound, commitBatch, commitBatchResults, DbService, dbQuery } from "../db";
import { metricVendorClaimReview } from "../metrics";
import { eventAvailability, type EventAvailabilityDto } from "./couple-availability";
import { VendorNotInWedding } from "./vendors";

/** No directory listing for this org / id. 404-class. */
export class ListingNotFound extends Data.TaggedError("ListingNotFound") {}

/** Claim token is unknown, expired, or already consumed. 4xx-class. */
export class ClaimInvalid extends Data.TaggedError("ClaimInvalid") {}

/**
 * The org a claim would bind to already owns a listing; an org owns at most
 * one (`directory_vendors.owner_org_id` is unique). 409-class.
 */
export class OrgAlreadyHasListing extends Data.TaggedError("OrgAlreadyHasListing") {}

/**
 * The vendor is linked to a directory listing, so it takes no second one,
 * whether the link was there first or a request at the same moment made it.
 * 409-class.
 */
export class VendorAlreadyHasListing extends Data.TaggedError("VendorAlreadyHasListing") {}

/**
 * The org's listing is a redeemed claim still waiting for an operator; the
 * vendor cannot edit or publish it until then. 409-class.
 */
export class ListingAwaitingConfirmation extends Data.TaggedError("ListingAwaitingConfirmation") {}

const CLAIM_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Union projection of the `directory_vendors` columns needed across the
 * enquiry-creation path (route claim-mint gate + service open() + claim
 * minting) — read once at the route and passed down.
 */
export interface DirectoryVendorRow {
  id: string;
  ownerOrgId: string | null;
  /** Org of a redeemed claim waiting for an operator; null when none is. */
  reviewOrgId: string | null;
  email: string | null;
  name: string;
  phone: string | null;
  claimedByProfileId: string | null;
  leadForwardEmail: string | null;
  /** `live` when the directory shows it; a new enquiry goes to no other. */
  listed: string;
}

/** A listing as the enquiry composer's read uses it, live or not. */
export interface ListingReach {
  id: string;
  ownerOrgId: string | null;
  claimedByProfileId: string | null;
  email: string | null;
  listed: string;
}

export interface ListingDto {
  id: string;
  ownerOrgId: string | null;
  name: string;
  description: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  listed: string;
  /**
   * True while the listing is a redeemed claim waiting for an operator. It is
   * then not live, and no enquiry chat reaches the claimant.
   */
  awaitingConfirmation: boolean;
  categories: string[];
  createdAt: number;
  updatedAt: number;
}

interface LiveListingInWeddingDto extends ListingDto {
  inWedding: boolean;
}

interface UpsertListingBody {
  name: string;
  description: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  categories: string[];
}

interface SeedFromCrmBody extends UpsertListingBody {
  email: string;
}

interface DirectoryServiceConfig {
  vendorPortalOrigin?: string;
}

export interface BrowseListingDto {
  id: string;
  name: string;
  description: string | null;
  categories: string[];
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  website: string | null;
  instagram: string | null;
  email: string | null;
  phone: string | null;
  inWedding: boolean;
  /** The couple's coming events on days this vendor has marked; none when it has marked none of them. */
  availability: EventAvailabilityDto[];
}

interface BrowseFilter {
  category?: string | null;
  q?: string | null;
  location?: string | null;
  limit: number;
  offset: number;
}

interface DvRow {
  id: string;
  ownerOrgId: string | null;
  name: string;
  description: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  listed: string;
  reviewOrgId?: string | null;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

interface VendorRow {
  id: string;
  weddingId: string;
  directoryVendorId: string | null;
  name: string;
  category: string;
  status: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  sortOrder: number;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

function hashToken(raw: string): Effect.Effect<string> {
  return Effect.promise(async () => {
    const data = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  });
}

function claimRefusal(
  tokenHash: string,
  orgId: string,
  now: Temporal.Instant,
): Effect.Effect<ClaimInvalid | OrgAlreadyHasListing, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [found] = yield* dbQuery(() =>
      db
        .select({
          consumedAt: vendorClaims.consumedAt,
          expiresAt: vendorClaims.expiresAt,
          listingId: directoryVendors.id,
          listingOwner: directoryVendors.ownerOrgId,
          listingReview: directoryVendors.reviewOrgId,
          orgHasListing:
            sql<number>`EXISTS (SELECT 1 FROM directory_vendors o WHERE o.owner_org_id = ${orgId} OR o.review_org_id = ${orgId})`.mapWith(
              Number,
            ),
        })
        .from(vendorClaims)
        .leftJoin(directoryVendors, eq(directoryVendors.id, vendorClaims.directoryVendorId))
        .where(eq(vendorClaims.tokenHash, tokenHash))
        .all(),
    );
    const claimable =
      found !== undefined &&
      found.consumedAt === null &&
      found.expiresAt.epochMilliseconds >= now.epochMilliseconds &&
      found.listingId !== null &&
      found.listingOwner === null &&
      found.listingReview === null;
    return claimable && found.orgHasListing ? new OrgAlreadyHasListing() : new ClaimInvalid();
  });
}

function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function toDto(row: DvRow, categories: string[]): ListingDto {
  return {
    id: row.id,
    ownerOrgId: row.ownerOrgId,
    name: row.name,
    description: row.description,
    email: row.email,
    phone: row.phone,
    website: row.website,
    instagram: row.instagram,
    locationText: row.locationText,
    priceBand: row.priceBand,
    priceMinMinor: row.priceMinMinor,
    priceMaxMinor: row.priceMaxMinor,
    listed: row.listed,
    awaitingConfirmation: row.reviewOrgId != null,
    categories,
    createdAt: row.createdAt.epochMilliseconds,
    updatedAt: row.updatedAt.epochMilliseconds,
  };
}

/** The listing an organisation owns, or whose claim it has redeemed and an operator has yet to confirm. */
export const ownedOrPending = (orgId: string) =>
  or(eq(directoryVendors.ownerOrgId, orgId), eq(directoryVendors.reviewOrgId, orgId));

function bindRefused(
  orgId: string,
  error: unknown,
): Effect.Effect<never, OrgAlreadyHasListing, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [owned] = yield* dbQuery(() =>
      db
        .select({ id: directoryVendors.id })
        .from(directoryVendors)
        .where(ownedOrPending(orgId))
        .limit(1)
        .all(),
    );
    if (owned) return yield* Effect.fail(new OrgAlreadyHasListing());
    return yield* Effect.die(error);
  });
}

function fetchCategories(dvId: string): Effect.Effect<string[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({ category: directoryVendorCategories.category })
        .from(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, dvId))
        .all(),
    );
    return (rows as { category: string }[]).map((r) => r.category);
  });
}

function replaceCategories(
  dvId: string,
  categories: string[],
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const statements: BatchItem<"sqlite">[] = [
      db
        .delete(directoryVendorCategories)
        .where(eq(directoryVendorCategories.directoryVendorId, dvId)),
    ];
    if (categories.length > 0) {
      statements.push(
        db
          .insert(directoryVendorCategories)
          .values(categories.map((c) => ({ directoryVendorId: dvId, category: c }))),
      );
    }
    yield* dbQuery(() => commitBatch(db, statements));
  });
}

function requireVendor(
  weddingId: string,
  vendorId: string,
): Effect.Effect<VendorRow, VendorNotInWedding, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select()
        .from(vendors)
        .where(and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId)))
        .all(),
    );
    if (!row) return yield* Effect.fail(new VendorNotInWedding());
    return row as VendorRow;
  });
}

export function createDirectoryService(config: DirectoryServiceConfig = {}) {
  const vendorPortalOrigin = config.vendorPortalOrigin ?? "https://vendor.cireweddings.com";

  const claimUrl = (token: string) => `${vendorPortalOrigin}/claim/?token=${token}`;

  return {
    getListingByOrg(orgId: string): Effect.Effect<ListingDto | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [row] = yield* dbQuery(() =>
          db.select().from(directoryVendors).where(ownedOrPending(orgId)).all(),
        );
        if (!row) return null;
        const dvRow = row as DvRow;
        const categories = yield* fetchCategories(dvRow.id);
        return toDto(dvRow, categories);
      }).pipe(Effect.withSpan("cire.directory.getListingByOrg"));
    },

    upsertListingForOrg(
      orgId: string,
      body: UpsertListingBody,
    ): Effect.Effect<ListingDto, ListingAwaitingConfirmation, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [found] = yield* dbQuery(() =>
          db.select().from(directoryVendors).where(ownedOrPending(orgId)).all(),
        );
        if (found && found.ownerOrgId !== orgId) {
          return yield* Effect.fail(new ListingAwaitingConfirmation());
        }
        const existing = found;

        let dvId: string;
        let dvRow: DvRow;

        if (!existing) {
          dvId = `dv_${crypto.randomUUID()}`;
          const now = Temporal.Now.instant();
          dvRow = {
            id: dvId,
            ownerOrgId: orgId,
            name: body.name,
            description: body.description,
            email: body.email,
            phone: body.phone,
            website: body.website,
            instagram: body.instagram,
            locationText: body.locationText,
            priceBand: body.priceBand,
            priceMinMinor: body.priceMinMinor,
            priceMaxMinor: body.priceMaxMinor,
            listed: "live",
            createdAt: now,
            updatedAt: now,
          };
          yield* dbQuery(() => db.insert(directoryVendors).values(dvRow).run());
        } else {
          dvId = (existing as DvRow).id;
          const now = Temporal.Now.instant();
          const [updated] = yield* dbQuery(() =>
            db
              .update(directoryVendors)
              .set({
                name: body.name,
                description: body.description,
                email: body.email,
                phone: body.phone,
                website: body.website,
                instagram: body.instagram,
                locationText: body.locationText,
                priceBand: body.priceBand,
                priceMinMinor: body.priceMinMinor,
                priceMaxMinor: body.priceMaxMinor,
                listed: "live",
                updatedAt: now,
              })
              .where(and(eq(directoryVendors.id, dvId), eq(directoryVendors.ownerOrgId, orgId)))
              .returning()
              .all(),
          );
          if (!updated) {
            return yield* Effect.die(new Error("listing changed owner during save"));
          }
          dvRow = updated;
        }

        yield* replaceCategories(dvId, body.categories);
        return toDto(dvRow, body.categories.toSorted());
      }).pipe(Effect.withSpan("cire.directory.upsertListingForOrg"));
    },

    seedFromCrm(
      weddingId: string,
      vendorId: string,
      body: SeedFromCrmBody,
    ): Effect.Effect<
      { claimToken: string; claimUrl: string; directoryVendorId: string },
      VendorNotInWedding | VendorAlreadyHasListing,
      DbService
    > {
      return Effect.gen(function* () {
        const db = yield* DbService;

        const vendor = yield* requireVendor(weddingId, vendorId);
        if (vendor.directoryVendorId !== null) {
          return yield* Effect.fail(new VendorAlreadyHasListing());
        }

        const dvId = `dv_${crypto.randomUUID()}`;
        const token = generateToken();
        const tokenHash = yield* hashToken(token);
        const now = Temporal.Now.instant();
        const expiresAt = now.add({ milliseconds: CLAIM_TTL_MS });
        const categories = JSON.stringify([...new Set(body.categories)]);
        const inWedding = and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId));
        const linkedHere = and(inWedding, eq(vendors.directoryVendorId, dvId));

        const [linked, , , , present] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(vendors)
              .set({ directoryVendorId: dvId, updatedAt: now })
              .where(and(inWedding, isNull(vendors.directoryVendorId)))
              .returning({ id: vendors.id }),
            db.insert(directoryVendors).select(
              db
                .select({
                  id: bound(dvId, directoryVendors.id),
                  ownerOrgId: bound(null, directoryVendors.ownerOrgId),
                  name: bound(body.name, directoryVendors.name),
                  description: bound(body.description, directoryVendors.description),
                  email: bound(body.email, directoryVendors.email),
                  phone: bound(body.phone, directoryVendors.phone),
                  website: bound(body.website, directoryVendors.website),
                  instagram: bound(body.instagram, directoryVendors.instagram),
                  locationText: bound(body.locationText, directoryVendors.locationText),
                  priceBand: bound(body.priceBand, directoryVendors.priceBand),
                  priceMinMinor: bound(body.priceMinMinor, directoryVendors.priceMinMinor),
                  priceMaxMinor: bound(body.priceMaxMinor, directoryVendors.priceMaxMinor),
                  listed: bound("draft", directoryVendors.listed),
                  createdAt: bound(now, directoryVendors.createdAt),
                  updatedAt: bound(now, directoryVendors.updatedAt),
                })
                .from(vendors)
                .where(linkedHere),
            ),
            db.insert(directoryVendorCategories).select(
              db
                .select({
                  directoryVendorId: bound(dvId, directoryVendorCategories.directoryVendorId),
                  category: sql`value`.as("category"),
                })
                .from(vendors)
                .innerJoin(sql`json_each(${categories})`, sql`1`)
                .where(linkedHere),
            ),
            db.insert(vendorClaims).select(
              db
                .select({
                  id: bound(`clm_${crypto.randomUUID()}`, vendorClaims.id),
                  directoryVendorId: bound(dvId, vendorClaims.directoryVendorId),
                  tokenHash: bound(tokenHash, vendorClaims.tokenHash),
                  email: bound(body.email, vendorClaims.email),
                  createdAt: bound(now, vendorClaims.createdAt),
                  expiresAt: bound(expiresAt, vendorClaims.expiresAt),
                })
                .from(vendors)
                .where(linkedHere),
            ),
            db.select({ id: vendors.id }).from(vendors).where(inWedding),
          ]),
        )) as [{ id: string }[], unknown, unknown, unknown, { id: string }[]];
        if (linked.length === 0) {
          return yield* Effect.fail(
            present.length === 0 ? new VendorNotInWedding() : new VendorAlreadyHasListing(),
          );
        }

        return {
          claimToken: token,
          claimUrl: claimUrl(token),
          directoryVendorId: dvId,
        };
      }).pipe(Effect.withSpan("cire.directory.seedFromCrm"));
    },

    issueClaimForListing(
      dv: Omit<DirectoryVendorRow, "listed"> | null,
    ): Effect.Effect<{ claimToken: string; claimUrl: string } | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;

        if (!dv || dv.ownerOrgId !== null || dv.reviewOrgId !== null) return null;

        const now = Temporal.Now.instant();
        const token = generateToken();
        const tokenHash = yield* hashToken(token);
        const claimId = `clm_${crypto.randomUUID()}`;
        const expiresAt = Temporal.Now.instant().add({ milliseconds: CLAIM_TTL_MS });

        yield* dbQuery(() =>
          db
            .insert(vendorClaims)
            .values({
              id: claimId,
              directoryVendorId: dv.id,
              tokenHash,
              email: dv.email ?? "",
              createdAt: now,
              expiresAt,
              consumedAt: null,
            })
            .run(),
        );

        return { claimToken: token, claimUrl: claimUrl(token) };
      }).pipe(Effect.withSpan("cire.directory.issueClaimForListing"));
    },

    getClaimPreview(
      token: string,
    ): Effect.Effect<{ directoryVendorId: string; name: string } | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const tokenHash = yield* hashToken(token);

        const [claim] = yield* dbQuery(() =>
          db.select().from(vendorClaims).where(eq(vendorClaims.tokenHash, tokenHash)).all(),
        );
        if (!claim) return null;

        const claimRow = claim as {
          id: string;
          directoryVendorId: string;
          tokenHash: string;
          email: string;
          createdAt: Temporal.Instant;
          expiresAt: Temporal.Instant;
          consumedAt: Temporal.Instant | null;
        };

        if (claimRow.consumedAt !== null) return null;
        if (claimRow.expiresAt.epochMilliseconds < Temporal.Now.instant().epochMilliseconds)
          return null;

        const [dv] = yield* dbQuery(() =>
          db
            .select({
              id: directoryVendors.id,
              name: directoryVendors.name,
              ownerOrgId: directoryVendors.ownerOrgId,
              reviewOrgId: directoryVendors.reviewOrgId,
            })
            .from(directoryVendors)
            .where(eq(directoryVendors.id, claimRow.directoryVendorId))
            .all(),
        );
        if (!dv) return null;
        if (dv.ownerOrgId !== null || dv.reviewOrgId !== null) return null;
        const dvRow = dv;

        return {
          directoryVendorId: claimRow.directoryVendorId,
          name: dvRow.name,
        };
      }).pipe(Effect.withSpan("cire.directory.getClaimPreview"));
    },

    consumeClaim(
      token: string,
      orgId: string,
      claimingProfileId: string,
    ): Effect.Effect<ListingDto, ClaimInvalid | OrgAlreadyHasListing, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const tokenHash = yield* hashToken(token);

        const now = Temporal.Now.instant();
        const liveUntilAtLeast = epochSecondsToInstant(Math.ceil(now.epochMilliseconds / 1000));

        const [burned] = yield* dbQuery(() =>
          db
            .update(vendorClaims)
            .set({ consumedAt: now })
            .where(
              and(
                eq(vendorClaims.tokenHash, tokenHash),
                isNull(vendorClaims.consumedAt),
                gte(vendorClaims.expiresAt, liveUntilAtLeast),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(directoryVendors)
                    .where(
                      and(
                        eq(directoryVendors.id, vendorClaims.directoryVendorId),
                        isNull(directoryVendors.ownerOrgId),
                        isNull(directoryVendors.reviewOrgId),
                      ),
                    ),
                ),
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(directoryVendors)
                    .where(
                      or(
                        eq(directoryVendors.ownerOrgId, orgId),
                        eq(directoryVendors.reviewOrgId, orgId),
                      ),
                    ),
                ),
              ),
            )
            .returning({ directoryVendorId: vendorClaims.directoryVendorId })
            .all(),
        );
        if (!burned) return yield* Effect.fail(yield* claimRefusal(tokenHash, orgId, now));
        const { directoryVendorId } = burned;

        // WARNING: never start the bind before the burn commits: a crash between them must leave the token spent, not bound and reusable.
        const [bindResults, categories] = yield* Effect.all(
          [
            Effect.tryPromise(() =>
              commitBatchResults(db, [
                db
                  .update(directoryVendors)
                  .set({
                    reviewOrgId: orgId,
                    reviewProfileId: claimingProfileId,
                    reviewRequestedAt: now,
                    updatedAt: now,
                  })
                  .where(
                    and(
                      eq(directoryVendors.id, directoryVendorId),
                      isNull(directoryVendors.ownerOrgId),
                      isNull(directoryVendors.reviewOrgId),
                    ),
                  )
                  .returning(),
                db
                  .update(vendorClaims)
                  .set({ consumedAt: now })
                  .where(
                    and(
                      eq(vendorClaims.directoryVendorId, directoryVendorId),
                      isNull(vendorClaims.consumedAt),
                    ),
                  ),
              ]),
            ).pipe(Effect.catch((error) => bindRefused(orgId, error))),
            fetchCategories(directoryVendorId),
          ],
          { concurrency: "unbounded" },
        );
        const [held] = bindResults[0] as DvRow[];
        if (!held) return yield* Effect.fail(new ClaimInvalid());
        yield* Effect.sync(() => metricVendorClaimReview("requested"));
        yield* Effect.logWarning("vendor claim awaiting operator review").pipe(
          Effect.annotateLogs({ directoryVendorId: held.id }),
        );
        return toDto(held, categories);
      }).pipe(Effect.withSpan("cire.directory.consumeClaim"));
    },

    browse(
      weddingId: string,
      filter: BrowseFilter,
    ): Effect.Effect<{ listings: BrowseListingDto[]; total: number }, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;

        const conds = [eq(directoryVendors.listed, "live")];
        if (filter.q && filter.q.trim() !== "") {
          const t = likeContains(filter.q.trim());
          conds.push(
            sql`(lower(${directoryVendors.name}) LIKE lower(${t}) ESCAPE '\\' OR lower(coalesce(${directoryVendors.description}, '')) LIKE lower(${t}) ESCAPE '\\')`,
          );
        }
        if (filter.location && filter.location.trim() !== "") {
          const t = likeContains(filter.location.trim());
          conds.push(
            sql`lower(coalesce(${directoryVendors.locationText}, '')) LIKE lower(${t}) ESCAPE '\\'`,
          );
        }
        if (filter.category) {
          conds.push(
            sql`EXISTS (SELECT 1 FROM ${directoryVendorCategories} dvc WHERE dvc.directory_vendor_id = "directory_vendors"."id" AND dvc.category = ${filter.category})`,
          );
        }
        const whereExpr = and(...conds);

        const [countResult, rows] = yield* Effect.all(
          [
            dbQuery(() => db.select({ n: count() }).from(directoryVendors).where(whereExpr).all()),
            dbQuery(() =>
              db
                .select({
                  id: directoryVendors.id,
                  name: directoryVendors.name,
                  description: directoryVendors.description,
                  locationText: directoryVendors.locationText,
                  priceBand: directoryVendors.priceBand,
                  priceMinMinor: directoryVendors.priceMinMinor,
                  priceMaxMinor: directoryVendors.priceMaxMinor,
                  website: directoryVendors.website,
                  instagram: directoryVendors.instagram,
                  email: directoryVendors.email,
                  phone: directoryVendors.phone,
                  inWedding:
                    sql<number>`EXISTS (SELECT 1 FROM ${vendors} v WHERE v.wedding_id = ${weddingId} AND v.directory_vendor_id = "directory_vendors"."id")`.mapWith(
                      Number,
                    ),
                })
                .from(directoryVendors)
                .where(whereExpr)
                .orderBy(asc(directoryVendors.name), asc(directoryVendors.id))
                .limit(filter.limit)
                .offset(filter.offset)
                .all(),
            ),
          ],
          { concurrency: 2 },
        );
        const [countRow] = countResult;
        const total = (countRow as { n: number } | undefined)?.n ?? 0;

        const pageRows = rows as {
          id: string;
          name: string;
          description: string | null;
          locationText: string | null;
          priceBand: string | null;
          priceMinMinor: number | null;
          priceMaxMinor: number | null;
          website: string | null;
          instagram: string | null;
          email: string | null;
          phone: string | null;
          inWedding: number;
        }[];

        const ids = pageRows.map((r) => r.id);
        const [catRows, availabilityById] =
          ids.length === 0
            ? [[], new Map<string, EventAvailabilityDto[]>()]
            : yield* Effect.all(
                [
                  dbQuery(() =>
                    db
                      .select({
                        dv: directoryVendorCategories.directoryVendorId,
                        category: directoryVendorCategories.category,
                      })
                      .from(directoryVendorCategories)
                      // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: one page, its limit clamped to 50 in routes/vendor-directory.ts
                      .where(inArray(directoryVendorCategories.directoryVendorId, ids))
                      .all(),
                  ),
                  eventAvailability(weddingId, ids).pipe(
                    Effect.catchDefect(() =>
                      Effect.logWarning("cire.directory.browse availability failed").pipe(
                        Effect.annotateLogs({ weddingId }),
                        Effect.as(new Map<string, EventAvailabilityDto[]>()),
                      ),
                    ),
                  ),
                ],
                { concurrency: 2 },
              );
        const catsById = new Map<string, string[]>();
        for (const r of catRows) {
          const arr = catsById.get(r.dv) ?? [];
          arr.push(r.category);
          catsById.set(r.dv, arr);
        }

        const listings: BrowseListingDto[] = pageRows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          categories: catsById.get(r.id) ?? [],
          locationText: r.locationText,
          priceBand: r.priceBand,
          priceMinMinor: r.priceMinMinor,
          priceMaxMinor: r.priceMaxMinor,
          website: r.website,
          instagram: r.instagram,
          email: r.email,
          phone: r.phone,
          inWedding: Boolean(r.inWedding),
          availability: availabilityById.get(r.id) ?? [],
        }));

        return { listings, total };
      }).pipe(
        Effect.withSpan("cire.directory.browse"),
        Effect.catchDefect(() =>
          Effect.gen(function* () {
            yield* Effect.logWarning("cire.directory.browse failed").pipe(
              Effect.annotateLogs({ weddingId }),
            );
            return { listings: [] as BrowseListingDto[], total: 0 };
          }),
        ),
      );
    },

    getLiveListingById(
      id: string,
      weddingId: string,
    ): Effect.Effect<LiveListingInWeddingDto | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const rows = yield* dbQuery(() =>
          db
            .select({
              listing: directoryVendors,
              category: directoryVendorCategories.category,
              inWedding:
                sql<number>`EXISTS (SELECT 1 FROM ${vendors} v WHERE v.wedding_id = ${weddingId} AND v.directory_vendor_id = "directory_vendors"."id")`.mapWith(
                  Number,
                ),
            })
            .from(directoryVendors)
            .leftJoin(
              directoryVendorCategories,
              eq(directoryVendorCategories.directoryVendorId, directoryVendors.id),
            )
            .where(and(eq(directoryVendors.id, id), eq(directoryVendors.listed, "live")))
            .all(),
        );
        const [first] = rows;
        if (!first) return null;
        const categories = rows.flatMap((r) => (r.category === null ? [] : [r.category]));
        return { ...toDto(first.listing, categories), inWedding: Boolean(first.inWedding) };
      }).pipe(Effect.withSpan("cire.directory.getLiveListingById"));
    },

    getListingReach(id: string): Effect.Effect<ListingReach | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [row] = yield* dbQuery(() =>
          db
            .select({
              id: directoryVendors.id,
              ownerOrgId: directoryVendors.ownerOrgId,
              claimedByProfileId: directoryVendors.claimedByProfileId,
              email: directoryVendors.email,
              listed: directoryVendors.listed,
            })
            .from(directoryVendors)
            .where(eq(directoryVendors.id, id))
            .all(),
        );
        return row ?? null;
      }).pipe(Effect.withSpan("cire.directory.getListingReach"));
    },
  };
}

/**
 * Default singleton using prod config. Import `createDirectoryService` in tests
 * to inject a stub `vendorPortalOrigin`.
 */
export const directoryService = createDirectoryService();
