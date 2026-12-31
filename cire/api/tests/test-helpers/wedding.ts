import { weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";

import type { Db } from "../../src/db";
import type { TestDb } from "../../src/db/setup";

type WeddingValues = typeof weddings.$inferInsert;
type SeatValues = typeof weddingHosts.$inferInsert;

/** A wedding row for {@link insertWedding}: its columns, with the timestamps
 *  defaulting to now, plus the profiles that own it. */
export type WeddingFixture = Omit<WeddingValues, "createdAt" | "updatedAt"> & {
  createdAt?: Temporal.Instant;
  updatedAt?: Temporal.Instant;
  /** Profiles given an `owner` seat, in order. Ownership is a seat, not a
   *  column, so a wedding inserted without owners has none. */
  owners?: readonly string[];
};

/**
 * The `wedding_hosts` row that makes `osnProfileId` an owner of `weddingId`,
 * attributed to themselves the way a wedding's creator's seat is. For a fixture
 * that inserts its own rows (an async D1 handle, a batch) rather than going
 * through {@link insertWedding}.
 */
export function ownerSeat(
  weddingId: string,
  osnProfileId: string,
  createdAt: Temporal.Instant = Temporal.Now.instant(),
): SeatValues {
  return {
    id: `whost_${crypto.randomUUID()}`,
    weddingId,
    osnProfileId,
    addedByOsnProfileId: osnProfileId,
    role: "owner",
    createdAt,
  };
}

/**
 * Insert a wedding row and an `owner` seat for each of `owners`. For the
 * in-memory bun:sqlite database (`createDb`), whose writes run synchronously;
 * a D1 handle's writes would need awaiting, so D1 fixtures insert their own
 * rows with {@link ownerSeat}.
 */
export function insertWedding(db: Db, fixture: WeddingFixture): void {
  const {
    owners = [],
    createdAt = Temporal.Now.instant(),
    updatedAt = createdAt,
    ...row
  } = fixture;
  db.insert(weddings)
    .values({ ...row, createdAt, updatedAt })
    .run();
  for (const owner of owners) {
    db.insert(weddingHosts)
      .values(ownerSeat(row.id, owner, createdAt))
      .run();
  }
}

/**
 * A `wedding_entitlements` row under a key the schema does not list, such as one
 * the plan tiers retired. The table has no CHECK on the key, so a restore or a
 * write by hand can hold one.
 */
export function insertRetiredEntitlement(db: TestDb, weddingId: string, key: string): void {
  db.$client
    .query(
      "INSERT INTO wedding_entitlements (wedding_id, entitlement, source, granted_at, granted_by) VALUES (?, ?, 'comp', 1, 'ops')",
    )
    .run(weddingId, key);
}
