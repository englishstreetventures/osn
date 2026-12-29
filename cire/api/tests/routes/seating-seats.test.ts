import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  rsvps,
  seatingAssignments,
  seatingFeatures,
  seatingLayoutBudget,
  seatingPlans,
  seatingTables,
  weddingHosts,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { MAX_LAYOUT_ROWS_PER_DAY, MAX_TABLES_PER_PLAN } from "../../src/schemas/seating";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const HELPER = "usr_helper";
const STRANGER = "usr_bob";

const W = BOOTSTRAP_WEDDING_ID;
const REC = "evt_rec";
const CER = "evt_cer";
const OTHER_EVENT = "evt_other";
const PARTY = "evt_party";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildDb(tier: "ivory" | "gold" | "crimson" = "gold"): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const now = Temporal.Now.instant();
  for (const [id, osnProfileId, role] of [
    ["whost_editor", EDITOR, "editor"],
    ["whost_viewer", VIEWER, "viewer"],
    ["whost_helper", HELPER, "helper"],
  ] as const) {
    db.insert(weddingHosts)
      .values({ id, weddingId: W, osnProfileId, addedByOsnProfileId: OWNER, role, createdAt: now })
      .run();
  }
  insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other", owners: [STRANGER] });
  setTier(db, W, tier);
  setTier(db, "wed_other", "gold");

  db.insert(events)
    .values([
      {
        id: REC,
        weddingId: W,
        slug: "reception",
        name: "Reception",
        startAt: "2027-03-01T18:00",
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder: 1,
      },
      {
        id: CER,
        weddingId: W,
        slug: "ceremony",
        name: "Ceremony",
        startAt: "2027-03-01T15:00",
        endAt: "2027-03-01T16:00",
        timezone: "Australia/Sydney",
        sortOrder: 0,
      },
      {
        id: OTHER_EVENT,
        weddingId: "wed_other",
        slug: "reception",
        name: "Other reception",
        startAt: "2027-04-01T18:00",
        endAt: "",
        timezone: "UTC",
        sortOrder: 0,
      },
      {
        id: PARTY,
        weddingId: W,
        slug: "after-party",
        name: "After party",
        startAt: "2027-03-01T23:00",
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder: 2,
      },
    ])
    .run();
  db.insert(seatingPlans)
    .values(
      [
        [REC, W],
        [CER, W],
        [OTHER_EVENT, "wed_other"],
      ].map(([eventId, weddingId]) => ({
        id: PLAN[eventId!]!,
        weddingId: weddingId!,
        eventId: eventId!,
        name: "Plan 1",
        selected: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();

  const family = (id: string, weddingId: string, familyName: string, extra = {}) =>
    db
      .insert(families)
      .values({
        id,
        weddingId,
        publicId: `CODE-${id}`,
        familyName,
        createdAt: now,
        updatedAt: now,
        ...extra,
      })
      .run();
  family("fam_a", W, "Alpha");
  family("fam_host", W, "Host", { kind: "host" });
  family("fam_gone", W, "Gone", { deactivatedAt: now });
  family("fam_c", W, "Charlie");
  family("fam_x", "wed_other", "Xeno");

  const guest = (id: string, familyId: string, firstName: string, sortOrder = 0) =>
    db
      .insert(guests)
      .values({ id, familyId, firstName, lastName: "", sortOrder, createdAt: now, updatedAt: now })
      .run();
  guest("g_ada", "fam_a", "Ada", 0);
  guest("g_bo", "fam_a", "Bo", 1);
  guest("g_host", "fam_host", "Host");
  guest("g_gone", "fam_gone", "Gwen");
  guest("g_cy", "fam_c", "Cy");
  guest("g_xeno", "fam_x", "Xeno");

  db.insert(guestEvents)
    .values([
      { guestId: "g_ada", eventId: REC },
      { guestId: "g_ada", eventId: CER },
      { guestId: "g_bo", eventId: REC },
      { guestId: "g_host", eventId: REC },
      { guestId: "g_host", eventId: CER },
      { guestId: "g_gone", eventId: REC },
      { guestId: "g_cy", eventId: CER },
      { guestId: "g_xeno", eventId: OTHER_EVENT },
      { guestId: "g_ada", eventId: PARTY },
      { guestId: "g_bo", eventId: PARTY },
    ])
    .run();
  db.insert(rsvps)
    .values([
      {
        id: "rsvp_ada",
        guestId: "g_ada",
        eventId: REC,
        status: "attending",
        createdAt: now,
      },
      {
        id: "rsvp_bo",
        guestId: "g_bo",
        eventId: REC,
        status: "declined",
        createdAt: now,
      },
    ])
    .run();
  return db;
}

function setup(
  tier: "ivory" | "gold" | "crimson" = "gold",
  seatingPlanLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
  seatingLayoutLimiter = createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
) {
  const db = buildDb(tier);
  const exportLimiter = createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 });
  return {
    db,
    app: createApp(db, {
      osnTestKey: auth.key,
      seatingPlanLimiter,
      seatingLayoutLimiter,
      exportLimiter,
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
    }),
  };
}
type App = ReturnType<typeof setup>["app"];

async function req(
  app: App,
  method: string,
  path: string,
  profileId: string | undefined,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

const base = `/api/organiser/weddings/${W}`;
const theirBase = "/api/organiser/weddings/wed_other";
const PLAN: Record<string, string> = {
  [REC]: "spl_rec",
  [CER]: "spl_cer",
  [OTHER_EVENT]: "spl_other",
};
const planOf = (eventId: string) => PLAN[eventId] ?? `spl_none_${eventId}`;
const chartPath = (eventId: string, planId?: string) =>
  `${base}/seating/events/${eventId}${planId ? `?plan=${planId}` : ""}`;
const plansPath = (eventId: string) => `${base}/seating/events/${eventId}/plans`;
const planPath = (planId: string) => `${base}/seating/plans/${planId}`;
const tablesPath = (eventId: string) => `${base}/seating/plans/${planOf(eventId)}/tables`;
const tablePath = (tableId: string) => `${base}/seating/tables/${tableId}`;
const seatPath = (eventId: string, guestId: string) =>
  `${base}/seating/plans/${planOf(eventId)}/guests/${guestId}`;

interface TableDto {
  id: string;
  name: string;
  capacity: number;
  sortOrder: number;
  kind: string;
  xCm: number | null;
  yCm: number | null;
  rotation: number;
  seatsA: number | null;
}
interface GuestDto {
  id: string;
  householdId: string;
  firstName: string;
  lastName: string;
  rsvp: string | null;
  withdrawn: boolean;
  tableId: string | null;
  seat: number | null;
}
interface PlanDto {
  id: string;
  name: string;
  selected: boolean;
  room: { ratio: string; widthCm: number | null; lengthCm: number | null };
}
interface FeatureDto {
  id: string;
  kind: string;
  name: string;
  xCm: number;
  yCm: number;
  rotation: number;
  widthCm: number;
  lengthCm: number;
}
interface ChartDto {
  event: { id: string; name: string };
  plans: PlanDto[];
  planId: string | null;
  tables: TableDto[];
  guests: GuestDto[];
  households: Array<{ id: string; name: string }>;
  features: FeatureDto[];
}

async function createTable(
  app: App,
  eventId: string,
  name: string,
  capacity = 8,
  planId = planOf(eventId),
) {
  const res = await req(app, "POST", `${planPath(planId)}/tables`, EDITOR, { name, capacity });
  expect(res.status).toBe(200);
  return ((await res.json()) as { table: TableDto }).table;
}

async function chart(app: App, eventId: string, as = EDITOR, planId?: string): Promise<ChartDto> {
  const res = await req(app, "GET", chartPath(eventId, planId), as);
  expect(res.status).toBe(200);
  return (await res.json()) as ChartDto;
}

async function createPlan(app: App, eventId: string, name: string, copyFrom?: string) {
  const res = await req(app, "POST", plansPath(eventId), EDITOR, { name, copyFrom });
  expect(res.status).toBe(200);
  return ((await res.json()) as { plan: PlanDto }).plan;
}

function plansIn(db: TestDb, eventId: string) {
  const plans = db
    .select()
    .from(seatingPlans)
    .where(eq(seatingPlans.eventId, eventId))
    .all()
    .toSorted((a, b) => a.id.localeCompare(b.id));
  return plans.map((plan) => {
    const tables = db
      .select()
      .from(seatingTables)
      .where(eq(seatingTables.planId, plan.id))
      .all()
      .toSorted((a, b) => a.sortOrder - b.sortOrder);
    const names = new Map(tables.map((t) => [t.id, t.name]));
    const seats = db
      .select()
      .from(seatingAssignments)
      .where(eq(seatingAssignments.planId, plan.id))
      .all()
      .map((s) => `${s.guestId}@${names.get(s.tableId) ?? "?"}`)
      .toSorted();
    return {
      id: plan.id,
      name: plan.name,
      selected: plan.selected,
      tables: tables.map((t) => `${t.name}/${t.capacity}`),
      seats,
    };
  });
}

async function seatTheirGuest(app: App) {
  const created = await req(
    app,
    "POST",
    `${theirBase}/seating/plans/${PLAN[OTHER_EVENT]}/tables`,
    STRANGER,
    { name: "Their table", capacity: 8 },
  );
  const table = ((await created.json()) as { table: TableDto }).table;
  const seated = await req(
    app,
    "PUT",
    `${theirBase}/seating/plans/${PLAN[OTHER_EVENT]}/guests/g_xeno`,
    STRANGER,
    { tableId: table.id },
  );
  expect(seated.status).toBe(200);
  return table;
}

const seatsByPlan = (db: TestDb, eventId: string) =>
  Object.fromEntries(plansIn(db, eventId).map((plan) => [plan.id, plan.seats]));

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

const tableRow = (db: TestDb, tableId: string) =>
  db.select().from(seatingTables).where(eq(seatingTables.id, tableId)).get()!;

function layoutState(db: TestDb) {
  return {
    plans: db.select().from(seatingPlans).all(),
    tables: db.select().from(seatingTables).all(),
    features: db.select().from(seatingFeatures).all(),
  };
}

const today = () => epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds).slice(0, 10);
const spentToday = (db: TestDb, weddingId = W) =>
  db
    .select({ spent: seatingLayoutBudget.spent })
    .from(seatingLayoutBudget)
    .where(and(eq(seatingLayoutBudget.day, today()), eq(seatingLayoutBudget.weddingId, weddingId)))
    .get()?.spent ?? 0;
function setSpent(db: TestDb, spent: number, weddingId = W, day = today()) {
  db.insert(seatingLayoutBudget)
    .values({ weddingId, day, spent })
    .onConflictDoUpdate({
      target: [seatingLayoutBudget.day, seatingLayoutBudget.weddingId],
      set: { spent },
    })
    .run();
}
function fillTables(db: TestDb, n: number, planId = PLAN[REC]!) {
  const now = Temporal.Now.instant();
  db.insert(seatingTables)
    .values(
      Array.from({ length: n }, (_, i) => ({
        id: `stb_fill_${i}`,
        weddingId: W,
        eventId: REC,
        planId,
        name: `T${i}`,
        capacity: 8,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
}

const seatsPath = (planId: string) => `${planPath(planId)}/seats`;
type At = readonly [string | null, number | null];
const shift = (guestId: string, to: At, was: At) => ({
  guestId,
  tableId: to[0],
  seat: to[1],
  was: { tableId: was[0], seat: was[1] },
});
const putSeats = (app: App, seats: unknown, planId = PLAN[REC]!, as = EDITOR) =>
  req(app, "PUT", seatsPath(planId), as, { seats });

function inviteGuests(db: TestDb, ids: readonly string[], familyId = "fam_c", eventId = REC) {
  const now = Temporal.Now.instant();
  ids.forEach((id, i) => {
    db.insert(guests)
      .values({
        id,
        familyId,
        firstName: id.slice(2),
        lastName: "",
        sortOrder: 10 + i,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guestEvents).values({ guestId: id, eventId }).run();
  });
}

function sit(db: TestDb, guestId: string, tableId: string, seat: number | null) {
  db.insert(seatingAssignments)
    .values({
      tableId,
      planId: PLAN[REC]!,
      eventId: REC,
      guestId,
      seat,
      createdAt: Temporal.Now.instant(),
    })
    .run();
}

const seatRows = (db: TestDb) =>
  db
    .select()
    .from(seatingAssignments)
    .all()
    .toSorted((a, b) => a.guestId.localeCompare(b.guestId) || a.tableId.localeCompare(b.tableId));

const chairOf = (db: TestDb, guestId: string, planId = PLAN[REC]!) => {
  const row = db
    .select({ tableId: seatingAssignments.tableId, seat: seatingAssignments.seat })
    .from(seatingAssignments)
    .where(and(eq(seatingAssignments.planId, planId), eq(seatingAssignments.guestId, guestId)))
    .get();
  return row ? [row.tableId, row.seat] : null;
};

describe("seating — several seats at once", () => {
  it("S1 swaps two guests at one table in one write", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    const chair = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "chair" });
    const was = await chair();
    const res = await putSeats(app, [
      shift("g_ada", [t.id, 1], [t.id, 0]),
      shift("g_bo", [t.id, 0], [t.id, 1]),
    ]);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      seats: [
        { guestId: "g_ada", tableId: t.id, seat: 1 },
        { guestId: "g_bo", tableId: t.id, seat: 0 },
      ],
    });
    expect(chairOf(db, "g_ada")).toEqual([t.id, 1]);
    expect(chairOf(db, "g_bo")).toEqual([t.id, 0]);
    expect(await chair()).toBe(was + 2);
  });

  it("S2 swaps two guests across tables, the same chair number at each, keeping both chairs", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    sit(db, "g_ada", one.id, 2);
    sit(db, "g_bo", two.id, 2);
    const moved = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "move" });
    const was = await moved();
    const res = await putSeats(app, [
      shift("g_ada", [two.id, 2], [one.id, 2]),
      shift("g_bo", [one.id, 2], [two.id, 2]),
    ]);
    expect(res.status).toBe(200);
    expect(chairOf(db, "g_ada")).toEqual([two.id, 2]);
    expect(chairOf(db, "g_bo")).toEqual([one.id, 2]);
    expect(await moved()).toBe(was + 2);
    const again = await putSeats(app, [
      shift("g_ada", [one.id, 3], [two.id, 2]),
      shift("g_bo", [two.id, 0], [one.id, 2]),
    ]);
    expect(again.status).toBe(200);
    expect(chairOf(db, "g_ada")).toEqual([one.id, 3]);
    expect(chairOf(db, "g_bo")).toEqual([two.id, 0]);
  });

  it("S3 turns three guests round one table in one write", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di"]);
    const t = await createTable(app, REC, "Table 1", 3);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    sit(db, "g_di", t.id, 2);
    const res = await putSeats(app, [
      shift("g_ada", [t.id, 1], [t.id, 0]),
      shift("g_bo", [t.id, 2], [t.id, 1]),
      shift("g_di", [t.id, 0], [t.id, 2]),
    ]);
    expect(res.status).toBe(200);
    expect(["g_ada", "g_bo", "g_di"].map((g) => chairOf(db, g))).toEqual([
      [t.id, 1],
      [t.id, 2],
      [t.id, 0],
    ]);
  });

  it("S4 seats a party of three new to the plan in its plan and event, at their chairs", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di", "g_ed", "g_flo"]);
    const t = await createTable(app, REC, "Table 1", 8);
    const alt = await createPlan(app, REC, "Alt");
    const seated = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "seat" });
    const was = await seated();
    const res = await putSeats(app, [
      shift("g_di", [t.id, 3], [null, null]),
      shift("g_ed", [t.id, 4], [null, null]),
      shift("g_flo", [t.id, 5], [null, null]),
    ]);
    expect(res.status).toBe(200);
    expect(
      seatRows(db).map((r) => [r.guestId, r.tableId === t.id, r.planId, r.eventId, r.seat]),
    ).toEqual([
      ["g_di", true, PLAN[REC], REC, 3],
      ["g_ed", true, PLAN[REC], REC, 4],
      ["g_flo", true, PLAN[REC], REC, 5],
    ]);
    expect(seatsByPlan(db, REC)[alt.id]).toEqual([]);
    expect(await seated()).toBe(was + 3);
  });

  it("S5 unseats one guest and seats another in the chair they left, in one write", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    const unseated = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "unseat" });
    const was = await unseated();
    const res = await putSeats(app, [
      shift("g_ada", [null, null], [t.id, 0]),
      shift("g_bo", [t.id, 0], [null, null]),
    ]);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      seats: [
        { guestId: "g_ada", tableId: null, seat: null },
        { guestId: "g_bo", tableId: t.id, seat: 0 },
      ],
    });
    expect(chairOf(db, "g_ada")).toBeNull();
    expect(chairOf(db, "g_bo")).toEqual([t.id, 0]);
    expect(await unseated()).toBe(was + 1);
  });

  it("S6 refuses a write whose guest moved since it was read, writes nothing, and charges it", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 1);
    sit(db, "g_bo", t.id, 3);
    const before = seatRows(db);
    const spent = spentToday(db);
    const refused = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "seating_changed" });
    const was = await refused();
    const res = await putSeats(app, [
      shift("g_ada", [t.id, 2], [t.id, 0]),
      shift("g_bo", [t.id, 0], [t.id, 3]),
    ]);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seating_changed");
    expect(seatRows(db)).toEqual(before);
    expect(spentToday(db)).toBe(spent + 11);
    expect(await refused()).toBe(was + 1);
    const unseated = await putSeats(app, [shift("g_ada", [t.id, 2], [null, null])]);
    expect(await errorOf(unseated)).toBe("seating_changed");
    const gone = await putSeats(app, [shift("g_di_none", [t.id, 2], [t.id, 0])]);
    expect(gone.status).toBe(404);
    expect(seatRows(db)).toEqual(before);
  });

  it("S7 answers a repeat of a write that landed with 200, and neither writes nor counts it", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    const swap = [shift("g_ada", [t.id, 1], [t.id, 0]), shift("g_bo", [t.id, 0], [t.id, 1])];
    expect((await putSeats(app, swap)).status).toBe(200);
    const after = seatRows(db);
    const chair = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "chair" });
    const was = await chair();
    const again = await putSeats(app, swap);
    expect(again.status).toBe(200);
    expect(await jsonBody(again)).toEqual({
      seats: [
        { guestId: "g_ada", tableId: t.id, seat: 1 },
        { guestId: "g_bo", tableId: t.id, seat: 0 },
      ],
    });
    expect(seatRows(db)).toEqual(after);
    expect(await chair()).toBe(was);
  });

  it("S7b answers a repeat of a write that filled a table exactly with 200", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di", "g_ed"]);
    const t = await createTable(app, REC, "Pair", 2);
    const party = [shift("g_di", [t.id, 0], [null, null]), shift("g_ed", [t.id, 1], [null, null])];
    expect((await putSeats(app, party)).status).toBe(200);
    const again = await putSeats(app, party);
    expect(again.status).toBe(200);
    expect([chairOf(db, "g_di"), chairOf(db, "g_ed")]).toEqual([
      [t.id, 0],
      [t.id, 1],
    ]);
  });

  it("S8 refuses a chair a guest outside the write holds, and writes nothing", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_bo", t.id, 1);
    const before = seatRows(db);
    const refused = () => counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "chair_taken" });
    const was = await refused();
    const res = await putSeats(app, [shift("g_ada", [t.id, 1], [null, null])]);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("chair_taken");
    expect(seatRows(db)).toEqual(before);
    expect(await refused()).toBe(was + 1);
  });

  it("S9 refuses a chair at or past the table's capacity", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const res = await putSeats(app, [shift("g_ada", [t.id, 4], [null, null])]);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seat_out_of_range");
    expect(seatRows(db)).toEqual([]);
    expect((await putSeats(app, [shift("g_ada", [t.id, 3], [null, null])])).status).toBe(200);
  });

  it("S10 answers 404 for a table of another plan, event or wedding, or none", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    const cer = await createTable(app, CER, "Ceremony row");
    const alt = await createPlan(app, REC, "Alt");
    const altTable = await createTable(app, REC, "Alt table", 8, alt.id);
    const theirs = await seatTheirGuest(app);
    const before = seatRows(db);
    for (const tableId of [cer.id, altTable.id, theirs.id, "stb_nope"]) {
      const res = await putSeats(app, [
        shift("g_ada", [t.id, 1], [t.id, 0]),
        shift("g_bo", [tableId, 0], [null, null]),
      ]);
      expect({ tableId, status: res.status }).toEqual({ tableId, status: 404 });
      expect(await errorOf(res)).toBe("table_not_found");
    }
    expect(seatRows(db)).toEqual(before);
  });

  it("S11 answers 404 for another wedding's plan or an unknown one", async () => {
    const { app, db } = setup();
    const theirs = await seatTheirGuest(app);
    const before = seatRows(db);
    for (const planId of [PLAN[OTHER_EVENT]!, "spl_nope"]) {
      const res = await putSeats(app, [shift("g_xeno", [null, null], [theirs.id, 0])], planId);
      expect({ planId, status: res.status }).toEqual({ planId, status: 404 });
      expect(await errorOf(res)).toBe("plan_not_found");
    }
    expect(seatRows(db)).toEqual(before);
  });

  it("S12 answers 404 for a guest of another wedding, one not invited to the event, or the host household", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    for (const guestId of ["g_xeno", "g_cy", "g_host", "g_nope"]) {
      const res = await putSeats(app, [
        shift("g_ada", [t.id, 0], [null, null]),
        shift(guestId, [t.id, 1], [null, null]),
      ]);
      expect({ guestId, status: res.status }).toEqual({ guestId, status: 404 });
      expect(await errorOf(res)).toBe("guest_not_found");
    }
    expect(seatRows(db)).toEqual([]);
  });

  it("S13 refuses to seat a withdrawn household's guest, and lets one already seated be unseated", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const res = await putSeats(app, [shift("g_gone", [t.id, 0], [null, null])]);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("household_withdrawn");
    expect(seatRows(db)).toEqual([]);
    sit(db, "g_gone", t.id, 1);
    const moved = await putSeats(app, [shift("g_gone", [t.id, 2], [t.id, 1])]);
    expect(await errorOf(moved)).toBe("household_withdrawn");
    const unseat = await putSeats(app, [shift("g_gone", [null, null], [t.id, 1])]);
    expect(unseat.status).toBe(200);
    expect(seatRows(db)).toEqual([]);
  });

  it("S14 refuses a malformed write with 400, writes nothing and charges nothing", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 8);
    sit(db, "g_ada", t.id, 0);
    const before = seatRows(db);
    const spent = spentToday(db);
    const ok = shift("g_bo", [t.id, 1], [null, null]);
    const many = Array.from({ length: 101 }, (_, i) =>
      shift(`g_many_${i}`, [t.id, i % 8], [null, null]),
    );
    for (const body of [
      { seats: [] },
      {},
      { seats: many },
      { seats: [ok, shift("g_bo", [t.id, 2], [null, null])] },
      { seats: [ok, shift("g_ada", [t.id, 1], [t.id, 0])] },
      { seats: [shift("g_bo", [null, 0], [null, null])] },
      { seats: [shift("g_bo", [t.id, -1], [null, null])] },
      { seats: [shift("g_bo", [t.id, 1.5], [null, null])] },
      { seats: [shift("g_bo", [t.id, 100], [null, null])] },
      { seats: [shift("g_bo", [t.id, 1], [null, 0])] },
      { seats: [shift("g_bo", [t.id, 1], ["stb_a;b", null])] },
      { seats: [{ guestId: "g_bo", tableId: t.id, seat: 1 }] },
      { seats: [shift("g bo", [t.id, 1], [null, null])] },
      { seats: [{ ...ok, tableId: undefined }] },
      "not json",
    ]) {
      const res = await req(app, "PUT", seatsPath(PLAN[REC]!), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect(seatRows(db)).toEqual(before);
    expect(spentToday(db)).toBe(spent);
    const hundred = Array.from({ length: 100 }, (_, i) =>
      shift(`g_many_${i}`, [null, null], [null, null]),
    );
    expect((await putSeats(app, hundred)).status).not.toBe(400);
  });

  it("S22 gives a guest with no chair at a table a chair there", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, null);
    const res = await putSeats(app, [shift("g_ada", [t.id, 2], [t.id, null])]);
    expect(res.status).toBe(200);
    expect(chairOf(db, "g_ada")).toEqual([t.id, 2]);
  });

  it("S23 reads a chair past the capacity as no chair, and no chair as no wildcard", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 7);
    sit(db, "g_bo", t.id, 2);
    const stale = await putSeats(app, [shift("g_bo", [t.id, 3], [t.id, null])]);
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe("seating_changed");
    expect(chairOf(db, "g_bo")).toEqual([t.id, 2]);
    const res = await putSeats(app, [shift("g_ada", [t.id, 1], [t.id, null])]);
    expect(res.status).toBe(200);
    expect(chairOf(db, "g_ada")).toEqual([t.id, 1]);
  });

  it("S28 moves a guest with no chair to another table, and the reverse puts them back with none", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    sit(db, "g_ada", one.id, null);
    const there = await putSeats(app, [shift("g_ada", [two.id, 0], [one.id, null])]);
    expect(there.status).toBe(200);
    expect(chairOf(db, "g_ada")).toEqual([two.id, 0]);
    const back = await putSeats(app, [shift("g_ada", [one.id, null], [two.id, 0])]);
    expect(back.status).toBe(200);
    expect(await jsonBody(back)).toEqual({
      seats: [{ guestId: "g_ada", tableId: one.id, seat: null }],
    });
    expect(chairOf(db, "g_ada")).toEqual([one.id, null]);
  });

  it("S29 refuses to fill a table past its capacity, counting guests with no chair, and charges it", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di", "g_ed", "g_flo"]);
    const t = await createTable(app, REC, "Pair", 2);
    sit(db, "g_di", t.id, 0);
    sit(db, "g_ed", t.id, null);
    const before = seatRows(db);
    const spent = spentToday(db);
    const refused = () => counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "table_full" });
    const was = await refused();
    const res = await putSeats(app, [shift("g_flo", [t.id, 1], [null, null])]);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("table_full");
    expect(seatRows(db)).toEqual(before);
    expect(spentToday(db)).toBe(spent + 6);
    expect(await refused()).toBe(was + 1);
    const chairless = await putSeats(app, [shift("g_flo", [t.id, null], [null, null])]);
    expect(await errorOf(chairless)).toBe("table_full");
    expect(seatRows(db)).toEqual(before);
  });

  it("S30 swaps two guests between two full tables", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "One", 1);
    const two = await createTable(app, REC, "Two", 1);
    sit(db, "g_ada", one.id, 0);
    sit(db, "g_bo", two.id, 0);
    const res = await putSeats(app, [
      shift("g_ada", [two.id, 0], [one.id, 0]),
      shift("g_bo", [one.id, 0], [two.id, 0]),
    ]);
    expect(res.status).toBe(200);
    expect([chairOf(db, "g_ada"), chairOf(db, "g_bo")]).toEqual([
      [two.id, 0],
      [one.id, 0],
    ]);
  });
});

describe("seating — seat writes spend the layout budget and limiter", () => {
  it("S15 refuses a write past the day's ceiling, writing and charging nothing, and takes one that fits exactly", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const two = [shift("g_ada", [t.id, 0], [null, null]), shift("g_bo", [t.id, 1], [null, null])];
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 10);
    const res = await putSeats(app, two);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("layout_budget");
    expect(seatRows(db)).toEqual([]);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY - 10);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 11);
    expect((await putSeats(app, two)).status).toBe(200);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
    expect(seatRows(db)).toHaveLength(2);
  });

  it("S16 charges five a guest and one for the count, landed or refused", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di"]);
    const t = await createTable(app, REC, "Table 1", 4);
    const start = spentToday(db);
    const three = [
      shift("g_ada", [t.id, 0], [null, null]),
      shift("g_bo", [t.id, 1], [null, null]),
      shift("g_di", [t.id, 2], [null, null]),
    ];
    expect((await putSeats(app, three)).status).toBe(200);
    expect(spentToday(db)).toBe(start + 16);
    expect((await putSeats(app, [shift("g_ada", [t.id, 1], [t.id, 0])])).status).toBe(409);
    expect(spentToday(db)).toBe(start + 22);
  });

  it("S17 charges a single seat, unseat, event seat and either reorder what they can write", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    const three = await createTable(app, REC, "Table 3", 4);
    const charged = async (run: () => Promise<Response>) => {
      const before = spentToday(db);
      const res = await run();
      expect(res.status).toBe(200);
      return spentToday(db) - before;
    };
    expect(
      await charged(() => req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id })),
    ).toBe(5);
    expect(
      await charged(() => req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: null })),
    ).toBe(5);
    expect(
      await charged(() =>
        req(app, "PUT", `${base}/seating/events/${REC}/guests/g_bo`, EDITOR, { tableId: two.id }),
      ),
    ).toBe(5);
    const order = { orderedIds: [three.id, one.id, two.id] };
    expect(
      await charged(() => req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, order)),
    ).toBe(4);
    expect(
      await charged(() =>
        req(app, "PATCH", `${base}/seating/events/${REC}/tables/reorder`, EDITOR, {
          orderedIds: [one.id, two.id],
        }),
      ),
    ).toBe(3);
  });

  it("S18 answers the budget first once the day is spent, and writes nothing", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY);
    const before = { seats: seatRows(db), layout: layoutState(db) };
    for (const [method, path, body] of [
      ["PUT", seatPath(REC, "g_bo"), { tableId: t.id }],
      ["PUT", seatPath(REC, "g_bo"), { tableId: "stb_nope" }],
      ["PUT", seatPath(REC, "g_nope"), { tableId: t.id }],
      ["PUT", seatPath(REC, "g_ada"), { tableId: null }],
      ["PUT", `${base}/seating/events/${REC}/guests/g_bo`, { tableId: t.id }],
      ["PUT", seatsPath(PLAN[REC]!), { seats: [shift("g_bo", [t.id, 1], [null, null])] }],
      ["PUT", seatsPath(PLAN[REC]!), { seats: [shift("g_bo", ["stb_nope", 1], [null, null])] }],
      ["PUT", seatsPath("spl_nope"), { seats: [shift("g_bo", [t.id, 1], [null, null])] }],
      ["PATCH", `${tablesPath(REC)}/reorder`, { orderedIds: [t.id] }],
      ["PATCH", `${base}/seating/events/${REC}/tables/reorder`, { orderedIds: [t.id] }],
      ["PATCH", tablePath(t.id), { name: "Renamed" }],
      ["PATCH", tablePath("stb_nope"), { name: "Renamed" }],
      ["PATCH", tablePath(t.id), { capacity: 6 }],
      ["PATCH", tablePath(t.id), {}],
      ["DELETE", tablePath(t.id), { expect: [{ guestId: "g_ada", seat: 0 }] }],
      [
        "POST",
        tablesPath(REC),
        { name: "Back", capacity: 4, seats: [{ guestId: "g_bo", seat: 0 }] },
      ],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ path, body, status: res.status }).toEqual({ path, body, status: 409 });
      expect(await errorOf(res)).toBe("layout_budget");
    }
    expect({ seats: seatRows(db), layout: layoutState(db) }).toEqual(before);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
  });

  it("S19 limits each person's seat, seats, reorder and table writes, and leaves plan writes alone", async () => {
    const t = "stb_x";
    const routes = [
      ["PUT", seatPath(REC, "g_ada"), { tableId: t }],
      ["PUT", `${base}/seating/events/${REC}/guests/g_ada`, { tableId: t }],
      ["PUT", seatsPath(PLAN[REC]!), { seats: [shift("g_ada", [t, 0], [null, null])] }],
      ["PATCH", `${tablesPath(REC)}/reorder`, { orderedIds: [t] }],
      ["PATCH", `${base}/seating/events/${REC}/tables/reorder`, { orderedIds: [t] }],
      ["PATCH", tablePath(t), { name: "Renamed" }],
    ] as const;
    for (const [method, path, body] of routes) {
      const { app } = setup(
        "gold",
        createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      );
      const first = await req(app, method, path, VIEWER, body);
      expect({ path, status: first.status }).toEqual({ path, status: 403 });
      const second = await req(app, method, path, VIEWER, body);
      expect({ path, status: second.status }).toEqual({ path, status: 429 });
      const plan = await req(app, "PATCH", planPath(PLAN[REC]!), EDITOR, { name: "Renamed" });
      expect({ path, status: plan.status }).toEqual({ path, status: 200 });
      const again = await req(app, "PATCH", planPath(PLAN[REC]!), EDITOR, { name: "Again" });
      expect({ path, status: again.status }).toEqual({ path, status: 200 });
    }
  });

  it("S21 answers 401 without a session, 403 to a viewer and 402 below Gold on the seats write", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const body = { seats: [shift("g_ada", [t.id, 0], [null, null])] };
    expect((await req(app, "PUT", seatsPath(PLAN[REC]!), undefined, body)).status).toBe(401);
    for (const who of [VIEWER, HELPER, STRANGER]) {
      const res = await req(app, "PUT", seatsPath(PLAN[REC]!), who, body);
      expect({ who, status: res.status }).toEqual({ who, status: 403 });
    }
    expect(await errorOf(await req(app, "PUT", seatsPath(PLAN[REC]!), VIEWER, body))).toBe(
      "read_only_role",
    );
    expect(seatRows(db)).toEqual([]);
    const { app: ivory } = setup("ivory");
    const res = await req(ivory, "PUT", seatsPath(PLAN[REC]!), OWNER, {
      seats: [shift("g_ada", ["stb_x", 0], [null, null])],
    });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "gold" });
  });

  it("S31a charges a rename two and an empty patch one", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    let spent = spentToday(db);
    expect((await req(app, "PATCH", tablePath(t.id), EDITOR, { name: "Head" })).status).toBe(200);
    expect(spentToday(db)).toBe(spent + 2);
    spent = spentToday(db);
    expect((await req(app, "PATCH", tablePath(t.id), EDITOR, {})).status).toBe(200);
    expect(spentToday(db)).toBe(spent + 1);
    spent = spentToday(db);
    expect((await req(app, "PATCH", tablePath("stb_nope"), EDITOR, { name: "X" })).status).toBe(
      404,
    );
    expect(spentToday(db)).toBe(spent + 2);
  });

  it("S31b refuses a capacity change past the ceiling before it renumbers, and takes one that fits exactly", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    const before = { seats: seatRows(db), table: tableRow(db, t.id) };
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 11);
    const res = await req(app, "PATCH", tablePath(t.id), EDITOR, { capacity: 6 });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("layout_budget");
    expect({ seats: seatRows(db), table: tableRow(db, t.id) }).toEqual(before);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY - 9);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 12);
    const fits = await req(app, "PATCH", tablePath(t.id), EDITOR, { capacity: 6 });
    expect(fits.status).toBe(200);
    expect(tableRow(db, t.id)?.capacity).toBe(6);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
  });
});

describe("seating — a table put back, and a delete that names who sits there", () => {
  const restoreBody = {
    name: "Round 4",
    capacity: 4,
    kind: "long",
    xCm: 400,
    yCm: 300,
    rotation: 90,
    seatsA: 1,
    sortOrder: 7,
  };

  it("S25 makes a table with its side split and place in the order, and refuses a bad one", async () => {
    const { app, db } = setup();
    const res = await req(app, "POST", tablesPath(REC), EDITOR, { ...restoreBody, seats: [] });
    expect(res.status).toBe(200);
    const { table, notReseated } = (await res.json()) as {
      table: TableDto;
      notReseated: string[];
    };
    expect({ ...table, id: table.id.startsWith("stb_") }).toEqual({
      id: true,
      name: "Round 4",
      capacity: 4,
      sortOrder: 7,
      kind: "long",
      xCm: 400,
      yCm: 300,
      rotation: 90,
      seatsA: 1,
    });
    expect(notReseated).toEqual([]);
    expect(tableRow(db, table.id)).toMatchObject({ seatsA: 1, sortOrder: 7, planId: PLAN[REC] });
    const spent = spentToday(db);
    for (const body of [
      { ...restoreBody, kind: "round", seats: [] },
      { ...restoreBody, seatsA: 5, seats: [] },
      { ...restoreBody, seatsA: -1, seats: [] },
      { ...restoreBody, sortOrder: -1, seats: [] },
      { ...restoreBody, sortOrder: 1_000_001, seats: [] },
      { ...restoreBody, sortOrder: 1.5, seats: [] },
      { ...restoreBody, seats: [{ guestId: "g_ada", seat: 4 }] },
      {
        ...restoreBody,
        seats: [
          { guestId: "g_ada", seat: 0 },
          { guestId: "g_ada", seat: 1 },
        ],
      },
      {
        ...restoreBody,
        seats: [
          { guestId: "g_ada", seat: 0 },
          { guestId: "g_bo", seat: 0 },
        ],
      },
      {
        ...restoreBody,
        capacity: 1,
        seatsA: 1,
        seats: [
          { guestId: "g_ada", seat: 0 },
          { guestId: "g_bo", seat: null },
        ],
      },
      { ...restoreBody, seats: [{ guestId: "g a", seat: 0 }] },
      { ...restoreBody, seats: "none" },
    ]) {
      const bad = await req(app, "POST", tablesPath(REC), EDITOR, body);
      expect({ body, status: bad.status }).toEqual({ body, status: 400 });
    }
    expect(spentToday(db)).toBe(spent);
    const theirs = await req(app, "POST", `${planPath(PLAN[OTHER_EVENT]!)}/tables`, EDITOR, {
      ...restoreBody,
      seats: [],
    });
    expect(await errorOf(theirs)).toBe("plan_not_found");
    fillTables(db, MAX_TABLES_PER_PLAN - 1);
    const full = await req(app, "POST", tablesPath(REC), EDITOR, { ...restoreBody, seats: [] });
    expect(await errorOf(full)).toBe("table_limit");
  });

  it("S33 puts a table back with its guests in one write, leaving out and naming one withdrawn or seated since", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di"]);
    const elsewhere = await createTable(app, REC, "Elsewhere", 4);
    sit(db, "g_di", elsewhere.id, 0);
    const spent = spentToday(db);
    const res = await req(app, "POST", tablesPath(REC), EDITOR, {
      ...restoreBody,
      seats: [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_gone", seat: 1 },
        { guestId: "g_bo", seat: null },
        { guestId: "g_di", seat: 2 },
      ],
    });
    expect(res.status).toBe(200);
    const { table, notReseated } = (await res.json()) as {
      table: TableDto;
      notReseated: string[];
    };
    expect(notReseated).toEqual(["g_gone", "g_di"]);
    expect([chairOf(db, "g_ada"), chairOf(db, "g_bo"), chairOf(db, "g_di")]).toEqual([
      [table.id, 0],
      [table.id, null],
      [elsewhere.id, 0],
    ]);
    expect(chairOf(db, "g_gone")).toBeNull();
    expect(spentToday(db)).toBe(spent + 25);
    const seated = () => counterValue(CIRE_METRICS.seatingSeatWrite, { action: "seat" });
    const was = await seated();
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 9);
    const over = await req(app, "POST", tablesPath(REC), EDITOR, {
      ...restoreBody,
      seats: [{ guestId: "g_ada", seat: 0 }],
    });
    expect(await errorOf(over)).toBe("layout_budget");
    expect(await seated()).toBe(was);
  });

  it("S33b leaves out and names a guest no longer invited to the event, or of another wedding", async () => {
    const { app, db } = setup();
    const res = await req(app, "POST", tablesPath(REC), EDITOR, {
      ...restoreBody,
      seats: [
        { guestId: "g_cy", seat: 0 },
        { guestId: "g_xeno", seat: 1 },
        { guestId: "g_host", seat: 2 },
        { guestId: "g_ada", seat: 3 },
      ],
    });
    expect(res.status).toBe(200);
    const { table, notReseated } = (await res.json()) as {
      table: TableDto;
      notReseated: string[];
    };
    expect(notReseated).toEqual(["g_cy", "g_xeno", "g_host"]);
    expect(seatRows(db).map((r) => [r.guestId, r.tableId === table.id, r.seat])).toEqual([
      ["g_ada", true, 3],
    ]);
  });

  it("S32 deletes a table only while the guests named sit there exactly, and refuses a stale list", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    const before = { seats: seatRows(db), table: tableRow(db, t.id) };
    const spent = spentToday(db);
    for (const expectList of [
      [{ guestId: "g_ada", seat: 0 }],
      [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_bo", seat: 2 },
      ],
      [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_bo", seat: null },
      ],
      [],
    ]) {
      const res = await req(app, "DELETE", tablePath(t.id), EDITOR, { expect: expectList });
      expect({ expectList, status: res.status }).toEqual({ expectList, status: 409 });
      expect(await errorOf(res)).toBe("seating_changed");
    }
    expect({ seats: seatRows(db), table: tableRow(db, t.id) }).toEqual(before);
    expect(spentToday(db)).toBe(spent + 4 * 13);
    for (const body of [
      { expect: [{ guestId: "g_ada", seat: -1 }] },
      {
        expect: [
          { guestId: "g_ada", seat: 0 },
          { guestId: "g_ada", seat: 1 },
        ],
      },
      { expect: "all" },
      "not json",
    ]) {
      const res = await req(app, "DELETE", tablePath(t.id), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const both = await req(app, "DELETE", `${tablePath(t.id)}?ifEmpty=1`, EDITOR, {
      expect: [],
    });
    expect(both.status).toBe(400);
    expect(seatRows(db)).toEqual(before.seats);
    const res = await req(app, "DELETE", tablePath(t.id), EDITOR, {
      expect: [
        { guestId: "g_bo", seat: 1 },
        { guestId: "g_ada", seat: 0 },
      ],
    });
    expect(res.status).toBe(200);
    expect(tableRow(db, t.id)).toBeUndefined();
    expect(seatRows(db)).toEqual([]);
    const empty = await createTable(app, REC, "Empty", 4);
    sit(db, "g_ada", empty.id, 9);
    const past = await req(app, "DELETE", tablePath(empty.id), EDITOR, {
      expect: [{ guestId: "g_ada", seat: null }],
    });
    expect(past.status).toBe(200);
  });
});

describe("seating — households on the chart", () => {
  it("S26 names each household once, in chart order, and each guest's household", async () => {
    const { app, db } = setup();
    inviteGuests(db, ["g_di"]);
    const read = await chart(app, REC);
    expect(read.households).toEqual([
      { id: "fam_a", name: "Alpha" },
      { id: "fam_c", name: "Charlie" },
    ]);
    expect(read.guests.map((g) => [g.id, g.householdId])).toEqual([
      ["g_ada", "fam_a"],
      ["g_bo", "fam_a"],
      ["g_di", "fam_c"],
    ]);
  });
});

describe("seating — seat batch edges", () => {
  it("lets several guests leave their chairs at one table, or leave the plan, in one write", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    sit(db, "g_ada", t.id, 0);
    sit(db, "g_bo", t.id, 1);
    const chairless = await putSeats(app, [
      shift("g_ada", [t.id, null], [t.id, 0]),
      shift("g_bo", [t.id, null], [t.id, 1]),
    ]);
    expect(chairless.status).toBe(200);
    expect([chairOf(db, "g_ada"), chairOf(db, "g_bo")]).toEqual([
      [t.id, null],
      [t.id, null],
    ]);
    const gone = await putSeats(app, [
      shift("g_ada", [null, null], [t.id, null]),
      shift("g_bo", [null, null], [t.id, null]),
    ]);
    expect(gone.status).toBe(200);
    expect(seatRows(db)).toEqual([]);
  });

  it("refuses a write where any one target has a chair but no table", async () => {
    const { app, db } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const res = await putSeats(app, [
      shift("g_ada", [t.id, 0], [null, null]),
      shift("g_bo", [null, 1], [null, null]),
    ]);
    expect(res.status).toBe(400);
    expect(seatRows(db)).toEqual([]);
  });

  it("counts a turn round a table as chair writes and a change of table as moves", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    sit(db, "g_ada", one.id, 0);
    sit(db, "g_bo", one.id, 1);
    const count = (action: string) => counterValue(CIRE_METRICS.seatingSeatWrite, { action });
    const before = { chair: await count("chair"), move: await count("move") };
    const res = await putSeats(app, [
      shift("g_ada", [one.id, 1], [one.id, 0]),
      shift("g_bo", [two.id, 0], [one.id, 1]),
    ]);
    expect(res.status).toBe(200);
    expect({ chair: await count("chair"), move: await count("move") }).toEqual({
      chair: before.chair + 1,
      move: before.move + 1,
    });
  });

  it("names a withdrawn household and a chair out of range in its refusal counts", async () => {
    const { app } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const refused = (reason: string) => counterValue(CIRE_METRICS.seatingWriteRefused, { reason });
    const before = [await refused("household_withdrawn"), await refused("seat_out_of_range")];
    await putSeats(app, [shift("g_gone", [t.id, 0], [null, null])]);
    await putSeats(app, [shift("g_ada", [t.id, 4], [null, null])]);
    expect([await refused("household_withdrawn"), await refused("seat_out_of_range")]).toEqual([
      before[0]! + 1,
      before[1]! + 1,
    ]);
  });

  it("puts a table back with several guests at no chair, and a long side as long as the table", async () => {
    const { app, db } = setup();
    const res = await req(app, "POST", tablesPath(REC), EDITOR, {
      name: "Long 2",
      capacity: 2,
      kind: "long",
      seatsA: 2,
      seats: [
        { guestId: "g_ada", seat: null },
        { guestId: "g_bo", seat: null },
      ],
    });
    expect(res.status).toBe(200);
    const { table, notReseated } = (await res.json()) as {
      table: TableDto;
      notReseated: string[];
    };
    expect({ seatsA: table.seatsA, notReseated }).toEqual({ seatsA: 2, notReseated: [] });
    expect([chairOf(db, "g_ada"), chairOf(db, "g_bo")]).toEqual([
      [table.id, null],
      [table.id, null],
    ]);
  });

  it("refuses a table body that is JSON but not an object with 400", async () => {
    const { app } = setup();
    for (const body of ["5", '"seats"', "null"]) {
      const res = await req(app, "POST", tablesPath(REC), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
  });

  it("reads a delete body of only spaces as no body", async () => {
    const { app } = setup();
    const t = await createTable(app, REC, "Table 1", 4);
    const res = await req(app, "DELETE", tablePath(t.id), EDITOR, "   ");
    expect(res.status).toBe(200);
  });
});
