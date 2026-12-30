import { events, eventSeries, venues, type Event } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { localTimeZone, Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Effect, type Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getEvent,
  listEvents,
  listMyCalendarEvents,
  listTodayEvents,
} from "../../src/services/events";
import { listInstances } from "../../src/services/series";
import { listVenueEvents } from "../../src/services/venues";
import { createCapturingTestLayer, seedEvent } from "../helpers/db";
import { iso, moment, nowMs } from "../helpers/time";

const HOUR = 3_600_000;
const HOST = "usr_host";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(
    Temporal.PlainDateTime.from("2030-06-15T12:00").toZonedDateTime(localTimeZone())
      .epochMilliseconds,
  );
});
afterEach(() => {
  vi.useRealTimers();
});

const changedBeforeWrite = (set: string) => {
  let landed = false;
  return createCapturingTestLayer((statement, sqlite) => {
    if (landed || !statement.startsWith('update "events"')) return;
    landed = true;
    sqlite.run(`UPDATE events SET ${set} WHERE title = 'Second'`);
  }).layer;
};

const seedThree = (visibility: "public" | "private") =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const at = moment();
    yield* Effect.promise(async () => {
      await db.insert(venues).values({
        id: "ven",
        orgHandle: "org",
        handle: "venue",
        name: "V",
        createdAt: at,
        updatedAt: at,
      });
      await db.insert(eventSeries).values({
        id: "srs",
        title: "S",
        rrule: "FREQ=DAILY",
        dtstart: at,
        materializedThrough: at,
        createdByProfileId: HOST,
        createdAt: at,
        updatedAt: at,
      });
    });
    for (const [title, startsAgo] of [
      ["First", 3 * HOUR],
      ["Second", 2 * HOUR],
      ["Third", HOUR],
    ] as const) {
      yield* seedEvent({
        title,
        startTime: iso(nowMs() - startsAgo),
        createdByProfileId: HOST,
        seriesId: "srs",
        visibility,
      });
    }
    yield* Effect.promise(async () => db.run(sql`UPDATE events SET venue_id = 'ven'`));
  });

const lists = [
  ["the event list", listEvents({ viewerId: null })],
  ["today's list", listTodayEvents(null)],
  ["a venue's events", listVenueEvents("org", "venue", { scope: "all" })],
  ["a series' instances", listInstances("srs", { scope: "all", viewerId: null })],
] as const;

const onLayer = <A>(
  layer: Layer.Layer<Db>,
  list: Effect.Effect<A, unknown, Db>,
  visibility: "public" | "private" = "public",
) => Effect.runPromise(Effect.andThen(seedThree(visibility), list).pipe(Effect.provide(layer)));

describe("a row changed between a list's read and its write", () => {
  const TURNED_PRIVATE = `visibility = 'private', location = 'New address', start_time = ${moment("2100-01-01T00:00:00Z").epochMilliseconds / 1_000}`;

  for (const [name, list] of lists) {
    it(`is answered by ${name} as it was read once it is private, in its place`, async () => {
      const shown: readonly Event[] = await onLayer(changedBeforeWrite(TURNED_PRIVATE), list);
      expect(shown.map((e) => [e.title, e.visibility, e.location, iso(e.startTime)])).toEqual([
        ["First", "public", null, iso(nowMs() - 3 * HOUR)],
        ["Second", "public", null, iso(nowMs() - 2 * HOUR)],
        ["Third", "public", null, iso(nowMs() - HOUR)],
      ]);
      expect(shown[0]!.status).toBe("ongoing");
      expect(shown[2]!.status).toBe("ongoing");
    });

    it(`is answered by ${name} as it is stored while it is public`, async () => {
      const shown: readonly Event[] = await onLayer(
        changedBeforeWrite("status = 'cancelled'"),
        list,
      );
      expect(shown.map((e) => [e.title, e.status])).toEqual([
        ["First", "ongoing"],
        ["Second", "cancelled"],
        ["Third", "ongoing"],
      ]);
    });
  }

  it("keeps the calendar's rows paired with their events", async () => {
    const entries = await onLayer(changedBeforeWrite(TURNED_PRIVATE), listMyCalendarEvents(HOST));
    expect(entries.map((e) => [e.event.title, e.isHost])).toEqual([
      ["First", true],
      ["Second", true],
      ["Third", true],
    ]);
  });

  it("is answered as it is stored when it was private to begin with", async () => {
    const shown = await onLayer(
      changedBeforeWrite("status = 'cancelled'"),
      listEvents({ viewerId: HOST }),
      "private",
    );
    expect(shown.map((e) => e.status)).toEqual(["ongoing", "cancelled", "ongoing"]);
  });

  it("is answered as it was read by a read of that one event", async () => {
    const event = await onLayer(
      changedBeforeWrite(TURNED_PRIVATE),
      Effect.gen(function* () {
        const { db } = yield* Db;
        const [row] = yield* Effect.promise(() =>
          db.select({ id: events.id }).from(events).where(eq(events.title, "Second")),
        );
        return yield* getEvent(row!.id);
      }),
    );
    expect([event.visibility, event.location]).toEqual(["public", null]);
  });
});
