import { it, expect } from "@effect/vitest";
import { pulseWebSessions } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import type { Temporal } from "@shared/temporal";
import { Effect, Fiber } from "effect";
import { afterEach, beforeEach, describe, vi } from "vitest";

import * as metrics from "../../src/metrics";
import { webSessionService, type WebIdentity } from "../../src/services/webSession";
import { createCapturingTestLayer, createTestLayer, createTestLayerWithDb } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { moment } from "../helpers/time";

const identity: WebIdentity = {
  osnProfileId: "usr_alice",
  osnSub: "pairwise-sub-for-pulse",
  email: "alice@example.com",
  handle: "alice",
  displayName: "Alice",
  avatarUrl: null,
};

describe("revokeAllForProfiles", () => {
  const START = moment("2030-01-01T00:00:00Z").epochMilliseconds;
  const at = (seconds: number): Temporal.Instant => {
    const now = moment(START + seconds * 1_000);
    vi.setSystemTime(now.epochMilliseconds);
    return now;
  };
  const bob: WebIdentity = { ...identity, osnProfileId: "usr_bob" };
  const rows = Effect.gen(function* () {
    const { db } = yield* Db;
    return yield* Effect.promise(() => db.select().from(pulseWebSessions));
  });
  const sessionsLeft = Effect.map(rows, (all) => all.filter((r) => !r.id.startsWith("pwr_")));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.effect("ends the profiles' sessions and nobody else's, and counts no mark", () =>
    Effect.gen(function* () {
      const began = at(0);
      yield* webSessionService.create(identity, began);
      yield* webSessionService.create(identity, began);
      yield* webSessionService.create({ ...identity, osnProfileId: "usr_carol" }, began);
      const other = yield* webSessionService.create(bob, began);

      at(10);
      expect(yield* webSessionService.revokeAllForProfiles(["usr_alice", "usr_carol"])).toBe(3);
      expect((yield* sessionsLeft).map((r) => r.osnProfileId)).toEqual(["usr_bob"]);
      yield* webSessionService.validate(other.token);

      at(20);
      expect(yield* webSessionService.revokeAllForProfiles(["usr_alice"])).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("keeps one mark a profile, whose times never move back", () =>
    Effect.gen(function* () {
      const marks = Effect.map(rows, (all) =>
        all.map((r) => [
          r.id,
          (r.createdAt.epochMilliseconds - START) / 1_000,
          (r.expiresAt.epochMilliseconds - START) / 1_000,
        ]),
      );
      at(10);
      yield* webSessionService.revokeAllForProfiles(["usr_alice"]);
      expect(yield* marks).toEqual([["pwr_usr_alice", 10, 3_610]]);
      at(60);
      yield* webSessionService.revokeAllForProfiles(["usr_alice"]);
      expect(yield* marks).toEqual([["pwr_usr_alice", 60, 3_660]]);
      at(5);
      yield* webSessionService.revokeAllForProfiles(["usr_alice"]);
      expect(yield* marks).toEqual([["pwr_usr_alice", 60, 3_660]]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("runs no statement for no profile", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      expect(yield* webSessionService.revokeAllForProfiles([])).toBe(0);
      expect(captured).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.each([
    ["in the second it began", 0, 0],
    ["in a later second", 1, 3],
  ] as const)("refuses a sign-in the profile was revoked during, %s", async (_, revoked, made) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const counted = vi.spyOn(metrics, "metricWebSessionCreated");
        const began = at(0);
        at(revoked);
        yield* webSessionService.revokeAllForProfiles(["usr_alice"]);
        at(made);

        const refusal = yield* Effect.flip(webSessionService.create(identity, began));

        expect(refusal._tag).toBe("WebSessionRevoked");
        expect(yield* sessionsLeft).toEqual([]);
        expect(counted.mock.calls).toEqual([["revoked"]]);
        yield* webSessionService.create(bob, began);
        expect((yield* sessionsLeft).map((r) => r.osnProfileId)).toEqual(["usr_bob"]);
      }).pipe(Effect.provide(createTestLayer())),
    );
  });

  it.effect("takes a sign-in that began after the revoke", () =>
    Effect.gen(function* () {
      at(1);
      yield* webSessionService.revokeAllForProfiles(["usr_alice"]);
      const { token } = yield* webSessionService.create(identity, at(2));
      expect((yield* webSessionService.validate(token)).osnProfileId).toBe("usr_alice");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.each([
    ["before its mark is written", /^insert into "pulse_web_sessions" .*json_each/],
    ["between its mark and its delete", /^delete from "pulse_web_sessions" .*json_each/],
  ] as const)("leaves no session of a sign-in that lands %s", async (_, statement) => {
    const { db } = createTestLayerWithDb();
    const held = holdQueries(db);
    await Effect.runPromise(
      Effect.gen(function* () {
        const began = at(0);
        at(1);
        const gate = held.hold(statement);
        const revoke = yield* Effect.forkChild(
          webSessionService.revokeAllForProfiles(["usr_alice"]),
        );
        yield* Effect.promise(() => gate.reached);

        at(3);
        yield* Effect.exit(webSessionService.create(identity, began));
        gate.release();
        yield* Fiber.join(revoke);

        expect(yield* sessionsLeft).toEqual([]);
      }).pipe(Effect.provideService(Db, { db: held.db })),
    );
  });
});
