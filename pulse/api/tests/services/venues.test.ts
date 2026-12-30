import { expect, it } from "@effect/vitest";
import { eventLineup, events, venues } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import type { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { vi } from "vitest";

import * as metrics from "../../src/metrics";
import { listAllVenues, listEventLineup, listVenueEvents } from "../../src/services/venues";
import { createCapturingTestLayer, createTestLayer, statementKinds } from "../helpers/db";
import { moment, nowMs } from "../helpers/time";

const provide = <A, E>(effect: Effect.Effect<A, E, Db>) =>
  effect.pipe(Effect.provide(createTestLayer()));

const future = (offsetDays: number) => moment(nowMs() + offsetDays * 86_400_000);

const seedVenue = Effect.gen(function* () {
  const { db } = yield* Db;
  const now = moment();
  yield* Effect.promise(() =>
    db.insert(venues).values({
      id: "the-club",
      orgHandle: "the-org",
      handle: "the-club",
      name: "The Club",
      kind: "club",
      timezone: "Europe/London",
      createdAt: now,
      updatedAt: now,
    }),
  );
});

const seedEvent = (
  id: string,
  overrides: {
    startTime: Temporal.Instant;
    venueId: string | null;
    visibility?: "public" | "private";
  },
) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const now = moment();
    yield* Effect.promise(() =>
      db.insert(events).values({
        id,
        title: id,
        startTime: overrides.startTime,
        venueId: overrides.venueId,
        visibility: overrides.visibility ?? "public",
        createdByProfileId: "usr_alice",
        createdAt: now,
        updatedAt: now,
      }),
    );
  });

const seedSlot = (
  eventId: string,
  artistName: string,
  slotStart: Temporal.Instant,
  slotEnd: Temporal.Instant,
  i: number,
) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(eventLineup).values({
        id: `lnp_${eventId}_${i}`,
        eventId,
        artistName,
        role: "support",
        slotStart,
        slotEnd,
        orderIndex: i,
        createdAt: moment(),
      }),
    );
  });

it.effect("listVenueEvents defaults to upcoming + only returns the venue's events", () =>
  provide(
    Effect.gen(function* () {
      yield* seedVenue;
      yield* seedEvent("evt_a", { startTime: future(1), venueId: "the-club" });
      yield* seedEvent("evt_b", { startTime: future(3), venueId: "the-club" });
      yield* seedEvent("evt_other", { startTime: future(2), venueId: null });

      const list = yield* listVenueEvents("the-org", "the-club");
      expect(list.map((e) => e.id).toSorted()).toEqual(["evt_a", "evt_b"]);
    }),
  ),
);

it.effect("listVenueEvents excludes private events", () =>
  provide(
    Effect.gen(function* () {
      yield* seedVenue;
      yield* seedEvent("evt_pub", { startTime: future(1), venueId: "the-club" });
      yield* seedEvent("evt_priv", {
        startTime: future(2),
        venueId: "the-club",
        visibility: "private",
      });
      const list = yield* listVenueEvents("the-org", "the-club");
      expect(list.map((e) => e.id)).toEqual(["evt_pub"]);
    }),
  ),
);

it.effect("listVenueEvents clamps limit to 200", () =>
  provide(
    Effect.gen(function* () {
      yield* seedVenue;
      for (let i = 0; i < 201; i++) {
        yield* seedEvent(`evt_${i}`, { startTime: future(i + 1), venueId: "the-club" });
      }
      const list = yield* listVenueEvents("the-org", "the-club", { limit: 9999 });
      expect(list).toHaveLength(200);
    }),
  ),
);

it.effect("listAllVenues no-bbox path is bounded even with no caller limit", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const now = moment();
      const rows = Array.from({ length: 130 }, (_, i) => ({
        id: `v${String(i).padStart(3, "0")}`,
        orgHandle: "org-a",
        handle: `venue-${i}`,
        name: `Venue ${i}`,
        createdAt: now,
        updatedAt: now,
      }));
      yield* Effect.promise(() => db.insert(venues).values(rows));
      const result = yield* listAllVenues();
      expect(result.length).toBe(100);
    }),
  ),
);

it.effect(
  "listAllVenues returns the SAME bounded page on every call (ordered, not arbitrary)",
  () =>
    provide(
      Effect.gen(function* () {
        const { db } = yield* Db;
        const now = moment();
        const rows = Array.from({ length: 130 }, (_, i) => ({
          id: `v${String(i).padStart(3, "0")}`,
          orgHandle: "org-a",
          handle: `venue-${i}`,
          name: `Venue ${i}`,
          createdAt: now,
          updatedAt: now,
        }));
        yield* Effect.promise(() => db.insert(venues).values(rows));

        const first = yield* listAllVenues();
        const second = yield* listAllVenues();
        expect(second.map((v) => v.id)).toEqual(first.map((v) => v.id));
        expect(first.map((v) => v.id)).toEqual(first.map((v) => v.id).toSorted());
      }),
    ),
);

it.effect("listAllVenues clamps a caller-supplied limit to the server ceiling", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const now = moment();
      const rows = Array.from({ length: 120 }, (_, i) => ({
        id: `v${i}`,
        orgHandle: "org-a",
        handle: `venue-${i}`,
        name: `Venue ${i}`,
        createdAt: now,
        updatedAt: now,
      }));
      yield* Effect.promise(() => db.insert(venues).values(rows));
      const result = yield* listAllVenues({ limit: 9999 });
      expect(result.length).toBe(100);
    }),
  ),
);

it.effect("listAllVenues bbox filters to rows inside the box and excludes rows outside it", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const now = moment();
      yield* Effect.promise(() =>
        db.insert(venues).values([
          {
            id: "inside",
            orgHandle: "org-a",
            handle: "inside",
            name: "Inside",
            latitude: 51.5,
            longitude: -0.1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "outside",
            orgHandle: "org-a",
            handle: "outside",
            name: "Outside",
            latitude: 40.7,
            longitude: -74.0,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      );
      const rows = yield* listAllVenues({ minLat: 51, maxLat: 52, minLng: -1, maxLng: 0 });
      expect(rows.map((r) => r.id)).toEqual(["inside"]);
    }),
  ),
);

it.effect("listAllVenues bbox query drops NULL-coordinate venues; no-bbox path keeps them", () =>
  provide(
    Effect.gen(function* () {
      yield* seedVenue;
      const withBbox = yield* listAllVenues({ minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 });
      expect(withBbox.map((r) => r.id)).toEqual([]);

      const withoutBbox = yield* listAllVenues();
      expect(withoutBbox.map((r) => r.id)).toEqual(["the-club"]);
    }),
  ),
);

it.effect("listAllVenues projects only the thin pin fields", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const now = moment();
      yield* Effect.promise(() =>
        db.insert(venues).values({
          id: "v1",
          orgHandle: "org-a",
          handle: "alpha",
          name: "Alpha",
          kind: "club",
          capacity: 300,
          latitude: 51.5,
          longitude: -0.1,
          description: "A description that must not leak into the pin projection",
          hours: '{"1":{"open":"18:00","close":"02:00"}}',
          heroImageUrl: "https://example.com/hero.jpg",
          websiteUrl: "https://example.com",
          createdAt: now,
          updatedAt: now,
        }),
      );
      const rows = yield* listAllVenues();
      expect(rows).toEqual([
        {
          id: "v1",
          orgHandle: "org-a",
          handle: "alpha",
          name: "Alpha",
          kind: "club",
          capacity: 300,
          latitude: 51.5,
          longitude: -0.1,
        },
      ]);
    }),
  ),
);

it.effect("listEventLineup orders slots by slotStart asc", () =>
  provide(
    Effect.gen(function* () {
      yield* seedVenue;
      yield* seedEvent("evt_lineup", { startTime: future(1), venueId: "the-club" });
      yield* seedSlot(
        "evt_lineup",
        "Late",
        moment("2030-06-08T01:00:00.000Z"),
        moment("2030-06-08T02:30:00.000Z"),
        2,
      );
      yield* seedSlot(
        "evt_lineup",
        "Opener",
        moment("2030-06-07T22:00:00.000Z"),
        moment("2030-06-07T23:30:00.000Z"),
        0,
      );
      yield* seedSlot(
        "evt_lineup",
        "Mid",
        moment("2030-06-07T23:30:00.000Z"),
        moment("2030-06-08T01:00:00.000Z"),
        1,
      );

      const list = yield* listEventLineup("the-org", "the-club", "evt_lineup");
      expect(list.map((s) => s.artistName)).toEqual(["Opener", "Mid", "Late"]);
    }),
  ),
);

it.effect("listEventLineup reads the gate and the slots, and nothing else", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    yield* seedVenue;
    yield* seedEvent("evt_lineup", { startTime: future(1), venueId: "the-club" });
    captured.length = 0;
    const listed = vi.spyOn(metrics, "metricVenueLineupListed");
    expect(yield* listEventLineup("the-org", "the-club", "evt_lineup")).toEqual([]);
    expect(listed.mock.calls).toEqual([[0]]);
    listed.mockRestore();
    expect(statementKinds(captured)).toEqual(["select", "select"]);
  }).pipe(Effect.provide(layer));
});

for (const [name, venue, eventId, tag, denied] of [
  ["an unknown venue", "nope", "evt_here", "VenueNotFound", []],
  ["an unknown event", "the-club", "evt_none", "EventNotFound", [["lineup", "private_anonymous"]]],
  ["a private event", "the-club", "evt_priv", "EventNotFound", [["lineup", "private_anonymous"]]],
  ["an event with no venue", "the-club", "evt_else", "EventNotFound", [["lineup", "other"]]],
] as const) {
  it.effect(`listEventLineup refuses ${name}, and lists nothing`, () =>
    provide(
      Effect.gen(function* () {
        yield* seedVenue;
        yield* seedEvent("evt_here", { startTime: future(1), venueId: "the-club" });
        yield* seedEvent("evt_priv", {
          startTime: future(1),
          venueId: "the-club",
          visibility: "private",
        });
        yield* seedEvent("evt_else", { startTime: future(1), venueId: null });
        const at = moment("2030-06-08T01:00:00.000Z");
        yield* seedSlot("evt_priv", "Secret guest", at, at, 0);
        const listed = vi.spyOn(metrics, "metricVenueLineupListed");
        const refused = vi.spyOn(metrics, "metricEventAccessDenied");
        const err = yield* Effect.flip(listEventLineup("the-org", venue, eventId));
        expect(err._tag).toBe(tag);
        expect(refused.mock.calls).toEqual(denied);
        expect(listed).not.toHaveBeenCalled();
        listed.mockRestore();
        refused.mockRestore();
      }),
    ),
  );
}
