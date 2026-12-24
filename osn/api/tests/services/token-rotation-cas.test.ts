import { it, expect, describe } from "@effect/vitest";
import { rotatedSessions, sessions } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { makeLogEmailLive } from "@shared/email";
import { and, eq, ne } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll, vi } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { ROTATION_RACE_MESSAGE } from "../../src/lib/grant-failure";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import * as metrics from "../../src/metrics";
import { cancelErasure, requestErasure } from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { ROTATION_GRACE } from "../../src/services/auth/constants";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey } from "../helpers/passkey-row";

function makeDeleteInterceptingLayer(
  reshape: (real: unknown) => unknown,
  when: "once" | "always" = "once",
) {
  const baseLayer = createTestLayer();
  const emailLayer = makeLogEmailLive().layer;

  const realDbService = Effect.runSync(
    Effect.provide(
      Effect.gen(function* () {
        return yield* Db;
      }),
      baseLayer,
    ),
  );
  const realDb = realDbService.db;

  let armed = when === "always";
  const arm = () => {
    armed = true;
  };

  const proxiedDb = new Proxy(realDb as object, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "delete" && typeof value === "function") {
        return (...args: unknown[]) => {
          const builder = (value as (...a: unknown[]) => unknown).apply(target, args);
          if (!armed) return builder;
          if (when === "once") armed = false;
          return new Proxy(builder as object, {
            get(bt, bprop, br) {
              const bval = Reflect.get(bt, bprop, br);
              if (bprop === "where" && typeof bval === "function") {
                return (...wargs: unknown[]) => {
                  const inner = (bval as (...a: unknown[]) => Promise<unknown>).apply(bt, wargs);
                  return Promise.resolve(inner).then(reshape);
                };
              }
              return typeof bval === "function" ? bval.bind(bt) : bval;
            },
          });
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as DbService["db"];

  const dbLayer = Layer.succeed(Db, { db: proxiedDb });
  return { layer: Layer.merge(dbLayer, emailLayer), realDb, arm };
}

const makeCasLosingLayer = () =>
  makeDeleteInterceptingLayer(() => ({ changes: 0, rowsAffected: 0 }));

const makeD1ShapedLayer = () =>
  makeDeleteInterceptingLayer(
    (real) => ({
      success: true,
      meta: { changes: (real as { changes?: number }).changes ?? 0, duration: 0.1 },
      results: [],
    }),
    "always",
  );

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

describe("refresh rotation CAS 0-rows → benign race (family preserved)", () => {
  it.effect(
    "a lost CAS (delete reports 0 rows) is a benign concurrent grant — family preserved, no reuse metrics",
    () => {
      const auth = createAuthService(config);

      const reuseSpy = vi.spyOn(metrics, "metricSessionReuseDetected");
      const familyRevokedSpy = vi.spyOn(metrics, "metricSessionFamilyRevoked");
      const rotationRaceSpy = vi.spyOn(metrics, "metricSessionRotationRace");

      const { layer, realDb, arm } = makeCasLosingLayer();

      return Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "cas@example.com", "casuser");
        const tokens = yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );

        const before = yield* Effect.tryPromise(() =>
          realDb.select().from(sessions).where(eq(sessions.accountId, profile.accountId)),
        );
        expect(before.length).toBe(1);
        const familyId = before[0]!.familyId;

        const nowSec = toEpochSeconds(now());
        yield* Effect.tryPromise(() =>
          realDb.insert(sessions).values({
            id: "sibling-session-hash",
            accountId: profile.accountId,
            familyId,
            expiresAt: nowSec + 3600,
            createdAt: nowSec,
            uaLabel: null,
            lastUsedAt: nowSec,
          }),
        );

        reuseSpy.mockClear();
        familyRevokedSpy.mockClear();
        rotationRaceSpy.mockClear();

        arm();
        const error = yield* Effect.flip(auth.refreshTokens(tokens.refreshToken));

        expect(error._tag).toBe("AuthError");
        expect(error.message).toBe(ROTATION_RACE_MESSAGE);

        const afterFamily = yield* Effect.tryPromise(() =>
          realDb.select().from(sessions).where(eq(sessions.familyId, familyId)),
        );
        expect(afterFamily.map((s) => s.id)).toContain("sibling-session-hash");

        expect(reuseSpy).not.toHaveBeenCalled();
        expect(familyRevokedSpy).not.toHaveBeenCalled();
        expect(rotationRaceSpy).toHaveBeenCalledTimes(1);
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => {
            reuseSpy.mockRestore();
            familyRevokedSpy.mockRestore();
            rotationRaceSpy.mockRestore();
          }),
        ),
      );
    },
  );

  it.effect("control: un-armed proxy layer rotates normally (no family revoke)", () => {
    const auth = createAuthService(config);
    const reuseSpy = vi.spyOn(metrics, "metricSessionReuseDetected");
    const familyRevokedSpy = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    const { layer, realDb } = makeCasLosingLayer();

    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "cas-ok@example.com", "casok");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      reuseSpy.mockClear();
      familyRevokedSpy.mockClear();

      const refreshed = yield* auth.refreshTokens(tokens.refreshToken);
      expect(refreshed.refreshToken).not.toBe(tokens.refreshToken);

      const after = yield* Effect.tryPromise(() =>
        realDb.select().from(sessions).where(eq(sessions.accountId, profile.accountId)),
      );
      expect(after.length).toBe(1);

      expect(reuseSpy).not.toHaveBeenCalled();
      expect(familyRevokedSpy).not.toHaveBeenCalled();
    }).pipe(
      Effect.provide(layer),
      Effect.ensuring(
        Effect.sync(() => {
          reuseSpy.mockRestore();
          familyRevokedSpy.mockRestore();
        }),
      ),
    );
  });

  it.effect("reads D1's `meta.changes` shape — a real rotation is not mistaken for a race", () => {
    const auth = createAuthService(config);
    const rotationRaceSpy = vi.spyOn(metrics, "metricSessionRotationRace");
    const { layer, realDb } = makeD1ShapedLayer();

    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "d1-shape@example.com", "d1shape");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      rotationRaceSpy.mockClear();

      const refreshed = yield* auth.refreshTokens(tokens.refreshToken);
      expect(refreshed.refreshToken).not.toBe(tokens.refreshToken);

      const after = yield* Effect.tryPromise(() =>
        realDb.select().from(sessions).where(eq(sessions.accountId, profile.accountId)),
      );
      expect(after.length).toBe(1);

      expect(rotationRaceSpy).not.toHaveBeenCalled();

      const again = yield* auth.refreshTokens(refreshed.refreshToken);
      expect(again.refreshToken).not.toBe(refreshed.refreshToken);
    }).pipe(
      Effect.provide(layer),
      Effect.ensuring(Effect.sync(() => rotationRaceSpy.mockRestore())),
    );
  });
});

describe("a rotation and the requests that land between its statements", () => {
  function held() {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    return {
      layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
      hold: queries.hold,
      db,
      familyIds: (familyId: string) =>
        (
          sqlite.query("SELECT id FROM sessions WHERE family_id = ?").all(familyId) as {
            id: string;
          }[]
        ).map((row) => row.id),
    };
  }

  const signIn = (auth: ReturnType<typeof createAuthService>, email: string, handle: string) =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, email, handle);
      const { refreshToken } = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { familyId } = yield* auth.verifyRefreshToken(refreshToken);
      return { profile, refreshToken, familyId };
    });

  it.live("a replay's family revoke that lands while a refresh is held leaves no session", () => {
    const auth = createAuthService(config);
    const h = held();
    return Effect.gen(function* () {
      const { refreshToken: t0, familyId } = yield* signIn(auth, "fr-f1@example.com", "frf1");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;

      const insert = h.hold(/^insert into "sessions"/);
      const refresh = yield* Effect.forkChild(Effect.result(auth.refreshTokens(t1)));
      yield* Effect.promise(() => insert.reached);
      vi.setSystemTime(now().add(ROTATION_GRACE).add({ seconds: 1 }).epochMilliseconds);
      yield* Effect.result(auth.refreshTokens(t0));
      vi.useRealTimers();
      insert.release();

      expect((yield* Fiber.join(refresh))._tag).toBe("Failure");
      expect(h.familyIds(familyId)).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("of two grants of one token interleaved, one stands and the other leaves nothing", () => {
    const auth = createAuthService(config);
    const h = held();
    return Effect.gen(function* () {
      const { refreshToken, familyId } = yield* signIn(auth, "fr-f2@example.com", "frf2");

      const swap = h.hold(/^delete from "sessions"/);
      const first = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
      yield* Effect.promise(() => swap.reached);
      const second = yield* Effect.result(auth.refreshTokens(refreshToken));
      swap.release();
      const outcomes = [yield* Fiber.join(first), second];

      const won = outcomes.filter((o) => o._tag === "Success");
      expect(won).toHaveLength(1);
      const standing = won[0]!._tag === "Success" ? won[0]!.success.refreshToken : "";
      expect(h.familyIds(familyId)).toEqual([auth.hashSessionToken(standing)]);
      yield* auth.verifyRefreshToken(standing);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "a grant that a deletion's cancel overtakes, on an account with no passkey, mints nothing",
    () => {
      const auth = createAuthService(config);
      const h = held();
      return Effect.gen(function* () {
        const profile = yield* auth.registerProfile("fr-f4@example.com", "frf4");
        const { refreshToken } = yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );
        const hash = auth.hashSessionToken(refreshToken);
        const family = (yield* Effect.promise(() =>
          h.db.select({ familyId: sessions.familyId }).from(sessions).where(eq(sessions.id, hash)),
        ))[0]!.familyId;
        yield* requestErasure({
          accountId: profile.accountId,
          cancel: { sessionId: hash, familyId: family },
          heldHandleDigest: makeHeldHandleDigest(undefined),
        });

        const swap = h.hold(/^delete from "sessions"/);
        const grant = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
        yield* Effect.promise(() => swap.reached);
        expect(yield* cancelErasure(profile.accountId)).toEqual({ cancelled: true });
        swap.release();

        const outcome = yield* Fiber.join(grant);
        expect(outcome._tag).toBe("Failure");
        if (outcome._tag === "Failure") expect(outcome.failure.message).toBe(ROTATION_RACE_MESSAGE);
        expect(h.familyIds(family)).toEqual([hash]);
        const retry = yield* Effect.flip(auth.refreshTokens(refreshToken));
        expect(retry.message).toBe("Invalid or expired session");
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("a grant that loses its new row to a wipe leaves the old token able to rotate", () => {
    const auth = createAuthService(config);
    const h = held();
    return Effect.gen(function* () {
      const { refreshToken, familyId } = yield* signIn(auth, "fr-f3@example.com", "frf3");
      const oldHash = auth.hashSessionToken(refreshToken);

      const swap = h.hold(/^delete from "sessions"/);
      const lost = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
      yield* Effect.promise(() => swap.reached);
      yield* Effect.promise(() =>
        h.db.delete(sessions).where(and(eq(sessions.familyId, familyId), ne(sessions.id, oldHash))),
      );
      swap.release();

      const outcome = yield* Fiber.join(lost);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") expect(outcome.failure.message).toBe(ROTATION_RACE_MESSAGE);
      expect(h.familyIds(familyId)).toEqual([oldHash]);
      const records = yield* Effect.promise(() =>
        h.db.select().from(rotatedSessions).where(eq(rotatedSessions.tokenHash, oldHash)),
      );
      expect(records).toEqual([]);

      const startedAt = now().epochMilliseconds;
      const next = yield* auth.refreshTokens(refreshToken);
      yield* auth.verifyRefreshToken(next.refreshToken);
      const [record] = yield* Effect.promise(() =>
        h.db.select().from(rotatedSessions).where(eq(rotatedSessions.tokenHash, oldHash)),
      );
      expect(record!.rotatedAt).toBeGreaterThanOrEqual(startedAt);
    }).pipe(Effect.provide(h.layer));
  });
});
