import { events, eventSeries, type Event } from "@pulse/db/schema";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(() => Effect.succeed(new Map())),
}));

import { createEventsRoutes } from "../../src/routes/events";
import { createSeriesRoutes } from "../../src/routes/series";
import { createTestLayerWithDb, seedEvent, type SeedEventInput } from "../helpers/db";
import { iso, moment, nowMs } from "../helpers/time";
import { TEST_VERIFICATION } from "../helpers/verification";

const HOST = "usr_host";
const DAY = 86_400_000;
const FIRST_TEXT = "0000-01-01T00:00:00.000Z";
const LAST_TEXT = "9999-12-31T23:59:59.999Z";
const BEFORE_YEAR_ZERO = "0000-01-01T00:00:00+23:59";
const START = "2030-06-01T18:00:00.000Z";
const END = "2030-06-01T22:00:00.000Z";

let signer: AccessTokenSigner;
let token: string;
let db: ReturnType<typeof createTestLayerWithDb>["db"];
let send: (method: string, path: string, body?: unknown) => Promise<Response>;
let seed: (input: Partial<SeedEventInput>) => Promise<Event>;

beforeAll(async () => {
  signer = await makeAccessTokenSigner();
  token = await signer.sign(HOST);
});

beforeEach(() => {
  const made = createTestLayerWithDb();
  db = made.db;
  const proxy = { trustedProxyCount: 1 };
  const none = undefined;
  const eventRoutes = createEventsRoutes(
    made.layer,
    TEST_VERIFICATION,
    signer.publicKey,
    none,
    none,
    none,
    none,
    proxy,
  );
  const seriesRoutes = createSeriesRoutes(made.layer, TEST_VERIFICATION, signer.publicKey);
  send = async (method, path, body) =>
    (path.startsWith("/series") ? seriesRoutes : eventRoutes).handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.7",
          Authorization: `Bearer ${token}`,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  seed = (input) =>
    Effect.runPromise(
      seedEvent({ title: "E", startTime: START, createdByProfileId: HOST, ...input }).pipe(
        Effect.provide(made.layer),
      ),
    );
});

const listed = async (path = "/events/") => {
  const res = await send("GET", path);
  expect(res.status).toBe(200);
  return ((await res.json()) as { events: { title: string; startTime: string; endTime: string }[] })
    .events;
};

describe("a time an answer cannot carry is refused at the door", () => {
  it("POST /events refuses an end before the year 0 and stores nothing", async () => {
    const res = await send("POST", "/events", {
      title: "X",
      startTime: START,
      endTime: BEFORE_YEAR_ZERO,
    });
    expect(res.status).toBe(422);
    expect(await db.select().from(events)).toEqual([]);
    expect(await listed()).toEqual([]);
  });

  it.each(["startTime", "endTime"])("PATCH /events/:id refuses such a %s", async (field) => {
    const event = await seed({ endTime: END });
    const res = await send("PATCH", `/events/${event.id}`, { [field]: BEFORE_YEAR_ZERO });
    expect(res.status).toBe(422);
    expect(await listed()).toMatchObject([{ startTime: START, endTime: END }]);
  });

  it.each([
    ["dates past the year 9999", "9999-11-15T00:00:00Z", "FREQ=MONTHLY;COUNT=3", undefined],
    ["an end past the year 9999", "9999-12-31T00:00:00Z", "FREQ=WEEKLY;COUNT=1", 20_160],
  ])("POST /series refuses %s and stores nothing", async (_, dtstart, rrule, durationMinutes) => {
    const res = await send("POST", "/series", { title: "S", rrule, dtstart, durationMinutes });
    expect(res.status).toBe(422);
    expect(await db.select().from(eventSeries)).toEqual([]);
    expect(await db.select().from(events)).toEqual([]);
    expect(await listed()).toEqual([]);
  });
});

describe("an event ends after it starts", () => {
  it.each([
    ["at its start", START],
    ["before its start", "2030-06-01T17:59:59.000Z"],
    ["in the second it starts", "2030-06-01T18:00:00.900Z"],
  ])("POST /events refuses an end %s", async (_, endTime) => {
    const res = await send("POST", "/events", { title: "X", startTime: START, endTime });
    expect(res.status).toBe(422);
    expect(await db.select().from(events)).toEqual([]);
  });

  it.each([
    ["an end at the stored start", { endTime: START }],
    ["an end in the second of the stored start", { endTime: "2030-06-01T18:00:00.400Z" }],
    [
      "two times in one second",
      { startTime: "2030-06-01T18:00:00.200Z", endTime: "2030-06-01T18:00:00.900Z" },
    ],
    ["a start at the stored end", { startTime: END }],
  ])("PATCH /events/:id refuses %s", async (_, body) => {
    const event = await seed({ endTime: END });
    expect((await send("PATCH", `/events/${event.id}`, body)).status).toBe(422);
    expect(await listed()).toMatchObject([{ startTime: START, endTime: END }]);
  });

  it("PATCH /events/:id leaves the stored times unjudged when it names neither", async () => {
    const event = await seed({ endTime: START });
    expect((await send("PATCH", `/events/${event.id}`, { title: "Renamed" })).status).toBe(200);
  });
});

describe("a stored time outside the years 0 to 9999 is shown at the nearest end of them", () => {
  const store = async (title: string, startSec: number, endSec: number | null) => {
    const event = await seed({ title });
    db.$client.run("UPDATE events SET start_time = ?, end_time = ? WHERE id = ?", [
      startSec,
      endSec,
      event.id,
    ]);
    return event.id;
  };
  const YEAR_10000 = moment(LAST_TEXT).epochMilliseconds / 1_000 + 3_600;
  const BEFORE_ALL = moment(FIRST_TEXT).epochMilliseconds / 1_000 - 3_600;
  const startSec = Math.floor(moment(START).epochMilliseconds / 1_000);

  it("in the list, the calendar and one event", async () => {
    await store("late", Math.floor(YEAR_10000), Math.floor(YEAR_10000) + 60);
    const early = await store("early", BEFORE_ALL, startSec);
    const rows = await listed();
    expect(rows.map((r) => [r.title, r.startTime, r.endTime])).toEqual([
      ["early", FIRST_TEXT, START],
      ["late", LAST_TEXT, LAST_TEXT],
    ]);
    const one = await send("GET", `/events/${early}`);
    expect(await one.json()).toMatchObject({ event: { startTime: FIRST_TEXT } });
    const calendar = await send("GET", "/events/calendar");
    expect(calendar.status).toBe(200);
    expect(((await calendar.json()) as { entries: unknown[] }).entries).toHaveLength(1);
  });

  it("in today's list", async () => {
    const event = await seed({ startTime: iso(nowMs()) });
    await db
      .update(events)
      .set({ endTime: moment((BEFORE_ALL - 60) * 1_000) })
      .where(eq(events.id, event.id));
    expect(await listed("/events/today")).toMatchObject([{ endTime: FIRST_TEXT }]);
  });

  it("in discovery, whose cursor still reaches the end", async () => {
    await seed({ title: "near", startTime: iso(nowMs() + DAY) });
    await store("long", startSec, Math.floor(YEAR_10000));
    await store("late one", Math.floor(YEAR_10000), null);
    await store("late two", Math.floor(YEAR_10000), null);

    const seen: string[] = [];
    let query = "";
    for (let page = 0; page < 8; page++) {
      // eslint-disable-next-line no-await-in-loop -- each page names the next
      const res = await send("GET", `/events/discover?limit=1${query}`);
      expect(res.status).toBe(200);
      // eslint-disable-next-line no-await-in-loop -- each page names the next
      const body = (await res.json()) as {
        events: { title: string }[];
        nextCursor: { startTime: string; id: string } | null;
      };
      seen.push(...body.events.map((e) => e.title));
      if (body.nextCursor === null) break;
      query = `&cursorStartTime=${body.nextCursor.startTime}&cursorId=${body.nextCursor.id}`;
    }
    expect(seen).toEqual(["near", "long"]);
  });
});
