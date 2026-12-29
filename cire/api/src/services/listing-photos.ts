import { directoryVendorPhotos, directoryVendors } from "@cire/db";
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";
import type { Db } from "../db";

/** One photo of a listing. The first in a list is the cover. */
export interface ListingPhotoDto {
  id: string;
  /** What the vendor says the photo shows; empty when it has not said. */
  altText: string;
}

/** The read of a listing's photos in their order, for a caller with a batch of its own. */
export const listingPhotos = (db: Db, listingId: string | SQL) =>
  db
    .select({ id: directoryVendorPhotos.id, altText: directoryVendorPhotos.altText })
    .from(directoryVendorPhotos)
    .where(eq(directoryVendorPhotos.directoryVendorId, listingId))
    .orderBy(asc(directoryVendorPhotos.position), asc(directoryVendorPhotos.id));

/**
 * A listing's photos in their order, as a column of a statement on
 * `directory_vendors`: a write's `RETURNING`, or a select with the listing's
 * other columns, answers them with no read of its own.
 */
export const photosColumn =
  sql`(select json_group_array(json_object('id', id, 'altText', alt_text)) from (select ${outerColumn(directoryVendorPhotos.id)}, ${outerColumn(directoryVendorPhotos.altText)} from ${directoryVendorPhotos} where ${outerColumn(directoryVendorPhotos.directoryVendorId)} = ${outerColumn(directoryVendors.id)} order by ${outerColumn(directoryVendorPhotos.position)}, ${outerColumn(directoryVendorPhotos.id)}))`
    .mapWith((photos): ListingPhotoDto[] => JSON.parse(String(photos)))
    .as("photos");

/** A listing's photos in their order. */
export function photosOf(listingId: string): Effect.Effect<ListingPhotoDto[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() => listingPhotos(db, listingId).all());
  });
}

/** The first photo of each of these listings, by listing id. One with no photo is not in it. */
export function coversOf(
  listingIds: readonly string[],
): Effect.Effect<Map<string, ListingPhotoDto>, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const firstPhotos = sql`(select (select ${outerColumn(directoryVendorPhotos.id)} from ${directoryVendorPhotos} where ${outerColumn(directoryVendorPhotos.directoryVendorId)} = page.value order by ${outerColumn(directoryVendorPhotos.position)}, ${outerColumn(directoryVendorPhotos.id)} limit 1) from json_each(${JSON.stringify(listingIds)}) as page)`;
    const rows = yield* dbQuery(() =>
      db
        .select({
          listingId: directoryVendorPhotos.directoryVendorId,
          id: directoryVendorPhotos.id,
          altText: directoryVendorPhotos.altText,
        })
        .from(directoryVendorPhotos)
        .where(inArray(directoryVendorPhotos.id, firstPhotos))
        .all(),
    );
    return new Map(rows.map(({ listingId, ...photo }) => [listingId, photo]));
  });
}
