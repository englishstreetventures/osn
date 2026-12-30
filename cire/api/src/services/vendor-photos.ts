import { directoryVendorPhotos, directoryVendors, vendorPhotoTransforms } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, count, eq, exists, gte, inArray, lt, notExists, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, DbService, dbQuery, outerColumn } from "../db";
import type { Db } from "../db";
import { utcDay } from "../lib/calendar-day";
import { withoutWebpMetadata } from "../lib/webp-metadata";
import { MAX_LISTING_PHOTOS } from "../schemas/vendors";
import { ListingAwaitingConfirmation, ListingNotFound } from "./directory";
import { AssetsR2Service, detectImageType, storeAsset } from "./invite-assets";
import type { StoredAsset } from "./invite-assets";
import { imagesErrorCode, imagesRefusal, transformAsset } from "./invite-image-transform";
import type { ImagesBindingLike, ImageVariant } from "./invite-image-transform";
import { listingPhotos } from "./listing-photos";
import type { ListingPhotoDto } from "./listing-photos";
import { reapR2Objects } from "./r2-cleanup";

/** The listing has no photo of this id. 404-class. */
export class PhotoNotFound extends Data.TaggedError("PhotoNotFound") {}

/** The listing has {@link MAX_LISTING_PHOTOS} photos. 409-class. */
export class PhotoLimitReached extends Data.TaggedError("PhotoLimitReached") {}

/** The photos named are not exactly the ones the listing has. 409-class. */
export class PhotosChanged extends Data.TaggedError("PhotosChanged") {}

/** The bytes are not a JPEG, PNG or WebP picture. 415-class. */
export class UnsupportedImageType extends Data.TaggedError("UnsupportedImageType") {}

/** The picture is over the byte limit, or has more pixels than Cloudflare Images takes. 413-class. */
export class ImageTooLarge extends Data.TaggedError("ImageTooLarge") {}

/** This month's transformations are spent: the organisation's, every vendor's or the account's. 429-class. */
export class PhotoBudgetSpent extends Data.TaggedError("PhotoBudgetSpent") {}

/**
 * The photo could not be made or stored, for a reason not known to be the
 * file's fault. 503-class. `code` is the Images binding's own, when it gave one.
 */
export class PhotoUnavailable extends Data.TaggedError("PhotoUnavailable")<{
  readonly reason:
    | "no_binding"
    | "transform_failed"
    | "transform_gave_up"
    | "not_a_still_webp"
    | "store_failed";
  readonly code?: number | undefined;
}> {}

type ListingRefused = ListingNotFound | ListingAwaitingConfirmation;

const PICTURES_A_PHOTO = 2;

/**
 * Transformations the photos of every listing may spend in a calendar month
 * (UTC), two a photo. The gift picker has `MONTHLY_THUMB_TRANSFORMS` of the
 * 5,000 the account gets free, and guests' invite images have the rest.
 */
export const MONTHLY_PHOTO_TRANSFORMS = 1_000;

/** The part of {@link MONTHLY_PHOTO_TRANSFORMS} one organisation may spend: three full sets. */
export const MONTHLY_ORG_PHOTO_TRANSFORMS = 72;

const ownListing = (db: Db, orgId: string) =>
  db
    .select({ id: directoryVendors.id })
    .from(directoryVendors)
    .where(eq(directoryVendors.ownerOrgId, orgId));

const waitingClaim = (db: Db, orgId: string) =>
  db
    .select({ one: sql`1` })
    .from(directoryVendors)
    .where(eq(directoryVendors.reviewOrgId, orgId));

const writableListing = (db: Db, orgId: string) =>
  db
    .select({ id: directoryVendors.id })
    .from(directoryVendors)
    .where(and(eq(directoryVendors.ownerOrgId, orgId), notExists(waitingClaim(db, orgId))));

const photoCount = (db: Db, orgId: string) =>
  db
    .select({ n: count() })
    .from(directoryVendorPhotos)
    .where(inArray(directoryVendorPhotos.directoryVendorId, ownListing(db, orgId)));

interface ListingState {
  listingId: string | null;
  claimWaits: boolean;
  photos: number;
}

const stateColumns = (db: Db, orgId: string) => ({
  listingId: sql<string | null>`${ownListing(db, orgId)}`.as("listing_id"),
  claimWaits: sql`${exists(waitingClaim(db, orgId))}`.mapWith(Boolean).as("claim_waits"),
  photos: sql`${photoCount(db, orgId)}`.mapWith(Number).as("photos"),
});

function refusalOf(state: ListingState, listingId = state.listingId): ListingRefused | null {
  if (state.claimWaits) return new ListingAwaitingConfirmation();
  if (state.listingId === null || state.listingId !== listingId) return new ListingNotFound();
  return null;
}

interface Written<Row> {
  readonly changed: Row[];
  readonly photos: ListingPhotoDto[];
  readonly state: ListingState;
}

function writeAndRead<Row>(
  orgId: string,
  statement: (db: Db) => BatchItem<"sqlite">,
): Effect.Effect<Written<Row>, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [changed, photos, [state]] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        statement(db),
        listingPhotos(db, sql`${ownListing(db, orgId)}`),
        db.select(stateColumns(db, orgId)).from(sql`(select 1)`),
      ]),
    )) as [Row[], ListingPhotoDto[], [ListingState]];
    return { changed, photos, state };
  });
}

const spentIn = (db: Db, period: string, orgId?: string) =>
  db
    .select({ used: sql`coalesce(sum(${vendorPhotoTransforms.used}), 0)` })
    .from(vendorPhotoTransforms)
    .where(
      and(
        eq(vendorPhotoTransforms.period, period),
        orgId === undefined ? undefined : eq(vendorPhotoTransforms.orgId, orgId),
      ),
    );

function chargePictures(period: string, orgId: string): Effect.Effect<boolean, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const everyoneHasRoom = sql`${spentIn(db, period)} + ${PICTURES_A_PHOTO} <= ${MONTHLY_PHOTO_TRANSFORMS}`;
    const [charged] = (yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .insert(vendorPhotoTransforms)
          .select(
            db
              .select({
                period: bound(period, vendorPhotoTransforms.period),
                orgId: bound(orgId, vendorPhotoTransforms.orgId),
                used: bound(PICTURES_A_PHOTO, vendorPhotoTransforms.used),
              })
              .from(sql`(select 1)`)
              .where(everyoneHasRoom),
          )
          .onConflictDoUpdate({
            target: [vendorPhotoTransforms.period, vendorPhotoTransforms.orgId],
            set: { used: sql`${vendorPhotoTransforms.used} + ${PICTURES_A_PHOTO}` },
            setWhere: sql`${vendorPhotoTransforms.used} + ${PICTURES_A_PHOTO} <= ${MONTHLY_ORG_PHOTO_TRANSFORMS}`,
          })
          .returning({ used: vendorPhotoTransforms.used }),
        db.delete(vendorPhotoTransforms).where(lt(vendorPhotoTransforms.period, period)),
      ]),
    )) as [{ used: number }[], unknown];
    return charged.length > 0;
  });
}

function giveBack(
  period: string,
  orgId: string,
  pictures: number,
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    yield* dbQuery(() =>
      db
        .update(vendorPhotoTransforms)
        .set({ used: sql`${vendorPhotoTransforms.used} - ${pictures}` })
        .where(
          and(
            eq(vendorPhotoTransforms.period, period),
            eq(vendorPhotoTransforms.orgId, orgId),
            gte(vendorPhotoTransforms.used, pictures),
          ),
        )
        .run(),
    );
  });
}

interface PhotoPictures {
  readonly full: StoredAsset;
  readonly card: StoredAsset;
}

type PictureRefused = UnsupportedImageType | ImageTooLarge | PhotoBudgetSpent | PhotoUnavailable;

interface TransformRefusal {
  readonly refused: PictureRefused;
  readonly fileMayBeAtFault: boolean;
}

function transformRefusal(cause: unknown): TransformRefusal {
  switch (imagesRefusal(cause)) {
    case "not_a_picture":
      return { refused: new UnsupportedImageType(), fileMayBeAtFault: true };
    case "too_many_pixels":
      return { refused: new ImageTooLarge(), fileMayBeAtFault: true };
    case "gave_up":
      return {
        refused: new PhotoUnavailable({
          reason: "transform_gave_up",
          code: imagesErrorCode(cause) ?? undefined,
        }),
        fileMayBeAtFault: true,
      };
    case "allowance_spent":
      return { refused: new PhotoBudgetSpent(), fileMayBeAtFault: false };
    case null:
      return {
        refused: new PhotoUnavailable({
          reason: "transform_failed",
          code: imagesErrorCode(cause) ?? undefined,
        }),
        fileMayBeAtFault: false,
      };
  }
}

function makePictures(
  images: ImagesBindingLike,
  original: StoredAsset,
  period: string,
  orgId: string,
): Effect.Effect<PhotoPictures, PictureRefused, DbService> {
  const make = (variant: ImageVariant, unmade: number) =>
    transformAsset(images, original, variant, "image/webp", undefined, true).pipe(
      Effect.catchTag("ImageTransformError", (error) => {
        const { refused, fileMayBeAtFault } = transformRefusal(error.cause);
        const unspent = fileMayBeAtFault ? unmade - 1 : unmade;
        return Effect.andThen(
          unspent > 0 ? giveBack(period, orgId, unspent) : Effect.void,
          Effect.fail(refused),
        );
      }),
    );
  const bare = ({ bytes }: StoredAsset) => {
    const kept = withoutWebpMetadata(bytes);
    return kept
      ? Effect.succeed<StoredAsset>({ bytes: kept, contentType: "image/webp" })
      : Effect.fail(new PhotoUnavailable({ reason: "not_a_still_webp" }));
  };
  return Effect.gen(function* () {
    if (!(yield* chargePictures(period, orgId))) return yield* Effect.fail(new PhotoBudgetSpent());
    const full = yield* make("hero", PICTURES_A_PHOTO);
    const card = yield* make("card", PICTURES_A_PHOTO - 1);
    return { full: yield* bare(full), card: yield* bare(card) };
  });
}

function storePhoto(
  orgId: string,
  listingId: string,
  { full, card }: PhotoPictures,
): Effect.Effect<
  ListingPhotoDto[],
  ListingRefused | PhotoLimitReached | PhotoUnavailable,
  DbService | AssetsR2Service
> {
  return Effect.gen(function* () {
    const bucket = yield* AssetsR2Service;
    const stored: string[] = [];
    const store = ({ bytes, contentType }: StoredAsset) =>
      storeAsset(listingId, "photo", bytes, contentType).pipe(
        Effect.tap((key) => Effect.sync(() => stored.push(key))),
        Effect.catchTag("AssetR2Error", () =>
          Effect.fail(new PhotoUnavailable({ reason: "store_failed" })),
        ),
      );
    const deleteStored = Effect.suspend(() =>
      Effect.asVoid(reapR2Objects(bucket, "assets", stored)),
    );
    const [fullStored, cardStored] = yield* Effect.all(
      [Effect.exit(store(full)), Effect.exit(store(card))],
      { concurrency: 2 },
    );
    const [imageKey, cardImageKey] = yield* Effect.all([fullStored, cardStored]).pipe(
      Effect.onError(() => deleteStored),
    );
    const { changed, photos, state } = yield* writeAndRead<{ id: string }>(orgId, (db) =>
      db
        .insert(directoryVendorPhotos)
        .select(
          db
            .select({
              id: bound(`dvp_${crypto.randomUUID()}`, directoryVendorPhotos.id),
              directoryVendorId: directoryVendors.id,
              imageKey: bound(imageKey, directoryVendorPhotos.imageKey),
              cardImageKey: bound(cardImageKey, directoryVendorPhotos.cardImageKey),
              altText: bound("", directoryVendorPhotos.altText),
              position:
                sql`(select coalesce(max(${directoryVendorPhotos.position}) + 1, 0) from ${directoryVendorPhotos} where ${directoryVendorPhotos.directoryVendorId} = ${listingId})`.as(
                  "position",
                ),
              createdAt: bound(Temporal.Now.instant(), directoryVendorPhotos.createdAt),
            })
            .from(directoryVendors)
            .where(
              and(
                eq(directoryVendors.id, listingId),
                inArray(directoryVendors.id, writableListing(db, orgId)),
                sql`${photoCount(db, orgId)} < ${MAX_LISTING_PHOTOS}`,
              ),
            ),
        )
        .returning({ id: directoryVendorPhotos.id }),
    );
    if (changed.length === 0) {
      yield* deleteStored;
      return yield* Effect.fail(refusalOf(state, listingId) ?? new PhotoLimitReached());
    }
    return photos;
  });
}

/** What {@link addPhoto} makes its pictures with. */
export interface AddPhotoDeps {
  readonly images?: ImagesBindingLike | undefined;
  /** Refuse, rather than store the file as it came, when `images` is absent. */
  readonly requireTransform: boolean;
}

/**
 * Add a photo last to an organisation's listing, and answer all its photos.
 *
 * What is kept is two still WebP pictures made from the file, 1,600 and 800
 * pixels wide at most, with no metadata; the file itself is never stored. Only
 * local development, which has no Images binding, keeps the file as it came,
 * as both sizes.
 *
 * The two transformations are charged to the month before they are made. One
 * that fails is given back unless the file is at fault or may be: a file made
 * to time out, sent again and again, still runs into the organisation's share.
 * One that was made is not given back, whatever fails after it.
 *
 * The listing is looked up while the file arrives, and what is wrong with the
 * file is answered first. The two pictures are stored at once, and both have
 * landed or failed before either is deleted.
 *
 * Stored pictures are deleted when the other cannot be stored, or when the
 * insert answers that it stored no row. When the insert answers an error the
 * row may exist, so they stay, and the daily clean-up removes them if no row
 * names them.
 */
export function addPhoto<E>(
  orgId: string,
  file: Effect.Effect<ArrayBuffer, E>,
  { images, requireTransform }: AddPhotoDeps,
): Effect.Effect<
  ListingPhotoDto[],
  E | ListingRefused | PhotoLimitReached | PictureRefused,
  DbService | AssetsR2Service
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const period = utcDay(Temporal.Now.instant()).slice(0, 7);
    const lookUp = dbQuery(() =>
      db
        .select({
          ...stateColumns(db, orgId),
          orgSpent: sql`${spentIn(db, period, orgId)}`.mapWith(Number).as("org_spent"),
          everyoneSpent: sql`${spentIn(db, period)}`.mapWith(Number).as("everyone_spent"),
        })
        .from(sql`(select 1)`)
        .all(),
    );
    const [arrived, lookedUp] = yield* Effect.all([Effect.exit(file), Effect.exit(lookUp)], {
      concurrency: 2,
    });
    const bytes = yield* arrived;
    const contentType = detectImageType(bytes);
    if (contentType === null) return yield* Effect.fail(new UnsupportedImageType());
    const [state] = yield* lookedUp;
    const refused = refusalOf(state);
    if (refused) return yield* Effect.fail(refused);
    if (state.photos >= MAX_LISTING_PHOTOS) return yield* Effect.fail(new PhotoLimitReached());
    const listingId = state.listingId!;

    const original: StoredAsset = { bytes, contentType };
    if (!images) {
      if (requireTransform) {
        return yield* Effect.fail(new PhotoUnavailable({ reason: "no_binding" }));
      }
      return yield* storePhoto(orgId, listingId, { full: original, card: original });
    }
    if (
      state.orgSpent + PICTURES_A_PHOTO > MONTHLY_ORG_PHOTO_TRANSFORMS ||
      state.everyoneSpent + PICTURES_A_PHOTO > MONTHLY_PHOTO_TRANSFORMS
    ) {
      return yield* Effect.fail(new PhotoBudgetSpent());
    }
    const pictures = yield* makePictures(images, original, period, orgId);
    return yield* storePhoto(orgId, listingId, pictures);
  }).pipe(Effect.withSpan("cire.vendor_photos.add"));
}

/** Say what a photo of an organisation's listing shows, and answer all its photos. */
export function describePhoto(
  orgId: string,
  photoId: string,
  altText: string,
): Effect.Effect<ListingPhotoDto[], ListingRefused | PhotoNotFound, DbService> {
  return Effect.gen(function* () {
    const { changed, photos, state } = yield* writeAndRead<{ id: string }>(orgId, (db) =>
      db
        .update(directoryVendorPhotos)
        .set({ altText })
        .where(
          and(
            eq(directoryVendorPhotos.id, photoId),
            inArray(directoryVendorPhotos.directoryVendorId, writableListing(db, orgId)),
          ),
        )
        .returning({ id: directoryVendorPhotos.id }),
    );
    if (changed.length === 0) return yield* Effect.fail(refusalOf(state) ?? new PhotoNotFound());
    return photos;
  }).pipe(Effect.withSpan("cire.vendor_photos.describe"));
}

/**
 * Put the photos of an organisation's listing in the order of `photoIds`, and
 * answer them. It writes nothing unless `photoIds` names every photo the
 * listing has, once each, and nothing else.
 */
export function orderPhotos(
  orgId: string,
  photoIds: readonly string[],
): Effect.Effect<ListingPhotoDto[], ListingRefused | PhotosChanged, DbService> {
  return Effect.gen(function* () {
    const ids = JSON.stringify(photoIds);
    const { changed, photos, state } = yield* writeAndRead<{ id: string }>(orgId, (db) => {
      const ofListing = inArray(
        directoryVendorPhotos.directoryVendorId,
        writableListing(db, orgId),
      );
      const named = sql`${directoryVendorPhotos.id} in (select value from json_each(${ids}))`;
      const has = db.select({ n: count() }).from(directoryVendorPhotos).where(ofListing);
      const hasNamed = db
        .select({ n: count() })
        .from(directoryVendorPhotos)
        .where(and(ofListing, named));
      return db
        .update(directoryVendorPhotos)
        .set({
          position: sql`(select key from json_each(${ids}) where value = ${outerColumn(directoryVendorPhotos.id)})`,
        })
        .where(
          and(ofListing, sql`${has} = ${photoIds.length}`, sql`${hasNamed} = ${photoIds.length}`),
        )
        .returning({ id: directoryVendorPhotos.id });
    });
    if (changed.length === 0) return yield* Effect.fail(refusalOf(state) ?? new PhotosChanged());
    return photos;
  }).pipe(Effect.withSpan("cire.vendor_photos.order"));
}

/**
 * Remove a photo of an organisation's listing. Answers the photos left, and the
 * keys of the removed one's objects, which the caller deletes.
 */
export function removePhoto(
  orgId: string,
  photoId: string,
): Effect.Effect<
  { photos: ListingPhotoDto[]; keys: string[] },
  ListingRefused | PhotoNotFound,
  DbService
> {
  return Effect.gen(function* () {
    const { changed, photos, state } = yield* writeAndRead<{
      imageKey: string;
      cardImageKey: string;
    }>(orgId, (db) =>
      db
        .delete(directoryVendorPhotos)
        .where(
          and(
            eq(directoryVendorPhotos.id, photoId),
            inArray(directoryVendorPhotos.directoryVendorId, writableListing(db, orgId)),
          ),
        )
        .returning({
          imageKey: directoryVendorPhotos.imageKey,
          cardImageKey: directoryVendorPhotos.cardImageKey,
        }),
    );
    const [removed] = changed;
    if (!removed) return yield* Effect.fail(refusalOf(state) ?? new PhotoNotFound());
    return { photos, keys: [removed.imageKey, removed.cardImageKey] };
  }).pipe(Effect.withSpan("cire.vendor_photos.remove"));
}

/** The key of a photo's picture, at most 800 pixels wide or 1,600, while its listing is live. */
export function livePhotoKey(
  photoId: string,
  size: "card" | "full",
): Effect.Effect<string | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select({
          full: directoryVendorPhotos.imageKey,
          card: directoryVendorPhotos.cardImageKey,
        })
        .from(directoryVendorPhotos)
        .innerJoin(
          directoryVendors,
          eq(directoryVendors.id, directoryVendorPhotos.directoryVendorId),
        )
        .where(and(eq(directoryVendorPhotos.id, photoId), eq(directoryVendors.listed, "live")))
        .all(),
    );
    return row ? row[size] : null;
  });
}
