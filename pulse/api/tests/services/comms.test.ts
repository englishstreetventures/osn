import { it, expect } from "@effect/vitest";
import { Effect } from "effect";
import { describe, it as vitestIt } from "vitest";

import { listBlasts, parseCommsChannels, sendBlast } from "../../src/services/comms";
import {
  createCapturingTestLayer,
  createTestLayer,
  seedEvent,
  statementKinds,
} from "../helpers/db";

it.effect("sendBlast writes one row per channel", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const result = yield* sendBlast(event.id, "usr_alice", {
      channels: ["sms", "email"],
      body: "Don't forget — tonight at 8!",
    });
    expect(result.blasts).toHaveLength(2);
    expect(result.blasts.map((b) => b.channel).toSorted()).toEqual(["email", "sms"]);
    expect(result.blasts.every((b) => b.sentAt !== null)).toBe(true);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("sendBlast returns EventNotFound for missing event", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(
      sendBlast("evt_missing", "usr_alice", { channels: ["email"], body: "hi" }),
    );
    expect(err._tag).toBe("EventNotFound");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("sendBlast rejects duplicate channels via schema", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const err = yield* Effect.flip(
      sendBlast(event.id, "usr_alice", { channels: ["sms", "sms"], body: "hi" }),
    );
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("sendBlast rejects empty body via schema", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    const err = yield* Effect.flip(
      sendBlast(event.id, "usr_alice", { channels: ["email"], body: "" }),
    );
    expect(err._tag).toBe("ValidationError");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listBlasts returns all blasts for the event", () =>
  Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* sendBlast(event.id, "usr_alice", { channels: ["email"], body: "first" });
    yield* sendBlast(event.id, "usr_alice", { channels: ["email"], body: "second" });
    const blasts = yield* listBlasts(event.id);
    expect(blasts.length).toBe(2);
    const bodies = blasts.map((b) => b.body).toSorted();
    expect(bodies).toEqual(["first", "second"]);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("listBlasts reads no event when the caller passes the one it loaded", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const event = yield* seedEvent({ title: "Party", startTime: "2030-06-01T10:00:00.000Z" });
    yield* sendBlast(event.id, "usr_alice", { channels: ["email"], body: "Doors at eight" });
    captured.length = 0;
    expect(yield* listBlasts(event.id, { event })).toHaveLength(1);
    expect(captured.map((c) => c.sql).join()).not.toContain('from "events"');
    expect(statementKinds(captured)).toEqual(["select"]);
  }).pipe(Effect.provide(layer));
});

it.effect("listBlasts returns EventNotFound when event missing", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(listBlasts("evt_missing"));
    expect(err._tag).toBe("EventNotFound");
  }).pipe(Effect.provide(createTestLayer())),
);

describe("parseCommsChannels", () => {
  vitestIt("returns default on null", () => {
    expect(parseCommsChannels(null)).toEqual(["email"]);
  });
  vitestIt("returns default on malformed JSON", () => {
    expect(parseCommsChannels("not json")).toEqual(["email"]);
  });
  vitestIt("returns default on unknown channels", () => {
    expect(parseCommsChannels('["push"]')).toEqual(["email"]);
  });
});
