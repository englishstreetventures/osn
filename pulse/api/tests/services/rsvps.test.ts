import { it, expect } from "@effect/vitest";
import { eventRsvps, events, pulseUsers } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, vi } from "vitest";

import * as metrics from "../../src/metrics";
import type { ProfileDisplay } from "../../src/services/graphBridge";
import { updateSettings } from "../../src/services/pulseUsers";
import {
  inviteGuests,
  latestRsvps,
  listRsvps,
  rsvpCounts,
  upsertRsvp,
} from "../../src/services/rsvps";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithDb,
  seedCloseFriend,
  seedEvent,
  statementKinds,
} from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { nowMs } from "../helpers/time";

vi.mock("../../src/services/graphBridge", () => ({
  GraphBridgeError: class GraphBridgeError {
    _tag = "GraphBridgeError";
    constructor(public args: { cause: unknown }) {}
  },
  getConnectionIds: vi.fn(() => Effect.succeed(new Set<string>())),
  getProfileDisplays: vi.fn(() => Effect.succeed(new Map<string, ProfileDisplay>())),
}));

import * as bridge from "../../src/services/graphBridge";

beforeEach(() => {
  vi.mocked(bridge.getConnectionIds).mockReturnValue(Effect.succeed(new Set()));
  vi.mocked(bridge.getProfileDisplays).mockReturnValue(Effect.succeed(new Map()));
});

function profile(id: string, handle: string, displayName: string): ProfileDisplay {
  return { id, handle, displayName, avatarUrl: null };
}

it.effect("upsertRsvp updates existing RSVP status", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const updated = yield* upsertRsvp(event.id, "usr_bob", { status: "not_going" });
    expect(updated.status).toBe("not_going");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp rejects maybe status when allowInterested is false", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Strict",
      startTime: "2030-06-01T10:00:00.000Z",
      allowInterested: false,
    });
    const err = yield* Effect.flip(upsertRsvp(event.id, "usr_bob", { status: "maybe" }));
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp rejects 'invited' wire status", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const err = yield* Effect.flip(
      upsertRsvp(event.id, "usr_bob", { status: "invited" as unknown as "going" }),
    );
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp allows organiser to RSVP to own guest_list event without prior invite", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Guest list only",
      startTime: "2030-06-01T10:00:00.000Z",
      joinPolicy: "guest_list",
      createdByProfileId: "usr_alice",
    });
    const rsvp = yield* upsertRsvp(event.id, "usr_alice", { status: "going" });
    expect(rsvp.status).toBe("going");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp ensures pulse_users row is created", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });

    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db.select().from(pulseUsers).where(eq(pulseUsers.profileId, "usr_bob")),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.profileId).toBe("usr_bob");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp persists shareSource as both first- and last-touch on first insert", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const before = Math.floor(nowMs() / 1000) * 1000;
    const rsvp = yield* upsertRsvp(event.id, "usr_bob", {
      status: "going",
      shareSource: "instagram",
    });
    const after = nowMs();
    expect(rsvp.shareSourceFirst).toBe("instagram");
    expect(rsvp.shareSourceLast).toBe("instagram");
    expect(rsvp.shareSourceFirstSeenAt!.epochMilliseconds).toBeGreaterThanOrEqual(before);
    expect(rsvp.shareSourceFirstSeenAt!.epochMilliseconds).toBeLessThanOrEqual(after);
    expect(rsvp.shareSourceLastSeenAt).toEqual(rsvp.shareSourceFirstSeenAt);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp keeps shareSourceFirst sticky but updates shareSourceLast on re-entry", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "instagram" });
    const updated = yield* upsertRsvp(event.id, "usr_bob", {
      status: "not_going",
      shareSource: "tiktok",
    });
    expect(updated.shareSourceFirst).toBe("instagram");
    expect(updated.shareSourceLast).toBe("tiktok");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp fills in shareSourceFirst on a row that arrived without attribution", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const before = Math.floor(nowMs() / 1_000);
    const updated = yield* upsertRsvp(event.id, "usr_bob", {
      status: "going",
      shareSource: "whatsapp",
    });
    const after = Math.floor(nowMs() / 1_000);
    expect(updated.shareSourceFirst).toBe("whatsapp");
    expect(updated.shareSourceLast).toBe("whatsapp");
    const { db } = yield* Db;
    const [row] = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.id, updated.id)),
    );
    const seenAt = Math.floor(row.shareSourceFirstSeenAt!.epochMilliseconds / 1_000);
    expect(seenAt).toBeGreaterThanOrEqual(before);
    expect(seenAt).toBeLessThanOrEqual(after);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp leaves attribution untouched when status changes without a new source", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "facebook" });
    const updated = yield* upsertRsvp(event.id, "usr_bob", { status: "not_going" });
    expect(updated.shareSourceFirst).toBe("facebook");
    expect(updated.shareSourceLast).toBe("facebook");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp drops shareSource on the organiser's own self-RSVP", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Party",
      startTime: "2030-06-01T10:00:00.000Z",
      createdByProfileId: "usr_alice",
    });
    const rsvp = yield* upsertRsvp(event.id, "usr_alice", {
      status: "going",
      shareSource: "instagram",
    });
    expect(rsvp.shareSourceFirst).toBeNull();
    expect(rsvp.shareSourceLast).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp rejects an unknown shareSource value", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const err = yield* Effect.flip(
      upsertRsvp(event.id, "usr_bob", {
        status: "going",
        shareSource: "myspace" as unknown as "instagram",
      }),
    );
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("inviteGuests skips users with existing RSVPs", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Party",
      startTime: "2030-06-01T10:00:00.000Z",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const result = yield* inviteGuests(event.id, "usr_alice", {
      profileIds: ["usr_bob", "usr_carol"],
    });
    expect(result.invited).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("inviteGuests rejects batches over the platform MAX_EVENT_GUESTS cap", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Festival",
      startTime: "2030-06-01T10:00:00.000Z",
      createdByProfileId: "usr_alice",
    });
    const profileIds = Array.from({ length: 1001 }, (_, i) => `usr_${i}`);
    const err = yield* Effect.flip(inviteGuests(event.id, "usr_alice", { profileIds }));
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("invited user can then RSVP 'going' on guest_list event", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Guest list only",
      startTime: "2030-06-01T10:00:00.000Z",
      joinPolicy: "guest_list",
      createdByProfileId: "usr_alice",
    });
    yield* inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] });
    const rsvp = yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    expect(rsvp.status).toBe("going");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("rsvpCounts groups by status", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* upsertRsvp(event.id, "usr_carol", { status: "going" });
    yield* upsertRsvp(event.id, "usr_dan", { status: "maybe" });
    const counts = yield* rsvpCounts(event.id);
    expect(counts.going).toBe(2);
    expect(counts.maybe).toBe(1);
    expect(counts.not_going).toBe(0);
    expect(counts.invited).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("rsvpCounts and listRsvps accept a preloaded event and return identical results", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* upsertRsvp(event.id, "usr_carol", { status: "maybe" });

    const counts = yield* rsvpCounts(event.id, event);
    expect(counts.going).toBe(1);
    expect(counts.maybe).toBe(1);

    const withPreload = yield* listRsvps(event.id, null, { status: "going", event });
    const withoutPreload = yield* listRsvps(event.id, null, { status: "going" });
    expect(withPreload.map((r) => r.profileId)).toEqual(withoutPreload.map((r) => r.profileId));
    expect(withPreload).toHaveLength(1);
    expect(withPreload[0]!.profileId).toBe("usr_bob");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps returns all rows for public guest list event", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          ["usr_bob", profile("usr_bob", "bob", "Bob")],
          ["usr_carol", profile("usr_carol", "carol", "Carol")],
        ]),
      ),
    );
    const event = yield* seedEvent({
      title: "Public",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "public",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* upsertRsvp(event.id, "usr_carol", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(2);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect(
  "listRsvps returns empty for connections-only event when viewer is not an organiser's connection",
  () =>
    Effect.gen(function* () {
      vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) =>
        Effect.succeed(profileId === "usr_alice" ? new Set(["usr_bob"]) : new Set()),
      );
      const event = yield* seedEvent({
        title: "Connections",
        startTime: "2030-06-01T10:00:00.000Z",
        guestListVisibility: "connections",
        createdByProfileId: "usr_alice",
      });
      yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
      const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
      expect(rows.length).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps returns rows for connections-only event when viewer IS a connection", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      if (profileId === "usr_dan") return Effect.succeed(new Set(["usr_bob", "usr_alice"]));
      return Effect.succeed(new Set());
    });
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map([["usr_bob", profile("usr_bob", "bob", "Bob")]])),
    );
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(1);
    expect(rows[0]!.profileId).toBe("usr_bob");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps returns empty for private guest list when viewer is not organiser", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Hidden",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "private",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps returns all rows for private guest list when viewer IS the organiser", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          ["usr_bob", profile("usr_bob", "bob", "Bob")],
          ["usr_carol", profile("usr_carol", "carol", "Carol")],
        ]),
      ),
    );
    const event = yield* seedEvent({
      title: "Hidden",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "private",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* upsertRsvp(event.id, "usr_carol", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_alice", { status: "going" });
    expect(rows.length).toBe(2);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps hides attendee whose own setting is 'no_one'", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      if (profileId === "usr_dan") return Effect.succeed(new Set(["usr_bob"]));
      return Effect.succeed(new Set());
    });
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* updateSettings("usr_bob", { attendanceVisibility: "no_one" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect(
  "listRsvps shows attendee whose setting is 'no_one' BUT public guest list overrides",
  () =>
    Effect.gen(function* () {
      vi.mocked(bridge.getProfileDisplays).mockReturnValue(
        Effect.succeed(new Map([["usr_bob", profile("usr_bob", "bob", "Bob")]])),
      );
      const event = yield* seedEvent({
        title: "Public",
        startTime: "2030-06-01T10:00:00.000Z",
        guestListVisibility: "public",
        createdByProfileId: "usr_alice",
      });
      yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
      yield* updateSettings("usr_bob", { attendanceVisibility: "no_one" });
      const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
      expect(rows.length).toBe(1);
    }).pipe(Effect.provide(createTestLayer())),
);

it.effect("viewer always sees their own RSVP", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      return Effect.succeed(new Set());
    });
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map([["usr_dan", profile("usr_dan", "dan", "Dan")]])),
    );
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_dan", { status: "going" });
    yield* updateSettings("usr_dan", { attendanceVisibility: "no_one" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(1);
    expect(rows[0]!.profileId).toBe("usr_dan");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("isCloseFriend flag is stamped when the attendee has marked the viewer as a CF", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      if (profileId === "usr_dan") return Effect.succeed(new Set(["usr_bob"]));
      return Effect.succeed(new Set());
    });
    yield* seedCloseFriend("usr_bob", "usr_dan");
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map([["usr_bob", profile("usr_bob", "bob", "Bob")]])),
    );
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(1);
    expect(rows[0]!.isCloseFriend).toBe(true);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("isCloseFriend flag is NOT stamped when only the viewer marked the attendee", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      if (profileId === "usr_dan") return Effect.succeed(new Set(["usr_bob"]));
      return Effect.succeed(new Set());
    });
    yield* seedCloseFriend("usr_dan", "usr_bob");
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map([["usr_bob", profile("usr_bob", "bob", "Bob")]])),
    );
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(1);
    expect(rows[0]!.isCloseFriend).toBe(false);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listRsvps surfaces close-friend rows first, newest-within-bucket after", () =>
  Effect.gen(function* () {
    vi.mocked(bridge.getConnectionIds).mockImplementation((profileId) => {
      if (profileId === "usr_alice") return Effect.succeed(new Set(["usr_dan"]));
      if (profileId === "usr_dan")
        return Effect.succeed(new Set(["usr_bob", "usr_carol", "usr_eve"]));
      return Effect.succeed(new Set());
    });
    yield* seedCloseFriend("usr_eve", "usr_dan");
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          ["usr_eve", profile("usr_eve", "eve", "Eve")],
          ["usr_bob", profile("usr_bob", "bob", "Bob")],
          ["usr_carol", profile("usr_carol", "carol", "Carol")],
        ]),
      ),
    );
    const event = yield* seedEvent({
      title: "Connections",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "connections",
      createdByProfileId: "usr_alice",
    });
    yield* upsertRsvp(event.id, "usr_eve", { status: "going" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* upsertRsvp(event.id, "usr_carol", { status: "going" });
    const rows = yield* listRsvps(event.id, "usr_dan", { status: "going" });
    expect(rows.length).toBe(3);
    expect(rows[0]!.profileId).toBe("usr_eve");
    expect(rows[0]!.isCloseFriend).toBe(true);
    expect(rows[1]!.isCloseFriend).toBe(false);
    expect(rows[2]!.isCloseFriend).toBe(false);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("latestRsvps defaults to 5 results when more exist", () =>
  Effect.gen(function* () {
    const ids = ["usr_b1", "usr_b2", "usr_b3", "usr_b4", "usr_b5", "usr_b6", "usr_b7"];
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map(ids.map((id) => [id, profile(id, id, id)]))),
    );
    const event = yield* seedEvent({
      title: "Popular",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "public",
      createdByProfileId: "usr_alice",
    });
    for (const id of ids) {
      yield* upsertRsvp(event.id, id, { status: "going" });
    }
    const rows = yield* latestRsvps(event.id, "usr_alice");
    expect(rows.length).toBe(5);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("latestRsvps respects an explicit limit", () =>
  Effect.gen(function* () {
    const ids = ["usr_b1", "usr_b2", "usr_b3"];
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(new Map(ids.map((id) => [id, profile(id, id, id)]))),
    );
    const event = yield* seedEvent({
      title: "Small",
      startTime: "2030-06-01T10:00:00.000Z",
      guestListVisibility: "public",
      createdByProfileId: "usr_alice",
    });
    for (const id of ids) {
      yield* upsertRsvp(event.id, id, { status: "going" });
    }
    const rows = yield* latestRsvps(event.id, "usr_alice", 1);
    expect(rows.length).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("concurrent upserts on a source-less row keep the first writer's shareSourceFirst", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const first = vi.spyOn(metrics, "metricRsvpAttributionFirst");
    yield* Effect.all(
      [
        upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "instagram" }),
        upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "tiktok" }),
      ],
      { concurrency: "unbounded" },
    );
    const [row] = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(row.shareSourceFirst).not.toBeNull();
    expect(row.shareSourceFirst).not.toBe(row.shareSourceLast);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith(row.shareSourceFirst);
    first.mockRestore();
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("concurrent first upserts for the same pair both succeed and leave one row", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const results = yield* Effect.all(
      [
        upsertRsvp(event.id, "usr_bob", { status: "going" }),
        upsertRsvp(event.id, "usr_bob", { status: "maybe" }),
      ],
      { concurrency: "unbounded" },
    );
    expect(results).toHaveLength(2);
    const rows = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(rows).toHaveLength(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp refuses a cancelled event and writes no row", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({
      title: "Called off",
      startTime: "2030-06-01T10:00:00.000Z",
      status: "cancelled",
    });
    const err = yield* Effect.flip(upsertRsvp(event.id, "usr_bob", { status: "going" }));
    expect(err._tag).toBe("ValidationError");
    const rows = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(rows).toHaveLength(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp refuses to change a reply once the event is cancelled, and keeps it", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    yield* Effect.promise(() =>
      db.update(events).set({ status: "cancelled" }).where(eq(events.id, event.id)),
    );
    const err = yield* Effect.flip(upsertRsvp(event.id, "usr_bob", { status: "not_going" }));
    expect(err._tag).toBe("ValidationError");
    const [row] = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(row.status).toBe("going");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp refuses a non-invitee on a cancelled guest-list event as uninvited", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Called off",
      startTime: "2030-06-01T10:00:00.000Z",
      joinPolicy: "guest_list",
      status: "cancelled",
    });
    const err = yield* Effect.flip(upsertRsvp(event.id, "usr_bob", { status: "going" }));
    expect(err._tag).toBe("NotInvited");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("inviteGuests refuses a cancelled event and writes no row", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({
      title: "Called off",
      startTime: "2030-06-01T10:00:00.000Z",
      joinPolicy: "guest_list",
      status: "cancelled",
      createdByProfileId: "usr_alice",
    });
    const err = yield* Effect.flip(
      inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] }),
    );
    expect(err._tag).toBe("ValidationError");
    const rows = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(rows).toHaveLength(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("inviteGuests refuses an event scheduled for deletion and writes no row", () =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({
      title: "Leaving",
      startTime: "2030-06-01T10:00:00.000Z",
      joinPolicy: "guest_list",
      createdByProfileId: "usr_alice",
    });
    yield* Effect.promise(() =>
      db
        .update(events)
        .set({ hardDeleteAt: 9_999_999_999, cancellationReason: "host_left" })
        .where(eq(events.id, event.id)),
    );
    const err = yield* Effect.flip(
      inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] }),
    );
    expect(err._tag).toBe("ValidationError");
    const rows = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(rows).toHaveLength(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("upsertRsvp changing a reply costs one read and one write", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    captured.length = 0;
    const updated = yield* upsertRsvp(event.id, "usr_bob", { status: "not_going" });
    expect(updated.status).toBe("not_going");
    expect(statementKinds(captured)).toEqual(["select", "update"]);
  }).pipe(Effect.provide(layer));
});

it.effect("upsertRsvp's first reply costs one read, the profile upsert and the insert", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    captured.length = 0;
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    expect(statementKinds(captured)).toEqual(["select", "insert", "insert"]);
  }).pipe(Effect.provide(layer));
});

it.effect("concurrent first upserts read once each, with no read after a lost insert", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    captured.length = 0;
    yield* Effect.all(
      [
        upsertRsvp(event.id, "usr_bob", { status: "going" }),
        upsertRsvp(event.id, "usr_bob", { status: "maybe" }),
      ],
      { concurrency: "unbounded" },
    );
    expect(statementKinds(captured).filter((k) => k === "select")).toHaveLength(2);
    const rows = yield* Effect.promise(() =>
      db.select().from(eventRsvps).where(eq(eventRsvps.eventId, event.id)),
    );
    expect(rows).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

const FUTURE = "2030-06-01T10:00:00.000Z";
const CANCEL = "UPDATE events SET status = 'cancelled'";

const beforeFirst = (pattern: RegExp, sql: string) => {
  let landed = false;
  return createCapturingTestLayer((statement, sqlite) => {
    if (landed || !pattern.test(statement)) return;
    landed = true;
    sqlite.run(sql);
  });
};

const storedReplies = Effect.gen(function* () {
  const { db } = yield* Db;
  return yield* Effect.promise(async () => db.select().from(eventRsvps));
});

for (const [name, sql, tag] of [
  ["cancelled", CANCEL, "ValidationError"],
  ["deleted", "DELETE FROM events", "EventNotFound"],
] as const) {
  it.effect(`a first reply writes no row on an event ${name} after its read`, () => {
    const { layer } = beforeFirst(/^insert into "event_rsvps"/, sql);
    return Effect.gen(function* () {
      const event = yield* seedEvent({ title: "Party", startTime: FUTURE });
      const counted = vi.spyOn(metrics, "metricRsvpUpserted");
      const err = yield* Effect.flip(upsertRsvp(event.id, "usr_bob", { status: "going" }));
      expect(err._tag).toBe(tag);
      expect(counted).not.toHaveBeenCalled();
      counted.mockRestore();
      expect(yield* storedReplies).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
}

it.effect("a change of reply keeps the first one on an event cancelled after its read", () => {
  const { layer } = beforeFirst(/^update "event_rsvps"/, CANCEL);
  return Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: FUTURE });
    yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
    const first = vi.spyOn(metrics, "metricRsvpAttributionFirst");
    const err = yield* Effect.flip(
      upsertRsvp(event.id, "usr_bob", { status: "not_going", shareSource: "tiktok" }),
    );
    expect(err).toMatchObject({ _tag: "ValidationError", cause: "This event is cancelled" });
    expect(first).not.toHaveBeenCalled();
    first.mockRestore();
    expect(yield* storedReplies).toMatchObject([{ status: "going", shareSourceFirst: null }]);
  }).pipe(Effect.provide(layer));
});

for (const [name, sql, tag] of [
  ["cancelled", CANCEL, "ValidationError"],
  ["scheduled for deletion", "UPDATE events SET hard_delete_at = 4000000000", "ValidationError"],
  ["deleted", "DELETE FROM events", "EventNotFound"],
] as const) {
  it.effect(`inviteGuests writes no row on an event ${name} after its read`, () => {
    const { layer } = beforeFirst(/^insert into "event_rsvps"/i, sql);
    return Effect.gen(function* () {
      const event = yield* seedEvent({
        title: "Party",
        startTime: FUTURE,
        createdByProfileId: "usr_alice",
      });
      const counted = vi.spyOn(metrics, "metricRsvpInviteBatch");
      const err = yield* Effect.flip(
        inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] }),
      );
      expect(err._tag).toBe(tag);
      expect(counted).not.toHaveBeenCalled();
      counted.mockRestore();
      expect(yield* storedReplies).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
}

it.effect("inviteGuests keeps a reply that lands after its read, and counts the rest", () => {
  const { layer } = beforeFirst(
    /^insert into "event_rsvps".*json_each/is,
    "INSERT INTO event_rsvps (id, event_id, profile_id, status, created_at) SELECT 'rsvp_bob', id, 'usr_bob', 'going', 0 FROM events",
  );
  return Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Party",
      startTime: FUTURE,
      createdByProfileId: "usr_alice",
    });
    const counted = vi.spyOn(metrics, "metricRsvpInviteBatch");
    const result = yield* inviteGuests(event.id, "usr_alice", {
      profileIds: ["usr_bob", "usr_carol", "usr_carol"],
    });
    expect(result).toEqual({ invited: 1 });
    expect(counted.mock.calls).toEqual([[1, "ok"]]);
    counted.mockRestore();
    const rows = yield* storedReplies;
    expect(rows.map((r) => [r.profileId, r.status]).toSorted()).toEqual([
      ["usr_bob", "going"],
      ["usr_carol", "invited"],
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("inviteGuests answers 0 when every guest already has a row", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({
      title: "Party",
      startTime: FUTURE,
      createdByProfileId: "usr_alice",
    });
    yield* inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] });
    expect(yield* inviteGuests(event.id, "usr_alice", { profileIds: ["usr_bob"] })).toEqual({
      invited: 0,
    });
    expect(yield* storedReplies).toHaveLength(1);
  }).pipe(Effect.provide(createTestLayer())),
);

describe("the first share source is counted once", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(1_900_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.effect("for two replies from one source in the same second", () =>
    Effect.gen(function* () {
      const event = yield* seedEvent({ title: "Party", startTime: FUTURE });
      const first = vi.spyOn(metrics, "metricRsvpAttributionFirst");
      const last = vi.spyOn(metrics, "metricRsvpAttributionLast");
      yield* upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "tiktok" });
      yield* upsertRsvp(event.id, "usr_bob", { status: "going", shareSource: "tiktok" });
      expect(first.mock.calls).toEqual([["tiktok"]]);
      expect(last).toHaveBeenCalledTimes(2);
      first.mockRestore();
      last.mockRestore();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("for two replies from one source at once, on a row that had none", () =>
    Effect.gen(function* () {
      const event = yield* seedEvent({ title: "Party", startTime: FUTURE });
      yield* upsertRsvp(event.id, "usr_bob", { status: "going" });
      const first = vi.spyOn(metrics, "metricRsvpAttributionFirst");
      const reply = upsertRsvp(event.id, "usr_bob", { status: "maybe", shareSource: "tiktok" });
      const answers = yield* Effect.all([reply, reply], { concurrency: "unbounded" });
      expect(first.mock.calls).toEqual([["tiktok"]]);
      first.mockRestore();
      expect(answers.map((r) => [r.shareSourceFirst, r.shareSourceLast])).toEqual([
        ["tiktok", "tiktok"],
        ["tiktok", "tiktok"],
      ]);
      const [row] = yield* storedReplies;
      expect(row!.shareSourceFirstSeenAt!.epochMilliseconds).toBe(1_900_000_000_000);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("the guest list reads the guests' own settings", () => {
  const held = async (guestListVisibility: "public" | "connections") => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    const event = await run(
      seedEvent({
        title: "Party",
        startTime: FUTURE,
        createdByProfileId: "usr_alice",
        guestListVisibility,
      }),
    );
    await run(upsertRsvp(event.id, "usr_bob", { status: "going" }));
    await run(upsertRsvp(event.id, "usr_carol", { status: "going" }));
    await run(updateSettings("usr_carol", { attendanceVisibility: "no_one" }));
    return { h, run, event };
  };

  it("beside the close friends, not after them", async () => {
    vi.mocked(bridge.getConnectionIds).mockReturnValue(
      Effect.succeed(new Set(["usr_viewer", "usr_bob", "usr_carol"])),
    );
    const { h, run, event } = await held("connections");
    const friends = h.hold(/from "pulse_close_friends"/);
    const settings = h.hold(/from "pulse_users"/);
    const listed = run(listRsvps(event.id, "usr_viewer"));
    await Promise.all([friends.reached, settings.reached]);
    friends.release();
    settings.release();
    expect((await listed).map((r) => r.profileId)).toEqual(["usr_bob"]);
  });

  for (const [name, viewer, guestListVisibility] of [
    ["the host", "usr_alice", "connections"],
    ["anyone on a public list", "usr_viewer", "public"],
  ] as const) {
    it(`and not at all for ${name}`, async () => {
      const { h, run, event } = await held(guestListVisibility);
      let read = false;
      void h.hold(/from "pulse_users"/).reached.then(() => {
        read = true;
        return read;
      });
      expect(await run(listRsvps(event.id, viewer))).toHaveLength(2);
      expect(read).toBe(false);
    });
  }
});
