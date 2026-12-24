import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, guests } from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect, Exit } from "effect";

import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { seatingService } from "../../src/services/seating";
import { seatingSeatsService } from "../../src/services/seating-seats";

interface Captured {
  sql: string;
  params: unknown[];
}

function capture(db: TestDb): Captured[] {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const seen: Captured[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["all", "values", "run", "get"] as const) {
        const original = statement[method].bind(statement) as (...p: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            seen.push({ sql, params });
            return original(...params);
          },
        });
      }
      return statement;
    },
  });
  return seen;
}

function seatingScans(db: TestDb, statements: readonly Captured[]): string[] {
  const scans: string[] = [];
  for (const { sql, params } of statements) {
    if (!/seating_/.test(sql)) continue;
    const plan = db.$client
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as never[])) as Array<{ detail: string }>;
    for (const { detail } of plan) {
      if (/^SCAN (seating_|seat_|plan_|copy_)/.test(detail)) {
        scans.push(`${detail}  ←  ${sql.slice(0, 80)}`);
      }
    }
  }
  return scans;
}

const W = BOOTSTRAP_WEDDING_ID;
const RECEPTION = "9f7a2c14-1b3d-4e5f-8a01-000000000004";

function seeded(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService | EffectDbService>) =>
  Effect.runPromiseExit(
    effect.pipe(
      Effect.provideService(DbService, db),
      Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
    ),
  );

describe("seating statements reach their rows by an index", () => {
  it("S20 for the seats batch, a table put back with its guests, a named delete and a charged table edit", async () => {
    const db = seeded();
    const [ada, bo] = ["Ada", "Bo"].map(
      (name) =>
        db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, name)).get()!.id,
    );
    const made = await run(
      db,
      seatingService.createPlan({ weddingId: W, eventId: RECEPTION, name: "Plan 1" }),
    );
    if (!Exit.isSuccess(made)) throw new Error("plan not created");
    const plan = made.value.id;
    const tables = await run(
      db,
      seatingService.createTables({
        weddingId: W,
        planId: plan,
        tables: [
          { name: "T1", capacity: 4 },
          { name: "T2", capacity: 4 },
        ],
      }),
    );
    if (!Exit.isSuccess(tables)) throw new Error("tables not created");
    const [t1, t2] = tables.value.map((t) => t.id) as [string, string];
    const seen = capture(db);
    const many = (
      seats: ReadonlyArray<
        readonly [string, string | null, number | null, string | null, number | null]
      >,
    ) =>
      run(
        db,
        seatingSeatsService.seatMany({
          weddingId: W,
          planId: plan,
          seats: seats.map(([guestId, tableId, seat, wasTable, wasSeat]) => ({
            guestId,
            tableId,
            seat,
            was: { tableId: wasTable, seat: wasSeat },
          })),
        }),
      );
    expect(
      Exit.isSuccess(
        await many([
          [ada!, t1, 0, null, null],
          [bo!, t1, 1, null, null],
        ]),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        await many([
          [ada!, t2, 1, t1, 0],
          [bo!, t1, 0, t1, 1],
        ]),
      ),
    ).toBe(true);
    expect(Exit.isFailure(await many([[ada!, t1, 0, t1, 3]]))).toBe(true);
    expect(Exit.isSuccess(await many([[ada!, null, null, t2, 1]]))).toBe(true);
    await run(db, seatingService.updateTable({ weddingId: W, tableId: t1, name: "Head" }));
    await run(db, seatingService.updateTable({ weddingId: W, tableId: t1 }));
    await run(db, seatingService.updateTable({ weddingId: W, tableId: t1, capacity: 6 }));
    expect(
      Exit.isFailure(
        await run(db, seatingService.removeTable(W, t1, { expect: [{ guestId: ada!, seat: 0 }] })),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        await run(db, seatingService.removeTable(W, t1, { expect: [{ guestId: bo!, seat: 0 }] })),
      ),
    ).toBe(true);
    const back = await run(
      db,
      seatingService.restoreTable({
        weddingId: W,
        planId: plan,
        name: "T1",
        capacity: 4,
        seats: [
          { guestId: bo!, seat: 0 },
          { guestId: ada!, seat: null },
        ],
      }),
    );
    expect(Exit.isSuccess(back)).toBe(true);
    await run(db, seatingService.chart(W, RECEPTION, plan));

    expect(seen.filter((s) => /seating_/.test(s.sql)).length).toBeGreaterThan(10);
    expect(seatingScans(db, seen)).toEqual([]);
  });
});
