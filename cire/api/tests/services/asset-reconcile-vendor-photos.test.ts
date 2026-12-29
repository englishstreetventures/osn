import { describe, expect, it } from "bun:test";

import { directoryVendors, weddingInviteCustomisations } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { type AssetsBucket, assetReconcileService } from "../../src/services/asset-reconcile";
import { RECONCILE_GRACE_MS } from "../../src/services/r2-reconcile";
import { TestDbLayer } from "../db/test-layer";
import { effWith } from "../test-helpers";
import { r2Uploaded } from "../test-helpers/library-dates";
import { insertWedding } from "../test-helpers/wedding";

const withDb = effWith(TestDbLayer);

const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");
const OLD = Temporal.Instant.fromEpochMilliseconds(
  NOW.epochMilliseconds - RECONCILE_GRACE_MS - 60_000,
);

const WEDDING = "wed_photos";
const HERO = `assets/${WEDDING}/hero-live`;
const LISTING = "dv_photos";
const FULL = `assets/${LISTING}/photo-full`;
const CARD = `assets/${LISTING}/photo-card`;
const UNNAMED = `assets/${LISTING}/photo-unnamed`;

function bucketOf(...keys: string[]): AssetsBucket & { remaining: () => string[] } {
  const store = new Set(keys);
  const uploaded = r2Uploaded(OLD);
  return {
    remaining: () => [...store].toSorted(),
    head: (key) => Promise.resolve(store.has(key) ? { key, uploaded } : null),
    get: () => Promise.resolve(null),
    put: () => Promise.resolve(),
    list: () =>
      Promise.resolve({
        objects: [...store].toSorted().map((key) => ({ key, uploaded })),
        truncated: false,
      }),
    delete: (gone) => {
      for (const key of Array.isArray(gone) ? gone : [gone]) store.delete(key);
      return Promise.resolve();
    },
  };
}

const seedHeroAndPhoto = Effect.gen(function* () {
  const db = yield* DbService;
  insertWedding(db, {
    id: WEDDING,
    slug: WEDDING,
    displayName: "Live Wedding",
    createdAt: OLD,
    updatedAt: OLD,
    owners: ["usr_test"],
  });
  yield* Effect.promise(async () => {
    await db
      .insert(weddingInviteCustomisations)
      .values({ weddingId: WEDDING, heroImageKey: HERO, updatedAt: OLD })
      .run();
    await db
      .insert(directoryVendors)
      .values({ id: LISTING, name: "Fern & Co", createdAt: OLD, updatedAt: OLD })
      .run();
    await db.run(sql`
      INSERT INTO directory_vendor_photos
        (id, directory_vendor_id, image_key, card_image_key, position, created_at)
      VALUES ('dvp_1', ${LISTING}, ${FULL}, ${CARD}, 0, 1700000000)`);
  });
});

describe("the daily clean-up and a listing's photos", () => {
  it(
    "keeps both of the old objects a photo row names",
    withDb(
      Effect.gen(function* () {
        yield* seedHeroAndPhoto;
        const bucket = bucketOf(HERO, FULL, CARD);

        expect(yield* assetReconcileService.reconcileOrphans(bucket, NOW)).toBe(0);
        expect(bucket.remaining()).toEqual([CARD, FULL, HERO]);
      }),
    ),
  );

  it(
    "deletes an old photo object that no row names",
    withDb(
      Effect.gen(function* () {
        yield* seedHeroAndPhoto;
        const bucket = bucketOf(HERO, FULL, CARD, UNNAMED);

        expect(yield* assetReconcileService.reconcileOrphans(bucket, NOW)).toBe(1);
        expect(bucket.remaining()).not.toContain(UNNAMED);
      }),
    ),
  );
});
