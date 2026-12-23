import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  seatingAssignments,
  seatingPlans,
  seatingTables,
} from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect, Exit } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { seatingService } from "../../src/services/seating";
import { seatingSeatsService } from "../../src/services/seating-seats";
import { recordStatements } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";

const W = BOOTSTRAP_WEDDING_ID;
const EVENT = "evt_binds";
const PLAN = "spl_binds";
const FULL = 100;
const ids = Array.from({ length: FULL }, (_, i) => `g_${String(i).padStart(3, "0")}`);

function fullWedding(): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const now = new Date();
  db.insert(events)
    .values({
      id: EVENT,
      weddingId: W,
      slug: "reception",
      name: "Reception",
      startAt: "2027-03-01T18:00",
      endAt: "",
      timezone: "UTC",
    })
    .run();
  db.insert(families)
    .values({
      id: "fam_binds",
      weddingId: W,
      publicId: "BIND-AAA-0001",
      familyName: "Binds",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values(
      ids.map((id, i) => ({
        id,
        familyId: "fam_binds",
        firstName: id,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  db.insert(guestEvents)
    .values(ids.map((id) => ({ guestId: id, eventId: EVENT })))
    .run();
  db.insert(seatingPlans)
    .values({
      id: PLAN,
      weddingId: W,
      eventId: EVENT,
      name: "Plan 1",
      selected: true,
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    })
    .run();
  db.insert(seatingTables)
    .values(
      ["stb_a", "stb_b"].map((id, i) => ({
        id,
        weddingId: W,
        eventId: EVENT,
        planId: PLAN,
        name: id,
        capacity: FULL,
        sortOrder: i,
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })),
    )
    .run();
  return db;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provideService(DbService, db)));

const compoundTerms = (sql: string) => (sql.match(/\bunion\b/gi)?.length ?? 0) + 1;

describe("seating writes at their largest stay inside D1's statement limits", () => {
  it("binds at most 100 values and joins at most five SELECTs in every statement", async () => {
    const db = fullWedding();
    const seen = recordStatements(db);
    const at = (tableId: string | null, seat: (i: number) => number | null) => (i: number) => ({
      tableId,
      seat: tableId === null ? null : seat(i),
    });
    const moves = (to: ReturnType<typeof at>, was: ReturnType<typeof at>) =>
      ids.map((guestId, i) => ({ guestId, ...to(i), was: was(i) }));
    const nowhere = at(null, () => null);
    const onA = at("stb_a", (i) => i);
    const onB = at("stb_b", (i) => FULL - 1 - i);
    const seatAll = (seats: ReturnType<typeof moves>) =>
      run(db, seatingSeatsService.seatMany({ weddingId: W, planId: PLAN, seats }));

    expect(Exit.isSuccess(await seatAll(moves(onA, nowhere)))).toBe(true);
    expect(Exit.isSuccess(await seatAll(moves(onB, onA)))).toBe(true);
    expect(Exit.isFailure(await seatAll(moves(onA, nowhere)))).toBe(true);
    expect(Exit.isSuccess(await seatAll(moves(nowhere, onB)))).toBe(true);

    const restored = await run(
      db,
      seatingService.restoreTable({
        weddingId: W,
        planId: PLAN,
        name: "Back",
        capacity: FULL,
        kind: "long",
        seatsA: 50,
        sortOrder: 9,
        seats: ids.map((guestId, seat) => ({ guestId, seat })),
      }),
    );
    if (!Exit.isSuccess(restored)) throw new Error("table not put back");
    expect(restored.value.notReseated).toEqual([]);
    const back = restored.value.table.id;
    expect(
      db.select().from(seatingAssignments).where(eq(seatingAssignments.tableId, back)).all(),
    ).toHaveLength(FULL);

    expect(
      Exit.isSuccess(
        await run(db, seatingService.updateTable({ weddingId: W, tableId: back, capacity: 99 })),
      ),
    ).toBe(false);
    expect(
      Exit.isSuccess(
        await run(
          db,
          seatingService.updateTable({
            weddingId: W,
            tableId: back,
            capacity: 99,
            unseat: [ids[FULL - 1]!],
          }),
        ),
      ),
    ).toBe(true);
    const sitting = db
      .select({ guestId: seatingAssignments.guestId, seat: seatingAssignments.seat })
      .from(seatingAssignments)
      .where(eq(seatingAssignments.tableId, back))
      .all();
    expect(sitting).toHaveLength(FULL - 1);
    expect(
      Exit.isSuccess(
        await run(
          db,
          seatingService.removeTable(W, back, {
            expect: [...sitting, { guestId: ids[FULL - 1]!, seat: 0 }],
          }),
        ),
      ),
    ).toBe(false);
    expect(
      Exit.isSuccess(await run(db, seatingService.removeTable(W, back, { expect: sitting }))),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        await run(
          db,
          seatingService.reorderTables(
            W,
            PLAN,
            Array.from({ length: FULL }, (_, i) => `stb_${i}`),
          ),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        await run(
          db,
          seatingService.seat({ weddingId: W, planId: PLAN, guestId: ids[0]!, tableId: "stb_a" }),
        ),
      ),
    ).toBe(true);

    expect(seen.filter((s) => /seating_layout_budget/.test(s.sql)).length).toBeGreaterThan(10);
    const over = seen
      .filter((s) => s.params.length > 100 || compoundTerms(s.sql) > 5)
      .map((s) => `${s.params.length} binds, ${compoundTerms(s.sql)} terms: ${s.sql.slice(0, 80)}`);
    expect(over).toEqual([]);
  });
});
