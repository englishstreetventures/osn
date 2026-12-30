import { expect, it } from "bun:test";

import { directoryVendors } from "@cire/db";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import { Effect } from "effect";

import {
  CIRE_REPLAY_BUDGET_FLOOR,
  CIRE_REPLAY_COST,
  CireReplayDbError,
  replayCireRecords,
} from "../../src/services/deletion-replay";
import { at, bucketWith, makeDb, replayInput, run, SEEDED } from "../test-helpers/deletion-replay";

const deleted = (listingId: string, atMs: number): DeletionRecord => ({
  v: 1,
  kind: "vendor_listing_deleted",
  at: atMs,
  listingId,
});

const FITS = Math.ceil(CIRE_REPLAY_BUDGET_FLOOR / CIRE_REPLAY_COST.listing);
const BUDGET = FITS * CIRE_REPLAY_COST.listing;

async function restored(count: number) {
  const db = makeDb();
  const ids = Array.from({ length: count }, (_, n) => `dv_${n}`);
  db.insert(directoryVendors)
    .values(
      ids.map((id) => ({
        id,
        name: id,
        listed: "live" as const,
        createdAt: SEEDED,
        updatedAt: SEEDED,
      })),
    )
    .run();
  return { db, bucket: await bucketWith(ids.map((id, n) => deleted(id, at(n + 1)))) };
}

it.each([
  ["a budget its listings cost exactly deletes them all", 0],
  ["a budget one statement over leaves the next listing for the next call", 1],
])("a call on %s", async (_, over) => {
  const { db, bucket } = await restored(FITS + over);
  const budget = BUDGET + over;
  const left = () => db.select({ id: directoryVendors.id }).from(directoryVendors).all();

  const first = await run(db, replayCireRecords(replayInput(bucket, { budget })));
  expect(first.done).toBe(over === 0);
  expect(first.counts.vendor_listing_deleted.applied).toBe(FITS);
  expect(left()).toEqual(over === 0 ? [] : [{ id: `dv_${FITS}` }]);
  if (first.cursor === null) return;

  const second = await run(db, replayCireRecords(replayInput(bucket, { budget }, first.cursor)));
  expect(second.done).toBe(true);
  expect(second.counts.vendor_listing_deleted.applied).toBe(1);
  expect(left()).toEqual([]);
});

it.each([true, false])(
  "a call the database fails says it was at a listing, dry run %s",
  async (dryRun) => {
    const { db, bucket } = await restored(1);
    db.$client.exec("ALTER TABLE directory_vendors RENAME TO elsewhere");
    const failed = await run(db, Effect.flip(replayCireRecords(replayInput(bucket, { dryRun }))));
    expect(failed).toBeInstanceOf(CireReplayDbError);
    expect(failed).toMatchObject({ step: "listing" });
  },
);
