import { afterAll, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { CHECKLIST_TEMPLATES } from "../../src/lib/checklist-templates";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, setTier } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const STARTER = `${BASE}/tasks/templates/starter`;
const TODAY = "2026-10-01";

const MARCH_2027 = {
  "12m": null,
  "9m": null,
  "6m": null,
  "3m": "2026-12-01",
  "1m": "2027-01-30",
  "2w": "2027-02-15",
  week_of: "2027-02-22",
  day_of: "2027-03-01",
};

const NO_DATES = {
  "12m": null,
  "9m": null,
  "6m": null,
  "3m": null,
  "1m": null,
  "2w": null,
  week_of: null,
  day_of: null,
};

interface Task {
  id: string;
  title: string;
  dueAt: string | null;
  dueSource: "manual" | "template";
  status: "open" | "done";
  timeframeBucket: string;
  templateItem: string | null;
}

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const clockAt = (iso: string) => setSystemTime(Temporal.Instant.from(iso).epochMilliseconds);

beforeEach(() => {
  clockAt(`${TODAY}T00:00:00Z`);
});
afterAll(() => {
  setSystemTime();
});

function build() {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
  db.delete(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).run();
  const signals: unknown[] = [];
  const realtimeHub: HubNamespace = {
    getByName: () => ({
      publish: async (signal) => {
        signals.push(signal.kind);
        return 1;
      },
      fetch: async () => new Response(null, { status: 426 }),
    }),
  };
  const app = createApp(db, {
    osnTestKey: auth.key,
    r2: createR2Stub(),
    realtimeHub,
    taskWriteLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  });

  const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(OWNER)}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(res.status, `${method} ${path}`).toBe(200);
    return (await res.json()) as T;
  };

  const addStarter = () =>
    ok("POST", STARTER, { items: CHECKLIST_TEMPLATES.starter.map((item) => item.key) });
  const setMonth = (weddingMonth: string | null) => ok("PUT", `${BASE}/settings`, { weddingMonth });
  const list = async () => (await ok<{ tasks: Task[] }>("GET", `${BASE}/tasks`)).tasks;
  const taskOf = async (key: string): Promise<Task> => {
    const task = (await list()).find((t) => t.templateItem === key);
    if (!task) throw new Error(`no task seeded from ${key}`);
    return task;
  };
  const patch = async (key: string, body: unknown): Promise<Task> => {
    const { id } = await taskOf(key);
    return (await ok<{ task: Task }>("PATCH", `${BASE}/tasks/${id}`, body)).task;
  };

  const setFirstEvent = async (day: string, name = "Ceremony"): Promise<void> => {
    const [held] = db.select({ id: events.id }).from(events).all();
    const { revision } = await ok<{ revision: string }>("GET", `${BASE}/changes/head`);
    const { changeId } = await ok<{ changeId: string }>("POST", `${BASE}/changes/preview`, {
      removeManual: true,
      baseRevision: revision,
      scope: "events",
      desiredState: {
        events: [
          {
            id: held?.id,
            name,
            startAt: `${day}T15:00:00+10:00`,
            endAt: "",
            timezone: "Australia/Brisbane",
            location: null,
            address: null,
            dressCodeDescription: null,
            dressCodePalette: [],
            pinterestUrl: null,
            mapsUrl: null,
            sortOrder: 0,
          },
        ],
        families: [],
      },
    });
    await ok("POST", `${BASE}/changes/apply`, { changeId });
    const stored = db.select({ name: events.name, startAt: events.startAt }).from(events).all();
    expect(stored).toEqual([{ name, startAt: `${day}T15:00:00+10:00` }]);
  };

  return { signals, addStarter, setMonth, list, taskOf, patch, setFirstEvent };
}

function dueByBucket(rows: readonly Task[]): Record<string, string | null> {
  const due: Record<string, string | null> = {};
  for (const { timeframeBucket: bucket, dueAt, title } of rows) {
    if (bucket in due) expect(dueAt, title).toBe(due[bucket] ?? null);
    else due[bucket] = dueAt;
  }
  return due;
}

const expectFollowing = (rows: readonly Task[]) =>
  expect(rows.filter((t) => t.dueSource !== "template")).toEqual([]);

describe("a starter task whose new date has already passed is left with no date", () => {
  it("when the first month chosen is five months away", async () => {
    const { addStarter, setMonth, list } = build();
    await addStarter();
    expect(dueByBucket(await list())).toEqual(NO_DATES);

    await setMonth("2027-03");
    const rows = await list();
    expect(dueByBucket(rows)).toEqual(MARCH_2027);
    expectFollowing(rows);
  });

  it("when the date comes from a first event", async () => {
    const { addStarter, setFirstEvent, list } = build();
    await addStarter();
    await setFirstEvent("2027-03-01");
    const rows = await list();
    expect(dueByBucket(rows)).toEqual(MARCH_2027);
    expectFollowing(rows);
  });

  it("when the month moves nearer", async () => {
    const { addStarter, setMonth, list } = build();
    await setMonth("2028-06");
    await addStarter();
    expect(Object.values(dueByBucket(await list()))).not.toContain(null);
    await setMonth("2027-03");
    const rows = await list();
    expect(dueByBucket(rows)).toEqual(MARCH_2027);
    expectFollowing(rows);
  });

  it("when an event moves nearer", async () => {
    const { addStarter, setFirstEvent, list } = build();
    await setFirstEvent("2028-06-10");
    await addStarter();
    expect(Object.values(dueByBucket(await list()))).not.toContain(null);
    await setFirstEvent("2027-03-01");
    const rows = await list();
    expect(dueByBucket(rows)).toEqual(MARCH_2027);
    expectFollowing(rows);
  });

  it.each([["nearer", "2027-06"]])(
    "when it was overdue already and the wedding moves %s",
    async (_way, month) => {
      const { addStarter, setMonth, taskOf } = build();
      await setMonth("2027-08");
      await addStarter();
      expect((await taskOf("agree-budget")).dueAt).toBe("2026-08-01");
      await setMonth(month);
      expect(await taskOf("agree-budget")).toMatchObject({ dueAt: null, dueSource: "template" });
    },
  );
});

describe("an overdue starter task whose date moves later stays overdue on the new date", () => {
  it("when the wedding moves later but not far enough", async () => {
    const { addStarter, setMonth, taskOf } = build();
    await setMonth("2027-08");
    await addStarter();
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-08-01");
    await setMonth("2027-09");
    expect(await taskOf("agree-budget")).toMatchObject({
      dueAt: "2026-09-01",
      dueSource: "template",
    });
  });

  it("when an event moves later by one day", async () => {
    const { addStarter, setFirstEvent, taskOf } = build();
    await setFirstEvent("2027-08-01");
    await addStarter();
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-08-01");
    await setFirstEvent("2027-08-02");
    expect(await taskOf("agree-budget")).toMatchObject({
      dueAt: "2026-08-02",
      dueSource: "template",
    });
  });

  it("until the wedding moves back, which leaves it with no date", async () => {
    const { addStarter, setMonth, taskOf } = build();
    await setMonth("2027-08");
    await addStarter();
    await setMonth("2027-09");
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-09-01");
    await setMonth("2027-08");
    expect(await taskOf("agree-budget")).toMatchObject({ dueAt: null, dueSource: "template" });
  });

  it("when it was done before the move and is reopened after it", async () => {
    const { addStarter, setMonth, patch, taskOf } = build();
    await setMonth("2027-08");
    await addStarter();
    await patch("agree-budget", { status: "done" });
    await setMonth("2027-09");
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-08-01");
    expect(await patch("agree-budget", { status: "open" })).toMatchObject({
      dueAt: "2026-09-01",
      dueSource: "template",
      status: "open",
    });
  });
});

describe("a wedding left with no month or event to count from clears its dates", () => {
  it("an overdue one too, and a month chosen later does not bring a passed date back", async () => {
    const { addStarter, setMonth, taskOf } = build();
    await setMonth("2027-08");
    await addStarter();
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-08-01");
    await setMonth(null);
    expect(await taskOf("agree-budget")).toMatchObject({ dueAt: null, dueSource: "template" });
    await setMonth("2027-09");
    expect(await taskOf("agree-budget")).toMatchObject({ dueAt: null, dueSource: "template" });
  });
});

describe("a starter task that is really overdue keeps its date", () => {
  it("when the settings are saved with the month unchanged", async () => {
    const { signals, addStarter, setMonth, list, taskOf } = build();
    await setMonth("2027-12");
    await addStarter();
    clockAt("2026-12-10T00:00:00Z");
    const before = await list();
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-12-01");
    signals.length = 0;
    await setMonth("2027-12");
    expect(await list()).toEqual(before);
    expect(signals).toEqual([]);
  });

  it("when a schedule change leaves the first event on its day", async () => {
    const { addStarter, setFirstEvent, list, taskOf } = build();
    await setFirstEvent("2027-12-01");
    await addStarter();
    clockAt("2026-12-10T00:00:00Z");
    const before = await list();
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-12-01");
    await setFirstEvent("2027-12-01", "Garden Ceremony");
    expect(await list()).toEqual(before);
  });
});

describe("a starter task left with no date because its date had passed", () => {
  it("stays without one when the month is saved unchanged, and nothing is announced", async () => {
    const { signals, addStarter, setMonth, list } = build();
    await addStarter();
    await setMonth("2027-03");
    signals.length = 0;
    await setMonth("2027-03");
    expect(dueByBucket(await list())).toEqual(MARCH_2027);
    expect(signals).toEqual([]);
  });

  it("gets its date when the wedding moves far enough away", async () => {
    const { addStarter, setMonth, list } = build();
    await addStarter();
    await setMonth("2027-03");
    await setMonth("2027-08");
    expect(dueByBucket(await list())).toMatchObject({ "12m": null, "9m": "2026-11-04" });
    await setMonth("2027-12");
    expect(dueByBucket(await list())).toMatchObject({ "12m": "2026-12-01", "9m": "2027-03-06" });
  });
});

describe("a date the couple set by hand", () => {
  it("does not change when the wedding moves nearer, passed or not", async () => {
    const { addStarter, setMonth, patch, taskOf } = build();
    await setMonth("2028-06");
    await addStarter();
    await patch("agree-budget", { dueAt: "2026-09-15" });
    await patch("send-invitations", { dueAt: "2026-11-20" });
    await setMonth("2027-03");
    expect(await taskOf("agree-budget")).toMatchObject({
      dueAt: "2026-09-15",
      dueSource: "manual",
    });
    expect(await taskOf("send-invitations")).toMatchObject({
      dueAt: "2026-11-20",
      dueSource: "manual",
    });
  });

  it("does not change when the wedding moves later", async () => {
    const { addStarter, setMonth, patch, taskOf } = build();
    await setMonth("2027-08");
    await addStarter();
    await patch("agree-budget", { dueAt: "2026-07-15" });
    await setMonth("2027-09");
    expect(await taskOf("agree-budget")).toMatchObject({
      dueAt: "2026-07-15",
      dueSource: "manual",
    });
  });
});

describe("the day a date counts as passed", () => {
  it.each([
    [
      "is still the couple's while it is 1 October everywhere",
      "2026-10-01T09:59:59Z",
      "2026-10-01",
    ],
    ["has passed once it is 2 October anywhere", "2026-10-01T10:00:00Z", null],
  ])("1 October %s", async (_when, now, due) => {
    clockAt(now);
    const { addStarter, setFirstEvent, taskOf } = build();
    await addStarter();
    await setFirstEvent("2027-10-01");
    expect((await taskOf("agree-budget")).dueAt).toBe(due);
    await setFirstEvent("2027-10-02");
    expect((await taskOf("agree-budget")).dueAt).toBe("2026-10-02");
  });
});

describe("reopening a done starter task", () => {
  it("leaves it with no date when the date it would get has passed", async () => {
    const { addStarter, setMonth, patch, taskOf } = build();
    await setMonth("2028-06");
    await addStarter();
    await patch("agree-budget", { status: "done" });
    await setMonth("2027-03");
    expect((await taskOf("agree-budget")).dueAt).toBe("2027-06-02");
    expect(await patch("agree-budget", { status: "open" })).toMatchObject({
      dueAt: null,
      dueSource: "template",
      status: "open",
    });
  });

  it("gives it the date still ahead", async () => {
    const { addStarter, setMonth, patch } = build();
    await setMonth("2028-06");
    await addStarter();
    await patch("send-invitations", { status: "done" });
    await setMonth("2027-03");
    expect((await patch("send-invitations", { status: "open" })).dueAt).toBe("2026-12-01");
  });

  it("keeps the date it was overdue on when the wedding has not moved", async () => {
    const { addStarter, setMonth, patch } = build();
    await setMonth("2027-12");
    await addStarter();
    clockAt("2026-12-10T00:00:00Z");
    await patch("agree-budget", { status: "done" });
    expect((await patch("agree-budget", { status: "open" })).dueAt).toBe("2026-12-01");
  });
});
