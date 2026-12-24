import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, tasks, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { asc, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, recordStatements } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const OTHER = "wed_other";
const CHANGES = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;

const STAY_PUT = { t_manual: "2026-09-09", t_done: "2026-06-20", t_theirs: "2026-01-01" };

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  setSystemTime(Temporal.Instant.from("2025-06-01T00:00:00Z").epochMilliseconds);
  auth = await makeOsnTestAuth();
  bearer = await auth.sign(OWNER);
});
afterAll(() => {
  setSystemTime();
});

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  db.update(weddings)
    .set({ weddingMonth: "2027-06" })
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .run();
  insertWedding(db, {
    id: OTHER,
    slug: "other-wedding",
    displayName: "Other",
    weddingMonth: "2027-06",
    owners: ["usr_bob"],
  });
  const now = Temporal.Now.instant();
  const starter = (
    id: string,
    dueAt: string,
    over: Partial<typeof tasks.$inferInsert> = {},
  ): typeof tasks.$inferInsert => ({
    id,
    weddingId: BOOTSTRAP_WEDDING_ID,
    title: id,
    timeframeBucket: "day_of",
    templateId: "starter",
    templateItem: id,
    dueSource: "template",
    dueOffsetDays: 0,
    dueAt,
    createdAt: now,
    ...over,
  });
  db.insert(tasks)
    .values([
      starter("t_open", "2027-06-01"),
      starter("t_manual", STAY_PUT.t_manual, { dueSource: "manual" }),
      starter("t_done", STAY_PUT.t_done, { status: "done", completedAt: now }),
      starter("t_theirs", STAY_PUT.t_theirs, { weddingId: OTHER }),
    ])
    .run();
  const app = createApp(db, { r2: createR2Stub(), osnTestKey: auth.key });
  return { db, app };
}

type App = ReturnType<typeof build>["app"];

async function send(app: App, method: "GET" | "POST", path: string, body?: object) {
  const res = await appRequest(app, `${CHANGES}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return res.json();
}

const eventNames = (db: TestDb) =>
  db
    .select({ name: events.name })
    .from(events)
    .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
    .orderBy(asc(events.sortOrder))
    .all()
    .map((e) => e.name);

async function saveEvents(
  { app, db }: ReturnType<typeof build>,
  startTimes: Readonly<Record<string, string>>,
): Promise<string> {
  const ids = new Map(
    db
      .select({ id: events.id, name: events.name })
      .from(events)
      .all()
      .map((e) => [e.name, e.id]),
  );
  const { revision } = (await send(app, "GET", "/head")) as { revision: string };
  const { changeId, clears } = (await send(app, "POST", "/preview", {
    removeManual: true,
    baseRevision: revision,
    scope: "events",
    desiredState: {
      events: Object.entries(startTimes).map(([name, startAt], sortOrder) => ({
        id: ids.get(name),
        name,
        startAt,
        endAt: "",
        timezone: "Australia/Sydney",
        location: null,
        address: null,
        dressCodeDescription: null,
        dressCodePalette: [],
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder,
      })),
      families: [],
    },
  })) as { changeId: string; clears?: { events: number; households: number } | null };
  await send(app, "POST", "/apply", { changeId, confirmClears: clears ?? undefined });
  expect(eventNames(db)).toEqual(Object.keys(startTimes));
  return changeId;
}

const dueDates = (db: TestDb) =>
  Object.fromEntries(
    db
      .select({ id: tasks.id, dueAt: tasks.dueAt })
      .from(tasks)
      .all()
      .map((t) => [t.id, t.dueAt]),
  );

describe("a schedule change re-dates the starter tasks", () => {
  it("follows the first event as events are added, moved and removed, and changes no other task", async () => {
    const wedding = build();
    const { db } = wedding;

    await saveEvents(wedding, { Ceremony: "2027-06-19T15:00:00+10:00" });
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-19" });

    await saveEvents(wedding, {
      Ceremony: "2027-06-19T15:00:00+10:00",
      Sangeet: "2027-06-18T06:00:00+10:00",
    });
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-18" });

    await saveEvents(wedding, {
      Ceremony: "2027-06-19T15:00:00+10:00",
      Sangeet: "2027-06-21T06:00:00+10:00",
    });
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-19" });

    await saveEvents(wedding, {});
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-01" });
  });

  it("moves nothing for an event before the wedding's month", async () => {
    const wedding = build();
    await saveEvents(wedding, { "Engagement party": "2026-09-12T18:00:00+10:00" });
    expect(dueDates(wedding.db)).toEqual({ ...STAY_PUT, t_open: "2027-06-01" });
  });

  it("puts the date back when the change that added the only event is reverted", async () => {
    const wedding = build();
    const { app, db } = wedding;
    const changeId = await saveEvents(wedding, { Ceremony: "2027-06-19T15:00:00+10:00" });
    expect(eventNames(db)).toEqual(["Ceremony"]);
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-19" });

    await send(app, "POST", "/revert", { changeId });
    expect(eventNames(db)).toEqual([]);
    expect(dueDates(db)).toEqual({ ...STAY_PUT, t_open: "2027-06-01" });
  });

  it("writes no task for a change to the guests alone", async () => {
    const wedding = build();
    const { app, db } = wedding;
    await saveEvents(wedding, { Ceremony: "2027-06-19T15:00:00+10:00" });
    const { changeId } = (await send(app, "POST", "/preview", {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Ceremony",
        "1,Testfamily,Ada,Testfamily,yes",
      ].join("\n"),
    })) as { changeId: string };

    const recorded = recordStatements(db);
    await send(app, "POST", "/apply", { changeId });
    const writes = recorded.map((r) => r.sql);
    expect(writes.filter((q) => q.startsWith('insert into "guests"'))).toHaveLength(1);
    expect(writes.filter((q) => q.startsWith('update "tasks"'))).toEqual([]);
  });
});
