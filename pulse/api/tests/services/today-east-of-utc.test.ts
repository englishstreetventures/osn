import { eventRsvps } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { listMyCalendarEvents, listTodayEvents } from "../../src/services/events";
import { createTestLayer, seedEvent } from "../helpers/db";
import { moment } from "../helpers/time";

const MIDNIGHT = "2030-06-15T10:00:00.000Z";

beforeAll(() => {
  vi.stubEnv("TZ", "Pacific/Kiritimati");
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(moment("2030-06-15T20:00:00Z").epochMilliseconds);
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const seeded = Effect.gen(function* () {
  const { db } = yield* Db;
  for (const startTime of [
    "2030-06-15T09:59:00.000Z",
    MIDNIGHT,
    "2030-06-16T09:59:00.000Z",
    "2030-06-16T10:01:00.000Z",
  ]) {
    const event = yield* seedEvent({ title: startTime, startTime });
    yield* Effect.promise(() =>
      db.insert(eventRsvps).values({
        id: `rsvp_${event.id}`,
        eventId: event.id,
        profileId: "usr_guest",
        status: "going",
        createdAt: moment(),
      }),
    );
  }
});

it("runs fourteen hours ahead of UTC", () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("Pacific/Kiritimati");
});

it("today and the calendar start at the server's midnight, not at UTC's", async () => {
  const [today, calendar] = await Effect.runPromise(
    Effect.gen(function* () {
      yield* seeded;
      return [yield* listTodayEvents(null), yield* listMyCalendarEvents("usr_guest")] as const;
    }).pipe(Effect.provide(createTestLayer())),
  );
  expect(today.map((e) => e.title)).toEqual([MIDNIGHT, "2030-06-16T09:59:00.000Z"]);
  expect(calendar.map((e) => e.event.title)).toEqual([
    MIDNIGHT,
    "2030-06-16T09:59:00.000Z",
    "2030-06-16T10:01:00.000Z",
  ]);
});
