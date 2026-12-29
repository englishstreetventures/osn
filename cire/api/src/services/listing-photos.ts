import { directoryVendorPhotos } from "@cire/db";
import { asc, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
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

/** A listing's photos in their order. */
export function photosOf(listingId: string): Effect.Effect<ListingPhotoDto[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() => listingPhotos(db, listingId).all());
  });
}
