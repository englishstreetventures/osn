import { it, expect } from "@effect/vitest";
import { Effect } from "effect";

import {
  DEFAULT_ATTENDANCE_VISIBILITY,
  getAttendanceVisibility,
  getAttendanceVisibilityBatch,
  getPulseProfile,
  updateSettings,
} from "../../src/services/pulseUsers";
import { upsertRsvp } from "../../src/services/rsvps";
import {
  createCapturingTestLayer,
  createTestLayer,
  seedEvent,
  statementKinds,
} from "../helpers/db";

const provide = <A, E>(effect: Effect.Effect<A, E, never>) => effect;

it.effect("getPulseProfile returns null when no row exists", () =>
  Effect.gen(function* () {
    const row = yield* getPulseProfile("usr_nobody");
    expect(row).toBeNull();
  }).pipe(Effect.provide(createTestLayer()), provide),
);

it.effect("getAttendanceVisibility falls back to the default when no row exists", () =>
  Effect.gen(function* () {
    const v = yield* getAttendanceVisibility("usr_nobody");
    expect(v).toBe(DEFAULT_ATTENDANCE_VISIBILITY);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("a reply makes the profile's row, and leaves the settings of one that exists", () =>
  Effect.gen(function* () {
    yield* updateSettings("usr_alice", { attendanceVisibility: "no_one" });
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_alice", { status: "going" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    expect((yield* getPulseProfile("usr_alice"))?.attendanceVisibility).toBe("no_one");
    expect((yield* getPulseProfile("usr_bob"))?.attendanceVisibility).toBe("connections");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect(
  "updateSettings makes or changes the row in one statement, and keeps when it began",
  () => {
    const { layer, captured } = createCapturingTestLayer((_, sqlite) => {
      if (captured.length === 2) sqlite.run("UPDATE pulse_users SET created_at = 1000");
    });
    return Effect.gen(function* () {
      const made = yield* updateSettings("usr_alice", {});
      expect(made).toMatchObject({ profileId: "usr_alice", attendanceVisibility: "connections" });
      const changed = yield* updateSettings("usr_alice", { attendanceVisibility: "no_one" });
      expect(statementKinds(captured)).toEqual(["insert", "insert"]);
      expect(changed.attendanceVisibility).toBe("no_one");
      expect(changed.createdAt.epochMilliseconds).toBe(1_000_000);
      expect(changed.updatedAt.epochMilliseconds).toBeGreaterThan(1_000_000);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("updateSettings changes an existing row", () =>
  Effect.gen(function* () {
    yield* updateSettings("usr_alice", { attendanceVisibility: "no_one" });
    const updated = yield* updateSettings("usr_alice", { attendanceVisibility: "connections" });
    expect(updated.attendanceVisibility).toBe("connections");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("updateSettings rejects invalid enum values", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(
      updateSettings("usr_alice", { attendanceVisibility: "everyone" }),
    );
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("getAttendanceVisibility reads the stored value after update", () =>
  Effect.gen(function* () {
    yield* updateSettings("usr_alice", { attendanceVisibility: "no_one" });
    const v = yield* getAttendanceVisibility("usr_alice");
    expect(v).toBe("no_one");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect(
  "getAttendanceVisibilityBatch returns one entry per requested id, defaulting missing ones",
  () =>
    Effect.gen(function* () {
      yield* updateSettings("usr_alice", { attendanceVisibility: "no_one" });
      yield* updateSettings("usr_bob", { attendanceVisibility: "connections" });
      const map = yield* getAttendanceVisibilityBatch(["usr_alice", "usr_bob", "usr_carol"]);
      expect(map.size).toBe(3);
      expect(map.get("usr_alice")).toBe("no_one");
      expect(map.get("usr_bob")).toBe("connections");
      expect(map.get("usr_carol")).toBe(DEFAULT_ATTENDANCE_VISIBILITY);
    }).pipe(Effect.provide(createTestLayer())),
);
