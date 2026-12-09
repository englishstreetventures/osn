import { events, eventSeries, type EventSeries } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { purgeAccount } from "../../src/services/accountErasure";
import { collectExport } from "../../src/services/accountExport";
import { getCloseFriendsOfBatch } from "../../src/services/closeFriends";
import { discoverEvents, type DiscoveryLookups } from "../../src/services/discovery";
import { applyTransitions } from "../../src/services/events";
import { getAttendanceVisibilityBatch } from "../../src/services/pulseUsers";
import { inviteGuests } from "../../src/services/rsvps";
import { materializeInstances, parseRRule } from "../../src/services/series";
import { type Captured, createCapturingTestLayer, seedEvent } from "../helpers/db";

function findStatement(captured: Captured[], ...needles: string[]): Captured {
  const matches = captured.filter((c) =>
    needles.every((n) => c.sql.toLowerCase().includes(n.toLowerCase())),
  );
  expect(
    matches,
    `expected exactly one captured statement matching ${needles.join(" + ")}`,
  ).toHaveLength(1);
  return matches[0]!;
}

describe("series.ts materializeInstances", () => {
  it("inserts 200 instances (31 cols/row, 6200 params if bound per column) with 1 bound param", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const now = new Date();
    const dtstart = new Date(now.getTime() + 7 * 86_400_000);
    const series: EventSeries = {
      id: "srs_test",
      title: "Weekly Yoga",
      description: null,
      location: null,
      venue: null,
      latitude: null,
      longitude: null,
      category: null,
      imageUrl: null,
      durationMinutes: null,
      visibility: "public",
      guestListVisibility: "public",
      joinPolicy: "open",
      allowInterested: true,
      commsChannels: '["email"]',
      rrule: "FREQ=WEEKLY;COUNT=200",
      chatId: null,
      dtstart,
      timezone: "UTC",
      until: null,
      materializedThrough: dtstart,
      status: "active",
      createdByProfileId: "usr_alice",
      createdByName: "Alice",
      createdByAvatar: null,
      createdAt: now,
      updatedAt: now,
    };
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() => db.insert(eventSeries).values(series));
      }).pipe(Effect.provide(layer)),
    );

    const parsed = await Effect.runPromise(parseRRule("FREQ=WEEKLY;COUNT=200", dtstart));

    const instances = await Effect.runPromise(
      materializeInstances(series, parsed, "create").pipe(Effect.provide(layer)),
    );
    expect(instances).toHaveLength(200);

    const insertStmt = findStatement(captured, 'insert into "events"', "json_each");
    expect(insertStmt.params).toHaveLength(1);
  });
});

describe("accountErasure.ts purgeAccount", () => {
  it("purges an account with 150 hosted events (past the 100-parameter cap) via fixed-param deletes", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const HOST = "usr_host";

    await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: 150 }, (_, i) => i),
        (i) =>
          seedEvent({
            title: `Event ${i}`,
            startTime: new Date(Date.now() + 86_400_000).toISOString(),
            createdByProfileId: HOST,
          }),
        { discard: true },
      ).pipe(Effect.provide(layer)),
    );

    const result = await Effect.runPromise(
      purgeAccount("acc_host", [HOST], { deleteEverything: true }).pipe(Effect.provide(layer)),
    );
    expect(result).toMatchObject({ purged: 1, alreadyProcessed: false });

    const remaining = await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.promise(() => db.select().from(events));
      }).pipe(Effect.provide(layer)),
    );
    expect(remaining).toHaveLength(0);

    for (const [table, column] of [
      ['"event_rsvps"', '"event_rsvps"."event_id"'],
      ['"event_comms"', '"event_comms"."event_id"'],
      ['"event_lineup"', '"event_lineup"."event_id"'],
      ['"events"', '"events"."id"'],
    ] as const) {
      const stmt = findStatement(captured, "delete from " + table, column, "json_each");
      expect(stmt.params, `${table} delete should bind 3 params`).toHaveLength(3);
    }
  });

  it("binds the erased profile ids once per statement, however many profiles the account has", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const profileIds = Array.from({ length: 50 }, (_, i) => `usr_erase_${i}`);
    await Effect.runPromise(
      seedEvent({
        title: "Hosted",
        startTime: new Date(Date.now() + 86_400_000).toISOString(),
        createdByProfileId: profileIds[0]!,
      }).pipe(Effect.provide(layer)),
    );
    captured.length = 0;

    const result = await Effect.runPromise(
      purgeAccount("acc_many_profiles", profileIds).pipe(Effect.provide(layer)),
    );
    expect(result).toMatchObject({ purged: 50, alreadyProcessed: false });

    expect(captured.length).toBeGreaterThan(0);
    expect(captured.filter((c) => c.params.length > 9).map((c) => c.sql)).toEqual([]);
    const closeFriends = findStatement(captured, 'delete from "pulse_close_friends"');
    expect(closeFriends.params).toHaveLength(2);
  });
});

describe("accountExport.ts collectExport", () => {
  it("exports 150 profiles with 1 bound param per read", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const profileIds = Array.from({ length: 150 }, (_, i) => `usr_export_${i}`);
    await Effect.runPromise(
      seedEvent({
        title: "Hosted by the last profile",
        startTime: new Date(Date.now() + 86_400_000).toISOString(),
        createdByProfileId: profileIds[149]!,
      }).pipe(Effect.provide(layer)),
    );

    const lines = await Effect.runPromise(
      collectExport("acc_export", profileIds).pipe(Effect.provide(layer)),
    );

    expect(lines.filter((l) => l.section === "pulse.events_hosted")).toHaveLength(1);
    for (const needle of ['from "event_rsvps"', 'from "events"', 'from "pulse_close_friends"']) {
      const stmt = findStatement(captured, needle, "json_each");
      expect(stmt.params, `${needle} read should bind 1 param`).toHaveLength(1);
    }
  });
});

describe("closeFriends.ts getCloseFriendsOfBatch", () => {
  it("looks up 150 attendees (past the 100-parameter cap) with 1 bound id-list param", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const attendeeIds = Array.from({ length: 150 }, (_, i) => `usr_${i}`);

    const result = await Effect.runPromise(
      getCloseFriendsOfBatch("usr_viewer", attendeeIds).pipe(Effect.provide(layer)),
    );
    expect(result).toEqual(new Set());

    const stmt = findStatement(captured, 'from "pulse_close_friends"', "json_each");
    expect(stmt.params).toHaveLength(2);
  });
});

describe("pulseUsers.ts getAttendanceVisibilityBatch", () => {
  it("looks up 150 attendees with 1 bound param instead of 1-per-id", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const attendeeIds = Array.from({ length: 150 }, (_, i) => `usr_${i}`);

    const result = await Effect.runPromise(
      getAttendanceVisibilityBatch(attendeeIds).pipe(Effect.provide(layer)),
    );
    expect(result.size).toBe(150);

    const stmt = findStatement(captured, 'from "pulse_users"', "json_each");
    expect(stmt.params).toHaveLength(1);
  });
});

describe("rsvps.ts inviteGuests", () => {
  it("invites 150 guests (a per-column insert passes the cap at ~17 rows) with 1 bound param each on the SELECT and the INSERT", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const event = await Effect.runPromise(
      seedEvent({
        title: "Big Party",
        startTime: new Date(Date.now() + 86_400_000).toISOString(),
        joinPolicy: "guest_list",
        createdByProfileId: "usr_organiser",
      }).pipe(Effect.provide(layer)),
    );
    const profileIds = Array.from({ length: 150 }, (_, i) => `usr_guest_${i}`);

    const result = await Effect.runPromise(
      inviteGuests(event.id, "usr_organiser", { profileIds }).pipe(Effect.provide(layer)),
    );
    expect(result.invited).toBe(150);

    const selectStmt = findStatement(captured, 'from "event_rsvps"', "json_each", "select");
    expect(selectStmt.params).toHaveLength(2);

    const insertStmt = findStatement(captured, 'insert into "event_rsvps"', "json_each");
    expect(insertStmt.params).toHaveLength(1);
  });
});

describe("discovery.ts discoverEvents friendsOnly", () => {
  it("filters by 150 connections (per-id binds pass the cap at ~50), the set bound twice at 1 param each", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const connectionIds = Array.from({ length: 150 }, (_, i) => `usr_conn_${i}`);
    const lookups: DiscoveryLookups = {
      getConnectionIds: () => Effect.succeed(new Set(connectionIds)),
    };

    const result = await Effect.runPromise(
      discoverEvents({ friendsOnly: true }, "usr_viewer", lookups).pipe(Effect.provide(layer)),
    );
    expect(result.events).toEqual([]);

    const stmt = findStatement(captured, 'from "events"', "json_each");
    const jsonEachOccurrences = (stmt.sql.match(/json_each/g) ?? []).length;
    expect(jsonEachOccurrences).toBe(2);
    const wide = createCapturingTestLayer();
    await Effect.runPromise(
      discoverEvents({ friendsOnly: true }, "usr_viewer", {
        getConnectionIds: () =>
          Effect.succeed(new Set(Array.from({ length: 1_500 }, (_, i) => `usr_conn_${i}`))),
      }).pipe(Effect.provide(wide.layer)),
    );
    const wideStmt = findStatement(wide.captured, 'from "events"', "json_each");
    expect(wideStmt.params.length).toBe(stmt.params.length);
    expect(stmt.params.length).toBeLessThan(20);
  });
});

describe("events.ts applyTransitions", () => {
  it("transitions 150 events sharing one (upcoming → ongoing) group (past the 100-parameter cap) with 1 bound id-list param", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const rows = await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: 150 }, (_, i) => i),
        (i) =>
          seedEvent({
            title: `Event ${i}`,
            startTime: new Date(Date.now() - 60_000).toISOString(),
            status: "upcoming",
          }),
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(layer)),
    );

    const transitioned = await Effect.runPromise(
      applyTransitions(rows).pipe(Effect.provide(layer)),
    );
    expect(transitioned.every((e) => e.status === "ongoing")).toBe(true);

    const stmt = findStatement(captured, 'update "events"', "json_each");
    expect(stmt.params).toHaveLength(3);
  });
});
