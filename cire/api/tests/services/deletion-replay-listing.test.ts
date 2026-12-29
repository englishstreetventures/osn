import { expect, it } from "bun:test";

import {
  directoryVendorPackages,
  directoryVendorPhotos,
  directoryVendors,
  vendorEnquiries,
  vendors,
} from "@cire/db";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";

import type { TestDb } from "../../src/db/setup";
import {
  at,
  bucketWith,
  dryThenLive,
  makeDb,
  operatorEntries,
  replayed,
  rowsOf,
  SEEDED,
  wedding,
} from "../test-helpers/deletion-replay";

const listingDeleted = (listingId: string, atMs: number): DeletionRecord =>
  ({ v: 1, kind: "vendor_listing_deleted", at: atMs, listingId }) as unknown as DeletionRecord;

function listing(db: TestDb, id: string, ownerOrgId: string | null): void {
  const stamped = { createdAt: SEEDED, updatedAt: SEEDED };
  db.insert(directoryVendors)
    .values({ id, ownerOrgId, name: id, listed: "live", ...stamped })
    .run();
  db.insert(directoryVendorPhotos)
    .values({
      id: `dvp_${id}`,
      directoryVendorId: id,
      imageKey: `${id}-full`,
      cardImageKey: `${id}-card`,
      position: 0,
      createdAt: SEEDED,
    })
    .run();
  db.insert(directoryVendorPackages)
    .values({ id: `dvk_${id}`, directoryVendorId: id, name: "Full day", position: 0 })
    .run();
  db.insert(vendors)
    .values({
      id: `ven_${id}`,
      weddingId: "w_kept",
      directoryVendorId: id,
      name: id,
      category: "photography",
      ...stamped,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id: `enq_${id}`,
      weddingId: "w_kept",
      directoryVendorId: id,
      vendorId: `ven_${id}`,
      routing: "email",
      emailDueAt: SEEDED,
      handoffUntil: SEEDED,
      createdBy: "usr_couple",
      lastMessageAt: SEEDED,
      ...stamped,
    })
    .run();
}

const about = (db: TestDb, id: string) =>
  Object.values(rowsOf(db))
    .flat()
    .filter((row) => Object.values(row).includes(id));

it("a replay deletes the listing whoever owns it, closes its enquiries, and a second run finds nothing to do", async () => {
  const db = makeDb();
  wedding(db, "w_kept");
  listing(db, "dv_owned", "org_a");
  listing(db, "dv_unowned", null);
  listing(db, "dv_kept", "org_b");
  const kept = about(db, "dv_kept");
  expect(kept).toHaveLength(5);
  const bucket = await bucketWith([
    listingDeleted("dv_owned", at(1)),
    listingDeleted("dv_unowned", at(2)),
    listingDeleted("dv_never_restored", at(3)),
  ]);

  const { dry, live, dryWrote } = await dryThenLive(db, bucket);
  const counted = { vendor_listing_deleted: { applied: 2, unchanged: 1 } };
  expect({ dry, live, dryWrote }).toEqual({ dry: counted, live: counted, dryWrote: false });
  expect(about(db, "dv_kept")).toEqual(kept);
  for (const id of ["dv_owned", "dv_unowned"]) {
    const left = about(db, id);
    expect(left.map((row) => row.id).toSorted()).toEqual([`enq_${id}`, `ven_${id}`]);
    expect(left.find((row) => row.id === `enq_${id}`)).toMatchObject({
      status: "closed",
      email_due_at: null,
      handoff_until: null,
    });
  }

  const after = rowsOf(db);
  expect(await replayed(db, bucket)).toEqual({ vendor_listing_deleted: { unchanged: 3 } });
  expect(rowsOf(db)).toEqual(after);
  expect(await operatorEntries(bucket)).toEqual([]);
});
