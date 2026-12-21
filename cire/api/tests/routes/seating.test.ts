import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  rsvps,
  seatingAssignments,
  seatingCopyBudget,
  seatingFeatures,
  seatingLayoutBudget,
  seatingPlans,
  seatingTables,
  weddingHosts,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { and, count as sqlCount, eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  MAX_COPIED_ROWS_PER_DAY,
  MAX_FEATURES_PER_PLAN,
  MAX_LAYOUT_ROWS_PER_DAY,
  MAX_PLANS_PER_EVENT,
  MAX_TABLES_PER_BULK,
  MAX_TABLES_PER_PLAN,
} from "../../src/schemas/seating";
import { appRequest, jsonBody, refusal, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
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
  const now = new Date();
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
      { id: "rsvp_ada", guestId: "g_ada", eventId: REC, status: "attending", createdAt: now },
      { id: "rsvp_bo", guestId: "g_bo", eventId: REC, status: "declined", createdAt: now },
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
const selectPath = (eventId: string) => `${base}/seating/events/${eventId}/selected-plan`;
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

const rowsIn = (db: TestDb, table: SQLiteTable) =>
  db.select({ n: sqlCount() }).from(table).get()?.n ?? 0;

const seatsByPlan = (db: TestDb, eventId: string) =>
  Object.fromEntries(plansIn(db, eventId).map((plan) => [plan.id, plan.seats]));

const seatsOf = (db: TestDb, eventId: string) =>
  db
    .select({ tableId: seatingAssignments.tableId, guestId: seatingAssignments.guestId })
    .from(seatingAssignments)
    .where(eq(seatingAssignments.eventId, eventId))
    .all()
    .toSorted((a, b) => a.guestId.localeCompare(b.guestId));

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

describe("seating — who may read and write", () => {
  it("answers 401 without a token, on reads, writes and the plan writes", async () => {
    const { app, db } = setup();
    expect((await req(app, "GET", chartPath(REC), undefined)).status).toBe(401);
    expect(
      (await req(app, "POST", tablesPath(REC), undefined, { name: "T", capacity: 8 })).status,
    ).toBe(401);
    expect(
      (await req(app, "POST", plansPath(REC), undefined, { name: "P", copyFrom: PLAN[REC] }))
        .status,
    ).toBe(401);
    expect((await req(app, "DELETE", planPath(PLAN[REC]!), undefined)).status).toBe(401);
    expect(rowsIn(db, seatingPlans)).toBe(3);
  });

  it("takes a live session cookie, and refuses a dead one or a malformed token", async () => {
    const { app, db } = setup();
    const token = await seedOrganiserSession(db, EDITOR);
    const withCookie = (cookie: string, method: string, path: string, body?: unknown) =>
      appRequest(app, path, {
        method,
        headers: { "Content-Type": "application/json", cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    expect((await withCookie(`cire_org_session=${token}`, "GET", chartPath(REC))).status).toBe(200);
    const created = await withCookie(`cire_org_session=${token}`, "POST", tablesPath(REC), {
      name: "By cookie",
      capacity: 8,
    });
    expect(created.status).toBe(200);

    const dead = "cire_org_session=not-a-live-session-token";
    expect((await withCookie(dead, "GET", chartPath(REC))).status).toBe(401);
    expect(
      (await withCookie(dead, "POST", tablesPath(REC), { name: "Dead", capacity: 8 })).status,
    ).toBe(401);
    const badBearer = await appRequest(app, tablesPath(REC), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer not-a-jwt" },
      body: JSON.stringify({ name: "Bad", capacity: 8 }),
    });
    expect(badBearer.status).toBe(401);
    expect(db.select({ name: seatingTables.name }).from(seatingTables).all()).toEqual([
      { name: "By cookie" },
    ]);

    const plansBefore = rowsIn(db, seatingPlans);
    expect(
      (await withCookie(dead, "POST", plansPath(REC), { name: "Dead", copyFrom: PLAN[REC] }))
        .status,
    ).toBe(401);
    expect((await withCookie(dead, "DELETE", planPath(PLAN[REC]!))).status).toBe(401);
    const badBearerPlan = await appRequest(app, plansPath(REC), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer not-a-jwt" },
      body: JSON.stringify({ name: "Bad" }),
    });
    expect(badBearerPlan.status).toBe(401);
    expect(rowsIn(db, seatingPlans)).toBe(plansBefore);
    const byCookie = await withCookie(`cire_org_session=${token}`, "POST", plansPath(REC), {
      name: "By cookie",
    });
    expect(byCookie.status).toBe(200);
    const made = ((await byCookie.json()) as { plan: PlanDto }).plan;
    expect(
      (await withCookie(`cire_org_session=${token}`, "DELETE", planPath(made.id))).status,
    ).toBe(200);
  });

  it("refuses a member of another wedding, reading or writing", async () => {
    const { app, db } = setup();
    expect((await req(app, "GET", chartPath(REC), STRANGER)).status).toBe(403);
    const res = await req(app, "POST", tablesPath(REC), STRANGER, { name: "T", capacity: 8 });
    expect(res.status).toBe(403);
    for (const [method, path, body] of [
      ["POST", plansPath(REC), { name: "P", copyFrom: PLAN[REC] }],
      ["DELETE", planPath(PLAN[REC]!), undefined],
    ] as const) {
      const plan = await req(app, method, path, STRANGER, body);
      expect({ path, status: plan.status }).toEqual({ path, status: 403 });
    }
    expect(rowsIn(db, seatingPlans)).toBe(3);
  });

  it("refuses a helper seat, reading or writing", async () => {
    const { app } = setup();
    const read = await req(app, "GET", chartPath(REC), HELPER);
    expect(read.status).toBe(403);
    expect(await errorOf(read)).toBe("forbidden");
    for (const [method, path, body] of [
      ["POST", tablesPath(REC), { name: "T", capacity: 8 }],
      ["POST", plansPath(REC), { name: "P" }],
      ["DELETE", planPath(PLAN[REC]!), undefined],
    ] as const) {
      const write = await req(app, method, path, HELPER, body);
      expect({ path, status: write.status, error: await errorOf(write) }).toEqual({
        path,
        status: 403,
        error: "forbidden",
      });
    }
  });

  it("lets a viewer read the chart and its plans but not change them", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    const alt = await createPlan(app, REC, "Alt");
    const read = await chart(app, REC, VIEWER, alt.id);
    expect(read.planId).toBe(alt.id);
    const before = plansIn(db, REC);
    for (const [method, path, body] of [
      ["POST", tablesPath(REC), { name: "T", capacity: 8 }],
      ["PATCH", tablePath(table.id), { name: "Renamed" }],
      ["DELETE", tablePath(table.id), undefined],
      ["PATCH", `${tablesPath(REC)}/reorder`, { orderedIds: [table.id] }],
      ["PUT", seatPath(REC, "g_ada"), { tableId: table.id }],
      ["POST", plansPath(REC), { name: "Viewer's", copyFrom: PLAN[REC] }],
      ["PATCH", planPath(alt.id), { name: "Renamed" }],
      ["DELETE", planPath(alt.id), undefined],
      ["PUT", selectPath(REC), { planId: alt.id }],
    ] as const) {
      const res = await req(app, method, path, VIEWER, body);
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 403 });
      expect(await errorOf(res)).toBe("read_only_role");
    }
    expect(plansIn(db, REC)).toEqual(before);
  });

  it("answers 402 naming Gold to a wedding below it, reading and writing", async () => {
    const { app } = setup("ivory");
    for (const [method, path, body] of [
      ["GET", chartPath(REC), undefined],
      ["POST", tablesPath(REC), { name: "T", capacity: 8 }],
      ["PUT", seatPath(REC, "g_ada"), { tableId: null }],
      ["POST", plansPath(REC), { name: "Alt", copyFrom: PLAN[REC] }],
      ["PATCH", planPath(PLAN[REC]!), { name: "Renamed" }],
      ["DELETE", planPath(PLAN[REC]!), undefined],
      ["PUT", selectPath(REC), { planId: PLAN[REC] }],
    ] as const) {
      const res = await req(app, method, path, OWNER, body);
      expect(res.status).toBe(402);
      expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "gold" });
    }
  });

  it("serves the venue file to an owner on any tier, and to nobody else", async () => {
    const { app } = setup("ivory");
    expect((await req(app, "GET", `${base}/seating.csv`, OWNER)).status).toBe(200);
    expect((await req(app, "GET", `${base}/seating.csv`, EDITOR)).status).toBe(403);
    expect((await req(app, "GET", `${base}/seating.csv`, VIEWER)).status).toBe(403);
    expect((await req(app, "GET", `${base}/seating.csv`, undefined)).status).toBe(401);
  });
});

describe("seating — tables", () => {
  it("creates tables in order on an event with no stated end, renames, reorders and deletes", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "  Table 1  ", 8);
    const two = await createTable(app, REC, "Table 2", 10);
    expect(one).toMatchObject({ name: "Table 1", capacity: 8, sortOrder: 0 });
    expect(two).toMatchObject({ name: "Table 2", capacity: 10, sortOrder: 1 });

    const renamed = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      name: "Head table",
      capacity: 12,
    });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { table: TableDto }).table).toMatchObject({
      name: "Head table",
      capacity: 12,
    });

    const reorder = await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, {
      orderedIds: [two.id, one.id],
    });
    expect(reorder.status).toBe(200);
    const read = await chart(app, REC);
    expect(read.event).toMatchObject({ id: REC, name: "Reception" });
    expect(read.tables.map((t) => t.name)).toEqual(["Table 2", "Head table"]);

    expect((await req(app, "DELETE", tablePath(two.id), EDITOR)).status).toBe(200);
    expect((await chart(app, REC)).tables.map((t) => t.id)).toEqual([one.id]);
  });

  it("refuses a table in another wedding's plan or an unknown one, and writes nothing", async () => {
    const { app, db } = setup();
    for (const eventId of [OTHER_EVENT, "evt_nope"]) {
      const res = await req(app, "POST", tablesPath(eventId), EDITOR, { name: "T", capacity: 8 });
      expect(res.status).toBe(404);
      expect(await errorOf(res)).toBe("plan_not_found");
      expect((await req(app, "GET", chartPath(eventId), EDITOR)).status).toBe(404);
    }
    expect(db.select().from(seatingTables).all()).toEqual([]);
  });

  it("refuses another wedding's table on every write, and changes nothing there", async () => {
    const { app, db } = setup();
    const theirs = await req(
      app,
      "POST",
      `${theirBase}/seating/plans/${PLAN[OTHER_EVENT]}/tables`,
      STRANGER,
      { name: "Theirs", capacity: 8 },
    );
    expect(theirs.status).toBe(200);
    const table = ((await theirs.json()) as { table: TableDto }).table;

    const patch = await req(app, "PATCH", tablePath(table.id), EDITOR, { name: "Mine now" });
    expect(patch.status).toBe(404);
    expect(await errorOf(patch)).toBe("table_not_found");
    const del = await req(app, "DELETE", tablePath(table.id), EDITOR);
    expect(del.status).toBe(404);
    const seat = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id });
    expect(seat.status).toBe(404);
    expect(await errorOf(seat)).toBe("table_not_found");
    const reorder = await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, {
      orderedIds: [table.id],
    });
    expect(reorder.status).toBe(200);

    expect(
      db.select().from(seatingTables).where(eq(seatingTables.id, table.id)).get(),
    ).toMatchObject({ name: "Theirs", sortOrder: 0, weddingId: "wed_other" });
    expect(seatsOf(db, REC)).toEqual([]);
  });

  it("does not reorder a table of another plan, at this event or another", async () => {
    const { app } = setup();
    const rec = await createTable(app, REC, "Rec 1");
    const cerA = await createTable(app, CER, "Cer A");
    const cerB = await createTable(app, CER, "Cer B");
    const alt = await createPlan(app, REC, "Alt");
    const altA = await createTable(app, REC, "Alt A", 8, alt.id);
    const altB = await createTable(app, REC, "Alt B", 8, alt.id);
    await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, {
      orderedIds: [cerB.id, cerA.id, altB.id, altA.id, rec.id],
    });
    expect((await chart(app, CER)).tables.map((t) => t.name)).toEqual(["Cer A", "Cer B"]);
    expect((await chart(app, REC, EDITOR, alt.id)).tables.map((t) => t.name)).toEqual([
      "Alt A",
      "Alt B",
    ]);
  });

  it("refuses a hundred and first table in one plan", async () => {
    const { app, db } = setup();
    const now = new Date();
    db.insert(seatingTables)
      .values(
        Array.from({ length: 100 }, (_, i) => ({
          id: `stb_fill_${i}`,
          weddingId: W,
          eventId: REC,
          planId: PLAN[REC]!,
          name: `T${i}`,
          capacity: 8,
          sortOrder: i,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .run();
    const res = await req(app, "POST", tablesPath(REC), EDITOR, { name: "One more", capacity: 8 });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("table_limit");
    const alt = await createPlan(app, REC, "Alt");
    await createTable(app, REC, "Alt table", 8, alt.id);
    await createTable(app, CER, "Ceremony table");
  });

  it("refuses a capacity below the guests already seated, and keeps the old one", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1", 4);
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: table.id });
    const res = await req(app, "PATCH", tablePath(table.id), EDITOR, { capacity: 1 });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("capacity_below_seated");
    expect(
      db.select().from(seatingTables).where(eq(seatingTables.id, table.id)).get()?.capacity,
    ).toBe(4);
    expect((await req(app, "PATCH", tablePath(table.id), EDITOR, { capacity: 2 })).status).toBe(
      200,
    );
  });

  it("unseats a deleted table's guests and leaves the other tables alone", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: two.id });
    expect((await req(app, "DELETE", tablePath(one.id), EDITOR)).status).toBe(200);
    expect(seatsOf(db, REC)).toEqual([{ tableId: two.id, guestId: "g_bo" }]);
    const read = await chart(app, REC);
    expect(read.guests.find((g) => g.id === "g_ada")?.tableId).toBeNull();
  });

  it("refuses malformed table bodies", async () => {
    const { app, db } = setup();
    for (const body of [
      {},
      { name: "", capacity: 8 },
      { name: "   ", capacity: 8 },
      { name: "T", capacity: 0 },
      { name: "T", capacity: 101 },
      { name: "T", capacity: 2.5 },
      { name: "x".repeat(81), capacity: 8 },
      "{not json",
    ]) {
      const res = await req(app, "POST", tablesPath(REC), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect(db.select().from(seatingTables).all()).toEqual([]);
    const table = await createTable(app, REC, "Table 1");
    for (const body of [
      { capacity: 0 },
      { name: "" },
      { capacity: "8" },
      { capacity: 1, unseat: "g_ada" },
      { capacity: 1, unseat: [1, 2] },
      { capacity: 1, unseat: ["g_ada'--"] },
      { capacity: 1, unseat: Array.from({ length: 101 }, (_, i) => `g_${i}`) },
    ]) {
      const res = await req(app, "PATCH", tablePath(table.id), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    for (const body of [{ tableId: 3 }, {}, "{"]) {
      const res = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const named = await req(app, "POST", tablesPath(REC), EDITOR, { name: "" });
    expect(await jsonBody(named)).toEqual({ error: "Missing or invalid fields" });
  });

  it("refuses an id with anything but word characters and hyphens, before it reaches a JSON path", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    for (const id of ["x y", 'stb"x', "$.x", `${one.id}"`]) {
      const seat = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: id });
      const reorder = await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, {
        orderedIds: [two.id, id],
      });
      expect({ id, seat: seat.status, reorder: reorder.status }).toEqual({
        id,
        seat: 400,
        reorder: 400,
      });
    }
    expect(seatsOf(db, REC)).toEqual([]);
    expect((await chart(app, REC)).tables.map((t) => t.id)).toEqual([one.id, two.id]);
  });
});

describe("seating — limits and other weddings", () => {
  it("takes a name and a capacity at their limits, and refuses one past them", async () => {
    const { app } = setup();
    const at = await req(app, "POST", tablesPath(REC), EDITOR, {
      name: "x".repeat(80),
      capacity: 100,
    });
    expect(at.status).toBe(200);
    const table = ((await at.json()) as { table: TableDto }).table;
    const ids = Array.from({ length: 101 }, (_, i) => `stb_${i}`);
    expect(
      (await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: ids })).status,
    ).toBe(400);
    expect(
      (await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: ids.slice(1) }))
        .status,
    ).toBe(200);
    expect(
      (await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: table.id }))
        .status,
    ).toBe(400);
    for (const tableId of ["", "x".repeat(65)]) {
      const res = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId });
      expect({ tableId, status: res.status }).toEqual({ tableId, status: 400 });
    }
  });

  it("re-orders no other wedding's tables through its plan, and reads none on an empty patch", async () => {
    const { app, db } = setup();
    const make = async (name: string) =>
      (
        (await (
          await req(
            app,
            "POST",
            `${theirBase}/seating/plans/${PLAN[OTHER_EVENT]}/tables`,
            STRANGER,
            {
              name,
              capacity: 8,
            },
          )
        ).json()) as { table: TableDto }
      ).table;
    const first = await make("Theirs 1");
    const second = await make("Theirs 2");
    const reorder = await req(
      app,
      "PATCH",
      `${base}/seating/plans/${PLAN[OTHER_EVENT]}/tables/reorder`,
      EDITOR,
      {
        orderedIds: [second.id, first.id],
      },
    );
    expect(reorder.status).toBe(200);
    const order = db
      .select({ id: seatingTables.id, sortOrder: seatingTables.sortOrder })
      .from(seatingTables)
      .where(eq(seatingTables.weddingId, "wed_other"))
      .all();
    expect(order.toSorted((a, b) => a.sortOrder - b.sortOrder).map((t) => t.id)).toEqual([
      first.id,
      second.id,
    ]);

    const theirs = await req(app, "PATCH", tablePath(first.id), EDITOR, {});
    expect(theirs.status).toBe(404);
    expect(await errorOf(theirs)).toBe("table_not_found");
    const mine = await createTable(app, REC, "Mine", 6);
    db.update(seatingTables)
      .set({ updatedAt: new Date("2026-01-01T00:00:00Z") })
      .where(eq(seatingTables.id, mine.id))
      .run();
    const written = db.select().from(seatingTables).where(eq(seatingTables.id, mine.id)).get();
    const empty = await req(app, "PATCH", tablePath(mine.id), EDITOR, {});
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as { table: TableDto }).table).toEqual(mine);
    expect(db.select().from(seatingTables).where(eq(seatingTables.id, mine.id)).get()).toEqual(
      written,
    );
  });
});

describe("seating — seats", () => {
  it("seats, moves and unseats a guest, holding one seat per guest per plan", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");

    const seat = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    expect(seat.status).toBe(200);
    expect(await jsonBody(seat)).toEqual({ guestId: "g_ada", tableId: one.id, seat: 0 });
    const move = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: two.id });
    expect(await jsonBody(move)).toEqual({ guestId: "g_ada", tableId: two.id, seat: 0 });
    expect(seatsOf(db, REC)).toEqual([{ tableId: two.id, guestId: "g_ada" }]);

    const cer = await createTable(app, CER, "Ceremony row");
    await req(app, "PUT", seatPath(CER, "g_ada"), EDITOR, { tableId: cer.id });
    expect(seatsOf(db, CER)).toEqual([{ tableId: cer.id, guestId: "g_ada" }]);

    const unseat = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: null });
    expect(await jsonBody(unseat)).toEqual({ guestId: "g_ada", tableId: null, seat: null });
    expect(seatsOf(db, REC)).toEqual([]);
    const again = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: null });
    expect(await jsonBody(again)).toEqual({ guestId: "g_ada", tableId: null, seat: null });
  });

  it("counts each seat, move and unseat once, a refusal by its reason, and a no-op not at all", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "Table 1", 1);
    const two = await createTable(app, REC, "Table 2");
    const count = async () => ({
      seat: await counterValue(CIRE_METRICS.seatingSeatWrite, { action: "seat" }),
      move: await counterValue(CIRE_METRICS.seatingSeatWrite, { action: "move" }),
      unseat: await counterValue(CIRE_METRICS.seatingSeatWrite, { action: "unseat" }),
      full: await counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "table_full" }),
    });
    const before = await count();
    const delta = async () => {
      const now = await count();
      return {
        seat: now.seat - before.seat,
        move: now.move - before.move,
        unseat: now.unseat - before.unseat,
        full: now.full - before.full,
      };
    };
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    expect(await delta()).toEqual({ seat: 1, move: 0, unseat: 0, full: 0 });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    expect(await delta()).toEqual({ seat: 1, move: 0, unseat: 0, full: 0 });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: two.id });
    expect(await delta()).toEqual({ seat: 1, move: 1, unseat: 0, full: 0 });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: one.id });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    expect(await delta()).toEqual({ seat: 2, move: 1, unseat: 0, full: 1 });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: null });
    expect(await delta()).toEqual({ seat: 2, move: 1, unseat: 1, full: 1 });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: null });
    expect(await delta()).toEqual({ seat: 2, move: 1, unseat: 1, full: 1 });
  });

  it("counts each table write by action and each refusal by its reason", async () => {
    const { app, db } = setup();
    const table = (action: string) => counterValue(CIRE_METRICS.seatingTableWrite, { action });
    const refused = (reason: string) => counterValue(CIRE_METRICS.seatingWriteRefused, { reason });
    const count = async () => ({
      create: await table("create"),
      update: await table("update"),
      remove: await table("remove"),
      reorder: await table("reorder"),
      limit: await refused("table_limit"),
      below: await refused("capacity_below_seated"),
      withdrawn: await refused("household_withdrawn"),
    });
    const before = await count();
    const delta = async () => {
      const now = await count();
      return Object.fromEntries(
        Object.entries(now).map(([k, v]) => [k, v - before[k as keyof typeof before]]),
      );
    };
    const one = await createTable(app, REC, "Table 1", 2);
    const two = await createTable(app, REC, "Table 2");
    await req(app, "PATCH", tablePath(one.id), EDITOR, { name: "Head table" });
    await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: [two.id, one.id] });
    const empty = await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: [] });
    expect(empty.status).toBe(200);
    await req(app, "DELETE", tablePath(two.id), EDITOR);
    expect(await delta()).toMatchObject({ create: 2, update: 1, remove: 1, reorder: 1 });

    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: one.id });
    await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 1 });
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: one.id });
    const now = new Date();
    db.insert(seatingTables)
      .values(
        Array.from({ length: 99 }, (_, i) => ({
          id: `stb_fill_${i}`,
          weddingId: W,
          eventId: REC,
          planId: PLAN[REC]!,
          name: `T${i}`,
          capacity: 8,
          sortOrder: i + 1,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .run();
    await req(app, "POST", tablesPath(REC), EDITOR, { name: "One more", capacity: 8 });
    expect(await delta()).toEqual({
      create: 2,
      update: 1,
      remove: 1,
      reorder: 1,
      limit: 1,
      below: 1,
      withdrawn: 1,
    });
  });

  it("is refused by the database itself when a second seat is written for the same guest and plan", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    const seat = (tableId: string, planId: string, eventId: string, guestId: string) =>
      db
        .insert(seatingAssignments)
        .values({ tableId, planId, eventId, guestId, createdAt: new Date() })
        .run();
    expect(refusal(() => seat(two.id, PLAN[REC]!, REC, "g_ada"))).toMatch(
      /UNIQUE constraint failed: seating_assignments\.plan_id, seating_assignments\.guest_id/,
    );
    const cer = await createTable(app, CER, "Ceremony row");
    expect(refusal(() => seat(cer.id, PLAN[CER]!, REC, "g_bo"))).toMatch(
      /FOREIGN KEY constraint failed/,
    );
    expect(refusal(() => seat(one.id, PLAN[REC]!, REC, "g_cy"))).toMatch(
      /FOREIGN KEY constraint failed/,
    );
    const alt = await createPlan(app, REC, "Alt");
    const altTable = await createTable(app, REC, "Alt table", 8, alt.id);
    expect(refusal(() => seat(altTable.id, PLAN[REC]!, REC, "g_bo"))).toMatch(
      /FOREIGN KEY constraint failed/,
    );
    seat(altTable.id, alt.id, REC, "g_ada");
    expect(seatsByPlan(db, REC)).toEqual({
      [PLAN[REC]!]: ["g_ada@Table 1"],
      [alt.id]: ["g_ada@Alt table"],
    });
  });

  it("refuses a full table and keeps the moving guest's old seat", async () => {
    const { app, db } = setup();
    const small = await createTable(app, REC, "Small", 1);
    const big = await createTable(app, REC, "Big", 8);
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: small.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: big.id });

    const res = await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: small.id });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("table_full");
    expect(seatsOf(db, REC)).toEqual([
      { tableId: small.id, guestId: "g_ada" },
      { tableId: big.id, guestId: "g_bo" },
    ]);
    const same = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: small.id });
    expect(await jsonBody(same)).toEqual({ guestId: "g_ada", tableId: small.id, seat: 0 });
  });

  it("refuses guests the chart does not hold, and writes nothing", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    for (const guestId of ["g_xeno", "g_cy", "g_host", "g_nope"]) {
      const res = await req(app, "PUT", seatPath(REC, guestId), EDITOR, { tableId: table.id });
      expect({ guestId, status: res.status }).toEqual({ guestId, status: 404 });
      expect(await errorOf(res)).toBe("guest_not_found");
    }
    const withdrawn = await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, {
      tableId: table.id,
    });
    expect(withdrawn.status).toBe(409);
    expect(await errorOf(withdrawn)).toBe("household_withdrawn");
    expect(seatsOf(db, REC)).toEqual([]);

    const cer = await createTable(app, CER, "Ceremony row");
    const wrongEvent = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: cer.id });
    expect(wrongEvent.status).toBe(404);
    expect(await errorOf(wrongEvent)).toBe("table_not_found");
    const alt = await createPlan(app, REC, "Alt");
    const altTable = await createTable(app, REC, "Alt table", 8, alt.id);
    const wrongPlan = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, {
      tableId: altTable.id,
    });
    expect(wrongPlan.status).toBe(404);
    expect(await errorOf(wrongPlan)).toBe("table_not_found");
    const otherPlan = await req(app, "PUT", seatPath(OTHER_EVENT, "g_xeno"), EDITOR, {
      tableId: null,
    });
    expect(otherPlan.status).toBe(404);
    expect(await errorOf(otherPlan)).toBe("plan_not_found");
    expect(seatsOf(db, REC)).toEqual([]);
  });

  it("lets a withdrawn household's seated guest be unseated, but not moved", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    db.update(families).set({ deactivatedAt: null }).where(eq(families.id, "fam_gone")).run();
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: one.id });
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_gone")).run();

    const move = await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: two.id });
    expect(move.status).toBe(409);
    expect(await errorOf(move)).toBe("household_withdrawn");
    expect(seatsOf(db, REC)).toEqual([{ tableId: one.id, guestId: "g_gone" }]);
    const unseat = await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: null });
    expect(unseat.status).toBe(200);
    expect(seatsOf(db, REC)).toEqual([]);
  });

  it("takes the seat away with the invitation and with the guest", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: table.id });
    db.delete(guestEvents)
      .where(and(eq(guestEvents.guestId, "g_ada"), eq(guestEvents.eventId, REC)))
      .run();
    expect(seatsOf(db, REC)).toEqual([{ tableId: table.id, guestId: "g_bo" }]);
    db.delete(guests).where(eq(guests.id, "g_bo")).run();
    expect(seatsOf(db, REC)).toEqual([]);
  });
});

describe("seating — the chart", () => {
  it("shows the event's invited guests with their reply, and never the host-preview household", async () => {
    const { app } = setup();
    const read = await chart(app, REC);
    expect(read.guests.map((g) => [g.id, g.rsvp, g.withdrawn, g.tableId])).toEqual([
      ["g_ada", "attending", false, null],
      ["g_bo", "declined", false, null],
    ]);
    expect(Object.keys(read.guests[0]!).toSorted()).toEqual([
      "firstName",
      "householdId",
      "id",
      "lastName",
      "rsvp",
      "seat",
      "tableId",
      "withdrawn",
    ]);
    expect(read.event).toEqual({ id: REC, name: "Reception" });
    expect((await chart(app, CER)).guests.map((g) => [g.id, g.rsvp])).toEqual([
      ["g_ada", null],
      ["g_cy", null],
    ]);
    const res = await req(app, "GET", chartPath(REC), EDITOR);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("shows a withdrawn household's guest only while still seated", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    db.update(families).set({ deactivatedAt: null }).where(eq(families.id, "fam_gone")).run();
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: table.id });
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_gone")).run();
    const seated = (await chart(app, REC)).guests.find((g) => g.id === "g_gone");
    expect(seated).toMatchObject({ withdrawn: true, tableId: table.id });
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: null });
    expect((await chart(app, REC)).guests.some((g) => g.id === "g_gone")).toBe(false);
  });
});

describe("seating — plans", () => {
  async function arranged(app: App, db: TestDb) {
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 6);
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: one.id });
    db.update(families).set({ deactivatedAt: null }).where(eq(families.id, "fam_gone")).run();
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: two.id });
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_gone")).run();
    return { one, two };
  }

  it("starts an event's first plan selected, and every later one not", async () => {
    const { app, db } = setup();
    const first = await createPlan(app, PARTY, "  Plan 1  ");
    expect(first).toMatchObject({ name: "Plan 1", selected: true });
    expect(first.id).toMatch(/^spl_[\w-]+$/);
    const second = await createPlan(app, PARTY, "Plan 2");
    expect(second).toMatchObject({ name: "Plan 2", selected: false });
    expect(
      plansIn(db, PARTY)
        .map((p) => [p.name, p.selected, p.tables.length])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["Plan 1", true, 0],
      ["Plan 2", false, 0],
    ]);
  });

  it("copies a plan's tables, in order, and every seat, under new ids", async () => {
    const { app, db } = setup();
    const { one, two } = await arranged(app, db);
    await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: [two.id, one.id] });
    const copy = await createPlan(app, REC, "Plan 1 copy", PLAN[REC]);
    expect(copy).toMatchObject({ name: "Plan 1 copy", selected: false });
    const byId = Object.fromEntries(plansIn(db, REC).map((p) => [p.id, p]));
    const source = byId[PLAN[REC]!]!;
    const copied = byId[copy.id]!;
    expect(copied.tables).toEqual(source.tables);
    expect(copied.tables).toEqual(["Table 2/6", "Table 1/4"]);
    expect(copied.seats).toEqual(source.seats);
    expect(copied.seats).toEqual(["g_ada@Table 1", "g_bo@Table 1", "g_gone@Table 2"]);
    const copiedIds = db
      .select({ id: seatingTables.id })
      .from(seatingTables)
      .where(eq(seatingTables.planId, copy.id))
      .all()
      .map((t) => t.id);
    expect(copiedIds).toHaveLength(2);
    expect(copiedIds).not.toContain(one.id);
    expect(copiedIds).not.toContain(two.id);
    const read = await chart(app, REC, EDITOR, copy.id);
    expect(read.planId).toBe(copy.id);
    expect(read.tables.map((t) => t.name)).toEqual(["Table 2", "Table 1"]);
    expect(read.guests.find((g) => g.id === "g_ada")?.tableId).toBe(
      read.tables.find((t) => t.name === "Table 1")?.id,
    );
  });

  it("copies tables that tie on their place in the order the source shows them", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    await createTable(app, REC, "Table 3", 2);
    db.update(seatingTables)
      .set({ sortOrder: 0 })
      .where(eq(seatingTables.planId, PLAN[REC]!))
      .run();
    const shown = (await chart(app, REC)).tables.map((t) => t.name);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const copied = (await chart(app, REC, EDITOR, copy.id)).tables;
    expect(copied.map((t) => t.name)).toEqual(shown);
    expect(copied.map((t) => t.sortOrder)).toEqual([0, 1, 2]);
  });

  it("refuses a copy past what a wedding may copy in a day, writes nothing, and spends nothing on a blank plan", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const today = new Date().toISOString().slice(0, 10);
    const spent = () =>
      db
        .select({
          weddingId: seatingCopyBudget.weddingId,
          day: seatingCopyBudget.day,
          copied: seatingCopyBudget.copied,
        })
        .from(seatingCopyBudget)
        .all()
        .toSorted((a, b) => a.weddingId.localeCompare(b.weddingId));
    await createPlan(app, CER, "Blank first");
    expect(spent()).toEqual([]);
    db.insert(seatingCopyBudget)
      .values([
        { weddingId: W, day: today, copied: MAX_COPIED_ROWS_PER_DAY - 5 },
        { weddingId: "wed_other", day: "2000-01-01", copied: 7 },
      ])
      .run();
    const refusedBudget = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "copy_budget" });
    const refusedBefore = await refusedBudget();

    await createPlan(app, REC, "Up to the line", PLAN[REC]);
    expect(spent()).toEqual([{ weddingId: W, day: today, copied: MAX_COPIED_ROWS_PER_DAY }]);

    const counts = () => ({
      plans: rowsIn(db, seatingPlans),
      tables: rowsIn(db, seatingTables),
      seats: rowsIn(db, seatingAssignments),
      features: rowsIn(db, seatingFeatures),
    });
    db.insert(seatingFeatures)
      .values({
        id: "sft_budget",
        weddingId: W,
        planId: PLAN[REC]!,
        kind: "dance",
        name: "Dance floor",
        xCm: 500,
        yCm: 500,
        widthCm: 400,
        lengthCm: 400,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const before = counts();
    const refused = await req(app, "POST", plansPath(REC), EDITOR, {
      name: "Past it",
      copyFrom: PLAN[REC],
    });
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toBe("copy_budget");
    expect(counts()).toEqual(before);
    expect(await refusedBudget()).toBe(refusedBefore + 1);

    db.update(seatingCopyBudget)
      .set({ copied: MAX_COPIED_ROWS_PER_DAY + 1 })
      .where(eq(seatingCopyBudget.weddingId, W))
      .run();
    await createPlan(app, REC, "Blank");
    expect(spent()).toEqual([{ weddingId: W, day: today, copied: MAX_COPIED_ROWS_PER_DAY + 1 }]);
    const theirs = await req(
      app,
      "POST",
      `${theirBase}/seating/events/${OTHER_EVENT}/plans`,
      STRANGER,
      {
        name: "Their copy",
        copyFrom: PLAN[OTHER_EVENT],
      },
    );
    expect(theirs.status).toBe(200);
  });

  it("is refused by the database itself when a table names a plan of another event or wedding", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    const now = new Date();
    for (const planId of [PLAN[CER]!, PLAN[OTHER_EVENT]!]) {
      expect(
        refusal(() =>
          db
            .insert(seatingTables)
            .values({
              id: `stb_wrong_${planId}`,
              weddingId: W,
              eventId: REC,
              planId,
              name: "Wrong",
              capacity: 8,
              createdAt: now,
              updatedAt: now,
            })
            .run(),
        ),
      ).toMatch(/seating table plan is not a plan of its event/);
      expect(
        refusal(() =>
          db.update(seatingTables).set({ planId }).where(eq(seatingTables.id, table.id)).run(),
        ),
      ).toMatch(/seating table plan is not a plan of its event/);
    }
    expect(
      refusal(() =>
        db.update(seatingTables).set({ eventId: CER }).where(eq(seatingTables.id, table.id)).run(),
      ),
    ).toMatch(/seating table plan is not a plan of its event/);
    expect(plansIn(db, REC).find((p) => p.id === PLAN[REC])?.tables).toEqual(["Table 1/8"]);
  });

  it("lets the copy be changed without touching the plan it was copied from", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const before = plansIn(db, REC)[0]!;
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const read = await chart(app, REC, EDITOR, copy.id);
    const [first, second] = read.tables;
    const seatInCopy = (guestId: string, tableId: string | null) =>
      req(app, "PUT", `${planPath(copy.id)}/guests/${guestId}`, EDITOR, { tableId });
    expect((await seatInCopy("g_ada", second!.id)).status).toBe(200);
    expect((await seatInCopy("g_bo", null)).status).toBe(200);
    expect(
      (await req(app, "PATCH", tablePath(first!.id), EDITOR, { name: "Head", capacity: 10 }))
        .status,
    ).toBe(200);
    expect(
      (
        await req(app, "POST", `${planPath(copy.id)}/tables`, EDITOR, {
          name: "Extra",
          capacity: 2,
        })
      ).status,
    ).toBe(200);
    expect((await req(app, "DELETE", tablePath(second!.id), EDITOR)).status).toBe(200);

    const byId = Object.fromEntries(plansIn(db, REC).map((p) => [p.id, p]));
    expect(byId[PLAN[REC]!]).toEqual(before);
    expect(byId[copy.id]).toMatchObject({
      tables: ["Head/10", "Extra/2"],
      seats: [],
    });
    expect((await chart(app, REC)).planId).toBe(PLAN[REC]);
  });

  it("copies nothing and answers 409 once the event holds as many plans as it can", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    for (let i = 1; i < MAX_PLANS_PER_EVENT; i++) await createPlan(app, REC, `Alt ${i}`);
    const counts = () => ({
      plans: rowsIn(db, seatingPlans),
      tables: rowsIn(db, seatingTables),
      seats: rowsIn(db, seatingAssignments),
    });
    const before = counts();
    for (const copyFrom of [PLAN[REC], undefined]) {
      const res = await req(app, "POST", plansPath(REC), EDITOR, { name: "One more", copyFrom });
      expect(res.status).toBe(409);
      expect(await errorOf(res)).toBe("plan_limit");
    }
    expect(counts()).toEqual(before);
    await createPlan(app, CER, "Ceremony alt");
  });

  it("refuses another wedding's plan, or another event's, on every plan write, and changes nothing", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    await seatTheirGuest(app);
    const theirs = PLAN[OTHER_EVENT]!;
    const before = { ours: plansIn(db, REC), theirs: plansIn(db, OTHER_EVENT) };
    for (const [method, path, body, error] of [
      ["POST", plansPath(OTHER_EVENT), { name: "Mine" }, "event_not_found"],
      ["POST", plansPath("evt_nope"), { name: "Mine" }, "event_not_found"],
      ["POST", plansPath(REC), { name: "Mine", copyFrom: theirs }, "plan_not_found"],
      ["POST", plansPath(REC), { name: "Mine", copyFrom: PLAN[CER] }, "plan_not_found"],
      ["PATCH", planPath(theirs), { name: "Mine" }, "plan_not_found"],
      ["DELETE", planPath(theirs), undefined, "plan_not_found"],
      ["PUT", selectPath(REC), { planId: theirs }, "plan_not_found"],
      ["PUT", selectPath(REC), { planId: PLAN[CER] }, "plan_not_found"],
      ["PUT", selectPath(OTHER_EVENT), { planId: theirs }, "plan_not_found"],
      ["POST", `${planPath(theirs)}/tables`, { name: "Mine", capacity: 8 }, "plan_not_found"],
      ["PUT", `${planPath(theirs)}/guests/g_xeno`, { tableId: null }, "plan_not_found"],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ method, path, status: res.status, error: await errorOf(res) }).toEqual({
        method,
        path,
        status: 404,
        error,
      });
    }
    expect({ ours: plansIn(db, REC), theirs: plansIn(db, OTHER_EVENT) }).toEqual(before);
    expect(plansIn(db, CER).map((p) => p.name)).toEqual(["Plan 1"]);
  });

  it("refuses to delete the selected plan, and deletes an unused one with its tables and seats", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const selectedBefore = plansIn(db, REC).find((p) => p.id === PLAN[REC])!;

    const refused = await req(app, "DELETE", planPath(PLAN[REC]!), EDITOR);
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toBe("plan_selected");

    const renamed = await req(app, "PATCH", planPath(copy.id), EDITOR, { name: "Garden" });
    expect(await jsonBody(renamed)).toEqual({
      plan: {
        id: copy.id,
        name: "Garden",
        selected: false,
        room: { ratio: "3:2", widthCm: null, lengthCm: null },
      },
    });
    expect(plansIn(db, REC).find((p) => p.id === PLAN[REC])).toEqual(selectedBefore);

    expect(await jsonBody(await req(app, "DELETE", planPath(copy.id), EDITOR))).toEqual({
      ok: true,
    });
    expect(plansIn(db, REC)).toEqual([selectedBefore]);
    expect(db.select().from(seatingTables).where(eq(seatingTables.planId, copy.id)).all()).toEqual(
      [],
    );
    expect(
      db.select().from(seatingAssignments).where(eq(seatingAssignments.planId, copy.id)).all(),
    ).toEqual([]);
    const gone = await req(app, "DELETE", planPath(copy.id), EDITOR);
    expect(gone.status).toBe(404);
    expect(await errorOf(gone)).toBe("plan_not_found");
  });

  it("switches the selected plan, one at a time, and the venue file follows it", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const altTable = await createTable(app, REC, "Garden", 8, copy.id);
    await req(app, "PUT", `${planPath(copy.id)}/guests/g_ada`, EDITOR, { tableId: altTable.id });

    const select = await req(app, "PUT", selectPath(REC), EDITOR, { planId: copy.id });
    expect(await jsonBody(select)).toEqual({ ok: true });
    const selected = () =>
      plansIn(db, REC)
        .filter((p) => p.selected)
        .map((p) => p.id);
    expect(selected()).toEqual([copy.id]);
    const after = await chart(app, REC);
    expect(after.planId).toBe(copy.id);
    expect(after.plans.map((p) => [p.id, p.selected])).toEqual([
      [copy.id, true],
      [PLAN[REC], false],
    ]);
    const file = await req(app, "GET", `${base}/seating.csv`, OWNER);
    expect((await file.text()).split("\r\n")).toEqual([
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      "Reception,Table 1,2,4,Bo,Alpha,Declined,,,",
      "Reception,Table 2,1,6,Gwen,Gone,Invite withdrawn,,,",
      "Reception,Garden,1,8,Ada,Alpha,Attending,,,",
    ]);

    expect((await req(app, "PUT", selectPath(REC), EDITOR, { planId: copy.id })).status).toBe(200);
    const unknown = await req(app, "PUT", selectPath(REC), EDITOR, { planId: "spl_nope" });
    expect(unknown.status).toBe(404);
    expect(await errorOf(unknown)).toBe("plan_not_found");
    expect(selected()).toEqual([copy.id]);
    expect((await req(app, "DELETE", planPath(PLAN[REC]!), EDITOR)).status).toBe(200);
    expect(selected()).toEqual([copy.id]);
  });

  it("is refused by the database itself when a second plan of one event is selected", async () => {
    const { db } = setup();
    expect(
      refusal(() =>
        db
          .insert(seatingPlans)
          .values({
            id: "spl_second",
            weddingId: W,
            eventId: REC,
            name: "Second",
            selected: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .run(),
      ),
    ).toMatch(/UNIQUE constraint failed: seating_plans\.event_id/);
  });

  it("reads the selected plan by default, any plan of the event by id, and no other", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const read = await chart(app, REC);
    expect(read.planId).toBe(PLAN[REC]);
    expect(read.plans.map((p) => [p.id, p.name, p.selected])).toEqual([
      [PLAN[REC], "Plan 1", true],
      [copy.id, "Copy", false],
    ]);
    expect((await chart(app, REC, EDITOR, copy.id)).planId).toBe(copy.id);
    for (const planId of [PLAN[CER]!, PLAN[OTHER_EVENT]!, "spl_nope"]) {
      const res = await req(app, "GET", chartPath(REC, planId), EDITOR);
      expect({ planId, status: res.status, error: await errorOf(res) }).toEqual({
        planId,
        status: 404,
        error: "plan_not_found",
      });
    }
    for (const query of ["?plan=spl%20x", "?plan=", `?plan=${"x".repeat(200)}`]) {
      const res = await req(app, "GET", `${chartPath(REC)}${query}`, EDITOR);
      expect({ query: query.slice(0, 20), status: res.status }).toEqual({
        query: query.slice(0, 20),
        status: 400,
      });
    }
    const party = await chart(app, PARTY);
    expect(party).toMatchObject({ plans: [], planId: null, tables: [] });
    expect(party.guests.map((g) => [g.id, g.tableId])).toEqual([
      ["g_ada", null],
      ["g_bo", null],
    ]);
  });

  it("keeps every seat in every plan when a seated guest's reply or invitation changes", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const before = seatsByPlan(db, REC);
    const reply = await req(app, "PUT", `${base}/guests/g_ada/rsvps/${REC}`, EDITOR, {
      status: "declined",
    });
    expect(reply.status).toBe(200);
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_a")).run();
    expect(seatsByPlan(db, REC)).toEqual(before);
    for (const planId of [PLAN[REC]!, copy.id]) {
      const ada = (await chart(app, REC, EDITOR, planId)).guests.find((g) => g.id === "g_ada");
      expect(ada).toMatchObject({ rsvp: "declined", withdrawn: true });
      expect(ada?.tableId).not.toBeNull();
    }
  });

  it("answers 429 to an editor past the plan-write budget, writes nothing, and leaves other writes alone", async () => {
    const { app, db } = setup("gold", createRateLimiter({ maxRequests: 2, windowMs: 60_000 }));
    const alt = await createPlan(app, REC, "Alt");
    expect((await req(app, "DELETE", planPath(alt.id), EDITOR)).status).toBe(200);
    const before = plansIn(db, REC);
    const refused = await req(app, "POST", plansPath(REC), EDITOR, { name: "Third" });
    expect(refused.status).toBe(429);
    const refusedDelete = await req(app, "DELETE", planPath(PLAN[REC]!), EDITOR);
    expect(refusedDelete.status).toBe(429);
    expect(plansIn(db, REC)).toEqual(before);
    const table = await createTable(app, REC, "Table 1");
    expect(
      (await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id })).status,
    ).toBe(200);
    expect((await req(app, "POST", plansPath(REC), OWNER, { name: "Owner's" })).status).toBe(200);
  });

  it("gives each person ten plan writes a minute by default, counted before the role gate", async () => {
    const db = buildDb();
    const app = createApp(db, { osnTestKey: auth.key });
    const probe = "usr_plan_limit_probe";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await req(app, "POST", plansPath(REC), probe, { name: `P${i}` })).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 403), 429]);
    expect(rowsIn(db, seatingPlans)).toBe(3);
  });

  it("refuses a malformed plan body", async () => {
    const { app, db } = setup();
    const before = rowsIn(db, seatingPlans);
    for (const body of [
      {},
      { name: "" },
      { name: "   " },
      { name: "x".repeat(81) },
      { name: "P", copyFrom: "spl x" },
      { name: "P", copyFrom: 3 },
      "{not json",
    ]) {
      const res = await req(app, "POST", plansPath(REC), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    for (const body of [{}, { name: "" }]) {
      const res = await req(app, "PATCH", planPath(PLAN[REC]!), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    for (const body of [{}, { planId: "" }, { planId: "spl x" }]) {
      const res = await req(app, "PUT", selectPath(REC), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect(rowsIn(db, seatingPlans)).toBe(before);
    expect((await req(app, "POST", plansPath(REC), EDITOR, { name: "x".repeat(80) })).status).toBe(
      200,
    );
  });

  it("counts each plan write by action and each refusal by its reason", async () => {
    const { app, db } = setup();
    await arranged(app, db);
    const plan = (action: string) => counterValue(CIRE_METRICS.seatingPlanWrite, { action });
    const refused = (reason: string) => counterValue(CIRE_METRICS.seatingWriteRefused, { reason });
    const count = async () => ({
      create: await plan("create"),
      duplicate: await plan("duplicate"),
      rename: await plan("rename"),
      select: await plan("select"),
      remove: await plan("remove"),
      limit: await refused("plan_limit"),
      selected: await refused("plan_selected"),
    });
    const before = await count();
    const blank = await createPlan(app, REC, "Blank");
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    await req(app, "PATCH", planPath(copy.id), EDITOR, { name: "Garden" });
    await req(app, "PUT", selectPath(REC), EDITOR, { planId: copy.id });
    await req(app, "DELETE", planPath(copy.id), EDITOR);
    await req(app, "DELETE", planPath(blank.id), EDITOR);
    for (let i = rowsIn(db, seatingPlans); i < MAX_PLANS_PER_EVENT + 2; i++) {
      await createPlan(app, REC, `Alt ${i}`);
    }
    await req(app, "POST", plansPath(REC), EDITOR, { name: "One more" });
    const now = await count();
    expect(
      Object.fromEntries(
        Object.entries(now).map(([k, v]) => [k, v - before[k as keyof typeof before]]),
      ),
    ).toEqual({
      create: 1 + (MAX_PLANS_PER_EVENT - 2),
      duplicate: 1,
      rename: 1,
      select: 1,
      remove: 1,
      limit: 1,
      selected: 1,
    });
  });
});

describe("seating — the event's plan in use, at the event's own addresses", () => {
  const eventTables = (eventId: string) => `${base}/seating/events/${eventId}/tables`;
  const eventSeat = (eventId: string, guestId: string) =>
    `${base}/seating/events/${eventId}/guests/${guestId}`;

  it("makes an event's first plan, in use, with its first table, and puts later tables in it", async () => {
    const { app, db } = setup();
    const first = await req(app, "POST", eventTables(PARTY), EDITOR, {
      name: "Table 1",
      capacity: 6,
    });
    expect(first.status).toBe(200);
    const second = await req(app, "POST", eventTables(PARTY), EDITOR, {
      name: "Table 2",
      capacity: 4,
    });
    expect(second.status).toBe(200);
    expect(plansIn(db, PARTY).map((p) => [p.name, p.selected, p.tables])).toEqual([
      ["Plan 1", true, ["Table 1/6", "Table 2/4"]],
    ]);
    const read = await chart(app, PARTY);
    expect(read.planId).toBe(plansIn(db, PARTY)[0]!.id);
    expect(read.tables.map((t) => t.name)).toEqual(["Table 1", "Table 2"]);
  });

  it("puts a table, a seat and an order in the plan in use, and in no other plan", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const alt = await createPlan(app, REC, "Alt", PLAN[REC]);
    const altBefore = plansIn(db, REC).find((p) => p.id === alt.id);
    const added = await req(app, "POST", eventTables(REC), EDITOR, {
      name: "Table 2",
      capacity: 8,
    });
    const two = ((await added.json()) as { table: TableDto }).table;
    expect(
      await jsonBody(await req(app, "PUT", eventSeat(REC, "g_ada"), EDITOR, { tableId: two.id })),
    ).toEqual({ guestId: "g_ada", tableId: two.id, seat: 0 });
    expect(
      (
        await req(app, "PATCH", `${eventTables(REC)}/reorder`, EDITOR, {
          orderedIds: [two.id, one.id],
        })
      ).status,
    ).toBe(200);
    const inUse = plansIn(db, REC).find((p) => p.id === PLAN[REC]);
    expect(inUse).toMatchObject({ tables: ["Table 2/8", "Table 1/8"], seats: ["g_ada@Table 2"] });
    expect(plansIn(db, REC).find((p) => p.id === alt.id)).toEqual(altBefore);
    const altTable = await createTable(app, REC, "Alt table", 8, alt.id);
    const wrong = await req(app, "PUT", eventSeat(REC, "g_bo"), EDITOR, { tableId: altTable.id });
    expect(wrong.status).toBe(404);
    expect(await errorOf(wrong)).toBe("table_not_found");
    expect(
      await jsonBody(await req(app, "PUT", eventSeat(REC, "g_ada"), EDITOR, { tableId: null })),
    ).toEqual({ guestId: "g_ada", tableId: null, seat: null });
    expect(plansIn(db, REC).find((p) => p.id === PLAN[REC])?.seats).toEqual([]);
  });

  it("refuses another wedding's event or an unknown one, and seats nobody at an event with no plan", async () => {
    const { app, db } = setup();
    for (const eventId of [OTHER_EVENT, "evt_nope"]) {
      const table = await req(app, "POST", eventTables(eventId), EDITOR, {
        name: "T",
        capacity: 8,
      });
      expect({ eventId, status: table.status, error: await errorOf(table) }).toEqual({
        eventId,
        status: 404,
        error: "event_not_found",
      });
      const seat = await req(app, "PUT", eventSeat(eventId, "g_ada"), EDITOR, { tableId: null });
      expect({ eventId, status: seat.status, error: await errorOf(seat) }).toEqual({
        eventId,
        status: 404,
        error: "event_not_found",
      });
    }
    expect(plansIn(db, OTHER_EVENT).map((p) => p.tables)).toEqual([[]]);
    expect(
      await jsonBody(await req(app, "PUT", eventSeat(PARTY, "g_ada"), EDITOR, { tableId: null })),
    ).toEqual({ guestId: "g_ada", tableId: null, seat: null });
    const noTable = await req(app, "PUT", eventSeat(PARTY, "g_ada"), EDITOR, { tableId: "stb_x" });
    expect(noTable.status).toBe(404);
    expect(await errorOf(noTable)).toBe("table_not_found");
    expect(
      (await req(app, "PATCH", `${eventTables(PARTY)}/reorder`, EDITOR, { orderedIds: ["stb_x"] }))
        .status,
    ).toBe(200);
    expect(plansIn(db, PARTY)).toEqual([]);
  });

  it("refuses there what the plan's own addresses refuse, and writes nothing", async () => {
    const { app, db } = setup();
    const small = await createTable(app, REC, "Small", 1);
    await req(app, "PUT", eventSeat(REC, "g_ada"), EDITOR, { tableId: small.id });
    const before = plansIn(db, REC);
    for (const [guestId, status, error] of [
      ["g_bo", 409, "table_full"],
      ["g_cy", 404, "guest_not_found"],
      ["g_xeno", 404, "guest_not_found"],
      ["g_host", 404, "guest_not_found"],
      ["g_gone", 409, "household_withdrawn"],
    ] as const) {
      const res = await req(app, "PUT", eventSeat(REC, guestId), EDITOR, { tableId: small.id });
      expect({ guestId, status: res.status, error: await errorOf(res) }).toEqual({
        guestId,
        status,
        error,
      });
    }
    expect(plansIn(db, REC)).toEqual(before);

    const now = new Date();
    db.insert(seatingTables)
      .values(
        Array.from({ length: MAX_TABLES_PER_PLAN - 1 }, (_, i) => ({
          id: `stb_fill_${i}`,
          weddingId: W,
          eventId: REC,
          planId: PLAN[REC]!,
          name: `T${i}`,
          capacity: 8,
          sortOrder: i + 1,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .run();
    const limited = () => counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "table_limit" });
    const limitedBefore = await limited();
    const full = await req(app, "POST", eventTables(REC), EDITOR, {
      name: "One more",
      capacity: 8,
    });
    expect(full.status).toBe(409);
    expect(await errorOf(full)).toBe("table_limit");
    expect(rowsIn(db, seatingTables)).toBe(MAX_TABLES_PER_PLAN);
    expect(await limited()).toBe(limitedBefore + 1);
  });

  it("counts the plan it makes once, and each table it adds", async () => {
    const { app } = setup();
    const planMade = () => counterValue(CIRE_METRICS.seatingPlanWrite, { action: "create" });
    const tableMade = () => counterValue(CIRE_METRICS.seatingTableWrite, { action: "create" });
    const before = { plans: await planMade(), tables: await tableMade() };
    for (const [name, plans] of [
      ["Table 1", 1],
      ["Table 2", 1],
    ] as const) {
      const res = await req(app, "POST", eventTables(PARTY), EDITOR, { name, capacity: 8 });
      expect(res.status).toBe(200);
      expect(await planMade()).toBe(before.plans + plans);
    }
    expect(await tableMade()).toBe(before.tables + 2);
  });

  it("refuses a viewer, a wedding below Gold and a malformed body at each of them", async () => {
    const { app } = setup();
    const table = await createTable(app, REC, "Table 1");
    for (const [method, path, body] of [
      ["POST", eventTables(REC), { name: "T", capacity: 8 }],
      ["PATCH", `${eventTables(REC)}/reorder`, { orderedIds: [table.id] }],
      ["PUT", eventSeat(REC, "g_ada"), { tableId: table.id }],
    ] as const) {
      const viewer = await req(app, method, path, VIEWER, body);
      expect({ path, status: viewer.status, error: await errorOf(viewer) }).toEqual({
        path,
        status: 403,
        error: "read_only_role",
      });
      const malformed = await req(app, method, path, EDITOR, "{");
      expect({ path, status: malformed.status }).toEqual({ path, status: 400 });
    }
    const { app: ivory } = setup("ivory");
    const below = await req(ivory, "POST", eventTables(REC), OWNER, { name: "T", capacity: 8 });
    expect(below.status).toBe(402);
  });
});

describe("seating — the venue file", () => {
  it("prints every seated guest by event and table order, and nobody unseated", async () => {
    const { app, db } = setup();
    const two = await createTable(app, REC, "Table 2", 10);
    const one = await createTable(app, REC, "Table 1", 8);
    await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, { orderedIds: [one.id, two.id] });
    const cer = await createTable(app, CER, "Front row", 4);
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: one.id });
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: two.id });
    await req(app, "PUT", seatPath(CER, "g_cy"), EDITOR, { tableId: cer.id });
    db.update(families).set({ deactivatedAt: null }).where(eq(families.id, "fam_gone")).run();
    await req(app, "PUT", seatPath(REC, "g_gone"), EDITOR, { tableId: one.id });
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_gone")).run();
    db.insert(rsvps)
      .values({
        id: "rsvp_cy",
        guestId: "g_cy",
        eventId: CER,
        status: "maybe",
        createdAt: new Date(),
      })
      .run();
    db.insert(seatingAssignments)
      .values({
        tableId: cer.id,
        planId: PLAN[CER]!,
        eventId: CER,
        guestId: "g_host",
        createdAt: new Date(),
      })
      .run();
    const alt = await createPlan(app, REC, "Alt", PLAN[REC]);
    const altTable = await createTable(app, REC, "Alt table", 8, alt.id);
    await req(app, "PUT", `${planPath(alt.id)}/guests/g_ada`, EDITOR, { tableId: altTable.id });
    await seatTheirGuest(app);

    const res = await req(app, "GET", `${base}/seating.csv`, OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("cire-seating-");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await res.text()).split("\r\n")).toEqual([
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      "Ceremony,Front row,1,4,Cy,Charlie,Maybe,,,",
      "Reception,Table 1,1,8,Bo,Alpha,Declined,,,",
      "Reception,Table 1,2,8,Gwen,Gone,Invite withdrawn,,,",
      "Reception,Table 2,1,10,Ada,Alpha,Attending,,,",
    ]);
    const theirs = await req(app, "GET", "/api/organiser/weddings/wed_other/seating.csv", STRANGER);
    expect((await theirs.text()).split("\r\n")).toEqual([
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      "Other reception,Their table,1,8,Xeno,Xeno,No reply,,,",
    ]);
  });

  it("prints no other wedding's table, even one filed under this wedding's plan", async () => {
    const { app, db } = setup();
    await seatTheirGuest(app);
    db.$client.exec("DROP TRIGGER seating_tables_plan_at_event");
    const now = new Date();
    db.insert(seatingTables)
      .values({
        id: "stb_smuggled",
        weddingId: "wed_other",
        eventId: OTHER_EVENT,
        planId: PLAN[REC]!,
        name: "Smuggled",
        capacity: 8,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(seatingAssignments)
      .values({
        tableId: "stb_smuggled",
        planId: PLAN[REC]!,
        eventId: OTHER_EVENT,
        guestId: "g_xeno",
        createdAt: now,
      })
      .run();
    const file = await (await req(app, "GET", `${base}/seating.csv`, OWNER)).text();
    expect(file).toBe("Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes");
  });

  it("prints every plan, the plans in use first, to an owner below Gold asking for all of them", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 8);
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: one.id });
    const garden = await createPlan(app, REC, "Garden", PLAN[REC]);
    const lawn = await createTable(app, REC, "Lawn", 6, garden.id);
    await req(app, "PUT", `${planPath(garden.id)}/guests/g_bo`, EDITOR, { tableId: lawn.id });
    db.update(seatingPlans)
      .set({ createdAt: new Date(Date.now() + 60_000) })
      .where(eq(seatingPlans.id, garden.id))
      .run();
    await req(app, "PUT", selectPath(REC), EDITOR, { planId: garden.id });
    const front = await createTable(app, CER, "Front row", 4);
    await req(app, "PUT", seatPath(CER, "g_cy"), EDITOR, { tableId: front.id });
    const aisle = await createPlan(app, CER, "Aisle", PLAN[CER]);
    const aisleTable = (await chart(app, CER, EDITOR, aisle.id)).tables[0]!;
    await req(app, "PUT", `${planPath(aisle.id)}/guests/g_ada`, EDITOR, { tableId: aisleTable.id });
    await seatTheirGuest(app);
    setTier(db, W, "ivory");
    const all = await req(app, "GET", `${base}/seating.csv?plans=all`, OWNER);
    expect(all.status).toBe(200);
    expect(all.headers.get("content-disposition")).toContain("cire-seating-plans-cire-wedding.csv");
    expect((await all.text()).split("\r\n")).toEqual([
      "Event,Plan,In Use,Table,Seat,Capacity,Guest,Household,RSVP",
      "Ceremony,Plan 1,Yes,Front row,1,4,Cy,Charlie,No reply",
      "Reception,Garden,Yes,Table 1,1,8,Ada,Alpha,Attending",
      "Reception,Garden,Yes,Lawn,1,6,Bo,Alpha,Declined",
      "Ceremony,Aisle,No,Front row,1,4,Cy,Charlie,No reply",
      "Ceremony,Aisle,No,Front row,2,4,Ada,Alpha,No reply",
      "Reception,Plan 1,No,Table 1,1,8,Ada,Alpha,Attending",
    ]);
    const venue = await req(app, "GET", `${base}/seating.csv?plans=selected`, OWNER);
    expect((await venue.text()).split("\r\n")).toEqual([
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      "Ceremony,Front row,1,4,Cy,Charlie,No reply,,,",
      "Reception,Table 1,1,8,Ada,Alpha,Attending,,,",
      "Reception,Lawn,1,6,Bo,Alpha,Declined,,,",
    ]);
    expect((await req(app, "GET", `${base}/seating.csv?plans=all`, EDITOR)).status).toBe(403);
  });

  it("counts the rows the every-plan file would print, for the locked Seating card", async () => {
    const { app, db } = setup();
    const empty = await req(app, "GET", `${base}/module-rows`, OWNER);
    expect(await jsonBody(empty)).toMatchObject({ seats: 0 });
    const rec = await createTable(app, REC, "Table 1");
    const cer = await createTable(app, CER, "Front row");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: rec.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: rec.id });
    await req(app, "PUT", seatPath(CER, "g_ada"), EDITOR, { tableId: cer.id });
    await createPlan(app, REC, "Alt", PLAN[REC]);
    await createTable(app, CER, "Empty");
    await seatTheirGuest(app);
    setTier(db, W, "ivory");
    const counts = await req(app, "GET", `${base}/module-rows`, OWNER);
    expect(await jsonBody(counts)).toMatchObject({ seats: 6 });
    const file = await req(app, "GET", `${base}/seating.csv?plans=all`, OWNER);
    expect((await file.text()).split("\r\n")).toHaveLength(1 + 6);
  });
});

describe("seating — what each answer says, and what a failure hides", () => {
  it("answers a reorder and a delete with ok, and names what it could not find", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    const reorder = await req(app, "PATCH", `${tablesPath(REC)}/reorder`, EDITOR, {
      orderedIds: [two.id, one.id],
    });
    expect(await jsonBody(reorder)).toEqual({ ok: true });
    expect(await jsonBody(await req(app, "DELETE", tablePath(two.id), EDITOR))).toEqual({
      ok: true,
    });
    const gone = await req(app, "DELETE", tablePath(two.id), EDITOR);
    expect(gone.status).toBe(404);
    expect(await errorOf(gone)).toBe("table_not_found");

    const theirChart = await req(app, "GET", chartPath(OTHER_EVENT), EDITOR);
    expect(theirChart.status).toBe(404);
    expect(await errorOf(theirChart)).toBe("event_not_found");
    const theirSeat = await req(app, "PUT", seatPath(OTHER_EVENT, "g_xeno"), EDITOR, {
      tableId: one.id,
    });
    expect(theirSeat.status).toBe(404);
    expect(await errorOf(theirSeat)).toBe("plan_not_found");
  });

  it("names the venue file after the wedding", async () => {
    const { app } = setup();
    const res = await req(app, "GET", `${base}/seating.csv`, OWNER);
    expect(res.headers.get("content-disposition")).toContain("cire-seating-cire-wedding.csv");
  });

  it("answers a failed read or write with a plain 500, and logs the step but no name", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Secret table");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id });
    const alt = await createPlan(app, REC, "Secret plan");
    db.$client.exec(
      "DROP TABLE seating_assignments; DROP TABLE seating_tables; DROP TABLE seating_plans;",
    );
    const calls: Array<[string, string, string, unknown]> = [
      ["chart", "GET", chartPath(REC), undefined],
      ["createPlan", "POST", plansPath(REC), { name: "Secret plan", copyFrom: PLAN[REC] }],
      ["renamePlan", "PATCH", planPath(alt.id), { name: "Secret plan" }],
      ["removePlan", "DELETE", planPath(alt.id), undefined],
      ["selectPlan", "PUT", selectPath(REC), { planId: alt.id }],
      ["createTable", "POST", tablesPath(REC), { name: "Secret table", capacity: 8 }],
      ["reorderTables", "PATCH", `${tablesPath(REC)}/reorder`, { orderedIds: [table.id] }],
      ["updateTable", "PATCH", tablePath(table.id), { name: "Secret table" }],
      ["removeTable", "DELETE", tablePath(table.id), undefined],
      ["seat", "PUT", seatPath(REC, "g_ada"), { tableId: table.id }],
      [
        "createTable",
        "POST",
        `${base}/seating/events/${REC}/tables`,
        { name: "Secret table", capacity: 8 },
      ],
      [
        "reorderTables",
        "PATCH",
        `${base}/seating/events/${REC}/tables/reorder`,
        { orderedIds: [table.id] },
      ],
      ["seat", "PUT", `${base}/seating/events/${REC}/guests/g_ada`, { tableId: table.id }],
    ];
    for (const [operation, method, path, body] of calls) {
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await req(app, method, path, EDITOR, body);
      });
      expect({ operation, status: res?.status, body: await res?.json() }).toEqual({
        operation,
        status: 500,
        body: { error: "Internal error" },
      });
      expect(logs).toContain("seating request failed");
      expect(logs).toContain(`"operation":"${operation}"`);
      expect(logs).not.toContain("Secret table");
      expect(logs).not.toContain("Secret plan");
      expect(logs).not.toContain("Ada");
    }
    const file = await req(app, "GET", `${base}/seating.csv`, OWNER);
    expect(file.status).toBe(500);
    expect(await jsonBody(file)).toEqual({ error: "Internal error" });
  });
});

const MANY = Array.from({ length: 8 }, (_, i) => `g_m${i}`);

function invite(db: TestDb, ...guestIds: string[]) {
  const now = new Date();
  db.insert(families)
    .values({
      id: "fam_m",
      weddingId: W,
      publicId: "CODE-fam_m",
      familyName: "Mu",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();
  for (const [sortOrder, id] of guestIds.entries()) {
    db.insert(guests)
      .values({
        id,
        familyId: "fam_m",
        firstName: id,
        lastName: "",
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guestEvents).values({ guestId: id, eventId: REC }).run();
  }
}

const chairsAt = (db: TestDb, tableId: string) =>
  Object.fromEntries(
    db
      .select({ guestId: seatingAssignments.guestId, seat: seatingAssignments.seat })
      .from(seatingAssignments)
      .where(eq(seatingAssignments.tableId, tableId))
      .all()
      .toSorted((a, b) => a.guestId.localeCompare(b.guestId))
      .map((row) => [row.guestId, row.seat]),
  );

function sitRaw(db: TestDb, tableId: string, guestId: string, seat: number | null) {
  db.insert(seatingAssignments)
    .values({ tableId, planId: PLAN[REC]!, eventId: REC, guestId, createdAt: new Date(), seat })
    .run();
}

const makeLong = (db: TestDb, tableId: string, seatsA: number) =>
  db.update(seatingTables).set({ kind: "long", seatsA }).where(eq(seatingTables.id, tableId)).run();

const tableRow = (db: TestDb, tableId: string) =>
  db.select().from(seatingTables).where(eq(seatingTables.id, tableId)).get()!;

async function seatAt(app: App, guestId: string, tableId: string | null, seat?: number) {
  return req(
    app,
    "PUT",
    seatPath(REC, guestId),
    EDITOR,
    seat === undefined ? { tableId } : { tableId, seat },
  );
}

describe("seating — chairs", () => {
  it("refuses a chair another guest holds, and the guest keeps the chair they had", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    expect(await jsonBody(await seatAt(app, "g_ada", one.id, 2))).toEqual({
      guestId: "g_ada",
      tableId: one.id,
      seat: 2,
    });
    const unseated = await seatAt(app, "g_bo", one.id, 2);
    expect([unseated.status, await errorOf(unseated)]).toEqual([409, "chair_taken"]);
    expect(chairsAt(db, two.id)).toEqual({});
    await seatAt(app, "g_bo", two.id);
    const moving = await seatAt(app, "g_bo", one.id, 2);
    expect([moving.status, await errorOf(moving)]).toEqual([409, "chair_taken"]);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 2 });
    expect(chairsAt(db, two.id)).toEqual({ g_bo: 0 });
    await seatAt(app, "g_bo", one.id, 3);
    const chair = await seatAt(app, "g_bo", one.id, 2);
    expect(await errorOf(chair)).toBe("chair_taken");
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 2, g_bo: 3 });
  });

  it("refuses a chair at or past the capacity", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    for (const seat of [4, 99]) {
      const res = await seatAt(app, "g_ada", one.id, seat);
      expect(res.status).toBe(409);
      expect(await errorOf(res)).toBe("seat_out_of_range");
    }
    expect(chairsAt(db, one.id)).toEqual({});
  });

  it("refuses a negative, fractional or too-large chair, a chair with no table, and a null chair", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    for (const body of [
      { tableId: one.id, seat: -1 },
      { tableId: one.id, seat: 1.5 },
      { tableId: one.id, seat: 100 },
      { tableId: one.id, seat: "2" },
      { tableId: one.id, seat: null },
      { tableId: null, seat: 0 },
    ]) {
      const res = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect(chairsAt(db, one.id)).toEqual({});
  });

  it("gives the lowest free chair, past chairs held with no chair and ones past the capacity", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 6);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 2);
    sitRaw(db, one.id, "g_m0", null);
    sitRaw(db, one.id, "g_m1", 9);
    expect(await jsonBody(await seatAt(app, "g_m2", one.id))).toEqual({
      guestId: "g_m2",
      tableId: one.id,
      seat: 1,
    });
    await seatAt(app, "g_m3", one.id);
    expect(chairsAt(db, one.id)).toEqual({
      g_ada: 0,
      g_bo: 2,
      g_m0: null,
      g_m1: 9,
      g_m2: 1,
      g_m3: 3,
    });
    expect(await errorOf(await seatAt(app, "g_m4", one.id))).toBe("table_full");
    const read = await chart(app, REC);
    const seatOf = (id: string) => read.guests.find((g) => g.id === id)?.seat;
    expect([seatOf("g_m0"), seatOf("g_m1"), seatOf("g_m3")]).toEqual([null, null, 3]);
  });

  it("keeps a guest's chair when they are seated at their own table again, and gives one to a guest with none", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 3);
    await seatAt(app, "g_ada", one.id, 1);
    sitRaw(db, one.id, "g_m0", null);
    sitRaw(db, one.id, "g_m1", 7);
    expect(await jsonBody(await seatAt(app, "g_ada", one.id))).toEqual({
      guestId: "g_ada",
      tableId: one.id,
      seat: 1,
    });
    expect(await jsonBody(await seatAt(app, "g_m0", one.id))).toEqual({
      guestId: "g_m0",
      tableId: one.id,
      seat: 0,
    });
    expect(await jsonBody(await seatAt(app, "g_m1", one.id))).toEqual({
      guestId: "g_m1",
      tableId: one.id,
      seat: 2,
    });
    expect(await jsonBody(await seatAt(app, "g_ada", one.id, 1))).toEqual({
      guestId: "g_ada",
      tableId: one.id,
      seat: 1,
    });
  });

  it("counts a change of chair at the same table, and each chair refusal by its reason", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const count = async () => ({
      chair: await counterValue(CIRE_METRICS.seatingSeatWrite, { action: "chair" }),
      taken: await counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "chair_taken" }),
      range: await counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "seat_out_of_range" }),
    });
    const before = await count();
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 1);
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_ada", one.id, 1);
    await seatAt(app, "g_ada", one.id, 4);
    const after = await count();
    expect({
      chair: after.chair - before.chair,
      taken: after.taken - before.taken,
      range: after.range - before.range,
    }).toEqual({ chair: 1, taken: 1, range: 1 });
  });

  it("lowers a capacity by its free chairs, highest first, keeping the guests' order across a gap", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 6);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 4);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 3 });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({
      table: { id: one.id, capacity: 3, seatsA: null, kind: "round" },
      seats: [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_bo", seat: 2 },
      ],
      unseated: [],
    });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 2 });
  });

  it("asks before it unseats anyone, names who would go, and unseats exactly them on the retry", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 4);
    for (const [guest, seat] of [
      ["g_ada", 0],
      ["g_bo", 1],
      ["g_m0", 2],
      ["g_m1", 3],
    ] as const) {
      await seatAt(app, guest, one.id, seat);
    }
    const asked = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 2 });
    expect(asked.status).toBe(409);
    expect(await jsonBody(asked)).toEqual({
      error: "capacity_below_seated",
      wouldUnseat: ["g_m1", "g_m0"],
    });
    expect(tableRow(db, one.id).capacity).toBe(4);
    const wrong = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 2,
      unseat: ["g_m1", "g_ada"],
    });
    expect(wrong.status).toBe(409);
    expect(await errorOf(wrong)).toBe("seating_changed");
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1, g_m0: 2, g_m1: 3 });

    const done = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 2,
      unseat: ["g_m0", "g_m1"],
    });
    expect(done.status).toBe(200);
    expect(await jsonBody(done)).toMatchObject({
      table: { capacity: 2 },
      seats: [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_bo", seat: 1 },
      ],
      unseated: ["g_m1", "g_m0"],
    });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1 });
  });

  it("unseats guests with no chair before any guest with one, and gives the rest chairs", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 3);
    sitRaw(db, one.id, "g_m0", null);
    sitRaw(db, one.id, "g_m1", 7);
    const asked = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 3 });
    expect(await jsonBody(asked)).toEqual({
      error: "capacity_below_seated",
      wouldUnseat: ["g_m1"],
    });
    const done = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 3,
      unseat: ["g_m1"],
    });
    expect(done.status).toBe(200);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 2, g_m0: 1 });
    const rows = Object.keys(chairsAt(db, one.id)).length;
    expect(rows).toBeLessThanOrEqual(tableRow(db, one.id).capacity);
  });

  it("adds a chair beside a guest held past the old capacity without the database refusing", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 3);
    await seatAt(app, "g_ada", one.id, 0);
    sitRaw(db, one.id, "g_m0", 3);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 4 });
    expect(res.status).toBe(200);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_m0: 1 });
  });

  it("refuses a capacity change whose table changed after it was read, and writes nothing", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 4);
    for (const [guest, seat] of [
      ["g_ada", 0],
      ["g_bo", 2],
      ["g_m0", 3],
    ] as const) {
      await seatAt(app, guest, one.id, seat);
    }
    const client = db.$client;
    const prepare = client.query.bind(client);
    let injected = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!injected && /^update "seating_tables" set "capacity"/i.test(sql)) {
          injected = true;
          prepare(
            `UPDATE seating_assignments SET seat = 1 WHERE guest_id = 'g_m0' AND table_id = '${one.id}'`,
          ).run();
        }
        return prepare(sql);
      },
    });
    const before = tableRow(db, one.id);
    const changed = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "seating_changed" });
    const changedBefore = await changed();
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 6 });
    expect(injected).toBe(true);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seating_changed");
    expect(await changed()).toBe(changedBefore + 1);
    expect(tableRow(db, one.id)).toEqual(before);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 2, g_m0: 1 });
  });

  it("refuses a drop below the guests with no unseat list, and runs nothing for an unchanged capacity", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 2);
    await seatAt(app, "g_ada", one.id);
    await seatAt(app, "g_bo", one.id);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 1 });
    expect(await errorOf(res)).toBe("capacity_below_seated");
    expect(tableRow(db, one.id)).toMatchObject({ capacity: 2, renumberToken: null });
    const renamed = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      name: "Top",
      capacity: 2,
    });
    expect(renamed.status).toBe(200);
    expect(tableRow(db, one.id)).toMatchObject({ name: "Top", capacity: 2, renumberToken: null });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1 });
  });

  it("keeps a long table's guests on their side when a Worker before chairs lowers its capacity", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Long", 6);
    makeLong(db, one.id, 3);
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_bo", one.id, 4);
    await seatAt(app, "g_m0", one.id, 5);
    db.$client.query(`UPDATE seating_tables SET capacity = 4 WHERE id = '${one.id}'`).run();
    const read = await chart(app, REC);
    expect(read.tables[0]).toMatchObject({ kind: "long", capacity: 4, seatsA: 3 });
    expect(
      ["g_ada", "g_bo", "g_m0"].map((id) => read.guests.find((g) => g.id === id)?.seat),
    ).toEqual([3, null, null]);
    db.$client.query(`UPDATE seating_tables SET capacity = 2 WHERE id = '${one.id}'`).run();
    expect((await chart(app, REC)).tables[0]?.seatsA).toBe(2);
  });

  it("adds a long table's chairs to its shorter side, and no guest crosses the table", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Long", 4);
    makeLong(db, one.id, 2);
    await seatAt(app, "g_ada", one.id, 2);
    await seatAt(app, "g_bo", one.id, 3);
    const five = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 5 });
    expect(await jsonBody(five)).toMatchObject({ table: { seatsA: 3 } });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 3, g_bo: 4 });
    await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 6 });
    expect(tableRow(db, one.id)).toMatchObject({ capacity: 6, seatsA: 3 });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 3, g_bo: 4 });
  });

  it("takes a long table's free chairs from the side that has them, down to none on that side", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Long", 6);
    makeLong(db, one.id, 3);
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_bo", one.id, 4);
    await seatAt(app, "g_m0", one.id, 5);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 3 });
    expect(res.status).toBe(200);
    expect(tableRow(db, one.id)).toMatchObject({ capacity: 3, seatsA: 0 });
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1, g_m0: 2 });
  });

  it("counts a capacity change as a renumber, and each guest it unseats once", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "Table 1", 2);
    await seatAt(app, "g_ada", one.id);
    await seatAt(app, "g_bo", one.id);
    const count = async () => ({
      renumber: await counterValue(CIRE_METRICS.seatingTableWrite, { action: "renumber" }),
      unseat: await counterValue(CIRE_METRICS.seatingSeatWrite, { action: "unseat" }),
      changed: await counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "seating_changed" }),
    });
    const before = await count();
    await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 4 });
    await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 1, unseat: ["g_ada"] });
    await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 1, unseat: ["g_bo"] });
    const after = await count();
    expect({
      renumber: after.renumber - before.renumber,
      unseat: after.unseat - before.unseat,
      changed: after.changed - before.changed,
    }).toEqual({ renumber: 2, unseat: 1, changed: 1 });
  });

  it("reads the room, the tables' layout, each chair and the plan's features", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 2);
    db.update(seatingPlans)
      .set({ roomRatio: "16:9", roomWidthCm: 2400, roomLengthCm: 1350 })
      .where(eq(seatingPlans.id, PLAN[REC]!))
      .run();
    db.update(seatingTables)
      .set({ xCm: 500, yCm: 600, rotation: 90 })
      .where(eq(seatingTables.id, one.id))
      .run();
    const now = new Date();
    db.insert(seatingFeatures)
      .values({
        id: "sft_dance",
        weddingId: W,
        planId: PLAN[REC]!,
        kind: "dance",
        name: "Dance floor",
        xCm: 1200,
        yCm: 700,
        rotation: 0,
        widthCm: 500,
        lengthCm: 400,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const read = await chart(app, REC);
    expect(read.plans.find((p) => p.id === PLAN[REC])?.room).toEqual({
      ratio: "16:9",
      widthCm: 2400,
      lengthCm: 1350,
    });
    expect(read.tables[0]).toEqual({
      id: one.id,
      name: "Table 1",
      capacity: 4,
      sortOrder: 0,
      kind: "round",
      xCm: 500,
      yCm: 600,
      rotation: 90,
      seatsA: null,
    });
    expect(read.guests.find((g) => g.id === "g_ada")?.seat).toBe(2);
    expect(read.features).toEqual([
      {
        id: "sft_dance",
        kind: "dance",
        name: "Dance floor",
        xCm: 1200,
        yCm: 700,
        rotation: 0,
        widthCm: 500,
        lengthCm: 400,
      },
    ]);
  });

  it("copies chairs, shapes, places, the room and its features, and counts the features against the day's copies", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Long", 4);
    makeLong(db, one.id, 1);
    db.update(seatingTables)
      .set({ xCm: 300, yCm: 400, rotation: 45 })
      .where(eq(seatingTables.id, one.id))
      .run();
    db.update(seatingPlans)
      .set({ roomRatio: "2:1", roomWidthCm: 3000, roomLengthCm: 1500 })
      .where(eq(seatingPlans.id, PLAN[REC]!))
      .run();
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_bo", one.id, 1);
    const now = new Date();
    db.insert(seatingFeatures)
      .values({
        id: "sft_bar",
        weddingId: W,
        planId: PLAN[REC]!,
        kind: "bar",
        name: "Bar",
        xCm: 100,
        yCm: 100,
        rotation: 0,
        widthCm: 300,
        lengthCm: 100,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const read = await chart(app, REC, EDITOR, copy.id);
    expect(read.plans.find((p) => p.id === copy.id)?.room).toEqual({
      ratio: "2:1",
      widthCm: 3000,
      lengthCm: 1500,
    });
    expect(read.tables[0]).toMatchObject({
      kind: "long",
      seatsA: 1,
      xCm: 300,
      yCm: 400,
      rotation: 45,
    });
    expect(read.tables[0]?.id).not.toBe(one.id);
    expect(["g_ada", "g_bo"].map((id) => read.guests.find((g) => g.id === id)?.seat)).toEqual([
      3, 1,
    ]);
    expect(read.features).toEqual([
      expect.objectContaining({ kind: "bar", name: "Bar", xCm: 100, widthCm: 300 }),
    ]);
    expect(read.features[0]?.id).not.toBe("sft_bar");
    expect(
      db.select().from(seatingCopyBudget).where(eq(seatingCopyBudget.weddingId, W)).get()?.copied,
    ).toBe(4);
    const blank = await createPlan(app, REC, "Blank");
    expect(
      (await chart(app, REC, EDITOR, blank.id)).plans.find((p) => p.id === blank.id)?.room,
    ).toEqual({
      ratio: "3:2",
      widthCm: null,
      lengthCm: null,
    });
  });

  it("prints each chair from 1 in the venue file, in chair order, and none the portal hides", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 3);
    await seatAt(app, "g_bo", one.id, 1);
    let file = await (await req(app, "GET", `${base}/seating.csv`, OWNER)).text();
    expect(file.split("\r\n").filter((line) => line.startsWith("Reception"))).toEqual([
      "Reception,Table 1,2,4,Bo,Alpha,Declined,,,",
      "Reception,Table 1,4,4,Ada,Alpha,Attending,,,",
    ]);
    db.update(seatingAssignments)
      .set({ seat: 4 })
      .where(eq(seatingAssignments.guestId, "g_bo"))
      .run();
    file = await (await req(app, "GET", `${base}/seating.csv`, OWNER)).text();
    expect(file.split("\r\n").filter((line) => line.startsWith("Reception"))).toEqual([
      "Reception,Table 1,4,4,Ada,Alpha,Attending,,,",
      "Reception,Table 1,,4,Bo,Alpha,Declined,,,",
    ]);
  });

  it("refuses a taken or out-of-range chair at the event's own address too", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 2);
    const atEvent = (guestId: string, seat: number) =>
      req(app, "PUT", `${base}/seating/events/${REC}/guests/${guestId}`, EDITOR, {
        tableId: one.id,
        seat,
      });
    expect((await atEvent("g_ada", 1)).status).toBe(200);
    const taken = await atEvent("g_bo", 1);
    expect([taken.status, await errorOf(taken)]).toEqual([409, "chair_taken"]);
    const past = await atEvent("g_bo", 2);
    expect([past.status, await errorOf(past)]).toEqual([409, "seat_out_of_range"]);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 1 });
  });

  it("reads each table's chairs apart, so the same chair at two tables shows for both guests", async () => {
    const { app } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    const two = await createTable(app, REC, "Table 2", 4);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", two.id, 0);
    const read = await chart(app, REC);
    expect(read.guests.filter((g) => g.tableId !== null).map((g) => [g.id, g.seat])).toEqual(
      expect.arrayContaining([
        ["g_ada", 0],
        ["g_bo", 0],
      ]),
    );
  });

  it("answers a rename, or a save at the same capacity, with the table and moves no chair", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 3);
    const updates = () => counterValue(CIRE_METRICS.seatingTableWrite, { action: "update" });
    const before = await updates();
    const old = new Date("2020-01-01T00:00:00Z");
    for (const [name, patch] of [
      ["Top", { name: "Top" }],
      ["Head", { name: "Head", capacity: 4 }],
    ] as const) {
      db.update(seatingTables).set({ updatedAt: old }).where(eq(seatingTables.id, one.id)).run();
      const res = await req(app, "PATCH", tablePath(one.id), EDITOR, patch);
      expect(tableRow(db, one.id).updatedAt.getTime()).toBeGreaterThan(old.getTime());
      expect(res.status).toBe(200);
      const body = (await jsonBody(res)) as unknown as { table: TableDto };
      expect([body.table.id, body.table.name, body.table.capacity]).toEqual([one.id, name, 4]);
    }
    expect(await updates()).toBe(before + 2);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 3 });
  });

  it("answers 404 for a capacity change to a table it cannot find", async () => {
    const { app } = setup();
    const res = await req(app, "PATCH", tablePath("stb_missing"), EDITOR, { capacity: 3 });
    expect([res.status, await errorOf(res)]).toEqual([404, "table_not_found"]);
  });

  it("refuses an unseat list that names a guest the change would keep, and writes nothing", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 3);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 1);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 1,
      unseat: ["g_bo", "g_ada"],
    });
    expect([res.status, await errorOf(res)]).toEqual([409, "seating_changed"]);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1 });
    expect(tableRow(db, one.id).capacity).toBe(3);
  });

  it("leaves the chair blank in the every-plan file for a table nobody sits at and a guest with none", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    await createTable(app, REC, "Empty", 2);
    await seatAt(app, "g_ada", one.id, 2);
    await seatAt(app, "g_bo", one.id, 0);
    db.update(seatingAssignments)
      .set({ seat: null })
      .where(eq(seatingAssignments.guestId, "g_bo"))
      .run();
    const file = await (await req(app, "GET", `${base}/seating.csv?plans=all`, OWNER)).text();
    const rows = file.split("\r\n").filter((line) => line.startsWith("Reception"));
    expect(rows.map((line) => line.split(",").slice(3, 7))).toEqual([
      ["Table 1", "3", "4", "Ada"],
      ["Table 1", "", "4", "Bo"],
      ["Empty", "", "2", ""],
    ]);
  });

  it("refuses an unseat list when the change unseats nobody, and writes nothing", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 3);
    await seatAt(app, "g_ada", one.id, 0);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 2,
      unseat: ["g_ada"],
    });
    expect([res.status, await errorOf(res)]).toEqual([409, "seating_changed"]);
    expect(tableRow(db, one.id).capacity).toBe(3);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0 });
  });

  it("refuses a chair to a guest with none at a table every chair of which is held", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 2);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 1);
    sitRaw(db, one.id, "g_m0", null);
    const res = await seatAt(app, "g_m0", one.id);
    expect([res.status, await errorOf(res)]).toEqual([409, "table_full"]);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1, g_m0: null });
  });

  it("reads no features for an event with no plan", async () => {
    const { app } = setup();
    const read = await chart(app, PARTY);
    expect([read.planId, read.features]).toEqual([null, []]);
  });

  it("keeps a capacity change and a named chair to the caller's own wedding", async () => {
    const { app, db } = setup();
    const theirs = await seatTheirGuest(app);
    const before = () => ({
      table: db.select().from(seatingTables).where(eq(seatingTables.id, theirs.id)).get(),
      seats: db
        .select({ guestId: seatingAssignments.guestId, seat: seatingAssignments.seat })
        .from(seatingAssignments)
        .where(eq(seatingAssignments.tableId, theirs.id))
        .all(),
    });
    const was = before();
    expect(was.seats).toEqual([{ guestId: "g_xeno", seat: 0 }]);
    const lower = await req(app, "PATCH", tablePath(theirs.id), EDITOR, {
      capacity: 1,
      unseat: ["g_xeno"],
    });
    expect([lower.status, await errorOf(lower)]).toEqual([404, "table_not_found"]);
    const raise = await req(app, "PATCH", tablePath(theirs.id), EDITOR, { capacity: 12 });
    expect([raise.status, await errorOf(raise)]).toEqual([404, "table_not_found"]);
    const chair = await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, {
      tableId: theirs.id,
      seat: 0,
    });
    expect([chair.status, await errorOf(chair)]).toEqual([404, "table_not_found"]);
    expect(before()).toEqual(was);
  });

  const beforeRenumber = (db: TestDb, sql: string) => {
    const client = db.$client;
    const prepare = client.query.bind(client);
    const state = { injected: false };
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (text: string) => {
        if (!state.injected && /^update "seating_tables" set "capacity"/i.test(text)) {
          state.injected = true;
          prepare(sql).run();
        }
        return prepare(text);
      },
    });
    return state;
  };

  it("refuses a lower capacity when a guest left the table after it was read, and unseats nobody", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 4);
    for (const [guest, seat] of [
      ["g_ada", 0],
      ["g_bo", 1],
      ["g_m0", 2],
      ["g_m1", 3],
    ] as const) {
      await seatAt(app, guest, one.id, seat);
    }
    const state = beforeRenumber(
      db,
      `DELETE FROM seating_assignments WHERE guest_id = 'g_ada' AND table_id = '${one.id}'`,
    );
    const before = tableRow(db, one.id);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, {
      capacity: 3,
      unseat: ["g_m1"],
    });
    expect(state.injected).toBe(true);
    expect([res.status, await errorOf(res)]).toEqual([409, "seating_changed"]);
    expect(tableRow(db, one.id)).toEqual(before);
    expect(chairsAt(db, one.id)).toEqual({ g_bo: 1, g_m0: 2, g_m1: 3 });
  });

  it("refuses a Renumber when a long table's sides changed after it was read", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Long", 6);
    makeLong(db, one.id, 3);
    await seatAt(app, "g_ada", one.id, 0);
    const state = beforeRenumber(
      db,
      `UPDATE seating_tables SET seats_a = 2 WHERE id = '${one.id}'`,
    );
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 8 });
    expect(state.injected).toBe(true);
    expect([res.status, await errorOf(res)]).toEqual([409, "seating_changed"]);
    expect(tableRow(db, one.id)).toMatchObject({ capacity: 6, seatsA: 2 });
  });

  it("moves no chair from a stale read when the Renumber is refused", async () => {
    const { app, db } = setup();
    invite(db, ...MANY);
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 0);
    await seatAt(app, "g_bo", one.id, 1);
    await seatAt(app, "g_m0", one.id, 3);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 1, g_m0: 3 });
    const state = beforeRenumber(
      db,
      `UPDATE seating_assignments SET seat = 2 WHERE guest_id = 'g_bo' AND table_id = '${one.id}'`,
    );
    const before = tableRow(db, one.id);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 3 });
    expect(state.injected).toBe(true);
    expect([res.status, await errorOf(res)]).toEqual([409, "seating_changed"]);
    expect(tableRow(db, one.id)).toEqual(before);
    expect(chairsAt(db, one.id)).toEqual({ g_ada: 0, g_bo: 2, g_m0: 3 });
  });

  it("answers 404 when the table is deleted between the read and the Renumber", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1", 4);
    await seatAt(app, "g_ada", one.id, 0);
    const state = beforeRenumber(db, `DELETE FROM seating_tables WHERE id = '${one.id}'`);
    const res = await req(app, "PATCH", tablePath(one.id), EDITOR, { capacity: 6 });
    expect(state.injected).toBe(true);
    expect([res.status, await errorOf(res)]).toEqual([404, "table_not_found"]);
  });
});

const layoutPath = (planId: string) => `${planPath(planId)}/layout`;
const featuresPath = (planId: string) => `${planPath(planId)}/features`;
const featurePath = (featureId: string) => `${base}/seating/features/${featureId}`;

function insertFeature(
  db: TestDb,
  id: string,
  extra: Partial<typeof seatingFeatures.$inferInsert> = {},
) {
  const now = new Date();
  db.insert(seatingFeatures)
    .values({
      id,
      weddingId: W,
      planId: PLAN[REC]!,
      kind: "bar",
      name: "Bar",
      xCm: 300,
      yCm: 300,
      rotation: 0,
      widthCm: 350,
      lengthCm: 100,
      createdAt: now,
      updatedAt: now,
      ...extra,
    })
    .run();
}

const featureRow = (db: TestDb, id: string) =>
  db.select().from(seatingFeatures).where(eq(seatingFeatures.id, id)).get();
const planRow = (db: TestDb, id: string) =>
  db.select().from(seatingPlans).where(eq(seatingPlans.id, id)).get();

function layoutState(db: TestDb) {
  return {
    plans: db.select().from(seatingPlans).all(),
    tables: db.select().from(seatingTables).all(),
    features: db.select().from(seatingFeatures).all(),
  };
}

const unplaced = { xCm: null, yCm: null, rotation: 0 };
const ROOM_WAS = { ratio: "3:2", widthCm: null, lengthCm: null };

const bulkPath = (planId: string) => `${planPath(planId)}/tables/bulk`;
const bulkDeletePath = (planId: string, ids: readonly string[], flag = "&ifEmpty=1") =>
  `${planPath(planId)}/tables?ids=${ids.join(",")}${flag}`;
const today = () => new Date().toISOString().slice(0, 10);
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
  const now = new Date();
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

describe("seating — arranging the room", () => {
  it("moves the room, two tables and a feature together in one write", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    insertFeature(db, "sft_bar");
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
      tables: [
        { id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced },
        { id: two.id, xCm: 800, yCm: 500, rotation: 90, was: unplaced },
      ],
      features: [
        {
          id: "sft_bar",
          xCm: 600,
          yCm: 700,
          rotation: 15,
          widthCm: 400,
          lengthCm: 120,
          was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ ok: true });
    expect(planRow(db, PLAN[REC]!)).toMatchObject({
      roomRatio: "3:2",
      roomWidthCm: 1200,
      roomLengthCm: 800,
    });
    expect(tableRow(db, one.id)).toMatchObject({ xCm: 400, yCm: 300, rotation: 0 });
    expect(tableRow(db, two.id)).toMatchObject({ xCm: 800, yCm: 500, rotation: 90 });
    expect(featureRow(db, "sft_bar")).toMatchObject({
      xCm: 600,
      yCm: 700,
      rotation: 15,
      widthCm: 400,
      lengthCm: 120,
    });
    expect(await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "room" })).toBeGreaterThan(
      0,
    );
  });

  it("refuses the whole write when one row has moved since, and writes nothing", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    db.update(seatingTables).set({ xCm: 100, yCm: 100 }).where(eq(seatingTables.id, two.id)).run();
    const before = layoutState(db);
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      room: { ratio: "16:9", widthCm: null, lengthCm: null, was: ROOM_WAS },
      tables: [
        { id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced },
        { id: two.id, xCm: 800, yCm: 500, rotation: 0, was: unplaced },
      ],
      features: [],
    });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seating_changed");
    expect(layoutState(db)).toEqual(before);
  });

  it("refuses a mixed row, half at its old place and half at its new one", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    db.update(seatingTables).set({ xCm: 400, yCm: 100 }).where(eq(seatingTables.id, one.id)).run();
    const before = layoutState(db);
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [
        {
          id: one.id,
          xCm: 400,
          yCm: 300,
          rotation: 0,
          was: { xCm: 100, yCm: 100, rotation: 0 },
        },
      ],
      features: [],
    });
    expect(res.status).toBe(409);
    expect(layoutState(db)).toEqual(before);
  });

  it("answers 404 for a table or feature that is not in the plan, or a plan of another wedding", async () => {
    const { app, db } = setup();
    const mine = await createTable(app, REC, "Table 1");
    const elsewhere = await createTable(app, CER, "Ceremony table");
    insertFeature(db, "sft_other_plan", { planId: PLAN[CER]! });
    const before = layoutState(db);
    const move = (id: string) => ({ id, xCm: 400, yCm: 300, rotation: 0, was: unplaced });
    const featureMove = {
      id: "sft_missing",
      xCm: 400,
      yCm: 300,
      rotation: 0,
      widthCm: 350,
      lengthCm: 100,
      was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
    };
    for (const [path, body, error] of [
      [
        layoutPath(PLAN[REC]!),
        { tables: [move(mine.id), move(elsewhere.id)], features: [] },
        "table_not_found",
      ],
      [layoutPath(PLAN[REC]!), { tables: [], features: [featureMove] }, "feature_not_found"],
      [
        layoutPath(PLAN[REC]!),
        { tables: [], features: [{ ...featureMove, id: "sft_other_plan" }] },
        "feature_not_found",
      ],
      [layoutPath(PLAN[OTHER_EVENT]!), { tables: [move(mine.id)], features: [] }, "plan_not_found"],
    ] as const) {
      const res = await req(app, "PATCH", path, EDITOR, body);
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
      expect(await errorOf(res)).toBe(error);
    }
    expect(layoutState(db)).toEqual(before);
  });

  it("answers a repeat of a write that already landed with 200, and writes nothing new", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const body = {
      tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 30, was: unplaced }],
      features: [],
    };
    expect((await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body)).status).toBe(200);
    db.update(seatingTables)
      .set({ updatedAt: new Date(0) })
      .where(eq(seatingTables.id, one.id))
      .run();
    const before = layoutState(db);
    const moves = await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "move" });
    expect((await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body)).status).toBe(200);
    expect(layoutState(db)).toEqual(before);
    expect(await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "move" })).toBe(moves);
  });

  it("answers a repeat of a room and feature write with 200, and neither writes nor counts it", async () => {
    const { app, db } = setup();
    insertFeature(db, "sft_bar");
    const body = {
      room: { ratio: "4:3", widthCm: 1200, lengthCm: 900, was: ROOM_WAS },
      tables: [],
      features: [
        {
          id: "sft_bar",
          xCm: 600,
          yCm: 700,
          rotation: 15,
          widthCm: 400,
          lengthCm: 120,
          was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
        },
      ],
    };
    expect((await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body)).status).toBe(200);
    db.update(seatingPlans)
      .set({ updatedAt: new Date(0) })
      .where(eq(seatingPlans.id, PLAN[REC]!))
      .run();
    db.update(seatingFeatures)
      .set({ updatedAt: new Date(0) })
      .where(eq(seatingFeatures.id, "sft_bar"))
      .run();
    const before = layoutState(db);
    const counted = async () => ({
      move: await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "move" }),
      room: await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "room" }),
    });
    const was = await counted();
    expect((await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body)).status).toBe(200);
    expect(layoutState(db)).toEqual(before);
    expect(planRow(db, PLAN[REC]!)?.updatedAt).toEqual(new Date(0));
    expect(featureRow(db, "sft_bar")?.updatedAt).toEqual(new Date(0));
    expect(await counted()).toEqual(was);
  });

  it("refuses a room another tab has changed while its tables and features are current", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    db.update(seatingPlans).set({ roomRatio: "16:9" }).where(eq(seatingPlans.id, PLAN[REC]!)).run();
    const before = layoutState(db);
    const stale = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
      tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
      features: [],
    });
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe("seating_changed");
    expect(layoutState(db)).toEqual(before);
    db.update(seatingPlans)
      .set({ roomRatio: "3:2", roomWidthCm: 1200, roomLengthCm: 800 })
      .where(eq(seatingPlans.id, PLAN[REC]!))
      .run();
    const retry = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
      tables: [],
      features: [],
    });
    expect(retry.status).toBe(200);
  });

  it("leaves a named row that does not move alone", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    insertFeature(db, "sft_bar");
    const atRest = { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 };
    const moves = await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "move" });
    db.update(seatingTables)
      .set({ xCm: 100, yCm: 100, updatedAt: new Date(0) })
      .where(eq(seatingTables.id, two.id))
      .run();
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [
        { id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced },
        {
          id: two.id,
          xCm: 100,
          yCm: 100,
          rotation: 0,
          was: { xCm: 100, yCm: 100, rotation: 0 },
        },
      ],
      features: [{ id: "sft_bar", ...atRest, was: atRest }],
    });
    expect(res.status).toBe(200);
    expect(tableRow(db, two.id)?.updatedAt).toEqual(new Date(0));
    expect(await counterValue(CIRE_METRICS.seatingLayoutWrite, { action: "move" })).toBe(moves + 1);
  });

  it("pins an unplaced table and unpins a placed one", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    const two = await createTable(app, REC, "Table 2");
    db.update(seatingTables).set({ xCm: 100, yCm: 100 }).where(eq(seatingTables.id, two.id)).run();
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [
        { id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced },
        { id: two.id, ...unplaced, was: { xCm: 100, yCm: 100, rotation: 0 } },
      ],
      features: [],
    });
    expect(res.status).toBe(200);
    expect(tableRow(db, one.id)).toMatchObject({ xCm: 400, yCm: 300 });
    expect(tableRow(db, two.id)).toMatchObject({ xCm: null, yCm: null });
  });

  it("refuses a malformed layout and writes nothing", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    insertFeature(db, "sft_bar");
    const before = layoutState(db);
    const t = (extra: object) => ({
      tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced, ...extra }],
      features: [],
    });
    const f = (extra: object) => ({
      tables: [],
      features: [
        {
          id: "sft_bar",
          xCm: 400,
          yCm: 300,
          rotation: 0,
          widthCm: 350,
          lengthCm: 100,
          was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
          ...extra,
        },
      ],
    });
    const room = (r: object) => ({ room: { ...r, was: ROOM_WAS }, tables: [], features: [] });
    for (const body of [
      t({ xCm: 12_001 }),
      t({ xCm: -1 }),
      t({ rotation: 360 }),
      t({ rotation: null }),
      t({ xCm: 1.5 }),
      t({ yCm: null }),
      t({ was: { xCm: 1, yCm: null, rotation: 0 } }),
      f({ xCm: null }),
      f({ widthCm: 49 }),
      f({ lengthCm: 12_001 }),
      room({ ratio: "5:4", widthCm: null, lengthCm: null }),
      room({ ratio: "3:2", widthCm: 399, lengthCm: 800 }),
      room({ ratio: "3:2", widthCm: 1200, lengthCm: null }),
      room({ ratio: "3:2", widthCm: null, lengthCm: 900 }),
      room({ ratio: "3:2", widthCm: 12_001, lengthCm: 800 }),
      {
        room: {
          ratio: "3:2",
          widthCm: 900,
          lengthCm: 900,
          was: { ratio: "3:2", widthCm: 900, lengthCm: null },
        },
        tables: [],
        features: [],
      },
      {
        room: {
          ratio: "3:2",
          widthCm: 900,
          lengthCm: 900,
          was: { ratio: "3:2", widthCm: null, lengthCm: 900 },
        },
        tables: [],
        features: [],
      },
      { tables: [], features: [] },
      {},
      {
        tables: [
          { id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced },
          { id: one.id, xCm: 500, yCm: 300, rotation: 0, was: unplaced },
        ],
        features: [],
      },
      {
        tables: Array.from({ length: MAX_TABLES_PER_PLAN + 1 }, (_, i) => ({
          id: `stb_${i}`,
          xCm: 400,
          yCm: 300,
          rotation: 0,
          was: unplaced,
        })),
        features: [],
      },
      {
        tables: [],
        features: Array.from({ length: MAX_FEATURES_PER_PLAN + 1 }, (_, i) => ({
          id: `sft_${i}`,
          xCm: 400,
          yCm: 300,
          rotation: 0,
          widthCm: 350,
          lengthCm: 100,
          was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
        })),
      },
    ]) {
      const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect(layoutState(db)).toEqual(before);
  });
});

describe("seating — room features", () => {
  const bar = {
    kind: "bar",
    name: "Bar",
    xCm: 300,
    yCm: 300,
    rotation: 0,
    widthCm: 350,
    lengthCm: 100,
  };

  it("adds features up to the plan's limit and refuses the next", async () => {
    const { app, db } = setup();
    for (let i = 1; i < MAX_FEATURES_PER_PLAN; i++) insertFeature(db, `sft_${i}`);
    const last = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, bar);
    expect(last.status).toBe(200);
    const made = ((await last.json()) as { feature: FeatureDto }).feature;
    expect(made).toMatchObject(bar);
    expect(made.id).toStartWith("sft_");
    expect(featureRow(db, made.id)?.weddingId).toBe(W);
    const refused = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, bar);
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toBe("feature_limit");
    expect(rowsIn(db, seatingFeatures)).toBe(MAX_FEATURES_PER_PLAN);
  });

  it("counts features a plan copy brought with it", async () => {
    const { app, db } = setup();
    for (let i = 0; i < MAX_FEATURES_PER_PLAN; i++) insertFeature(db, `sft_${i}`);
    const copy = await createPlan(app, REC, "Copy", PLAN[REC]);
    const res = await req(app, "POST", featuresPath(copy.id), EDITOR, bar);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("feature_limit");
  });

  it("refuses a malformed feature and writes nothing", async () => {
    const { app, db } = setup();
    for (const body of [
      { ...bar, kind: "pool" },
      { ...bar, widthCm: 49 },
      { ...bar, name: "" },
      { ...bar, name: "x".repeat(81) },
      { ...bar, xCm: 12_001 },
      { ...bar, yCm: null },
      { ...bar, rotation: 360 },
    ]) {
      const res = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const notOurs = await req(app, "POST", featuresPath(PLAN[OTHER_EVENT]!), EDITOR, bar);
    expect(notOurs.status).toBe(404);
    expect(await errorOf(notOurs)).toBe("plan_not_found");
    expect(rowsIn(db, seatingFeatures)).toBe(0);
  });

  it("renames and removes a feature of this wedding, and no other", async () => {
    const { app, db } = setup();
    insertFeature(db, "sft_bar");
    insertFeature(db, "sft_theirs", { weddingId: "wed_other", planId: PLAN[OTHER_EVENT]! });
    const renamed = await req(app, "PATCH", featurePath("sft_bar"), EDITOR, { name: " Main bar " });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { feature: FeatureDto }).feature.name).toBe("Main bar");
    for (const [method, body] of [
      ["PATCH", { name: "Mine now" }],
      ["DELETE", undefined],
    ] as const) {
      const res = await req(app, method, featurePath("sft_theirs"), EDITOR, body);
      expect(res.status).toBe(404);
      expect(await errorOf(res)).toBe("feature_not_found");
    }
    expect(featureRow(db, "sft_theirs")?.name).toBe("Bar");
    expect((await req(app, "DELETE", featurePath("sft_bar"), EDITOR)).status).toBe(200);
    expect(featureRow(db, "sft_bar")).toBeUndefined();
    expect((await req(app, "DELETE", featurePath("sft_bar"), EDITOR)).status).toBe(404);
  });
});

describe("seating — tables with a shape and a place", () => {
  it("creates a long table with its chairs split, and round and top tables with none", async () => {
    const { app, db } = setup();
    const made = async (body: object) => {
      const res = await req(app, "POST", tablesPath(REC), EDITOR, body);
      expect(res.status).toBe(200);
      return ((await res.json()) as { table: TableDto }).table;
    };
    const long = await made({
      name: "Long",
      capacity: 9,
      kind: "long",
      xCm: 400,
      yCm: 300,
      rotation: 90,
    });
    expect(long).toMatchObject({ kind: "long", seatsA: 5, xCm: 400, yCm: 300, rotation: 90 });
    expect(tableRow(db, long.id)?.seatsA).toBe(5);
    const top = await made({ name: "Top", capacity: 8, kind: "top" });
    expect(top).toMatchObject({ kind: "top", seatsA: null, xCm: null, yCm: null, rotation: 0 });
    expect(tableRow(db, top.id)?.seatsA).toBeNull();
    const plain = await made({ name: "Plain", capacity: 8 });
    expect(plain).toMatchObject({ kind: "round", xCm: null, yCm: null, seatsA: null });
    const atEvent = await req(app, "POST", `${base}/seating/events/${REC}/tables`, EDITOR, {
      name: "Event long",
      capacity: 4,
      kind: "long",
    });
    expect(((await atEvent.json()) as { table: TableDto }).table).toMatchObject({
      kind: "long",
      seatsA: 2,
    });
    for (const body of [
      { name: "T", capacity: 8, kind: "oval" },
      { name: "T", capacity: 8, xCm: 400 },
      { name: "T", capacity: 8, xCm: 400, yCm: 12_001 },
      { name: "T", capacity: 8, rotation: 360 },
    ]) {
      expect((await req(app, "POST", tablesPath(REC), EDITOR, body)).status).toBe(400);
    }
  });

  it("deletes a table only while it is empty when asked to, and refuses a loose flag", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    expect(
      (await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id })).status,
    ).toBe(200);
    const refused = await req(app, "DELETE", `${tablePath(table.id)}?ifEmpty=1`, EDITOR);
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toBe("table_not_empty");
    expect(tableRow(db, table.id)).toBeDefined();
    expect(seatsOf(db, REC)).toEqual([{ tableId: table.id, guestId: "g_ada" }]);
    for (const flag of ["true", "", "0", "yes"]) {
      const res = await req(app, "DELETE", `${tablePath(table.id)}?ifEmpty=${flag}`, EDITOR);
      expect({ flag, status: res.status }).toEqual({ flag, status: 400 });
    }
    expect(tableRow(db, table.id)).toBeDefined();
    const empty = await createTable(app, REC, "Table 2");
    expect((await req(app, "DELETE", `${tablePath(empty.id)}?ifEmpty=1`, EDITOR)).status).toBe(200);
    expect(tableRow(db, empty.id)).toBeUndefined();
    expect((await req(app, "DELETE", `${tablePath(empty.id)}?ifEmpty=1`, EDITOR)).status).toBe(404);
    expect((await req(app, "DELETE", tablePath(table.id), EDITOR)).status).toBe(200);
    expect(seatsOf(db, REC)).toEqual([]);
  });

  it("answers 404 to an ifEmpty delete of another wedding's table, seated or not, and keeps it", async () => {
    const { app, db } = setup();
    const theirs = await seatTheirGuest(app);
    const emptyRes = await req(
      app,
      "POST",
      `${theirBase}/seating/plans/${PLAN[OTHER_EVENT]}/tables`,
      STRANGER,
      { name: "Their empty table", capacity: 8 },
    );
    const empty = ((await emptyRes.json()) as { table: TableDto }).table;
    for (const id of [theirs.id, empty.id]) {
      const res = await req(app, "DELETE", `${tablePath(id)}?ifEmpty=1`, EDITOR);
      expect({ id, status: res.status }).toEqual({ id, status: 404 });
      expect(await errorOf(res)).toBe("table_not_found");
      expect(tableRow(db, id)).toBeDefined();
    }
    expect(seatsOf(db, OTHER_EVENT)).toEqual([{ tableId: theirs.id, guestId: "g_xeno" }]);
  });
});

describe("seating — arranging is counted, and a malformed arrangement refused", () => {
  const featureBody = (kind: string) => ({
    kind,
    name: kind,
    xCm: 300,
    yCm: 300,
    rotation: 0,
    widthCm: 350,
    lengthCm: 100,
  });

  it("counts a move as a move, a room change as a room change, and each feature write", async () => {
    const { app, db } = setup();
    const layout = (action: string) => counterValue(CIRE_METRICS.seatingLayoutWrite, { action });
    const feature = (action: string) => counterValue(CIRE_METRICS.seatingFeatureWrite, { action });
    const table = await createTable(app, REC, "Table 1");
    const before = { move: await layout("move"), room: await layout("room") };
    const moved = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [{ id: table.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
      features: [],
    });
    expect(moved.status).toBe(200);
    expect({ move: await layout("move"), room: await layout("room") }).toEqual({
      move: before.move + 1,
      room: before.room,
    });
    const roomed = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
      tables: [],
      features: [],
    });
    expect(roomed.status).toBe(200);
    expect({ move: await layout("move"), room: await layout("room") }).toEqual({
      move: before.move + 1,
      room: before.room + 1,
    });
    const counts = async () => ({
      create: await feature("create"),
      rename: await feature("rename"),
      remove: await feature("remove"),
    });
    const start = await counts();
    const made = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, featureBody("bar"));
    const { feature: bar } = (await made.json()) as { feature: FeatureDto };
    await req(app, "PATCH", featurePath(bar.id), EDITOR, { name: "Main bar" });
    await req(app, "DELETE", featurePath(bar.id), EDITOR);
    expect(await counts()).toEqual({
      create: start.create + 1,
      rename: start.rename + 1,
      remove: start.remove + 1,
    });
    expect(rowsIn(db, seatingFeatures)).toBe(0);
  });

  it("counts a refusal for a full plan of features and for a table someone sits at", async () => {
    const { app, db } = setup();
    const refused = (reason: string) => counterValue(CIRE_METRICS.seatingWriteRefused, { reason });
    for (let i = 0; i < MAX_FEATURES_PER_PLAN; i++) insertFeature(db, `sft_${i}`);
    const full = await refused("feature_limit");
    expect(
      (await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, featureBody("bar"))).status,
    ).toBe(409);
    expect(await refused("feature_limit")).toBe(full + 1);
    const table = await createTable(app, REC, "Table 1");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: table.id });
    const busy = await refused("table_not_empty");
    expect((await req(app, "DELETE", `${tablePath(table.id)}?ifEmpty=1`, EDITOR)).status).toBe(409);
    expect(await refused("table_not_empty")).toBe(busy + 1);
  });

  it("takes every feature kind and a round table by name", async () => {
    const { app, db } = setup();
    for (const kind of ["dance", "stage", "bar", "doors"]) {
      const res = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, featureBody(kind));
      expect({ kind, status: res.status }).toEqual({ kind, status: 200 });
    }
    expect(
      db
        .select({ kind: seatingFeatures.kind })
        .from(seatingFeatures)
        .all()
        .map((f) => f.kind)
        .toSorted(),
    ).toEqual(["bar", "dance", "doors", "stage"]);
    const round = await req(app, "POST", tablesPath(REC), EDITOR, {
      name: "Round",
      capacity: 8,
      kind: "round",
    });
    expect(round.status).toBe(200);
    expect(((await round.json()) as { table: TableDto }).table.kind).toBe("round");
  });

  it("refuses a feature moved since as stale, counted, and a rename with no name", async () => {
    const { app, db } = setup();
    insertFeature(db, "sft_bar", { xCm: 500 });
    const stale = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "seating_changed" });
    const was = await stale();
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [],
      features: [
        {
          id: "sft_bar",
          xCm: 600,
          yCm: 300,
          rotation: 0,
          widthCm: 350,
          lengthCm: 100,
          was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
        },
      ],
    });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seating_changed");
    expect(await stale()).toBe(was + 1);
    expect(featureRow(db, "sft_bar")?.xCm).toBe(500);
    const unnamed = await req(app, "PATCH", featurePath("sft_bar"), EDITOR, { name: " " });
    expect(unnamed.status).toBe(400);
    expect(featureRow(db, "sft_bar")?.name).toBe("Bar");
    const gone = await req(app, "DELETE", featurePath("sft_bar"), EDITOR);
    expect(await jsonBody(gone)).toEqual({ ok: true });
  });
});

describe("seating — who may arrange the room", () => {
  const move = {
    tables: [{ id: "stb_x", xCm: 1, yCm: 1, rotation: 0, was: unplaced }],
    features: [],
  };
  const feature = {
    kind: "bar",
    name: "Bar",
    xCm: 300,
    yCm: 300,
    rotation: 0,
    widthCm: 350,
    lengthCm: 100,
  };
  const routes = [
    ["PATCH", layoutPath(PLAN[REC]!), move],
    ["POST", featuresPath(PLAN[REC]!), feature],
    ["PATCH", featurePath("sft_bar"), { name: "Renamed" }],
    ["DELETE", featurePath("sft_bar"), undefined],
    ["POST", bulkPath(PLAN[REC]!), { tables: [{ name: "T", capacity: 8 }] }],
    ["DELETE", bulkDeletePath(PLAN[REC]!, ["stb_x"]), undefined],
  ] as const;

  it("answers 401 without a session, 403 to a viewer and 402 below Gold", async () => {
    const { app, db } = setup();
    insertFeature(db, "sft_bar");
    const before = layoutState(db);
    for (const [method, path, body] of routes) {
      expect((await req(app, method, path, undefined, body)).status).toBe(401);
      const viewer = await req(app, method, path, VIEWER, body);
      expect({ path, status: viewer.status }).toEqual({ path, status: 403 });
      expect(await errorOf(viewer)).toBe("read_only_role");
    }
    expect(layoutState(db)).toEqual(before);
    const { app: ivory } = setup("ivory");
    for (const [method, path, body] of routes) {
      const res = await req(ivory, method, path, OWNER, body);
      expect(res.status).toBe(402);
      expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "gold" });
    }
  });

  it("limits each person's layout, feature, table and seat writes, and leaves plan writes alone", async () => {
    const { app, db } = setup(
      "gold",
      createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
      createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
    );
    const one = await createTable(app, REC, "Table 1");
    expect(
      (
        await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
          tables: [{ id: one.id, xCm: 100, yCm: 100, rotation: 0, was: unplaced }],
          features: [],
        })
      ).status,
    ).toBe(200);
    const before = layoutState(db);
    for (const [method, path, body] of [
      ...routes,
      ["POST", tablesPath(REC), { name: "T", capacity: 8 }],
      ["DELETE", tablePath(one.id), undefined],
      ["PUT", seatPath(REC, "g_ada"), { tableId: one.id }],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ path, status: res.status }).toEqual({ path, status: 429 });
    }
    expect(layoutState(db)).toEqual(before);
    expect(seatsOf(db, REC)).toEqual([]);
    expect(
      (await req(app, "PATCH", planPath(PLAN[REC]!), EDITOR, { name: "Renamed" })).status,
    ).toBe(200);
  });

  it("gives each person 120 layout writes a minute by default, counted before the role gate", async () => {
    const db = buildDb();
    const app = createApp(db, { osnTestKey: auth.key });
    const probe = "usr_layout_limit_probe";
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) {
      statuses.push((await req(app, "DELETE", featurePath("sft_none"), probe)).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 120 }, () => 403), 429]);
  });
});

describe("seating — several tables at once", () => {
  it("makes tables in the order sent, after the plan's last, with their shape and place", async () => {
    const { app, db } = setup();
    await createTable(app, REC, "Table 1");
    const made = await counterValue(CIRE_METRICS.seatingTableWrite, { action: "create" });
    const res = await req(app, "POST", bulkPath(PLAN[REC]!), EDITOR, {
      tables: [
        { name: "Round", capacity: 10 },
        { name: "Long", capacity: 9, kind: "long", xCm: 400, yCm: 300, rotation: 90 },
        { name: "Top", capacity: 8, kind: "top", xCm: 0, yCm: 12_000 },
      ],
    });
    expect(res.status).toBe(200);
    const { tables } = (await res.json()) as { tables: TableDto[] };
    expect(tables.map((t) => ({ ...t, id: t.id.startsWith("stb_") }))).toEqual([
      {
        id: true,
        name: "Round",
        capacity: 10,
        sortOrder: 1,
        kind: "round",
        xCm: null,
        yCm: null,
        rotation: 0,
        seatsA: null,
      },
      {
        id: true,
        name: "Long",
        capacity: 9,
        sortOrder: 2,
        kind: "long",
        xCm: 400,
        yCm: 300,
        rotation: 90,
        seatsA: 5,
      },
      {
        id: true,
        name: "Top",
        capacity: 8,
        sortOrder: 3,
        kind: "top",
        xCm: 0,
        yCm: 12_000,
        rotation: 0,
        seatsA: null,
      },
    ]);
    for (const table of tables) {
      expect(tableRow(db, table.id)).toMatchObject({
        planId: PLAN[REC],
        eventId: REC,
        weddingId: W,
      });
    }
    expect(tables.map((t) => tableRow(db, t.id)?.seatsA)).toEqual([null, 5, null]);
    expect(await counterValue(CIRE_METRICS.seatingTableWrite, { action: "create" })).toBe(made + 3);
  });

  it("refuses a list that does not all fit in the plan, and makes none of it", async () => {
    const { app, db } = setup();
    fillTables(db, MAX_TABLES_PER_PLAN - 2);
    const refused = () => counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "table_limit" });
    const was = await refused();
    const res = await req(app, "POST", bulkPath(PLAN[REC]!), EDITOR, {
      tables: [1, 2, 3].map((i) => ({ name: `New ${i}`, capacity: 8 })),
    });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("table_limit");
    expect(rowsIn(db, seatingTables)).toBe(MAX_TABLES_PER_PLAN - 2);
    expect(await refused()).toBe(was + 1);
    const fits = await req(app, "POST", bulkPath(PLAN[REC]!), EDITOR, {
      tables: [1, 2].map((i) => ({ name: `New ${i}`, capacity: 8 })),
    });
    expect(fits.status).toBe(200);
    expect(rowsIn(db, seatingTables)).toBe(MAX_TABLES_PER_PLAN);
  });

  it("refuses an empty, overlong or malformed list, and another wedding's plan", async () => {
    const { app, db } = setup();
    const one = { name: "T", capacity: 8 };
    for (const body of [
      { tables: [] },
      {},
      { tables: Array.from({ length: MAX_TABLES_PER_BULK + 1 }, () => one) },
      { tables: [one, { name: "T", capacity: 0 }] },
      { tables: [one, { name: "T", capacity: 8, xCm: 400 }] },
      { tables: [one, { name: "T", capacity: 8, kind: "oval" }] },
    ]) {
      const res = await req(app, "POST", bulkPath(PLAN[REC]!), EDITOR, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const theirs = await req(app, "POST", bulkPath(PLAN[OTHER_EVENT]!), EDITOR, { tables: [one] });
    expect(theirs.status).toBe(404);
    expect(await errorOf(theirs)).toBe("plan_not_found");
    expect(rowsIn(db, seatingTables)).toBe(0);
  });

  it("deletes the empty tables named, keeps a seated one, and says which", async () => {
    const { app, db } = setup();
    const empty = await createTable(app, REC, "Empty");
    const seated = await createTable(app, REC, "Seated");
    const other = await createTable(app, CER, "Ceremony table");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: seated.id });
    const busy = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "table_not_empty" });
    const was = await busy();
    const res = await req(
      app,
      "DELETE",
      bulkDeletePath(PLAN[REC]!, [seated.id, "stb_gone", empty.id, other.id]),
      EDITOR,
    );
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ removed: [empty.id], kept: [seated.id] });
    expect(tableRow(db, empty.id)).toBeUndefined();
    expect(tableRow(db, seated.id)).toBeDefined();
    expect(tableRow(db, other.id)).toBeDefined();
    expect(seatsOf(db, REC)).toEqual([{ tableId: seated.id, guestId: "g_ada" }]);
    expect(await busy()).toBe(was + 1);
    const another = await createTable(app, REC, "Another");
    const removedCount = await counterValue(CIRE_METRICS.seatingTableWrite, { action: "remove" });
    const all = await req(app, "DELETE", bulkDeletePath(PLAN[REC]!, [another.id]), EDITOR);
    expect(await jsonBody(all)).toEqual({ removed: [another.id], kept: [] });
    expect(await busy()).toBe(was + 1);
    expect(await counterValue(CIRE_METRICS.seatingTableWrite, { action: "remove" })).toBe(
      removedCount + 1,
    );
  });

  it("refuses a delete without ifEmpty=1 or with a bad list, and at another wedding's plan", async () => {
    const { app, db } = setup();
    const table = await createTable(app, REC, "Table 1");
    for (const path of [
      bulkDeletePath(PLAN[REC]!, [table.id], ""),
      bulkDeletePath(PLAN[REC]!, [table.id], "&ifEmpty=true"),
      bulkDeletePath(PLAN[REC]!, [table.id], "&ifEmpty="),
      bulkDeletePath(PLAN[REC]!, []),
      bulkDeletePath(PLAN[REC]!, [table.id, table.id]),
      bulkDeletePath(PLAN[REC]!, [table.id, ""]),
      bulkDeletePath(PLAN[REC]!, ["stb_a;b"]),
      bulkDeletePath(
        PLAN[REC]!,
        Array.from({ length: MAX_TABLES_PER_BULK + 1 }, (_, i) => `stb_${i}`),
      ),
    ]) {
      const res = await req(app, "DELETE", path, EDITOR);
      expect({ path, status: res.status }).toEqual({ path, status: 400 });
    }
    const theirs = await req(app, "DELETE", bulkDeletePath(PLAN[OTHER_EVENT]!, [table.id]), EDITOR);
    expect(theirs.status).toBe(404);
    expect(await errorOf(theirs)).toBe("plan_not_found");
    expect(tableRow(db, table.id)).toBeDefined();
  });
});

describe("seating — the daily layout budget", () => {
  const featureBody = {
    kind: "bar",
    name: "Bar",
    xCm: 300,
    yCm: 300,
    rotation: 0,
    widthCm: 350,
    lengthCm: 100,
  };
  const featureMove = {
    id: "sft_bar",
    xCm: 600,
    yCm: 300,
    rotation: 0,
    widthCm: 350,
    lengthCm: 100,
    was: { xCm: 300, yCm: 300, rotation: 0, widthCm: 350, lengthCm: 100 },
  };

  it("refuses a layout save past the day's ceiling, writing and charging nothing, and takes one that fits exactly", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    insertFeature(db, "sft_bar");
    const body = {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
      tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
      features: [featureMove],
    };
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 3);
    const before = layoutState(db);
    const refused = () =>
      counterValue(CIRE_METRICS.seatingWriteRefused, { reason: "layout_budget" });
    const was = await refused();
    const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("layout_budget");
    expect(layoutState(db)).toEqual(before);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY - 3);
    expect(await refused()).toBe(was + 1);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 4);
    expect((await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, body)).status).toBe(200);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
    expect(tableRow(db, one.id)).toMatchObject({ xCm: 400, yCm: 300 });
  });

  it("charges each arranging write what D1 bills for it", async () => {
    const { app, db } = setup();
    const charged = async (run: () => Promise<Response>, status = 200) => {
      const before = spentToday(db);
      const res = await run();
      expect(res.status).toBe(status);
      return spentToday(db) - before;
    };
    const one = await createTable(app, REC, "Table 1");
    expect(spentToday(db)).toBe(5);
    expect(
      await charged(() =>
        req(app, "POST", `${base}/seating/events/${REC}/tables`, EDITOR, {
          name: "E",
          capacity: 8,
        }),
      ),
    ).toBe(5);
    const made = await req(app, "POST", featuresPath(PLAN[REC]!), EDITOR, featureBody);
    const { feature } = (await made.json()) as { feature: FeatureDto };
    expect(
      await charged(() => req(app, "PATCH", featurePath(feature.id), EDITOR, { name: "Main bar" })),
    ).toBe(2);
    expect(await charged(() => req(app, "DELETE", featurePath(feature.id), EDITOR))).toBe(5);
    insertFeature(db, "sft_bar");
    expect(
      await charged(() =>
        req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
          room: { ratio: "3:2", widthCm: 1200, lengthCm: 800, was: ROOM_WAS },
          tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
          features: [featureMove],
        }),
      ),
    ).toBe(4);
    expect(await charged(() => req(app, "DELETE", `${tablePath(one.id)}?ifEmpty=1`, EDITOR))).toBe(
      5,
    );
    const seatedTable = await createTable(app, REC, "Seated");
    await req(app, "PUT", seatPath(REC, "g_ada"), EDITOR, { tableId: seatedTable.id });
    await req(app, "PUT", seatPath(REC, "g_bo"), EDITOR, { tableId: seatedTable.id });
    expect(await charged(() => req(app, "DELETE", tablePath(seatedTable.id), EDITOR))).toBe(13);
    const bulk = await req(app, "POST", bulkPath(PLAN[REC]!), EDITOR, {
      tables: [1, 2, 3].map((i) => ({ name: `B${i}`, capacity: 8 })),
    });
    const { tables } = (await bulk.json()) as { tables: TableDto[] };
    expect(spentToday(db)).toBeGreaterThan(0);
    expect(
      await charged(() =>
        req(
          app,
          "DELETE",
          bulkDeletePath(PLAN[REC]!, [...tables.map((t) => t.id), "stb_x"]),
          EDITOR,
        ),
      ),
    ).toBe(17);
  });

  it("charges a refused write its cost, and a budget refusal nothing", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    db.update(seatingTables).set({ xCm: 100, yCm: 100 }).where(eq(seatingTables.id, one.id)).run();
    const start = spentToday(db);
    const stale = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
      tables: [{ id: one.id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
      features: [],
    });
    expect(await errorOf(stale)).toBe("seating_changed");
    expect(spentToday(db)).toBe(start + 2);
    const missing = await req(app, "PATCH", featurePath("sft_none"), EDITOR, { name: "X" });
    expect(missing.status).toBe(404);
    expect(spentToday(db)).toBe(start + 4);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY);
    const over = await req(app, "PATCH", featurePath("sft_none"), EDITOR, { name: "X" });
    expect(await errorOf(over)).toBe("layout_budget");
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
  });

  it("refuses every arranging route past the ceiling and writes nothing", async () => {
    const { app, db } = setup();
    const empty = await createTable(app, REC, "Empty");
    insertFeature(db, "sft_bar");
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY);
    const before = layoutState(db);
    for (const [method, path, body] of [
      ["PATCH", layoutPath(PLAN[REC]!), { tables: [], features: [featureMove] }],
      ["POST", featuresPath(PLAN[REC]!), featureBody],
      ["PATCH", featurePath("sft_bar"), { name: "Renamed" }],
      ["DELETE", featurePath("sft_bar"), undefined],
      ["POST", tablesPath(REC), { name: "T", capacity: 8 }],
      ["POST", `${base}/seating/events/${REC}/tables`, { name: "T", capacity: 8 }],
      ["POST", `${base}/seating/events/${PARTY}/tables`, { name: "T", capacity: 8 }],
      ["DELETE", tablePath(empty.id), undefined],
      ["DELETE", `${tablePath(empty.id)}?ifEmpty=1`, undefined],
      ["POST", bulkPath(PLAN[REC]!), { tables: [{ name: "T", capacity: 8 }] }],
      ["DELETE", bulkDeletePath(PLAN[REC]!, [empty.id]), undefined],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ path, status: res.status }).toEqual({ path, status: 409 });
      expect(await errorOf(res)).toBe("layout_budget");
    }
    expect(layoutState(db)).toEqual(before);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
  });

  it("answers the budget before a stale row or an unknown table once the day is spent", async () => {
    const { app, db } = setup();
    const one = await createTable(app, REC, "Table 1");
    db.update(seatingTables).set({ xCm: 100, yCm: 100 }).where(eq(seatingTables.id, one.id)).run();
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY);
    for (const id of [one.id, "stb_unknown"]) {
      const res = await req(app, "PATCH", layoutPath(PLAN[REC]!), EDITOR, {
        tables: [{ id, xCm: 400, yCm: 300, rotation: 0, was: unplaced }],
        features: [],
      });
      expect({ id, error: await errorOf(res) }).toEqual({ id, error: "layout_budget" });
    }
  });

  it("makes the first table at an event with no plan, and makes no plan when the budget refuses", async () => {
    const { app, db } = setup();
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 4);
    const refused = await req(app, "POST", `${base}/seating/events/${PARTY}/tables`, EDITOR, {
      name: "First",
      capacity: 8,
    });
    expect(await errorOf(refused)).toBe("layout_budget");
    expect(plansIn(db, PARTY)).toEqual([]);
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY - 5);
    const made = await req(app, "POST", `${base}/seating/events/${PARTY}/tables`, EDITOR, {
      name: "First",
      capacity: 8,
    });
    expect(made.status).toBe(200);
    expect(plansIn(db, PARTY)).toHaveLength(1);
    expect(spentToday(db)).toBe(MAX_LAYOUT_ROWS_PER_DAY);
  });

  it("drops an earlier day's count, and counts each wedding apart", async () => {
    const { app, db } = setup();
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY, W, "2000-01-01");
    setSpent(db, MAX_LAYOUT_ROWS_PER_DAY, "wed_other");
    await createTable(app, REC, "Table 1");
    expect(spentToday(db)).toBe(5);
    expect(
      db
        .select({ day: seatingLayoutBudget.day })
        .from(seatingLayoutBudget)
        .all()
        .map((row) => row.day),
    ).toEqual([today(), today()]);
  });
});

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
  const now = new Date();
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
    .values({ tableId, planId: PLAN[REC]!, eventId: REC, guestId, seat, createdAt: new Date() })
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
