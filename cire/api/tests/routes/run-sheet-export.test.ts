import { beforeAll, describe, expect, it } from "bun:test";

import { events, runOfShowItems, taskAssignees, tasks, weddingHosts, weddings } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { OsnProfileDisplayResolver } from "../../src/services/osn-bridge";
import { parseCsv } from "../../src/services/spreadsheet";
import { appRequest, failStatements, jsonBody, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const WED = "wed_rsx";
const BASE = `/api/organiser/weddings/${WED}`;
const PATH = `${BASE}/run-sheet.csv`;
const SYDNEY = "Australia/Sydney";

const PEOPLE = ["owner", "editor", "viewer", "helper", "gus", "full", "idle"] as const;
type Person = (typeof PEOPLE)[number];
const usr = (person: Person) => `usr_rsx_${person}`;
const seatOf = (person: Person) => `whost_rsx_${person}`;
const ROLE: Record<Person, "owner" | "editor" | "viewer" | "helper"> = {
  owner: "owner",
  editor: "editor",
  viewer: "viewer",
  helper: "helper",
  gus: "helper",
  full: "helper",
  idle: "helper",
};

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build(tier: "ivory" | "gold" = "gold") {
  const db = createDb(":memory:");
  const now = Temporal.Now.instant();
  insertWedding(db, { id: WED, slug: "sam-and-alex", displayName: "Sam & Alex", tier });
  insertWedding(db, {
    id: "wed_rsx_other",
    slug: "other",
    displayName: "Other",
    owners: ["usr_rsx_stranger"],
  });
  for (const person of PEOPLE) {
    db.insert(weddingHosts)
      .values({
        id: seatOf(person),
        weddingId: WED,
        osnProfileId: usr(person),
        addedByOsnProfileId: usr("owner"),
        role: ROLE[person],
        runSheetScope: person === "full" ? "full" : "own",
        createdAt: now,
      })
      .run();
  }
  setTier(db, WED, tier);
  const event = (id: string, weddingId: string, name: string, startAt: string) => ({
    id,
    weddingId,
    slug: id,
    name,
    startAt,
    endAt: "",
    timezone: SYDNEY,
    venueName: `${name} venue`,
    address: `${name} address`,
  });
  db.insert(events)
    .values([
      event("evt_arrival", WED, "Guest arrival", "2099-06-20T14:30:00+10:00"),
      event("evt_speeches", WED, "Speeches", "2099-06-20T16:00:00+10:00"),
      event("evt_theirs", "wed_rsx_other", "Their secret", "2099-06-20T13:00:00+10:00"),
    ])
    .run();
  db.insert(runOfShowItems)
    .values([
      {
        eventId: "evt_arrival",
        weddingId: WED,
        sortOrder: 0,
        time: "14:45",
        label: "Welcome drinks",
      },
      { eventId: "evt_speeches", weddingId: WED, sortOrder: 0, time: "16:20", label: "Best man" },
    ])
    .run();
  const task = (id: string, bucket: string, run: Partial<typeof tasks.$inferInsert> = {}) => ({
    id,
    weddingId: WED,
    title: `Title ${id}`,
    notes: `Notes ${id}`,
    timeframeBucket: bucket,
    createdAt: now,
    ...run,
  });
  db.insert(tasks)
    .values([
      task("programmes", "day_of", {
        eventId: "evt_arrival",
        runOffsetMinutes: -30,
        notes: `Ask @[${seatOf("editor")}]`,
      }),
      task("cue", "week_of", { eventId: "evt_speeches", runOffsetMinutes: -10 }),
      task("cake", "6m", { runAt: "2099-06-20T17:00:00+10:00", runTimezone: SYDNEY }),
      task("candles", "day_of", { status: "done" }),
      task("thanks", "1m"),
    ])
    .run();
  const hold = (taskId: string, person: Person) =>
    db
      .insert(taskAssignees)
      .values({ taskId, hostId: seatOf(person), weddingId: WED, assignedAt: now })
      .run();
  hold("programmes", "helper");
  hold("cue", "gus");
  hold("cue", "editor");
  return db;
}

const NAMES: Partial<Record<Person, string>> = {
  helper: "Hana Helper",
  gus: "Gus Green",
  editor: "Edie Editor",
};
const names: OsnProfileDisplayResolver = async (ids) =>
  new Map(
    ids.map((id) => {
      const person = id.replace("usr_rsx_", "") as Person;
      return [id, { handle: person, displayName: NAMES[person] ?? null, avatarUrl: "https://x/p" }];
    }),
  );

function buildApp(
  db: TestDb,
  options: { resolver?: OsnProfileDisplayResolver; exportLimit?: number } = {},
) {
  return createApp(db, {
    osnTestKey: auth.key,
    runSheetReadLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    exportLimiter: createRateLimiter({
      maxRequests: options.exportLimit ?? 10_000,
      windowMs: 60_000,
    }),
    resolveOsnProfileDisplays: options.resolver ?? names,
  });
}

async function get(app: ReturnType<typeof buildApp>, who?: string, path = PATH) {
  const headers: Record<string, string> = {};
  if (who) headers.Authorization = `Bearer ${await auth.sign(who)}`;
  return appRequest(app, path, { headers });
}

async function fileFor(person: Person, db = build(), resolver?: OsnProfileDisplayResolver) {
  const res = await get(buildApp(db, { resolver }), usr(person));
  expect(res.status, person).toBe(200);
  const text = await res.text();
  const [header, snapshot, ...rows] = parseCsv(text);
  const cell = (row: string[], column: string) => row[header!.indexOf(column)]!;
  return {
    text,
    snapshot: snapshot!,
    items: rows.map((row) => cell(row, "Item")),
    column: (item: string, column: string) =>
      cell(
        rows.find((row) => cell(row, "Item") === item)!,
        column,
      ),
    said: cell(snapshot!, "Item"),
  };
}

const WHOLE_DAY = [
  "Title programmes",
  "Guest arrival",
  "Welcome drinks",
  "Title cue",
  "Speeches",
  "Best man",
  "Title cake",
  "Title candles",
];

describe("GET /run-sheet.csv: who gets what", () => {
  it("gives every reader of the whole day the whole day, in the live view's order", async () => {
    for (const person of ["owner", "editor", "viewer", "full"] as const) {
      const file = await fileFor(person);
      expect(file.items, person).toEqual(WHOLE_DAY);
      expect(file.said, person).not.toContain("not the whole day");
      expect(file.text, person).not.toContain("Their secret");
      expect(file.text, person).not.toContain("Title thanks");
    }
  });

  it("gives a helper scoped to their own tasks those and their events, and not a word of the rest", async () => {
    const file = await fileFor("helper");
    expect(file.items).toEqual(["Title programmes", "Guest arrival", "Welcome drinks"]);
    expect(file.said).toContain(
      "It holds only the tasks given to Hana Helper and their events, not the whole day.",
    );
    for (const secret of [
      "cue",
      "cake",
      "candles",
      "thanks",
      "Speeches",
      "Best man",
      "Gus",
      "Their secret",
      "whost_",
      "usr_",
    ]) {
      expect(file.text, secret).not.toContain(secret);
    }
  });

  it("follows the helper's scope as it is now, on every download", async () => {
    const db = build();
    const app = buildApp(db);
    const rowsNow = async () => {
      const res = await get(app, usr("helper"));
      return parseCsv(await res.text()).length - 2;
    };
    const scope = (runSheetScope: "own" | "full") =>
      db
        .update(weddingHosts)
        .set({ runSheetScope })
        .where(eq(weddingHosts.id, seatOf("helper")))
        .run();
    expect(await rowsNow()).toBe(3);
    scope("full");
    expect(await rowsNow()).toBe(WHOLE_DAY.length);
    scope("own");
    expect(await rowsNow()).toBe(3);
  });

  it("gives a helper who holds nothing a file with the snapshot row alone", async () => {
    const file = await fileFor("idle");
    expect(file.items).toEqual([]);
    expect(file.said).toContain("the tasks given to one co-host");
  });

  it("refuses no session, another wedding's owner, an unknown wedding and a deleted one", async () => {
    const db = build();
    const app = buildApp(db);
    expect((await get(app)).status).toBe(401);
    expect((await get(app, "usr_rsx_stranger")).status).toBe(403);
    const unknown = await get(app, usr("owner"), "/api/organiser/weddings/wed_none/run-sheet.csv");
    expect(unknown.status).toBe(404);
    db.update(weddings)
      .set({ deletedAt: Temporal.Now.instant() })
      .where(eq(weddings.id, WED))
      .run();
    expect((await get(app, usr("owner"))).status).toBe(404);
  });

  it("reads the session cookie, narrowed to that seat, and refuses a dead one", async () => {
    const db = build();
    const app = buildApp(db);
    const read = (cookie: string) => appRequest(app, PATH, { headers: { cookie } });

    const live = await read(`cire_org_session=${await seedOrganiserSession(db, usr("helper"))}`);
    expect(live.status).toBe(200);
    const text = await live.text();
    expect(text).toContain("Title programmes");
    for (const secret of ["Title cue", "Speeches"]) expect(text, secret).not.toContain(secret);

    const dead = await read("cire_org_session=not-a-live-session-token");
    expect(dead.status).toBe(401);
    const refused = await dead.text();
    for (const secret of ["Title", "Guest arrival", "Hana"]) {
      expect(refused, secret).not.toContain(secret);
    }
  });

  it("answers 402 below Gold, an owner and a helper alike, with nothing of the day in it", async () => {
    const app = buildApp(build("ivory"));
    for (const person of ["owner", "helper"] as const) {
      const res = await get(app, usr(person));
      expect(res.status, person).toBe(402);
      const text = await res.text();
      expect(text).toContain("payment_required");
      expect(text).not.toContain("Title");
    }
  });

  it("spends the shared export allowance, one per person, and leaves the live view's alone", async () => {
    const app = buildApp(build(), { exportLimit: 1 });
    expect((await get(app, usr("owner"), `${BASE}/tasks.csv`)).status).toBe(200);
    const refused = await get(app, usr("owner"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).not.toBeNull();
    expect((await get(app, usr("helper"))).status).toBe(200);
    expect((await get(app, usr("owner"), `${BASE}/run-sheet`)).status).toBe(200);
  });
});

describe("GET /run-sheet.csv: the file", () => {
  it("is a download named for the wedding that nothing on the way may keep", async () => {
    const res = await get(buildApp(build()), usr("helper"));
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="cire-run-sheet-sam-and-alex.csv"',
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("says when it was made", async () => {
    const before = Temporal.Now.instant().epochMilliseconds;
    const { snapshot } = await fileFor("owner");
    const made = Temporal.Instant.from(
      `${snapshot[0]!.replace(" ", "T")}:00+10:00`,
    ).epochMilliseconds;
    expect(snapshot[2]).toMatch(/^Australia\/Sydney \(UTC\+1[01]:00\)$/);
    const offset = snapshot[2]!.includes("+11") ? 3_600_000 : 0;
    expect(made - offset).toBeGreaterThan(before - 120_000);
    expect(made - offset).toBeLessThanOrEqual(Temporal.Now.instant().epochMilliseconds);
  });

  it("names holders and the people a note mentions, and never prints a token or a photo", async () => {
    const file = await fileFor("owner");
    expect(file.column("Title cue", "Held By")).toBe("Gus Green, Edie Editor");
    expect(file.column("Title programmes", "Notes")).toBe("Ask Edie Editor");
    expect(file.column("Title candles", "Status")).toBe("Done");
    expect(file.text).not.toContain("@[");
    expect(file.text).not.toContain("https://");
  });

  it("falls back to a handle, and to a count when the lookup fails, and still downloads", async () => {
    const handles: OsnProfileDisplayResolver = async (ids) =>
      new Map(ids.map((id) => [id, { handle: id.slice(8), displayName: null, avatarUrl: null }]));
    expect((await fileFor("owner", build(), handles)).column("Title cue", "Held By")).toBe(
      "'@gus, @editor",
    );

    let file: Awaited<ReturnType<typeof fileFor>> | undefined;
    const logs = await captureLogs(async () => {
      file = await fileFor("owner", build(), async () => {
        throw new Error("down");
      });
    });
    expect(file!.column("Title cue", "Held By")).toBe("2 co-hosts");
    expect(file!.column("Title programmes", "Notes")).toBe("Ask a co-host");
    expect(logs).toContain("run sheet names unresolved");
  });

  it("puts every typed cell through the formula guard", async () => {
    const db = build();
    db.update(tasks)
      .set({ title: "=SUM(A1)", notes: "+1" })
      .where(eq(tasks.id, "programmes"))
      .run();
    db.update(events)
      .set({ name: "@event", venueName: "-venue", address: "=address" })
      .where(eq(events.id, "evt_arrival"))
      .run();
    db.update(runOfShowItems)
      .set({ label: "+label" })
      .where(eq(runOfShowItems.eventId, "evt_arrival"))
      .run();
    const { text } = await fileFor(
      "helper",
      db,
      async (ids) =>
        new Map(ids.map((id) => [id, { handle: "h", displayName: "=name", avatarUrl: null }])),
    );
    for (const typed of ["=SUM(A1)", "+1", "@event", "-venue", "=address", "+label", "=name"]) {
      expect(text, typed).toContain(`,'${typed}`);
      expect(text, typed).not.toContain(`,${typed}`);
    }
  });
});

describe("GET /run-sheet.csv: failure and counting", () => {
  const counted = (scope: string, result: string, output: string) =>
    counterValue(CIRE_METRICS.runSheetReadCompleted, { scope, result, output });

  it("counts the read as a download, apart from the live view's", async () => {
    const app = buildApp(build());
    const file = await counted("own", "ok", "csv");
    const view = await counted("own", "ok", "view");
    expect((await get(app, usr("helper"))).status).toBe(200);
    expect((await counted("own", "ok", "csv")) - file).toBe(1);
    expect((await counted("own", "ok", "view")) - view).toBe(0);
  });

  it("answers 500 as JSON when the database fails, and logs no task, name or address", async () => {
    const db = build();
    const app = buildApp(db);
    const before = await counted("own", "error", "csv");
    const failure = failStatements(db, (text) => text.includes('from "tasks"'));
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await get(app, usr("helper"));
    });
    failure.restore();
    expect(res?.status).toBe(500);
    expect(res?.headers.get("content-disposition")).toBeNull();
    expect(await jsonBody(res!)).toEqual({ error: "Internal error" });
    expect(logs).toContain("csv export failed");
    expect(logs).toContain("run-sheet.csv");
    expect(logs).toContain(WED);
    for (const secret of ["Title", "Notes", "Guest arrival", "address", usr("helper"), "Hana"]) {
      expect(logs, secret).not.toContain(secret);
    }
    expect((await counted("own", "error", "csv")) - before).toBe(1);
  });
});
