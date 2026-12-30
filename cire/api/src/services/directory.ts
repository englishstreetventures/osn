import {
  directoryVendorCategories,
  directoryVendorPackages,
  directoryVendorPhotos,
  directoryVendors,
  vendorClaims,
  vendorEnquiries,
  vendors,
} from "@cire/db";
import { epochSecondsToInstant } from "@cire/db/instant";
import { likeContains } from "@shared/db-utils/search";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery } from "../db";
import { metricVendorClaimReview } from "../metrics";
import { eventAvailability, type EventAvailabilityDto } from "./couple-availability";
import { type PackageDto, packagesColumn, toPackageDto } from "./listing-packages";
import { coversOf, type ListingPhotoDto, photosColumn } from "./listing-photos";
import { invitable, linkedListing } from "./vendor-invitable";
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

/** The vendor has no directory listing, so there is no invite to send again. 409-class. */
export class VendorNotListed extends Data.TaggedError("VendorNotListed") {}

/**
 * The vendor's listing takes no invite from this wedding: it is claimed, being
 * claimed, live, gone, or was in the directory before the wedding added it.
 * 409-class.
 */
export class VendorNotInvitable extends Data.TaggedError("VendorNotInvitable") {}

/**
 * The listing holds `MAX_INVITES_A_DAY` claim links made in the last 24 hours.
 * `addressChanged` says whether the listing took the address asked for, which
 * stops the links sent to the old one. 429-class.
 */
export class VendorInviteLimitReached extends Data.TaggedError("VendorInviteLimitReached")<{
  readonly addressChanged: boolean;
}> {}

/**
 * The org's listing is a redeemed claim still waiting for an operator; the
 * vendor cannot edit or publish it until then. 409-class.
 */
export class ListingAwaitingConfirmation extends Data.TaggedError("ListingAwaitingConfirmation") {}

/**
 * The listing that was named has been deleted: a save filled in for it, or a
 * reply to an enquiry sent to it. 409 `listing_gone`.
 */
export class ListingGone extends Data.TaggedError("ListingGone") {}

/** A save that takes the org to have no listing, when it has one. 409 `listing_exists`. */
export class ListingExists extends Data.TaggedError("ListingExists") {}

const DAY_MS = 24 * 60 * 60 * 1000;
const CLAIM_TTL_MS = 7 * DAY_MS;
const CLAIM_BINDING_MS = 60 * 1000;
const MAX_INVITES_A_DAY = 5;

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
  leadForwardEmail: string | null;
  /** `live` when the directory shows it; a new enquiry goes to no other. */
  listed: string;
}

/** The columns of {@link DirectoryVendorRow}. */
export const directoryVendorColumns = {
  id: directoryVendors.id,
  ownerOrgId: directoryVendors.ownerOrgId,
  reviewOrgId: directoryVendors.reviewOrgId,
  email: directoryVendors.email,
  name: directoryVendors.name,
  phone: directoryVendors.phone,
  leadForwardEmail: directoryVendors.leadForwardEmail,
  listed: directoryVendors.listed,
};

/** A listing as the enquiry composer's read uses it, live or not. */
export interface ListingReach {
  id: string;
  ownerOrgId: string | null;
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
  /** In their order; the first is the cover. */
  photos: ListingPhotoDto[];
  /** In their order. */
  packages: PackageDto[];
  createdAt: number;
  updatedAt: number;
}

type ListingSummary = Omit<ListingDto, "photos" | "packages">;

interface LiveListingInWeddingDto extends ListingSummary {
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
  packages?: readonly Omit<PackageDto, "id">[] | undefined;
  listingId?: string | null | undefined;
}

interface SeedFromCrmBody extends Omit<UpsertListingBody, "packages" | "listingId"> {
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
  inWedding: boolean;
  /** Whether the wedding has an enquiry with this listing. One added to the vendor list and never written to has none. */
  enquired: boolean;
  /** The couple's coming events on days this vendor has marked; none when it has marked none of them. */
  availability: EventAvailabilityDto[];
  /** The listing's first photo; null when it has none. */
  cover: ListingPhotoDto | null;
}

/**
 * One page of the directory. `total` counts every listing the filter matches.
 * It is on the first page alone; a later page answers null.
 */
export interface BrowsePage {
  listings: BrowseListingDto[];
  total: number | null;
}

/** What a couple sees when it opens a live listing. */
export interface ListingDetails {
  /** How to reach the vendor outside Cire. */
  contact: { email: string | null; phone: string | null };
  /** In their order; the first is the cover. */
  photos: ListingPhotoDto[];
  /** In their order. */
  packages: PackageDto[];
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

function hashToken(raw: string): Effect.Effect<string> {
  return Effect.promise(async () => {
    const data = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  });
}

function listingColumns(fields: Omit<UpsertListingBody, "categories" | "packages">) {
  return {
    name: bound(fields.name, directoryVendors.name),
    description: bound(fields.description, directoryVendors.description),
    email: bound(fields.email, directoryVendors.email),
    phone: bound(fields.phone, directoryVendors.phone),
    website: bound(fields.website, directoryVendors.website),
    instagram: bound(fields.instagram, directoryVendors.instagram),
    locationText: bound(fields.locationText, directoryVendors.locationText),
    priceBand: bound(fields.priceBand, directoryVendors.priceBand),
    priceMinMinor: bound(fields.priceMinMinor, directoryVendors.priceMinMinor),
    priceMaxMinor: bound(fields.priceMaxMinor, directoryVendors.priceMaxMinor),
  };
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

function toDto(row: DvRow, categories: string[]): ListingSummary {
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

/**
 * The two statements that delete a listing, for a caller's batch: every enquiry
 * to it closes, with no email owed and no hand-off held, then its row goes and
 * answers its id. Its photos, packages, categories, calendar and claims go with
 * the row. Both hold that the listing is there and, when it is given, `still`.
 * The images are the caller's.
 */
export const closeAndDeleteListing = (
  db: Db,
  listingId: string,
  now: Temporal.Instant,
  still?: SQL,
) => {
  const listing = and(eq(directoryVendors.id, listingId), still);
  return [
    db
      .update(vendorEnquiries)
      .set({ status: "closed", emailDueAt: null, handoffUntil: null, updatedAt: now })
      .where(
        and(
          eq(vendorEnquiries.directoryVendorId, listingId),
          exists(
            db
              .select({ one: sql`1` })
              .from(directoryVendors)
              .where(listing),
          ),
        ),
      ),
    db.delete(directoryVendors).where(listing).returning({ id: directoryVendors.id }),
  ] as const;
};

/** What a listing's delete is about to do: its record's time and id. */
export interface ListingDeletion {
  readonly at: number;
  readonly listingId: string;
}

/** A deleted listing, and the keys of its images, which the caller deletes. */
export interface DeletedListing {
  readonly listingId: string;
  readonly imageKeys: string[];
}

interface ListingDeleteOptions<E> {
  readonly beforeWrite?: (deletion: ListingDeletion) => Effect.Effect<void, E>;
}

function deleteWhile<E>(
  listingId: string,
  still: SQL,
  { beforeWrite }: ListingDeleteOptions<E>,
): Effect.Effect<DeletedListing, ListingNotFound | E, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    if (beforeWrite) yield* beforeWrite({ at: now.epochMilliseconds, listingId });
    const [images, , deleted] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .select({
            imageKey: directoryVendorPhotos.imageKey,
            cardImageKey: directoryVendorPhotos.cardImageKey,
          })
          .from(directoryVendorPhotos)
          .innerJoin(
            directoryVendors,
            eq(directoryVendors.id, directoryVendorPhotos.directoryVendorId),
          )
          .where(and(eq(directoryVendors.id, listingId), still)),
        ...closeAndDeleteListing(db, listingId, now, still),
      ]),
    )) as [{ imageKey: string; cardImageKey: string }[], unknown, { id: string }[]];
    if (deleted.length === 0) return yield* Effect.fail(new ListingNotFound());
    return {
      listingId,
      imageKeys: images.flatMap(({ imageKey, cardImageKey }) => [imageKey, cardImageKey]),
    };
  });
}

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

function saveRefused(
  orgId: string,
  listingId: string | null | undefined,
): Effect.Effect<never, ListingAwaitingConfirmation | ListingGone | ListingExists, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const listings = yield* dbQuery(() =>
      db
        .select({ id: directoryVendors.id, reviewOrgId: directoryVendors.reviewOrgId })
        .from(directoryVendors)
        .where(ownedOrPending(orgId))
        .all(),
    );
    const claimWaits = listings.some((one) => one.reviewOrgId === orgId);
    const own = listings.find((one) => one.reviewOrgId !== orgId)?.id;
    if (claimWaits || listingId === undefined || listingId === own) {
      return yield* Effect.fail(new ListingAwaitingConfirmation());
    }
    return yield* Effect.fail(listingId === null ? new ListingExists() : new ListingGone());
  });
}

const wellFormed = (text: string) => text.replace(/\p{Surrogate}/gu, "\ufffd");

function packagesJson(packages: NonNullable<UpsertListingBody["packages"]>): string {
  return JSON.stringify(
    packages.map((one) => ({
      id: `dvk_${crypto.randomUUID()}`,
      name: wellFormed(one.name),
      description: one.description === null ? null : wellFormed(one.description),
      price: one.price,
    })),
  );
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

export function createDirectoryService(config: DirectoryServiceConfig = {}) {
  const vendorPortalOrigin = config.vendorPortalOrigin ?? "https://vendor.cireweddings.com";

  const claimUrl = (token: string) => `${vendorPortalOrigin}/claim/?token=${token}`;

  return {
    getListingByOrg(orgId: string): Effect.Effect<ListingDto | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [row] = yield* dbQuery(() =>
          db
            .select({
              ...getTableColumns(directoryVendors),
              photos: photosColumn,
              packages: packagesColumn,
            })
            .from(directoryVendors)
            .where(ownedOrPending(orgId))
            .all(),
        );
        if (!row) return null;
        const categories = yield* fetchCategories(row.id);
        return { ...toDto(row, categories), photos: row.photos, packages: row.packages };
      }).pipe(Effect.withSpan("cire.directory.getListingByOrg"));
    },

    upsertListingForOrg(
      orgId: string,
      body: UpsertListingBody,
    ): Effect.Effect<
      ListingDto,
      ListingAwaitingConfirmation | ListingGone | ListingExists,
      DbService
    > {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        const { categories: named, packages, listingId, ...fields } = body;
        const newId = `dv_${crypto.randomUUID()}`;
        const categories = [...new Set(named)].toSorted();
        const noClaimWaits = notExists(
          db
            .select({ one: sql`1` })
            .from(directoryVendors)
            .where(eq(directoryVendors.reviewOrgId, orgId)),
        );
        const owned = eq(directoryVendors.ownerOrgId, orgId);
        const ownedListing = (id?: string) =>
          db
            .select({ one: sql`1` })
            .from(directoryVendors)
            .where(and(owned, id === undefined ? undefined : eq(directoryVendors.id, id)));
        const asItSays =
          listingId === undefined
            ? undefined
            : listingId === null
              ? notExists(ownedListing())
              : exists(ownedListing(listingId));
        const saveable = and(
          owned,
          noClaimWaits,
          listingId === undefined ? undefined : eq(directoryVendors.id, listingId ?? newId),
        );
        const saveableListing = db
          .select({ id: directoryVendors.id })
          .from(directoryVendors)
          .where(saveable);

        const insertPackages =
          packages &&
          db
            .insert(directoryVendorPackages)
            .select(
              db
                .select({
                  id: sql`json_extract(value, '$.id')`.as("id"),
                  directoryVendorId: directoryVendors.id,
                  name: sql`json_extract(value, '$.name')`.as("name"),
                  description: sql`json_extract(value, '$.description')`.as("description"),
                  priceMinor: sql`json_extract(value, '$.price.amountMinor')`.as("price_minor"),
                  currency: sql`json_extract(value, '$.price.currency')`.as("currency"),
                  priceKind: sql`json_extract(value, '$.price.kind')`.as("price_kind"),
                  position: sql`key`.as("position"),
                })
                .from(directoryVendors)
                .crossJoin(sql`json_each(${packagesJson(packages)})`)
                .where(saveable),
            )
            .returning();
        const statements: BatchItem<"sqlite">[] = [
          db
            .insert(directoryVendors)
            .select(
              db
                .select({
                  id: bound(newId, directoryVendors.id),
                  ownerOrgId: bound(orgId, directoryVendors.ownerOrgId),
                  ...listingColumns(fields),
                  listed: bound("live", directoryVendors.listed),
                  createdAt: bound(now, directoryVendors.createdAt),
                  updatedAt: bound(now, directoryVendors.updatedAt),
                })
                .from(sql`(select 1)`)
                .where(and(noClaimWaits, asItSays)),
            )
            .onConflictDoUpdate({
              target: directoryVendors.ownerOrgId,
              set: { ...fields, listed: "live", updatedAt: now },
            })
            .returning({
              ...getTableColumns(directoryVendors),
              photos: photosColumn,
              packages: packagesColumn,
            }),
          db
            .delete(directoryVendorCategories)
            .where(inArray(directoryVendorCategories.directoryVendorId, saveableListing)),
          db.insert(directoryVendorCategories).select(
            db
              .select({
                directoryVendorId: directoryVendors.id,
                category: sql`value`.as("category"),
              })
              .from(directoryVendors)
              .crossJoin(sql`json_each(${JSON.stringify(categories)})`)
              .where(saveable),
          ),
          ...(insertPackages
            ? [
                db
                  .delete(directoryVendorPackages)
                  .where(inArray(directoryVendorPackages.directoryVendorId, saveableListing)),
                insertPackages,
              ]
            : []),
        ];
        const results = yield* dbQuery(() => commitBatchResults(db, statements));
        const [saved] = results[0] as (DvRow & Pick<ListingDto, "photos" | "packages">)[];
        if (!saved) return yield* saveRefused(orgId, listingId);

        return {
          ...toDto(saved, categories),
          photos: saved.photos,
          packages: insertPackages
            ? (
                results[
                  statements.indexOf(insertPackages)
                ] as (typeof directoryVendorPackages.$inferSelect)[]
              )
                .toSorted((a, b) => a.position - b.position)
                .map(toPackageDto)
            : saved.packages,
        };
      }).pipe(Effect.withSpan("cire.directory.upsertListingForOrg"));
    },

    deleteListingForOrg<E = never>(
      orgId: string,
      listingId: string,
      options: ListingDeleteOptions<E> = {},
    ): Effect.Effect<DeletedListing, ListingNotFound | ListingAwaitingConfirmation | E, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const listings = yield* dbQuery(() =>
          db
            .select({ id: directoryVendors.id, reviewOrgId: directoryVendors.reviewOrgId })
            .from(directoryVendors)
            .where(ownedOrPending(orgId))
            .all(),
        );
        if (listings.some((one) => one.reviewOrgId === orgId)) {
          return yield* Effect.fail(new ListingAwaitingConfirmation());
        }
        if (!listings.some((one) => one.id === listingId)) {
          return yield* Effect.fail(new ListingNotFound());
        }
        return yield* deleteWhile(listingId, eq(directoryVendors.ownerOrgId, orgId), options);
      }).pipe(Effect.withSpan("cire.directory.deleteListingForOrg"));
    },

    deleteListingForOperator<E = never>(
      listingId: string,
      options: ListingDeleteOptions<E> = {},
    ): Effect.Effect<DeletedListing, ListingNotFound | ListingAwaitingConfirmation | E, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [listing] = yield* dbQuery(() =>
          db
            .select({ reviewOrgId: directoryVendors.reviewOrgId })
            .from(directoryVendors)
            .where(eq(directoryVendors.id, listingId))
            .all(),
        );
        if (!listing) return yield* Effect.fail(new ListingNotFound());
        if (listing.reviewOrgId !== null) {
          return yield* Effect.fail(new ListingAwaitingConfirmation());
        }
        return yield* deleteWhile(listingId, isNull(directoryVendors.reviewOrgId), options);
      }).pipe(Effect.withSpan("cire.directory.deleteListingForOperator"));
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
                  ...listingColumns(body),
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
                .crossJoin(sql`json_each(${categories})`)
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

    inviteAgain(
      weddingId: string,
      vendorId: string,
      email: string,
    ): Effect.Effect<
      { claimUrl: string; vendorName: string },
      VendorNotInWedding | VendorNotListed | VendorNotInvitable | VendorInviteLimitReached,
      DbService
    > {
      return Effect.gen(function* () {
        const db = yield* DbService;

        const token = generateToken();
        const tokenHash = yield* hashToken(token);
        const now = Temporal.Now.instant();
        const ago = (ms: number) => now.subtract({ milliseconds: ms });
        const lapsed = ago(1000);

        const inWedding = and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId));
        const ofListing = eq(vendorClaims.directoryVendorId, directoryVendors.id);
        const takesInvite = and(
          invitable,
          notExists(
            db
              .select({ one: sql`1` })
              .from(vendorClaims)
              .where(and(ofListing, gt(vendorClaims.consumedAt, ago(CLAIM_BINDING_MS)))),
          ),
        );
        const invitesToday = db
          .select({ n: count() })
          .from(vendorClaims)
          .where(and(ofListing, gt(vendorClaims.createdAt, ago(DAY_MS))));
        const correctable = and(inWedding, takesInvite);
        const sendable = and(correctable, sql`${invitesToday} < ${MAX_INVITES_A_DAY}`);
        const listingIn = (state: typeof sendable) =>
          db
            .select({ id: directoryVendors.id })
            .from(vendors)
            .innerJoin(directoryVendors, linkedListing)
            .where(state);

        const [[sent], [corrected], , , [vendor]] = (yield* dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(directoryVendors)
              .set({
                name: sql`${db.select({ name: vendors.name }).from(vendors).where(inWedding)}`,
                email,
                updatedAt: now,
              })
              .where(inArray(directoryVendors.id, listingIn(sendable)))
              .returning({ name: directoryVendors.name }),
            db
              .update(directoryVendors)
              .set({ email, updatedAt: now })
              .where(
                and(
                  inArray(directoryVendors.id, listingIn(correctable)),
                  sql`lower(${directoryVendors.email}) IS NOT lower(${email})`,
                ),
              )
              .returning({ id: directoryVendors.id }),
            db
              .update(vendorClaims)
              .set({ expiresAt: epochSecondsToInstant(0) })
              .where(
                and(
                  inArray(vendorClaims.directoryVendorId, listingIn(correctable)),
                  isNull(vendorClaims.consumedAt),
                  gt(vendorClaims.expiresAt, lapsed),
                  sql`lower(${vendorClaims.email}) <> lower(${email})`,
                ),
              ),
            db.insert(vendorClaims).select(
              db
                .select({
                  id: bound(`clm_${crypto.randomUUID()}`, vendorClaims.id),
                  directoryVendorId: directoryVendors.id,
                  tokenHash: bound(tokenHash, vendorClaims.tokenHash),
                  email: bound(email, vendorClaims.email),
                  createdAt: bound(now, vendorClaims.createdAt),
                  expiresAt: bound(now.add({ milliseconds: CLAIM_TTL_MS }), vendorClaims.expiresAt),
                })
                .from(vendors)
                .innerJoin(directoryVendors, linkedListing)
                .where(sendable),
            ),
            db
              .select({
                directoryVendorId: vendors.directoryVendorId,
                takesInvite: sql<number | null>`${takesInvite}`,
              })
              .from(vendors)
              .leftJoin(directoryVendors, linkedListing)
              .where(inWedding),
          ]),
        )) as [
          { name: string }[],
          { id: string }[],
          unknown,
          unknown,
          { directoryVendorId: string | null; takesInvite: number | null }[],
        ];
        if (!sent) {
          if (!vendor) return yield* Effect.fail(new VendorNotInWedding());
          if (vendor.directoryVendorId === null) return yield* Effect.fail(new VendorNotListed());
          return yield* Effect.fail(
            vendor.takesInvite
              ? new VendorInviteLimitReached({ addressChanged: corrected !== undefined })
              : new VendorNotInvitable(),
          );
        }

        return { claimUrl: claimUrl(token), vendorName: sent.name };
      }).pipe(Effect.withSpan("cire.directory.inviteAgain"));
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
        const own = alias(directoryVendors, "own_listing");
        const ownListing = db.select({ id: own.id }).from(own).where(eq(own.ownerOrgId, orgId));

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
                      notExists(ownListing),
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
                      notExists(ownListing),
                    ),
                  ),
              ]),
            ).pipe(Effect.catch((error) => bindRefused(orgId, error))),
            fetchCategories(directoryVendorId),
          ],
          { concurrency: "unbounded" },
        );
        const [held] = bindResults[0] as DvRow[];
        if (!held) {
          const owned = yield* dbQuery(() => ownListing.all());
          return yield* Effect.fail(
            owned.length > 0 ? new OrgAlreadyHasListing() : new ClaimInvalid(),
          );
        }
        yield* Effect.sync(() => metricVendorClaimReview("requested"));
        yield* Effect.logWarning("vendor claim awaiting operator review").pipe(
          Effect.annotateLogs({ directoryVendorId: held.id }),
        );
        return { ...toDto(held, categories), photos: [], packages: [] };
      }).pipe(Effect.withSpan("cire.directory.consumeClaim"));
    },

    browse(weddingId: string, filter: BrowseFilter): Effect.Effect<BrowsePage, never, DbService> {
      const isFirstPage = filter.offset === 0;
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

        const [total, rows] = yield* Effect.all(
          [
            isFirstPage
              ? dbQuery(() =>
                  db.select({ n: count() }).from(directoryVendors).where(whereExpr).all(),
                ).pipe(Effect.map(([counted]) => counted?.n ?? 0))
              : Effect.succeed(null),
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
                  inWedding:
                    sql<number>`EXISTS (SELECT 1 FROM ${vendors} v WHERE v.wedding_id = ${weddingId} AND v.directory_vendor_id = "directory_vendors"."id")`.mapWith(
                      Number,
                    ),
                  enquired:
                    sql<number>`EXISTS (SELECT 1 FROM ${vendorEnquiries} e WHERE e.wedding_id = ${weddingId} AND e.directory_vendor_id = "directory_vendors"."id")`.mapWith(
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
          inWedding: number;
          enquired: number;
        }[];

        const ids = pageRows.map((r) => r.id);
        const [catRows, availabilityById, coverById] =
          ids.length === 0
            ? [[], new Map<string, EventAvailabilityDto[]>(), new Map<string, ListingPhotoDto>()]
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
                  coversOf(ids),
                ],
                { concurrency: 3 },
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
          inWedding: Boolean(r.inWedding),
          enquired: Boolean(r.enquired),
          availability: availabilityById.get(r.id) ?? [],
          cover: coverById.get(r.id) ?? null,
        }));

        return { listings, total };
      }).pipe(
        Effect.withSpan("cire.directory.browse"),
        Effect.catchDefect(() =>
          Effect.gen(function* () {
            yield* Effect.logWarning("cire.directory.browse failed").pipe(
              Effect.annotateLogs({ weddingId }),
            );
            return { listings: [], total: isFirstPage ? 0 : null };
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

    getLiveDetails(id: string): Effect.Effect<ListingDetails | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [found] = yield* dbQuery(() =>
          db
            .select({
              email: directoryVendors.email,
              phone: directoryVendors.phone,
              photos: photosColumn,
              packages: packagesColumn,
            })
            .from(directoryVendors)
            .where(and(eq(directoryVendors.id, id), eq(directoryVendors.listed, "live")))
            .all(),
        );
        if (!found) return null;
        const { photos, packages, ...contact } = found;
        return { contact, photos, packages };
      }).pipe(Effect.withSpan("cire.directory.getLiveDetails"));
    },

    getListingReach(id: string): Effect.Effect<ListingReach | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [row] = yield* dbQuery(() =>
          db
            .select({
              id: directoryVendors.id,
              ownerOrgId: directoryVendors.ownerOrgId,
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
