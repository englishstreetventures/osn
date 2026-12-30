import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import {
  events,
  families,
  guestEvents,
  guests,
  seatingAssignments,
  seatingCopyBudget,
  seatingLayoutBudget,
  seatingPlans,
  seatingTables,
  weddingHosts,
  weddings,
  BOOTSTRAP_WEDDING_ID,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createSessionRoutedClient } from "../../src/db/d1-session";
import { createD1Db, DbService } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import { seatingService } from "../../src/services/seating";
import { seatingSeatsService } from "../../src/services/seating-seats";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { Miniflare } from "../test-helpers/miniflare";
import { ownerSeat } from "../test-helpers/wedding";

const PUBLIC_ID = "TESTFAM-AA01";
const FAMILY_ID = "fam1";
const EVENT_A = "evt_a";
const EVENT_B = "evt_b";
const GUEST_1 = "g1";
const GUEST_2 = "g2";

let mf: Miniflare;
let d1: D1Database;
let db: Db;

const MF_TIMEOUT_MS = 30_000;

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

async function seed(): Promise<void> {
  const now = Temporal.Now.instant();
  await db.insert(weddings).values({
    id: BOOTSTRAP_WEDDING_ID,
    slug: "w",
    displayName: "W",
    createdAt: now,
    updatedAt: now,
  });
  await db
    .insert(weddingHosts)
    .values(
      ownerSeat(
        BOOTSTRAP_WEDDING_ID,
        "usr_test",
        Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds - 60_000),
      ),
    );
  await db.insert(events).values([
    {
      id: EVENT_A,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "ceremony",
      name: "Ceremony",
      description: "",
      startAt: "",
      endAt: "",
      timezone: "",
      sortOrder: 0,
    },
    {
      id: EVENT_B,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "reception",
      name: "Reception",
      description: "",
      startAt: "",
      endAt: "",
      timezone: "",
      sortOrder: 1,
    },
  ]);
  await db.insert(families).values({
    id: FAMILY_ID,
    weddingId: BOOTSTRAP_WEDDING_ID,
    publicId: PUBLIC_ID,
    familyName: "Test",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(guests).values([
    {
      id: GUEST_1,
      familyId: FAMILY_ID,
      firstName: "Alice",
      lastName: "Test",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: GUEST_2,
      familyId: FAMILY_ID,
      firstName: "Bob",
      lastName: "Test",
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  await db.insert(guestEvents).values([
    { guestId: GUEST_1, eventId: EVENT_A },
    { guestId: GUEST_1, eventId: EVENT_B },
    { guestId: GUEST_2, eventId: EVENT_A },
  ]);
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const stmt of ddlStatements(DDL)) {
    await d1.prepare(stmt).run();
  }
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
}, MF_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
}, MF_TIMEOUT_MS);

beforeEach(async () => {
  for (const table of [
    seatingAssignments,
    seatingTables,
    seatingPlans,
    seatingCopyBudget,
    seatingLayoutBudget,
    guestEvents,
    guests,
    families,
    events,
    weddings,
  ]) {
    await db.delete(table);
  }
  await seed();
}, MF_TIMEOUT_MS);

describe("seating over real D1 (Miniflare)", () => {
  const PLAN_A = "spl_a";
  const PLAN_B = "spl_b";
  const plan = async (id: string, eventId: string, selected: boolean) => {
    const now = Temporal.Now.instant();
    await db.insert(seatingPlans).values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId,
      name: id,
      selected,
      createdAt: now,
      updatedAt: now,
    });
  };
  const table = async (id: string, eventId: string, capacity: number, planId?: string) => {
    const now = Temporal.Now.instant();
    await db.insert(seatingTables).values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId,
      planId: planId ?? (eventId === EVENT_A ? PLAN_A : PLAN_B),
      name: id,
      capacity,
      createdAt: now,
      updatedAt: now,
    });
  };
  beforeEach(async () => {
    await plan(PLAN_A, EVENT_A, true);
    await plan(PLAN_B, EVENT_B, true);
  }, MF_TIMEOUT_MS);
  const seat = (planId: string, guestId: string, tableId: string | null) =>
    seatingService.seat({ weddingId: BOOTSTRAP_WEDDING_ID, planId, guestId, tableId });
  const chairsIn = async (planId: string) =>
    (
      await db
        .select({
          guestId: seatingAssignments.guestId,
          tableId: seatingAssignments.tableId,
          seat: seatingAssignments.seat,
        })
        .from(seatingAssignments)
        .where(eq(seatingAssignments.planId, planId))
    ).toSorted((a, b) => a.guestId.localeCompare(b.guestId));
  const withdrawnGuest = async () => {
    const now = Temporal.Now.instant();
    await db.insert(families).values({
      id: "fam_d1_gone",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "GONE-D1-0001",
      familyName: "Gone",
      deactivatedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guests).values({
      id: "g_d1_gone",
      familyId: "fam_d1_gone",
      firstName: "Gwen",
      lastName: "Gone",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(guestEvents).values({ guestId: "g_d1_gone", eventId: EVENT_A });
  };

  it("S24 swaps guests at one table and across two in one batch, and a refused batch writes nothing", async () => {
    await table("stb_s1", EVENT_A, 4);
    await table("stb_s2", EVENT_A, 4);
    const many = (
      seats: ReadonlyArray<
        readonly [string, string | null, number | null, string | null, number | null]
      >,
    ) =>
      Effect.runPromiseExit(
        seatingSeatsService
          .seatMany({
            weddingId: BOOTSTRAP_WEDDING_ID,
            planId: PLAN_A,
            seats: seats.map(([guestId, tableId, chair, wasTable, wasSeat]) => ({
              guestId,
              tableId,
              seat: chair,
              was: { tableId: wasTable, seat: wasSeat },
            })),
          })
          .pipe(Effect.provideService(DbService, db)),
      );
    expect(
      (
        await many([
          [GUEST_1, "stb_s1", 0, null, null],
          [GUEST_2, "stb_s1", 1, null, null],
        ])
      )._tag,
    ).toBe("Success");
    expect(
      (
        await many([
          [GUEST_1, "stb_s1", 1, "stb_s1", 0],
          [GUEST_2, "stb_s1", 0, "stb_s1", 1],
        ])
      )._tag,
    ).toBe("Success");
    expect(await chairsIn(PLAN_A)).toEqual([
      { guestId: GUEST_1, tableId: "stb_s1", seat: 1 },
      { guestId: GUEST_2, tableId: "stb_s1", seat: 0 },
    ]);
    expect(
      (
        await many([
          [GUEST_1, "stb_s2", 1, "stb_s1", 1],
          [GUEST_2, "stb_s1", 1, "stb_s1", 0],
        ])
      )._tag,
    ).toBe("Success");
    expect(await chairsIn(PLAN_A)).toEqual([
      { guestId: GUEST_1, tableId: "stb_s2", seat: 1 },
      { guestId: GUEST_2, tableId: "stb_s1", seat: 1 },
    ]);
    const before = await chairsIn(PLAN_A);
    const stale = await many([
      [GUEST_1, "stb_s1", 1, "stb_s2", 1],
      [GUEST_2, "stb_s2", 1, "stb_s1", 0],
    ]);
    expect(stale._tag).toBe("Failure");
    expect(String(stale)).toContain("SeatingChanged");
    const missing = await many([[GUEST_1, "stb_nope", 0, "stb_s2", 1]]);
    expect(String(missing)).toContain("SeatingTableNotFound");
    expect(await chairsIn(PLAN_A)).toEqual(before);
  });

  it("S32 deletes a table only while the guests named sit there exactly", async () => {
    await table("stb_named", EVENT_A, 4);
    await run(
      seatingService.seat({
        weddingId: BOOTSTRAP_WEDDING_ID,
        planId: PLAN_A,
        guestId: GUEST_1,
        tableId: "stb_named",
        seat: 2,
      }),
    );
    await run(seat(PLAN_A, GUEST_2, "stb_named"));
    const remove = (expectList: Array<{ guestId: string; seat: number | null }>) =>
      Effect.runPromiseExit(
        seatingService
          .removeTable(BOOTSTRAP_WEDDING_ID, "stb_named", { expect: expectList })
          .pipe(Effect.provideService(DbService, db)),
      );
    const stale = await remove([{ guestId: GUEST_1, seat: 2 }]);
    expect(String(stale)).toContain("SeatingChanged");
    expect(await chairsIn(PLAN_A)).toEqual([
      { guestId: GUEST_1, tableId: "stb_named", seat: 2 },
      { guestId: GUEST_2, tableId: "stb_named", seat: 0 },
    ]);
    const landed = await remove([
      { guestId: GUEST_2, seat: 0 },
      { guestId: GUEST_1, seat: 2 },
    ]);
    expect(landed._tag).toBe("Success");
    expect(await chairsIn(PLAN_A)).toEqual([]);
    expect(
      await db
        .select({ id: seatingTables.id })
        .from(seatingTables)
        .where(eq(seatingTables.id, "stb_named")),
    ).toEqual([]);
  });

  it("S33 puts a table back with its guests in one batch, leaving out a withdrawn guest", async () => {
    await withdrawnGuest();
    const back = await run(
      seatingService.restoreTable({
        weddingId: BOOTSTRAP_WEDDING_ID,
        planId: PLAN_A,
        name: "Back",
        capacity: 4,
        kind: "long",
        seatsA: 1,
        sortOrder: 3,
        seats: [
          { guestId: GUEST_1, seat: 3 },
          { guestId: "g_d1_gone", seat: 0 },
          { guestId: GUEST_2, seat: null },
        ],
      }),
    );
    expect(back.notReseated).toEqual(["g_d1_gone"]);
    expect(back.table).toMatchObject({ name: "Back", kind: "long", seatsA: 1, sortOrder: 3 });
    expect(await chairsIn(PLAN_A)).toEqual([
      { guestId: GUEST_1, tableId: back.table.id, seat: 3 },
      { guestId: GUEST_2, tableId: back.table.id, seat: null },
    ]);
  });
});
