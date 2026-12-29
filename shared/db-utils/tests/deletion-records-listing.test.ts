import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  type DeletionRecord,
  DeletionRecordRefused,
  memoryDeletionRecordStore,
} from "../src/deletion-records";

const listingDeleted = (over: Record<string, unknown> = {}): DeletionRecord =>
  ({
    v: 1,
    kind: "vendor_listing_deleted",
    at: 1_764_000_000_000,
    listingId: "dv_0f8fad5b-d9cb-469f-a165-70867728950e",
    ...over,
  }) as unknown as DeletionRecord;

describe("the record of a deleted listing", () => {
  it("keeps the kind, the time and the listing's id", async () => {
    const store = memoryDeletionRecordStore();
    await Effect.runPromise(store.write(listingDeleted()));
    expect(store.records()).toEqual([listingDeleted()]);
  });

  it.each([
    ["the listing's name", { name: "Fern Studio" }],
    ["its organisation", { orgId: "org_fern" }],
    ["who deleted it", { profileId: "usr_admin" }],
    ["a listing id that is a name", { listingId: "Fern Studio" }],
  ])("refuses %s, and keeps nothing", async (_, over) => {
    const store = memoryDeletionRecordStore();
    const error = await Effect.runPromise(Effect.flip(store.write(listingDeleted(over))));
    expect(error).toBeInstanceOf(DeletionRecordRefused);
    expect(store.records()).toEqual([]);
  });
});
