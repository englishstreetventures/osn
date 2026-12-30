import { Database } from "bun:sqlite";

import { expect, it } from "@effect/vitest";
import { eventComms, eventLineup, events as eventsTable, eventRsvps } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { localTimeZone, Temporal } from "@shared/temporal";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { vi } from "vitest";

import * as metrics from "../../src/metrics";
import {
  applyTransition,
  applyTransitions,
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  listTodayEvents,
  updateEvent,
} from "../../src/services/events";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithDb,
  seedCloseFriend,
  seedEvent,
  statementKinds,
} from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { iso, moment, nowMs } from "../helpers/time";

const noSchemaLayer = () =>
  Layer.succeed(Db, { db: drizzle({ client: new Database(":memory:") }) });

const FUTURE = "2030-06-01T10:00:00.000Z";
const PAST = "2020-01-01T10:00:00.000Z";
const STARTED = iso(nowMs() - 60_000);
const ENDED = iso(nowMs() - 30_000);

const ALICE = { createdByProfileId: "usr_alice", createdByName: "Alice", createdByAvatar: null };

const provide = <A, E>(effect: Effect.Effect<A, E, any>) =>
  effect.pipe(Effect.provide(createTestLayer()));

const seedRsvp = (eventId: string, profileId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(eventRsvps).values({
        id: `rsvp_${eventId}_${profileId}`,
        eventId,
        profileId,
        status: "going",
        createdAt: moment(),
      }),
    );
  });

it.effect("getEvent returns event", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "Concert", startTime: FUTURE }, ALICE);
      const fetched = yield* getEvent(created.id);
      expect(fetched.id).toBe(created.id);
      expect(fetched.title).toBe("Concert");
    }),
  ),
);

it.effect("listEvents returns all events regardless of time", () =>
  provide(
    Effect.gen(function* () {
      yield* createEvent({ title: "Future", startTime: FUTURE }, ALICE);
      yield* seedEvent({ title: "Past", startTime: PAST });
      const events = yield* listEvents({});
      expect(events.length).toBe(2);
    }),
  ),
);

it.effect("listEvents filters by status", () =>
  provide(
    Effect.gen(function* () {
      yield* createEvent({ title: "Upcoming Event", startTime: FUTURE }, ALICE);
      yield* seedEvent({ title: "Ongoing Event", startTime: STARTED, status: "ongoing" });
      const events = yield* listEvents({ status: "ongoing" });
      expect(events.length).toBe(1);
      expect(events[0]!.title).toBe("Ongoing Event");
    }),
  ),
);

it.effect("listEvents bbox query drops NULL-coordinate events; no-bbox path keeps them", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({ title: "No Coords", startTime: FUTURE });
      const boxed = yield* listEvents({ minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 });
      expect(boxed).toEqual([]);
      const unboxed = yield* listEvents({});
      expect(unboxed.length).toBe(1);
      expect(unboxed[0]!.title).toBe("No Coords");
    }),
  ),
);

it.effect("listEvents boosts events organised by close friends to the top", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({
        title: "Stranger's Show",
        startTime: "2030-06-01T10:00:00.000Z",
        createdByProfileId: "usr_stranger",
      });
      yield* seedEvent({
        title: "Friend's Party",
        startTime: "2030-06-02T10:00:00.000Z",
        createdByProfileId: "usr_friend",
      });
      yield* seedCloseFriend("usr_alice", "usr_friend");

      const events = yield* listEvents({ viewerId: "usr_alice" });
      expect(events.length).toBe(2);
      expect(events[0]!.title).toBe("Friend's Party");
      expect(events[1]!.title).toBe("Stranger's Show");
    }),
  ),
);

it.effect("listEvents preserves chronological order when no close friends are set", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({
        title: "Earlier",
        startTime: "2030-06-01T10:00:00.000Z",
        createdByProfileId: "usr_anyone",
      });
      yield* seedEvent({
        title: "Later",
        startTime: "2030-06-02T10:00:00.000Z",
        createdByProfileId: "usr_other",
      });
      const events = yield* listEvents({ viewerId: "usr_alice" });
      expect(events.map((e) => e.title)).toEqual(["Earlier", "Later"]);
    }),
  ),
);

it.effect("listEvents does not boost for anonymous viewers", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({
        title: "Stranger",
        startTime: "2030-06-01T10:00:00.000Z",
        createdByProfileId: "usr_stranger",
      });
      yield* seedEvent({
        title: "Friend",
        startTime: "2030-06-02T10:00:00.000Z",
        createdByProfileId: "usr_friend",
      });
      yield* seedCloseFriend("usr_alice", "usr_friend");
      const events = yield* listEvents({});
      expect(events.map((e) => e.title)).toEqual(["Stranger", "Friend"]);
    }),
  ),
);

it.effect("listTodayEvents returns only today's events", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({ title: "Today Event", startTime: moment() });
      yield* createEvent({ title: "Future Event", startTime: FUTURE }, ALICE);
      const events = yield* listTodayEvents(null);
      expect(events.length).toBe(1);
      expect(events[0]!.title).toBe("Today Event");
    }),
  ),
);

it.effect("listTodayEvents hides private events from anonymous callers", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({ title: "Public today", startTime: moment() });
      yield* seedEvent({
        title: "Alice's private today",
        startTime: moment(),
        visibility: "private",
        createdByProfileId: "usr_alice",
      });
      const events = yield* listTodayEvents(null);
      expect(events.map((e) => e.title)).toEqual(["Public today"]);
    }),
  ),
);

it.effect("listTodayEvents hides private events from non-owner viewers", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({ title: "Public today", startTime: moment() });
      yield* seedEvent({
        title: "Alice's private today",
        startTime: moment(),
        visibility: "private",
        createdByProfileId: "usr_alice",
      });
      const events = yield* listTodayEvents("usr_bob");
      expect(events.map((e) => e.title)).toEqual(["Public today"]);
    }),
  ),
);

it.effect("listTodayEvents shows private events to their organiser", () =>
  provide(
    Effect.gen(function* () {
      yield* seedEvent({ title: "Public today", startTime: moment() });
      yield* seedEvent({
        title: "Alice's private today",
        startTime: moment(),
        visibility: "private",
        createdByProfileId: "usr_alice",
      });
      const events = yield* listTodayEvents("usr_alice");
      expect(events.map((e) => e.title).toSorted()).toEqual([
        "Alice's private today",
        "Public today",
      ]);
    }),
  ),
);

it.effect("listTodayEvents shows private events to an RSVP'd attendee", () =>
  provide(
    Effect.gen(function* () {
      const priv = yield* seedEvent({
        title: "Alice's private today",
        startTime: moment(),
        visibility: "private",
        createdByProfileId: "usr_alice",
      });
      yield* seedRsvp(priv.id, "usr_bob");
      const events = yield* listTodayEvents("usr_bob");
      expect(events.map((e) => e.title)).toEqual(["Alice's private today"]);
    }),
  ),
);

it.effect("createEvent fails with ValidationError for missing title", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(createEvent({ startTime: FUTURE }, ALICE));
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createEvent fails with ValidationError for startTime equal to now", () =>
  provide(
    Effect.gen(function* () {
      const now = iso();
      const error = yield* Effect.flip(createEvent({ title: "Test", startTime: now }, ALICE));
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createEvent accepts endTime exactly at MAX_EVENT_DURATION_HOURS", () =>
  provide(
    Effect.gen(function* () {
      const start = moment("2030-06-01T10:00:00.000Z");
      const end = moment(start.epochMilliseconds + 48 * 60 * 60 * 1000);
      const event = yield* createEvent(
        { title: "Weekend party", startTime: iso(start), endTime: iso(end) },
        ALICE,
      );
      expect(event.endTime).toEqual(end);
    }),
  ),
);

it.effect(
  "createEvent fails with ValidationError when duration exceeds MAX_EVENT_DURATION_HOURS",
  () =>
    provide(
      Effect.gen(function* () {
        const start = moment("2030-06-01T10:00:00.000Z");
        const end = moment(start.epochMilliseconds + 48 * 60 * 60 * 1000 + 60 * 1000);
        const error = yield* Effect.flip(
          createEvent({ title: "Too long", startTime: iso(start), endTime: iso(end) }, ALICE),
        );
        expect(error._tag).toBe("ValidationError");
      }),
    ),
);

it.effect("createEvent emits duration_exceeds_max validation-failure metric", () =>
  provide(
    Effect.gen(function* () {
      const spy = vi.spyOn(metrics, "metricEventValidationFailure");
      const start = moment("2030-06-01T10:00:00.000Z");
      const end = moment(start.epochMilliseconds + 49 * 60 * 60 * 1000);
      yield* Effect.flip(
        createEvent({ title: "Too long", startTime: iso(start), endTime: iso(end) }, ALICE),
      );
      expect(spy).toHaveBeenCalledWith("create", "duration_exceeds_max");
      spy.mockRestore();
    }),
  ),
);

it.effect("updateEvent emits duration_exceeds_max validation-failure metric", () =>
  provide(
    Effect.gen(function* () {
      const start = moment("2030-06-01T10:00:00.000Z");
      const created = yield* createEvent({ title: "Dinner", startTime: iso(start) }, ALICE);
      const spy = vi.spyOn(metrics, "metricEventValidationFailure");
      const tooFar = iso(start.epochMilliseconds + 49 * 60 * 60 * 1000);
      yield* Effect.flip(updateEvent(created.id, { endTime: tooFar }, "usr_alice"));
      expect(spy).toHaveBeenCalledWith("update", "duration_exceeds_max");
      spy.mockRestore();
    }),
  ),
);

it.effect("updateEvent rejects endTime-only patch that pushes duration over cap", () =>
  provide(
    Effect.gen(function* () {
      const start = moment("2030-06-01T10:00:00.000Z");
      const created = yield* createEvent({ title: "Dinner", startTime: iso(start) }, ALICE);
      const tooFar = iso(start.epochMilliseconds + 49 * 60 * 60 * 1000);
      const error = yield* Effect.flip(updateEvent(created.id, { endTime: tooFar }, "usr_alice"));
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("updateEvent rejects startTime-only patch that pushes duration over cap", () =>
  provide(
    Effect.gen(function* () {
      const start = moment("2030-06-01T10:00:00.000Z");
      const end = moment(start.epochMilliseconds + 2 * 60 * 60 * 1000);
      const created = yield* createEvent(
        { title: "Dinner", startTime: iso(start), endTime: iso(end) },
        ALICE,
      );
      const muchEarlier = iso(start.epochMilliseconds - 49 * 60 * 60 * 1000);
      const error = yield* Effect.flip(
        updateEvent(created.id, { startTime: muchEarlier }, "usr_alice"),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect(
  "updateEvent accepts endTime moved to exactly MAX_EVENT_DURATION_HOURS past startTime",
  () =>
    provide(
      Effect.gen(function* () {
        const start = moment("2030-06-01T10:00:00.000Z");
        const created = yield* createEvent({ title: "Dinner", startTime: iso(start) }, ALICE);
        const atCap = iso(start.epochMilliseconds + 48 * 60 * 60 * 1000);
        const updated = yield* updateEvent(created.id, { endTime: atCap }, "usr_alice");
        expect(iso(updated.endTime!)).toBe(atCap);
      }),
    ),
);

it.effect("getEvent finishes events whose explicit endTime has passed", () =>
  provide(
    Effect.gen(function* () {
      const startedAgo = moment(nowMs() - 5 * 60 * 60 * 1000);
      const endedAgo = moment(nowMs() - 1 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Already over",
        startTime: startedAgo,
        endTime: endedAgo,
        status: "ongoing",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("finished");
    }),
  ),
);

it.effect("getEvent marks no-endTime events maybe_finished between 8h and 12h past startTime", () =>
  provide(
    Effect.gen(function* () {
      const ninehAgo = moment(nowMs() - 9 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Soft grace",
        startTime: ninehAgo,
        status: "ongoing",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("maybe_finished");
    }),
  ),
);

it.effect("maybe_finished is display-only — the DB row stays 'ongoing'", () =>
  provide(
    Effect.gen(function* () {
      const ninehAgo = moment(nowMs() - 9 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Not persisted",
        startTime: ninehAgo,
        status: "ongoing",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("maybe_finished");
      const { db } = yield* Db;
      const stored = yield* Effect.promise(() =>
        db
          .select({ status: eventsTable.status })
          .from(eventsTable)
          .where(eq(eventsTable.id, seeded.id)),
      );
      expect(stored[0]!.status).toBe("ongoing");
    }),
  ),
);

it.effect("getEvent auto-finishes no-endTime events after AUTO_CLOSE_NO_END_TIME_HOURS", () =>
  provide(
    Effect.gen(function* () {
      const longAgo = moment(nowMs() - 13 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Stale ongoing",
        startTime: longAgo,
        status: "ongoing",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("finished");
    }),
  ),
);

it.effect("getEvent keeps no-endTime events ongoing before MAYBE_FINISHED_AFTER_HOURS", () =>
  provide(
    Effect.gen(function* () {
      const recent = moment(nowMs() - 2 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Fresh ongoing",
        startTime: recent,
        status: "ongoing",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("ongoing");
    }),
  ),
);

it.effect("organiser can manually mark a maybe_finished event as finished", () =>
  provide(
    Effect.gen(function* () {
      const ninehAgo = moment(nowMs() - 9 * 60 * 60 * 1000);
      const seeded = yield* seedEvent({
        title: "Organiser closes early",
        startTime: ninehAgo,
        status: "maybe_finished",
      });
      const updated = yield* updateEvent(
        seeded.id,
        { status: "finished" },
        seeded.createdByProfileId,
      );
      expect(updated.status).toBe("finished");
    }),
  ),
);

it.effect("createEvent fails with ValidationError for bad startTime", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent({ title: "Test", startTime: "not-a-date" }, ALICE),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("updateEvent fails with ValidationError for empty title", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "Original", startTime: FUTURE }, ALICE);
      const error = yield* Effect.flip(updateEvent(created.id, { title: "" }, "usr_alice"));
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("deleteEvent removes the event", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "To Delete", startTime: FUTURE }, ALICE);
      yield* deleteEvent(created.id, "usr_alice");
      const error = yield* Effect.flip(getEvent(created.id));
      expect(error._tag).toBe("EventNotFound");
    }),
  ),
);

it.effect("deleteEvent fails with NotEventOwner when no requestingProfileId provided", () =>
  provide(
    Effect.gen(function* () {
      const event = yield* createEvent({ title: "Mine", startTime: FUTURE }, ALICE);
      const error = yield* Effect.flip(deleteEvent(event.id));
      expect(error._tag).toBe("NotEventOwner");
    }),
  ),
);

const seedChildren = (eventId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* seedRsvp(eventId, "usr_guest");
    yield* Effect.promise(async () => {
      await db.insert(eventComms).values({
        id: `evcm_${eventId}`,
        eventId,
        channel: "email",
        body: "Doors at eight",
        sentByProfileId: "usr_alice",
      });
      await db.insert(eventLineup).values({
        id: `lnp_${eventId}`,
        eventId,
        artistName: "DJ X",
        slotStart: moment(FUTURE),
        slotEnd: moment("2030-06-01T11:00:00.000Z"),
      });
    });
  });

const countRows = Effect.gen(function* () {
  const { db } = yield* Db;
  return yield* Effect.promise(async () => ({
    events: (await db.select().from(eventsTable)).length,
    rsvps: (await db.select().from(eventRsvps)).length,
    comms: (await db.select().from(eventComms)).length,
    lineup: (await db.select().from(eventLineup)).length,
  }));
});

it.effect("deleteEvent takes the replies, messages and lineup with the event, and no other's", () =>
  provide(
    Effect.gen(function* () {
      const gone = yield* seedEvent({ title: "Gone", startTime: FUTURE });
      const kept = yield* seedEvent({ title: "Kept", startTime: FUTURE });
      yield* seedChildren(gone.id);
      yield* seedChildren(kept.id);
      const spy = vi.spyOn(metrics, "metricEventDeleted");
      yield* deleteEvent(gone.id, "usr_alice");
      expect(spy.mock.calls).toEqual([["ok"]]);
      spy.mockRestore();
      expect(yield* countRows).toEqual({ events: 1, rsvps: 1, comms: 1, lineup: 1 });
      expect((yield* getEvent(kept.id)).title).toBe("Kept");
    }),
  ),
);

for (const [name, state] of [
  ["cancelled because its host left", { status: "cancelled", cancellationReason: "host_left" }],
  ["scheduled for its hard delete", { status: "cancelled", hardDeleteAt: 4_000_000_000 }],
] as const)
  it.effect(`deleteEvent refuses an event ${name} and deletes nothing`, () =>
    provide(
      Effect.gen(function* () {
        const event = yield* seedEvent({ title: "Owned by the leave", startTime: FUTURE });
        yield* seedChildren(event.id);
        yield* setRow(event.id, state);
        const deleted = vi.spyOn(metrics, "metricEventDeleted");
        const refused = vi.spyOn(metrics, "metricEventValidationFailure");
        const error = yield* Effect.flip(deleteEvent(event.id, "usr_alice"));
        expect(error._tag).toBe("ValidationError");
        expect(deleted).not.toHaveBeenCalled();
        expect(refused).toHaveBeenCalledWith("delete", "system_cancelled");
        deleted.mockRestore();
        refused.mockRestore();
        expect(yield* countRows).toEqual({ events: 1, rsvps: 1, comms: 1, lineup: 1 });
      }),
    ),
  );

it.effect("deleteEvent deletes an event the organiser cancelled", () =>
  provide(
    Effect.gen(function* () {
      const event = yield* createEvent({ title: "Off", startTime: FUTURE }, ALICE);
      yield* updateEvent(event.id, { status: "cancelled" }, "usr_alice");
      yield* deleteEvent(event.id, "usr_alice");
      expect((yield* countRows).events).toBe(0);
    }),
  ),
);

for (const [name, sql, left] of [
  ["the leave schedules", "UPDATE events SET status = 'cancelled', hard_delete_at = 4000000000", 1],
  ["another delete takes", "DELETE FROM events", 0],
] as const)
  it.effect(`deleteEvent counts nothing for an event ${name} after its read`, () => {
    let landed = false;
    const { layer } = createCapturingTestLayer((statement, sqlite) => {
      if (landed || !statement.startsWith("delete")) return;
      landed = true;
      sqlite.run(sql);
    });
    return Effect.gen(function* () {
      const event = yield* seedEvent({ title: "Raced", startTime: FUTURE });
      if (left === 1) yield* seedChildren(event.id);
      const deleted = vi.spyOn(metrics, "metricEventDeleted");
      const error = yield* Effect.flip(deleteEvent(event.id, "usr_alice"));
      expect(error._tag).toBe(left === 1 ? "ValidationError" : "EventNotFound");
      expect(deleted).not.toHaveBeenCalled();
      deleted.mockRestore();
      expect(yield* countRows).toEqual({ events: left, rsvps: left, comms: left, lineup: left });
    }).pipe(Effect.provide(layer));
  });

it.effect("getEvent auto-transitions upcoming → ongoing when startTime passed", () =>
  provide(
    Effect.gen(function* () {
      const seeded = yield* seedEvent({ title: "Started", startTime: STARTED });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("ongoing");
    }),
  ),
);

it.effect("getEvent does not transition cancelled events", () =>
  provide(
    Effect.gen(function* () {
      const seeded = yield* seedEvent({
        title: "Cancelled",
        startTime: STARTED,
        status: "cancelled",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("cancelled");
    }),
  ),
);

it.effect("getEvent does not transition finished events", () =>
  provide(
    Effect.gen(function* () {
      const seeded = yield* seedEvent({
        title: "Finished",
        startTime: STARTED,
        status: "finished",
      });
      const fetched = yield* getEvent(seeded.id);
      expect(fetched.status).toBe("finished");
    }),
  ),
);

it.effect("listTodayEvents returns transitioned statuses", () =>
  provide(
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(
        Temporal.PlainDateTime.from("2030-06-15T12:00").toZonedDateTime(localTimeZone())
          .epochMilliseconds,
      );
      const started = iso(nowMs() - 60_000);
      yield* seedEvent({ title: "Today Started", startTime: started });
      const results = yield* listTodayEvents(null);
      const found = results.find((e) => e.title === "Today Started");
      expect(found?.status).toBe("ongoing");
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
  ),
);

it.effect("listTodayEvents starts at one local midnight and stops at the next", () =>
  provide(
    Effect.gen(function* () {
      const local = (text: string) =>
        Temporal.PlainDateTime.from(text).toZonedDateTime(localTimeZone()).epochMilliseconds;
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(local("2030-06-15T12:00"));
      for (const text of [
        "2030-06-14T23:59",
        "2030-06-15T00:00",
        "2030-06-15T23:59",
        "2030-06-16T00:00",
      ]) {
        yield* seedEvent({ title: text, startTime: iso(local(text)) });
      }
      const results = yield* listTodayEvents(null);
      expect(results.map((e) => e.title)).toEqual(["2030-06-15T00:00", "2030-06-15T23:59"]);
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
  ),
);

it.effect("listEvents persists batched status transitions grouped by (from → to)", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const a = yield* seedEvent({ title: "A", startTime: STARTED });
      const b = yield* seedEvent({ title: "B", startTime: STARTED });
      const c = yield* seedEvent({
        title: "C",
        startTime: STARTED,
        endTime: ENDED,
        status: "ongoing",
      });
      const ninehAgo = moment(nowMs() - 9 * 60 * 60 * 1000);
      const d = yield* seedEvent({ title: "D", startTime: ninehAgo, status: "ongoing" });

      const batchSpy = vi.spyOn(metrics, "metricEventStatusTransitionBatch");
      const results = yield* listEvents({});
      const returned = new Map(results.map((e) => [e.id, e.status]));
      expect(returned.get(a.id)).toBe("ongoing");
      expect(returned.get(b.id)).toBe("ongoing");
      expect(returned.get(c.id)).toBe("finished");
      expect(returned.get(d.id)).toBe("maybe_finished");

      expect(batchSpy).toHaveBeenCalledTimes(2);
      expect(batchSpy).toHaveBeenCalledWith("upcoming", "ongoing", 2);
      expect(batchSpy).toHaveBeenCalledWith("ongoing", "finished", 1);
      batchSpy.mockRestore();

      const rows = yield* Effect.promise(() => db.select().from(eventsTable));
      const stored = new Map(rows.map((r) => [r.id, r.status]));
      expect(stored.get(a.id)).toBe("ongoing");
      expect(stored.get(b.id)).toBe("ongoing");
      expect(stored.get(c.id)).toBe("finished");
      expect(stored.get(d.id)).toBe("ongoing");
    }),
  ),
);

it.effect("applyTransitions fails with DatabaseError when a group UPDATE fails", () =>
  provide(
    Effect.gen(function* () {
      const a = yield* seedEvent({ title: "A", startTime: STARTED });
      const c = yield* seedEvent({
        title: "C",
        startTime: STARTED,
        endTime: ENDED,
        status: "ongoing",
      });

      const err = yield* Effect.flip(
        applyTransitions([a, c]).pipe(Effect.provide(noSchemaLayer())),
      );
      expect(err._tag).toBe("DatabaseError");
    }),
  ),
);

it.effect("a transition write leaves a row whose status changed since the read", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const batchCancelled = yield* seedEvent({ title: "Batch cancelled", startTime: STARTED });
      const batchLive = yield* seedEvent({ title: "Batch live", startTime: STARTED });
      const single = yield* seedEvent({ title: "Single", startTime: STARTED });

      yield* Effect.promise(() =>
        db
          .update(eventsTable)
          .set({ status: "cancelled" })
          .where(inArray(eventsTable.id, [batchCancelled.id, single.id])),
      );

      yield* applyTransitions([batchCancelled, batchLive]);
      yield* applyTransition(single);

      const rows = yield* Effect.promise(() => db.select().from(eventsTable));
      const stored = new Map(rows.map((r) => [r.id, r.status]));
      expect(stored.get(batchCancelled.id)).toBe("cancelled");
      expect(stored.get(single.id)).toBe("cancelled");
      expect(stored.get(batchLive.id)).toBe("ongoing");
    }),
  ),
);

it.effect("updateEvent refuses a time checked against another that moved in between", () => {
  let moved: string | null = null;
  const { layer } = createCapturingTestLayer((text, sqlite) => {
    if (moved === null || !text.startsWith("update")) return;
    const statement = moved;
    moved = null;
    sqlite.run(statement);
  });
  return Effect.gen(function* () {
    const { db } = yield* Db;
    const seconds = (text: string) => moment(text).epochMilliseconds / 1_000;
    const cases = [
      [{ endTime: "2030-06-01T11:00:00.000Z" }, "start_time", "2030-06-01T11:30:00.000Z"],
      [{ startTime: "2030-06-01T11:00:00.000Z" }, "end_time", "2030-06-01T10:30:00.000Z"],
    ] as const;
    for (const [edit, column, to] of cases) {
      const event = yield* seedEvent({
        title: "Dinner",
        startTime: FUTURE,
        endTime: "2030-06-01T12:00:00.000Z",
        createdByProfileId: "usr_alice",
      });
      moved = `UPDATE events SET ${column} = ${seconds(to)} WHERE id = '${event.id}'`;
      const error = yield* Effect.flip(updateEvent(event.id, edit, "usr_alice"));
      expect(error._tag).toBe("ValidationError");
      const [row] = yield* Effect.promise(() =>
        db.select().from(eventsTable).where(eq(eventsTable.id, event.id)),
      );
      expect(row!.endTime!.epochMilliseconds).toBeGreaterThan(row!.startTime.epochMilliseconds);
      const again = yield* updateEvent(event.id, { title: "Supper" }, "usr_alice");
      expect(again.title).toBe("Supper");
    }
  }).pipe(Effect.provide(layer));
});

it.effect("listTodayEvents caps the result set at 200 rows", () =>
  provide(
    Effect.gen(function* () {
      const now = moment();
      yield* Effect.forEach(
        Array.from({ length: 205 }, (_, i) => i),
        (i) => seedEvent({ title: `Bulk ${i}`, startTime: now, status: "ongoing" }),
        { concurrency: 1 },
      );
      const results = yield* listTodayEvents(null);
      expect(results.length).toBe(200);
    }),
  ),
);

it.effect("createEvent returns DB defaults in the same round-trip", () =>
  provide(
    Effect.gen(function* () {
      const before = Math.floor(nowMs() / 1000) * 1000;
      const event = yield* createEvent({ title: "Defaults", startTime: FUTURE }, ALICE);
      const after = nowMs();
      expect(event.visibility).toBe("public");
      expect(event.guestListVisibility).toBe("public");
      expect(event.joinPolicy).toBe("open");
      expect(event.allowInterested).toBe(true);
      expect(JSON.parse(event.commsChannels)).toEqual(["email"]);
      expect(event.createdAt.epochMilliseconds).toBeGreaterThanOrEqual(before);
      expect(event.createdAt.epochMilliseconds).toBeLessThanOrEqual(after);
    }),
  ),
);

it.effect("listEvents respects limit param", () =>
  provide(
    Effect.gen(function* () {
      yield* createEvent({ title: "Event 1", startTime: FUTURE }, ALICE);
      yield* createEvent({ title: "Event 2", startTime: FUTURE }, ALICE);
      yield* createEvent({ title: "Event 3", startTime: FUTURE }, ALICE);
      const events = yield* listEvents({ limit: "2" });
      expect(events.length).toBe(2);
    }),
  ),
);

it.effect("createEvent fails with ValidationError for invalid status", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent({ title: "Test", startTime: FUTURE, status: "invalid" }, ALICE),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("updateEvent fails with ValidationError for invalid status", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "Original", startTime: FUTURE }, ALICE);
      const error = yield* Effect.flip(updateEvent(created.id, { status: "invalid" }, "usr_alice"));
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("listEvents hides private events from unauthenticated callers", () =>
  provide(
    Effect.gen(function* () {
      yield* createEvent({ title: "Public", startTime: FUTURE }, ALICE);
      yield* createEvent({ title: "Private", startTime: FUTURE, visibility: "private" }, ALICE);
      const events = yield* listEvents({});
      expect(events.length).toBe(1);
      expect(events[0]!.title).toBe("Public");
    }),
  ),
);

it.effect("listEvents hides private events from non-owner viewers", () =>
  provide(
    Effect.gen(function* () {
      yield* createEvent({ title: "Public", startTime: FUTURE }, ALICE);
      yield* createEvent(
        { title: "Alice's private", startTime: FUTURE, visibility: "private" },
        ALICE,
      );
      const events = yield* listEvents({ viewerId: "usr_bob" });
      expect(events.length).toBe(1);
      expect(events[0]!.title).toBe("Public");
    }),
  ),
);

it.effect("createEvent stores JPY as minor units at 0 exponent (¥500 → 500)", () =>
  provide(
    Effect.gen(function* () {
      const event = yield* createEvent(
        { title: "Yen", startTime: FUTURE, priceAmount: 500, priceCurrency: "JPY" },
        ALICE,
      );
      expect(event.priceAmount).toBe(500);
      expect(event.priceCurrency).toBe("JPY");
    }),
  ),
);

it.effect("createEvent rejects priceAmount > 99999.99", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent(
          { title: "Too pricey", startTime: FUTURE, priceAmount: 100000, priceCurrency: "USD" },
          ALICE,
        ),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createEvent rejects priceAmount without priceCurrency", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent({ title: "Dangling price", startTime: FUTURE, priceAmount: 10 }, ALICE),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createEvent rejects priceCurrency without priceAmount", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent({ title: "Dangling currency", startTime: FUTURE, priceCurrency: "USD" }, ALICE),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createEvent rejects unsupported currency", () =>
  provide(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        createEvent(
          { title: "Bad ccy", startTime: FUTURE, priceAmount: 10, priceCurrency: "XYZ" },
          ALICE,
        ),
      );
      expect(error._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("updateEvent leaves price unchanged when fields omitted", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent(
        { title: "Paid", startTime: FUTURE, priceAmount: 10, priceCurrency: "USD" },
        ALICE,
      );
      const updated = yield* updateEvent(created.id, { title: "Still paid" }, "usr_alice");
      expect(updated.priceAmount).toBe(1000);
      expect(updated.priceCurrency).toBe("USD");
    }),
  ),
);

const readRow = (id: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.promise(() =>
      db.select().from(eventsTable).where(eq(eventsTable.id, id)),
    );
    return row;
  });

const nowSec = () => Math.floor(nowMs() / 1_000);

const setRow = (id: string, values: Partial<typeof eventsTable.$inferInsert>) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() => db.update(eventsTable).set(values).where(eq(eventsTable.id, id)));
  });

it.effect(
  "applyTransition from a stale copy does not overwrite a row cancelled underneath it",
  () =>
    provide(
      Effect.gen(function* () {
        const seeded = yield* seedEvent({ title: "Race", startTime: STARTED });
        const stale = yield* readRow(seeded.id);
        yield* setRow(seeded.id, { status: "cancelled" });
        const spy = vi.spyOn(metrics, "metricEventStatusTransition");
        const returned = yield* applyTransition(stale);
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
        expect(returned.status).toBe("cancelled");
        expect((yield* readRow(seeded.id)).status).toBe("cancelled");
      }),
    ),
);

it.effect(
  "applyTransitions from stale copies does not overwrite a row cancelled underneath it",
  () =>
    provide(
      Effect.gen(function* () {
        const raced = yield* seedEvent({ title: "Race", startTime: STARTED });
        const kept = yield* seedEvent({ title: "Kept", startTime: STARTED });
        const ended = yield* seedEvent({
          title: "Ended",
          startTime: STARTED,
          endTime: ENDED,
          status: "ongoing",
        });
        const stale = [yield* readRow(raced.id), yield* readRow(kept.id), yield* readRow(ended.id)];
        yield* setRow(raced.id, { status: "cancelled" });
        yield* setRow(ended.id, { status: "cancelled" });
        const batchSpy = vi.spyOn(metrics, "metricEventStatusTransitionBatch");
        const returned = yield* applyTransitions(stale);
        expect(batchSpy).toHaveBeenCalledTimes(1);
        expect(batchSpy).toHaveBeenCalledWith("upcoming", "ongoing", 1);
        batchSpy.mockRestore();
        expect(returned.map((e) => e.status)).toEqual(["cancelled", "ongoing", "cancelled"]);
        expect((yield* readRow(raced.id)).status).toBe("cancelled");
        expect((yield* readRow(kept.id)).status).toBe("ongoing");
        expect((yield* readRow(ended.id)).status).toBe("cancelled");
      }),
    ),
);

it.effect(
  "applyTransition from a stale copy does not overwrite a row marked finished underneath it",
  () =>
    provide(
      Effect.gen(function* () {
        const seeded = yield* seedEvent({ title: "Race", startTime: STARTED });
        const stale = yield* readRow(seeded.id);
        yield* setRow(seeded.id, { status: "finished" });
        const spy = vi.spyOn(metrics, "metricEventStatusTransition");
        const returned = yield* applyTransition(stale);
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
        expect(returned.status).toBe("finished");
        expect((yield* readRow(seeded.id)).status).toBe("finished");
      }),
    ),
);

it.effect("applyTransition from the same copy twice counts one move and writes once", () =>
  provide(
    Effect.gen(function* () {
      const seeded = yield* seedEvent({ title: "Twice", startTime: STARTED });
      const stale = yield* readRow(seeded.id);
      const one = vi.spyOn(metrics, "metricEventStatusTransition");
      const many = vi.spyOn(metrics, "metricEventStatusTransitionBatch");
      yield* applyTransition(stale);
      const early = moment("2020-01-01T00:00:00.000Z");
      yield* setRow(seeded.id, { updatedAt: early });

      expect((yield* applyTransition(stale)).status).toBe("ongoing");
      expect((yield* applyTransitions([stale]))[0]!.status).toBe("ongoing");
      expect(one).toHaveBeenCalledTimes(1);
      expect(many).not.toHaveBeenCalled();
      one.mockRestore();
      many.mockRestore();
      expect(iso((yield* readRow(seeded.id)).updatedAt)).toBe(iso(early));
    }),
  ),
);

const hour = 3_600_000;
const movedOnBeforeWrite = (set: string) => {
  let landed = false;
  return createCapturingTestLayer((statement, sqlite) => {
    if (landed || !statement.startsWith('update "events"')) return;
    landed = true;
    sqlite.run(`UPDATE events SET ${set}`);
  });
};
const inSeconds = (ms: number) => Math.floor((nowMs() + ms) / 1_000);

for (const [name, status, set, expected] of [
  ["an end moved on", "ongoing", `end_time = ${inSeconds(2 * hour)}`, "ongoing"],
  [
    "a start moved on",
    "upcoming",
    `start_time = ${inSeconds(2 * hour)}, end_time = ${inSeconds(4 * hour)}`,
    "upcoming",
  ],
] as const)
  it.effect(`a read answers and leaves ${name} just before its write`, () => {
    const read = (via: "getEvent" | "listEvents") => {
      const { layer } = movedOnBeforeWrite(set);
      return Effect.gen(function* () {
        const seeded = yield* seedEvent({
          title: "Moved",
          startTime: iso(nowMs() - hour),
          endTime: ENDED,
          status,
        });
        const spy = vi.spyOn(metrics, "metricEventStatusTransition");
        const batch = vi.spyOn(metrics, "metricEventStatusTransitionBatch");
        const answered =
          via === "getEvent"
            ? yield* getEvent(seeded.id)
            : (yield* listEvents({ viewerId: "usr_alice" }))[0]!;
        expect(spy).not.toHaveBeenCalled();
        expect(batch).not.toHaveBeenCalled();
        spy.mockRestore();
        batch.mockRestore();
        const stored = yield* readRow(seeded.id);
        expect(stored.status).toBe(expected);
        expect(answered.status).toBe(expected);
        expect(iso(answered.endTime!)).toBe(iso(stored.endTime!));
      }).pipe(Effect.provide(layer));
    };
    return Effect.andThen(read("getEvent"), read("listEvents"));
  });

it.effect("updateEvent to cancelled stamps cancelledAt and the organiser reason", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      const before = nowSec();
      yield* updateEvent(created.id, { status: "cancelled" }, "usr_alice");
      const after = nowSec();
      const row = yield* readRow(created.id);
      expect(row.status).toBe("cancelled");
      expect(row.cancelledAt).toBeGreaterThanOrEqual(before);
      expect(row.cancelledAt).toBeLessThanOrEqual(after);
      expect(row.cancellationReason).toBe("organiser");
    }),
  ),
);

it.effect("updateEvent cancelling an event already cancelled keeps the first cancel's time", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      yield* setRow(created.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        cancellationReason: "organiser",
      });
      yield* updateEvent(created.id, { status: "cancelled" }, "usr_alice");
      const row = yield* readRow(created.id);
      expect(row.cancelledAt).toBe(1_000);
      expect(row.cancellationReason).toBe("organiser");
    }),
  ),
);

it.effect("updateEvent without a status leaves a cancelled event's cancellation columns", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      yield* setRow(created.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        cancellationReason: "organiser",
      });
      const updated = yield* updateEvent(created.id, { title: "Renamed" }, "usr_alice");
      expect(updated.title).toBe("Renamed");
      const row = yield* readRow(created.id);
      expect(row.status).toBe("cancelled");
      expect(row.cancelledAt).toBe(1_000);
      expect(row.cancellationReason).toBe("organiser");
    }),
  ),
);

it.effect("createEvent with status cancelled stamps cancelledAt and the organiser reason", () =>
  provide(
    Effect.gen(function* () {
      const before = nowSec();
      const created = yield* createEvent(
        { title: "Called off", startTime: FUTURE, status: "cancelled" },
        ALICE,
      );
      const after = nowSec();
      const row = yield* readRow(created.id);
      expect(row.status).toBe("cancelled");
      expect(row.cancelledAt).toBeGreaterThanOrEqual(before);
      expect(row.cancelledAt).toBeLessThanOrEqual(after);
      expect(row.cancellationReason).toBe("organiser");
    }),
  ),
);

it.effect("updateEvent off an organiser cancel clears the cancellation columns", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      yield* setRow(created.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        cancellationReason: "organiser",
      });
      const updated = yield* updateEvent(created.id, { status: "upcoming" }, "usr_alice");
      expect(updated.status).toBe("upcoming");
      const row = yield* readRow(created.id);
      expect(row.cancelledAt).toBeNull();
      expect(row.cancellationReason).toBeNull();
    }),
  ),
);

it.effect("updateEvent refuses an event the host-left flow cancelled", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      yield* setRow(created.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        hardDeleteAt: 9_999_999_999,
        cancellationReason: "host_left",
      });
      const spy = vi.spyOn(metrics, "metricEventValidationFailure");
      const err = yield* Effect.flip(updateEvent(created.id, { status: "upcoming" }, "usr_alice"));
      expect(err._tag).toBe("ValidationError");
      expect(spy).toHaveBeenCalledWith("update", "system_cancelled");
      spy.mockRestore();
      const row = yield* readRow(created.id);
      expect(row.status).toBe("cancelled");
      expect(row.hardDeleteAt).toBe(9_999_999_999);
    }),
  ),
);

it.effect("updateEvent refuses an organiser cancel that erasure has scheduled for deletion", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      yield* setRow(created.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        hardDeleteAt: 9_999_999_999,
        cancellationReason: "organiser",
      });
      const spy = vi.spyOn(metrics, "metricEventValidationFailure");
      const err = yield* Effect.flip(updateEvent(created.id, { status: "upcoming" }, "usr_alice"));
      expect(err._tag).toBe("ValidationError");
      expect(spy).toHaveBeenCalledWith("update", "system_cancelled");
      spy.mockRestore();
      expect((yield* readRow(created.id)).status).toBe("cancelled");
    }),
  ),
);

it.effect("createEvent refuses the display-only maybe_finished status and stores nothing", () =>
  Effect.gen(function* () {
    const spy = vi.spyOn(metrics, "metricEventValidationFailure");
    const { layer, db } = createTestLayerWithDb();
    const error = yield* Effect.flip(
      createEvent(
        { title: "X", startTime: "2030-06-01T10:00:00.000Z", status: "maybe_finished" },
        ALICE,
      ).pipe(Effect.provide(layer)),
    );
    expect(error._tag).toBe("ValidationError");
    expect(spy).toHaveBeenCalledWith("create", "status_not_settable");
    expect(yield* Effect.promise(async () => db.select().from(eventsTable))).toEqual([]);
    spy.mockRestore();
  }),
);

it.effect("updateEvent refuses the display-only maybe_finished status", () =>
  provide(
    Effect.gen(function* () {
      const created = yield* createEvent({ title: "C", startTime: FUTURE }, ALICE);
      const spy = vi.spyOn(metrics, "metricEventValidationFailure");
      const err = yield* Effect.flip(
        updateEvent(created.id, { status: "maybe_finished" }, "usr_alice"),
      );
      expect(err._tag).toBe("ValidationError");
      expect(spy).toHaveBeenCalledWith("update", "status_not_settable");
      spy.mockRestore();
      expect((yield* readRow(created.id)).status).toBe("upcoming");
    }),
  ),
);

it.effect(
  "updateEvent persists finished when endTime moves into the past in the maybe-finished window",
  () =>
    provide(
      Effect.gen(function* () {
        const ninehAgo = moment(nowMs() - 9 * 60 * 60 * 1000);
        const seeded = yield* seedEvent({ title: "Open", startTime: ninehAgo, status: "ongoing" });
        const updated = yield* updateEvent(
          seeded.id,
          { endTime: iso(nowMs() - 60_000) },
          seeded.createdByProfileId,
        );
        expect(updated.status).toBe("finished");
        expect((yield* readRow(seeded.id)).status).toBe("finished");
      }),
    ),
);

it.effect(
  "updateEvent refuses an erasure-owned event from the row it read, writing nothing",
  () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const hostLeft = yield* seedEvent({ title: "Left", startTime: FUTURE });
      yield* setRow(hostLeft.id, {
        status: "cancelled",
        cancelledAt: 1_000,
        cancellationReason: "host_left",
      });
      const scheduled = yield* seedEvent({ title: "Scheduled", startTime: FUTURE });
      yield* setRow(scheduled.id, { hardDeleteAt: 9_999_999_999 });

      for (const id of [hostLeft.id, scheduled.id]) {
        captured.length = 0;
        const err = yield* Effect.flip(updateEvent(id, { title: "Changed" }, "usr_alice"));
        expect(err._tag).toBe("ValidationError");
        expect(statementKinds(captured)).toEqual(["select"]);
      }
      expect((yield* readRow(hostLeft.id)).title).toBe("Left");
      expect((yield* readRow(scheduled.id)).title).toBe("Scheduled");
    }).pipe(Effect.provide(layer));
  },
);

it.effect("updateEvent refuses an event the leave scheduled after it was read", () => {
  let target = "";
  const { layer, captured } = createCapturingTestLayer((sql, sqlite) => {
    if (target && /^update "events"/i.test(sql.trimStart())) {
      sqlite.run(
        "UPDATE events SET status = 'cancelled', cancelled_at = 1000, cancellation_reason = 'host_left', hard_delete_at = 9999999999 WHERE id = ?",
        [target],
      );
      target = "";
    }
  });
  return Effect.gen(function* () {
    const created = yield* seedEvent({ title: "Mine", startTime: FUTURE });
    target = created.id;
    captured.length = 0;
    const err = yield* Effect.flip(updateEvent(created.id, { title: "Changed" }, "usr_alice"));
    expect(err._tag).toBe("ValidationError");
    expect(statementKinds(captured)).toEqual(["select", "update", "select"]);
    const row = yield* readRow(created.id);
    expect(row.title).toBe("Mine");
    expect(row.cancellationReason).toBe("host_left");
  }).pipe(Effect.provide(layer));
});

it("listEvents asks for the viewer's close friends while the events are still being read", async () => {
  const { db } = createTestLayerWithDb();
  const h = holdQueries(db);
  const layer = Layer.succeed(Db, { db: h.db });
  const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  await run(seedEvent({ title: "First", startTime: FUTURE, createdByProfileId: "usr_zed" }));
  await run(
    seedEvent({
      title: "Friend's",
      startTime: "2030-07-01T10:00:00.000Z",
      createdByProfileId: "usr_bob",
    }),
  );
  await run(seedCloseFriend("usr_alice", "usr_bob"));

  const page = h.hold(/^select .* from "events"/);
  const friends = h.hold(/from "pulse_close_friends"/);
  const listed = run(listEvents({ viewerId: "usr_alice" }));
  await Promise.all([page.reached, friends.reached]);
  page.release();
  friends.release();
  expect((await listed).map((e) => e.title)).toEqual(["Friend's", "First"]);
});
