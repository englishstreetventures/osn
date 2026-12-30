import { Database } from "bun:sqlite";

import { it, expect } from "@effect/vitest";
import { eventRsvps, events } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { localTimeZone, Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { vi } from "vitest";

import { listMyCalendarEvents } from "../../src/services/events";
import { upsertRsvp } from "../../src/services/rsvps";
import { createTestLayer, seedEvent } from "../helpers/db";
import { iso, moment, nowMs } from "../helpers/time";

const noSchemaLayer = () =>
  Layer.succeed(Db, { db: drizzle({ client: new Database(":memory:") }) });

const VIEWER = "usr_me";
const OTHER = "usr_alice";

const now = nowMs();
const inDays = (n: number) => iso(now + n * 86_400_000);
const daysAgo = (n: number) => iso(now - n * 86_400_000);

const seedRsvpRow = (eventId: string, profileId: string, status: "invited") =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(eventRsvps).values({
        id: `rsvp_${eventId}_${profileId}`,
        eventId,
        profileId,
        status,
        createdAt: moment(),
      }),
    );
  });

it.effect("returns events the viewer is going to, ordered by start time", () =>
  Effect.gen(function* () {
    const later = yield* seedEvent({
      title: "Later",
      startTime: inDays(3),
      createdByProfileId: OTHER,
    });
    const sooner = yield* seedEvent({
      title: "Sooner",
      startTime: inDays(1),
      createdByProfileId: OTHER,
    });
    yield* upsertRsvp(later.id, VIEWER, { status: "going" });
    yield* upsertRsvp(sooner.id, VIEWER, { status: "going" });

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries.map((e) => e.event.title)).toEqual(["Sooner", "Later"]);
    expect(entries.every((e) => e.myStatus === "going")).toBe(true);
    expect(entries.every((e) => e.isHost === false)).toBe(true);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("includes maybe RSVPs with myStatus 'maybe'", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Maybe",
      startTime: inDays(2),
      createdByProfileId: OTHER,
    });
    yield* upsertRsvp(event.id, VIEWER, { status: "maybe" });

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.myStatus).toBe("maybe");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("includes hosted events without an RSVP row, flagged isHost", () =>
  Effect.gen(function* () {
    yield* seedEvent({ title: "Mine", startTime: inDays(2), createdByProfileId: VIEWER });

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.isHost).toBe(true);
    expect(entries[0]!.myStatus).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("excludes not_going and invited RSVPs when the viewer is not the host", () =>
  Effect.gen(function* () {
    const declined = yield* seedEvent({
      title: "Declined",
      startTime: inDays(2),
      createdByProfileId: OTHER,
    });
    const invited = yield* seedEvent({
      title: "Invited",
      startTime: inDays(2),
      createdByProfileId: OTHER,
    });
    yield* upsertRsvp(declined.id, VIEWER, { status: "not_going" });
    yield* seedRsvpRow(invited.id, VIEWER, "invited");

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toEqual([]);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("excludes cancelled events the viewer was going to", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Cancelled",
      startTime: inDays(2),
      createdByProfileId: OTHER,
    });
    yield* upsertRsvp(event.id, VIEWER, { status: "going" });
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.update(events).set({ status: "cancelled" }).where(eq(events.id, event.id)),
    );

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toEqual([]);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("excludes past events", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Past",
      startTime: daysAgo(2),
      createdByProfileId: OTHER,
    });
    yield* upsertRsvp(event.id, VIEWER, { status: "going" });

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toEqual([]);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("returns a single entry when the viewer hosts AND RSVP'd their own event", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "My Own Party",
      startTime: inDays(2),
      createdByProfileId: VIEWER,
    });
    yield* upsertRsvp(event.id, VIEWER, { status: "going" });

    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.isHost).toBe(true);
    expect(entries[0]!.myStatus).toBe("going");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("starts at local midnight today, for a hosted event and an answered one", () =>
  Effect.gen(function* () {
    const local = (text: string) =>
      Temporal.PlainDateTime.from(text).toZonedDateTime(localTimeZone()).epochMilliseconds;
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(local("2030-06-15T12:00"));
    for (const [text, host] of [
      ["2030-06-14T23:59", VIEWER],
      ["2030-06-14T23:59", OTHER],
      ["2030-06-15T00:00", VIEWER],
      ["2030-06-15T00:00", OTHER],
    ] as const) {
      const event = yield* seedEvent({
        title: `${text} ${host}`,
        startTime: iso(local(text)),
        createdByProfileId: host,
      });
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(eventRsvps).values({
          id: `rsvp_${event.id}`,
          eventId: event.id,
          profileId: VIEWER,
          status: "going",
          createdAt: moment(),
        }),
      );
    }
    const entries = yield* listMyCalendarEvents(VIEWER);
    expect(entries.map((e) => e.event.title).toSorted()).toEqual([
      `2030-06-15T00:00 ${OTHER}`,
      `2030-06-15T00:00 ${VIEWER}`,
    ]);
  }).pipe(
    Effect.ensuring(Effect.sync(() => vi.useRealTimers())),
    Effect.provide(createTestLayer()),
  ),
);

it.effect("keeps myStatus/isHost paired to the right event when transitions interleave", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(
      Temporal.PlainDateTime.from("2030-06-15T12:00").toZonedDateTime(localTimeZone())
        .epochMilliseconds,
    );
    const at = nowMs();
    const minutesAgo = (n: number) => iso(at - n * 60_000);
    const daysAhead = (n: number) => iso(at + n * 86_400_000);

    const upcomingGoing = yield* seedEvent({
      title: "Upcoming Going",
      startTime: daysAhead(1),
      createdByProfileId: OTHER,
    });
    const startedMaybe = yield* seedEvent({
      title: "Started Maybe",
      startTime: minutesAgo(2),
      createdByProfileId: OTHER,
    });
    const upcomingHosted = yield* seedEvent({
      title: "Upcoming Hosted",
      startTime: daysAhead(2),
      createdByProfileId: VIEWER,
    });
    const startedHosted = yield* seedEvent({
      title: "Started Hosted",
      startTime: minutesAgo(1),
      createdByProfileId: VIEWER,
    });
    yield* upsertRsvp(upcomingGoing.id, VIEWER, { status: "going" });
    yield* upsertRsvp(startedMaybe.id, VIEWER, { status: "maybe" });
    yield* upsertRsvp(upcomingHosted.id, VIEWER, { status: "going" });

    const entries = yield* listMyCalendarEvents(VIEWER);

    expect(entries.map((e) => e.event.id)).toEqual([
      startedMaybe.id,
      startedHosted.id,
      upcomingGoing.id,
      upcomingHosted.id,
    ]);

    const byId = new Map(entries.map((e) => [e.event.id, e]));
    expect(byId.get(startedMaybe.id)!.myStatus).toBe("maybe");
    expect(byId.get(startedMaybe.id)!.isHost).toBe(false);
    expect(byId.get(startedHosted.id)!.myStatus).toBeNull();
    expect(byId.get(startedHosted.id)!.isHost).toBe(true);
    expect(byId.get(upcomingGoing.id)!.myStatus).toBe("going");
    expect(byId.get(upcomingGoing.id)!.isHost).toBe(false);
    expect(byId.get(upcomingHosted.id)!.myStatus).toBe("going");
    expect(byId.get(upcomingHosted.id)!.isHost).toBe(true);

    expect(byId.get(startedMaybe.id)!.event.status).toBe("ongoing");
    expect(byId.get(startedHosted.id)!.event.status).toBe("ongoing");
    expect(byId.get(upcomingGoing.id)!.event.status).toBe("upcoming");
    expect(byId.get(upcomingHosted.id)!.event.status).toBe("upcoming");
  }).pipe(
    Effect.ensuring(Effect.sync(() => vi.useRealTimers())),
    Effect.provide(createTestLayer()),
  ),
);

it.effect("fails with DatabaseError when the underlying query errors", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(listMyCalendarEvents(VIEWER));
    expect(err._tag).toBe("DatabaseError");
  }).pipe(Effect.provide(noSchemaLayer())),
);
