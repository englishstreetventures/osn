import {
  directoryVendorPhotos,
  events,
  registryItems,
  weddingInviteCustomisations,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { INVITE_IMAGE_SLOTS, type InviteImageSlot } from "../schemas/invite";
import { SLOT_COLUMNS } from "./invite";
import { r2PositionStore, reconcileOrphanObjects } from "./r2-reconcile";
import type {
  ListLimits,
  PositionBucket,
  R2ReconcileError,
  ReconcilableBucket,
  ReconcilePlan,
} from "./r2-reconcile";

/** R2 key prefix that holds invite images. ONLY keys under this are touched. */
export const ASSETS_PREFIX = "assets/";

/**
 * What one run may list: one full page, plus two calls for pages R2 returns
 * short. The walk resumes where the last run stopped, so a bucket past 1,000
 * objects is covered over several daily runs.
 */
export const ASSET_LIST_LIMITS: ListLimits = { maxObjects: 1_000, maxListCalls: 3 };

/**
 * Where the walk keeps its place: one small JSON object in `cire-assets`,
 * outside `assets/`, so the walk never lists or deletes it. It holds an object
 * key, a timestamp, a row count and how many runs a hold has lasted. The image
 * routes serve only keys a row names, so it is never served.
 */
export const ASSET_POSITION_KEY = "reconcile/assets-position.json";

/** The `ASSETS` binding as the reconciler uses it. `R2Bucket` satisfies it. */
export type AssetsBucket = ReconcilableBucket & PositionBucket;

interface ReferencedKeys {
  readonly keys: Set<string>;
  readonly rows: number;
}

const slotKeyColumns = sql.join(
  INVITE_IMAGE_SLOTS.map(
    (slot) =>
      sql`${weddingInviteCustomisations[SLOT_COLUMNS[slot].key]} AS ${sql.identifier(slot)}`,
  ),
  sql`, `,
);

const otherSlots = sql.join(INVITE_IMAGE_SLOTS.slice(1).map(() => sql`, NULL`));
const slotsPastPhotoKeys = sql.join(INVITE_IMAGE_SLOTS.slice(2).map(() => sql`, NULL`));

function loadReferencedKeys(): Effect.Effect<ReferencedKeys, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db.all<Record<InviteImageSlot, string | null>>(sql`
        SELECT ${slotKeyColumns} FROM ${weddingInviteCustomisations}
        UNION ALL
        SELECT ${events.eventImageKey}${otherSlots} FROM ${events}
        WHERE ${events.eventImageKey} IS NOT NULL
        UNION ALL
        SELECT ${registryItems.imageKey}${otherSlots} FROM ${registryItems}
        WHERE ${registryItems.imageKey} IS NOT NULL
        UNION ALL
        SELECT ${directoryVendorPhotos.imageKey}, ${directoryVendorPhotos.cardImageKey}${slotsPastPhotoKeys}
        FROM ${directoryVendorPhotos}`),
    );

    const keys = new Set<string>();
    let referencing = 0;
    for (const row of rows) {
      let names = false;
      for (const slot of INVITE_IMAGE_SLOTS) {
        const key = row[slot];
        if (key) {
          keys.add(key);
          names = true;
        }
      }
      if (names) referencing += 1;
    }
    return { keys, rows: referencing };
  });
}

export const assetReconcileService = {
  /**
   * Delete `assets/` objects that no live row references and that are older
   * than the grace window, walking at most {@link ASSET_LIST_LIMITS} a run from
   * where the last run stopped. Returns the number deleted; 0 on an abort.
   *
   * @param bucket  the `ASSETS` binding. Absent: no-op.
   * @param now     the clock the grace window is measured against.
   * @param options `alertOperator`, told when the run is stopped or held.
   */
  reconcileOrphans(
    bucket: AssetsBucket | undefined,
    now: Temporal.Instant = Temporal.Now.instant(),
    options: Pick<ReconcilePlan<DbService>, "alertOperator"> = {},
  ): Effect.Effect<number, R2ReconcileError, DbService> {
    return Effect.gen(function* () {
      const live = yield* Effect.cached(loadReferencedKeys());
      return yield* reconcileOrphanObjects(
        bucket,
        {
          label: "assets",
          prefix: ASSETS_PREFIX,
          liveSample: live.pipe(Effect.map(({ keys }) => keys.values().next().value)),
          named: () =>
            live.pipe(Effect.map(({ keys, rows }) => ({ named: keys, referencingRows: rows }))),
          alertOperator: options.alertOperator,
          budget: bucket && {
            ...ASSET_LIST_LIMITS,
            position: r2PositionStore(bucket, ASSET_POSITION_KEY, "assets"),
          },
        },
        now,
      );
    }).pipe(Effect.withSpan("cire.assets.reconcileOrphans"));
  },
};
