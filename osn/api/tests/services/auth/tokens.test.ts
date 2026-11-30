import { it, expect, describe } from "@effect/vitest";
import { rotatedSessions, sessions, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { and, eq, lte } from "drizzle-orm";
import { Effect, Fiber, Layer, Logger } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeAll, vi } from "vitest";

import { ROTATION_RACE_MESSAGE, sessionStatusUnknown } from "../../../src/lib/grant-failure";
import * as metrics from "../../../src/metrics";
import { createAuthService } from "../../../src/services/auth";
import {
  RECOVERY_TOKEN_AUDIENCE,
  ROTATED_SESSION_SWEEP_CHUNK,
  ROTATED_SESSION_SWEEP_MAX_CHUNKS,
  ROTATED_SESSION_SWEEP_PAUSE_MS,
  ROTATION_GRACE_MS,
} from "../../../src/services/auth/constants";
import { hashSessionToken } from "../../../src/services/auth/helpers";
import { runRotatedSessionSweep } from "../../../src/services/auth/tokens";
import { makeTestAuthConfig } from "../../helpers/auth-config";
import { createCapturingTestLayer, createTestLayerWithSqlite } from "../../helpers/db";
import { holdQueries } from "../../helpers/held-query";
import { registerWithPasskey } from "../../helpers/passkey-row";

/**
 * Rotated-session reuse detection on the `rotated_sessions` table: the record
 * a rotation writes, what a replay of a rotated-out token does with it, how a
 * failure to write or read it surfaces, and the sweep that clears it — in
 * chunks, pausing between them, counted on the `osn.retention.*` metrics.
 *
 * bun:sqlite runs `commitBatch` statement by statement, so whether the two
 * inserts of a rotation commit together is proven on real D1 in
 * `tests/d1/rotated-sessions.test.ts`, not here.
 */

let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

afterEach(() => {
  vi.restoreAllMocks();
});

const REFRESH_TTL_MS = 2_592_000 * 1000;

/** Registers an account and opens one session on it. */
const signIn = (email: string, handle: string) =>
  Effect.gen(function* () {
    const profile = yield* registerWithPasskey(auth, email, handle);
    const tokens = yield* auth.issueTokens(
      profile.id,
      profile.accountId,
      profile.email,
      profile.handle,
      profile.displayName,
    );
    return { profile, refreshToken: tokens.refreshToken };
  });

/** Adds a non-default profile to the account. */
const addProfile = (accountId: string, handle: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const id = "usr_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const ts = new Date();
    yield* Effect.promise(() =>
      db.insert(users).values({
        id,
        accountId,
        handle,
        displayName: null,
        avatarUrl: null,
        isDefault: false,
        createdAt: ts,
        updatedAt: ts,
      }),
    );
    return id;
  });

/** The unverified payload of a JWT. */
const payloadOf = (jwt: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

describe("refreshTokens: the profile a grant names", () => {
  it.effect("mints for a profile the account owns, bound to the rotated session", () =>
    Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("named@example.com", "named");
      const second = yield* addProfile(profile.accountId, "named2");

      const next = yield* auth.refreshTokens(refreshToken, second);

      const claims = yield* auth.verifyAccessToken(next.accessToken);
      expect(claims.profileId).toBe(second);
      const bound = yield* auth.resolveSessionByBinding(
        profile.accountId,
        second,
        claims.sessionBinding!,
      );
      expect(bound).toBe(hashSessionToken(next.refreshToken));
    }).pipe(Effect.provide(createTestLayerWithSqlite().layer)),
  );

  it.effect("a grant naming no profile mints for the default profile", () =>
    Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("own@example.com", "own");
      yield* addProfile(profile.accountId, "own2");

      const next = yield* auth.refreshTokens(refreshToken);

      const claims = yield* auth.verifyAccessToken(next.accessToken);
      expect(claims.profileId).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayerWithSqlite().layer)),
  );

  /**
   * The grant was refused before anything rotated: the old session is still
   * there under its own id, no rotation record names it, and it renews.
   */
  const rotatedNothing = (
    sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"],
    refreshToken: string,
    renewAs?: string,
  ) =>
    Effect.gen(function* () {
      const oldHash = hashSessionToken(refreshToken);
      expect(sqlite.query("SELECT id FROM sessions WHERE id = ?").all(oldHash)).toHaveLength(1);
      expect(sqlite.query("SELECT token_hash FROM rotated_sessions").all()).toEqual([]);
      yield* auth.refreshTokens(refreshToken, renewAs);
    });

  it.effect("refuses another account's profile, and rotates nothing", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { refreshToken } = yield* signIn("own-f@example.com", "ownf");
      const stranger = yield* registerWithPasskey(auth, "stranger@example.com", "stranger");

      const error = yield* Effect.flip(auth.refreshTokens(refreshToken, stranger.id));

      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Invalid or expired session");
      // Counted apart from a dead cookie: the cookie is live, the grant refused.
      expect(metrics.classifyError(error)).toBe("forbidden");
      expect(sessionStatusUnknown(error)).toBe(false);
      yield* rotatedNothing(sqlite, refreshToken);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a profile the account has deleted, and rotates nothing", () => {
    const { layer, db, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("own-d@example.com", "ownd");
      const gone = yield* addProfile(profile.accountId, "ownd2");
      yield* Effect.promise(() => db.delete(users).where(eq(users.id, gone)));

      const error = yield* Effect.flip(auth.refreshTokens(refreshToken, gone));

      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Invalid or expired session");
      yield* rotatedNothing(sqlite, refreshToken);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a restricted recovery session another account's profile", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const user = yield* registerWithPasskey(auth, "foreign-rs@example.com", "foreignrs");
      const stranger = yield* registerWithPasskey(auth, "stranger-rs@example.com", "strangerrs");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const error = yield* Effect.flip(auth.refreshTokens(restricted.refreshToken, stranger.id));

      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Invalid or expired session");
      yield* rotatedNothing(sqlite, restricted.refreshToken);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "refuses a replaced cancel handle a grant naming no profile, and rotates nothing",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      return Effect.gen(function* () {
        const { profile, refreshToken } = yield* signIn("replaced@example.com", "replaced");
        sqlite.run("UPDATE sessions SET replaced_at = ? WHERE id = ?", [
          Math.floor(Date.now() / 1000),
          hashSessionToken(refreshToken),
        ]);

        const error = yield* Effect.flip(auth.refreshTokens(refreshToken));

        expect(error._tag).toBe("AuthError");
        expect(error.message).toBe("Invalid or expired session");
        expect(metrics.classifyError(error)).toBe("forbidden");
        expect(sessionStatusUnknown(error)).toBe(false);
        yield* rotatedNothing(sqlite, refreshToken, profile.id);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("sends the same statements for another account's profile as for a missing one", () => {
    // Equal work for both, so neither the answer nor its cost tells whether
    // a profile id exists on another account.
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { refreshToken } = yield* signIn("reads@example.com", "reads");
      const stranger = yield* registerWithPasskey(auth, "reads-other@example.com", "readsother");

      captured.length = 0;
      yield* Effect.flip(auth.refreshTokens(refreshToken, stranger.id));
      const foreign = captured.map((statement) => statement.sql);
      captured.length = 0;
      yield* Effect.flip(auth.refreshTokens(refreshToken, "usr_000000000000"));
      const missing = captured.map((statement) => statement.sql);

      expect(foreign.some((sql) => /from "users"/.test(sql))).toBe(true);
      expect(foreign).toEqual(missing);
    }).pipe(Effect.provide(layer));
  });

  /** The statements of a rotation, in the order `refreshTokens` runs them. */
  const ROTATION_STEPS: ReadonlyArray<{ readonly step: string; readonly pattern: RegExp }> = [
    { step: "insert of the new session", pattern: /^insert into "sessions"/ },
    { step: "rotation record", pattern: /^insert into "rotated_sessions"/ },
    { step: "swap", pattern: /^delete from "sessions"/ },
  ];

  for (const { step, pattern } of ROTATION_STEPS) {
    it.live(`hands out no token for a profile deleted while the grant is at its ${step}`, () => {
      const { db, sqlite, email } = createTestLayerWithSqlite();
      const queries = holdQueries(db);
      const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
      return Effect.gen(function* () {
        const { profile, refreshToken } = yield* signIn("mid-delete@example.com", "middelete");
        const second = yield* addProfile(profile.accountId, "middelete2");

        const held = queries.hold(pattern);
        const grant = yield* Effect.forkChild(
          Effect.result(auth.refreshTokens(refreshToken, second)),
        );
        yield* Effect.promise(() => held.reached);
        sqlite.run("DELETE FROM users WHERE id = ?", [second]);
        held.release();
        const outcome = yield* Fiber.join(grant);

        expect(outcome._tag).toBe("Failure");
        if (outcome._tag === "Failure") {
          expect(outcome.failure.message).toBe(ROTATION_RACE_MESSAGE);
        }
        const left = sqlite
          .query("SELECT id FROM sessions WHERE account_id = ?")
          .all(profile.accountId) as { id: string }[];
        expect(left.map((row) => row.id)).toEqual([hashSessionToken(refreshToken)]);
        expect(sqlite.query("SELECT token_hash FROM rotated_sessions").all()).toEqual([]);
        // The retry reads the profile gone, and is refused.
        const retry = yield* Effect.flip(auth.refreshTokens(refreshToken, second));
        expect(retry.message).toBe("Invalid or expired session");
      }).pipe(Effect.provide(layer));
    });
  }

  it.effect("a restricted recovery session ignores the profile it names", () =>
    Effect.gen(function* () {
      const user = yield* registerWithPasskey(auth, "named-rs@example.com", "namedrs");
      const second = yield* addProfile(user.accountId, "namedrs2");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const next = yield* auth.refreshTokens(restricted.refreshToken, second);

      const payload = payloadOf(next.accessToken);
      expect(payload["sub"]).toBe(user.id);
      expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(createTestLayerWithSqlite().layer)),
  );
});

describe("refreshTokens: the rotation record", () => {
  it.effect("writes one row for the rotated-out token, in its family, for a refresh TTL", () => {
    const { layer, db } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("record@example.com", "record");
      const [before] = yield* Effect.promise(() =>
        db.select().from(sessions).where(eq(sessions.accountId, profile.accountId)),
      );
      const startedAt = Date.now();

      yield* auth.refreshTokens(refreshToken);

      const rows = yield* Effect.promise(() => db.select().from(rotatedSessions));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tokenHash: hashSessionToken(refreshToken),
        familyId: before!.familyId,
        accountId: profile.accountId,
      });
      expect(rows[0]!.rotatedAt).toBeGreaterThanOrEqual(startedAt);
      expect(rows[0]!.expiresAt - rows[0]!.rotatedAt).toBe(REFRESH_TTL_MS);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "fails with a DatabaseError, which leaves the session marker up, when the write fails",
    () => {
      const { layer, db } = createTestLayerWithSqlite();
      return Effect.gen(function* () {
        const { profile, refreshToken } = yield* signIn("write-fail@example.com", "writefail");
        // A row already holding this token's hash makes the rotation's own
        // insert fail on the primary key.
        yield* Effect.promise(() =>
          db.insert(rotatedSessions).values({
            tokenHash: hashSessionToken(refreshToken),
            familyId: "sfam_other",
            accountId: profile.accountId,
            rotatedAt: 0,
            expiresAt: Date.now() + 60_000,
          }),
        );

        const error = yield* Effect.flip(auth.refreshTokens(refreshToken));

        expect(error._tag).toBe("DatabaseError");
        expect(sessionStatusUnknown(error)).toBe(true);
        // The record that failed this grant is not the grant's own, so its
        // clean-up leaves it.
        const records = yield* Effect.promise(() => db.select().from(rotatedSessions));
        expect(records.map((row) => row.familyId)).toEqual(["sfam_other"]);
      }).pipe(Effect.provide(layer));
    },
  );

  // The clean-up that removes the new row after a failed write can fail too,
  // on the statement-at-a-time driver; the row it leaves is held by no one.
  it.effect("logs at error, naming no session, when its new row cannot be removed", () => {
    const { layer, db, sqlite } = createTestLayerWithSqlite();
    const lines: { level: string; message: unknown; annotations: unknown }[] = [];
    const logged = Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        lines.push(line);
      }),
    ]);
    return Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "cleanup-fail@example.com", "cleanupfail");
      const { refreshToken } = yield* auth.issueRecoverySession(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        "otp",
      );
      // The record insert fails on its key, after the new row is in.
      yield* Effect.promise(() =>
        db.insert(rotatedSessions).values({
          tokenHash: hashSessionToken(refreshToken),
          familyId: "sfam_other",
          accountId: profile.accountId,
          rotatedAt: 0,
          expiresAt: Date.now() + 60_000,
        }),
      );
      // And the clean-up's delete of that row is refused.
      sqlite.run(
        `CREATE TRIGGER refuse_restricted_delete BEFORE DELETE ON sessions
         WHEN OLD.restricted_until IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      lines.length = 0;

      const error = yield* Effect.flip(auth.refreshTokens(refreshToken));

      expect(error._tag).toBe("DatabaseError");
      const errors = lines.filter((line) => line.level === "ERROR");
      expect(errors.map((line) => [String(line.message), line.annotations])).toEqual([
        [
          "Refresh rotation could not remove its own new session after a failed write",
          { restricted: "true" },
        ],
      ]);
      const left = sqlite
        .query("SELECT id FROM sessions WHERE account_id = ?")
        .all(profile.accountId) as { id: string }[];
      expect(left).toHaveLength(2);
      const written = JSON.stringify(lines);
      for (const secret of [profile.accountId, ...left.map((row) => row.id)]) {
        expect(written).not.toContain(secret);
      }
    }).pipe(Effect.provide(layer), Effect.provide(logged));
  });

  // On the statement-at-a-time driver the swap can fail after the record is
  // in; the grant then removes the record with its new row, so the device's
  // next grant of the same token can write it again.
  it.live("a swap that fails after its record lands leaves the token able to rotate", () => {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("swap-fail@example.com", "swapfail");
      const oldHash = hashSessionToken(refreshToken);
      const records = () =>
        sqlite.query("SELECT token_hash FROM rotated_sessions WHERE token_hash = ?").all(oldHash);

      const swap = queries.hold(/^delete from "sessions"/);
      const failing = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
      yield* Effect.promise(() => swap.reached);
      // The record is in, and the swap that comes next is refused.
      expect(records()).toHaveLength(1);
      sqlite.run(
        `CREATE TRIGGER refuse_swap BEFORE DELETE ON sessions
         WHEN OLD.id = '${oldHash}' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      swap.release();
      const outcome = yield* Fiber.join(failing);
      sqlite.run("DROP TRIGGER refuse_swap");

      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") expect(outcome.failure._tag).toBe("DatabaseError");
      expect(records()).toEqual([]);
      const left = sqlite
        .query("SELECT id FROM sessions WHERE account_id = ?")
        .all(profile.accountId) as { id: string }[];
      expect(left.map((row) => row.id)).toEqual([oldHash]);

      // The device's next grant rotates the token it still holds.
      const next = yield* auth.refreshTokens(refreshToken);
      yield* auth.verifyRefreshToken(next.refreshToken);
    }).pipe(Effect.provide(layer));
  });

  it.effect("logs at error, naming no session, when its record cannot be removed", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const lines: { level: string; message: unknown; annotations: unknown }[] = [];
    const logged = Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        lines.push(line);
      }),
    ]);
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("record-left@example.com", "recordleft");
      const oldHash = hashSessionToken(refreshToken);
      // The swap is refused after the record lands, and so is the clean-up's
      // delete of that record.
      sqlite.run(
        `CREATE TRIGGER refuse_swap BEFORE DELETE ON sessions
         WHEN OLD.id = '${oldHash}' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      sqlite.run(
        `CREATE TRIGGER refuse_record_delete BEFORE DELETE ON rotated_sessions
         BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      lines.length = 0;

      const error = yield* Effect.flip(auth.refreshTokens(refreshToken));

      expect(error._tag).toBe("DatabaseError");
      const errors = lines.filter((line) => line.level === "ERROR");
      expect(errors.map((line) => [String(line.message), line.annotations])).toEqual([
        [
          "Refresh rotation could not remove its own rotation record after a failed write",
          { restricted: "false" },
        ],
      ]);
      const written = JSON.stringify(lines);
      for (const secret of [profile.accountId, oldHash, refreshToken]) {
        expect(written).not.toContain(secret);
      }
    }).pipe(Effect.provide(layer), Effect.provide(logged));
  });
});

describe("refreshTokens: a replayed rotated-out token", () => {
  it.effect("outside the grace window revokes the family and its rotation records", () => {
    const { layer, db } = createTestLayerWithSqlite();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { profile, refreshToken: t0 } = yield* signIn("reuse@example.com", "reuse");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;
      const t2 = (yield* auth.refreshTokens(t1)).refreshToken;
      yield* Effect.promise(() =>
        db.update(rotatedSessions).set({ rotatedAt: Date.now() - ROTATION_GRACE_MS - 1 }),
      );

      const error = yield* Effect.flip(auth.refreshTokens(t0));

      expect(error._tag).toBe("AuthError");
      expect(error.message).toBe("Invalid or expired session");
      const live = yield* Effect.flip(auth.verifyRefreshToken(t2));
      expect(live._tag).toBe("AuthError");
      const left = yield* Effect.promise(() =>
        db.select().from(rotatedSessions).where(eq(rotatedSessions.accountId, profile.accountId)),
      );
      expect(left).toEqual([]);
      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("revokes only its own family", () => {
    const { layer, db } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile, refreshToken: a0 } = yield* signIn("two-fam@example.com", "twofam");
      const b0 = (yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )).refreshToken;
      yield* auth.refreshTokens(a0);
      const b1 = (yield* auth.refreshTokens(b0)).refreshToken;
      yield* Effect.promise(() => db.update(rotatedSessions).set({ rotatedAt: 0 }));

      yield* Effect.flip(auth.refreshTokens(a0));

      const stillLive = yield* auth.verifyRefreshToken(b1);
      expect(stillLive.accountId).toBe(profile.accountId);
      const left = yield* Effect.promise(() => db.select().from(rotatedSessions));
      expect(left.map((r) => r.tokenHash)).toEqual([hashSessionToken(b0)]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("counts a family revoke, and warns, only when the revoke removed a session", () => {
    const { layer, db } = createTestLayerWithSqlite();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    const lines: { level: string; message: unknown }[] = [];
    const logged = Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        lines.push(line);
      }),
    ]);
    const warnings = () =>
      lines.filter(
        (line) =>
          line.level === "WARN" && String(line.message).includes("Session token reuse detected"),
      );
    return Effect.gen(function* () {
      const { profile, refreshToken: t0 } = yield* signIn("reuse-gone@example.com", "reusegone");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;
      // Revoked by handle: the family's sessions go, its records stay.
      yield* auth.revokeAccountSession(profile.accountId, hashSessionToken(t1).slice(0, 16), null);
      const u0 = (yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )).refreshToken;
      const u1 = (yield* auth.refreshTokens(u0)).refreshToken;
      yield* Effect.promise(() =>
        db.update(rotatedSessions).set({ rotatedAt: Date.now() - ROTATION_GRACE_MS - 1 }),
      );

      yield* Effect.flip(auth.refreshTokens(t0));
      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).not.toHaveBeenCalled();
      expect(warnings()).toEqual([]);

      yield* Effect.flip(auth.refreshTokens(u0));
      expect(reuse).toHaveBeenCalledTimes(2);
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(warnings()).toHaveLength(1);
      expect((yield* Effect.flip(auth.verifyRefreshToken(u1)))._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer), Effect.provide(logged));
  });

  it.effect("is not reuse once its record has expired", () => {
    const { layer, db } = createTestLayerWithSqlite();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    return Effect.gen(function* () {
      const { refreshToken: t0 } = yield* signIn("expired-rec@example.com", "expiredrec");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;
      yield* Effect.promise(() =>
        db.update(rotatedSessions).set({ rotatedAt: 0, expiresAt: Date.now() - 1 }),
      );

      const error = yield* Effect.flip(auth.refreshTokens(t0));

      expect(error._tag).toBe("AuthError");
      const live = yield* auth.verifyRefreshToken(t1);
      expect(live.familyId).toBeTruthy();
      expect(reuse).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });

  it.effect("searches an index for every statement it sends to rotated_sessions", () => {
    const { layer, db, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { refreshToken: t0 } = yield* signIn("plan@example.com", "plan");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;
      yield* auth.refreshTokens(t1);
      yield* Effect.promise(() => db.update(rotatedSessions).set({ rotatedAt: 0 }));
      captured.length = 0;

      yield* Effect.flip(auth.refreshTokens(t0));

      const onTable = captured.filter(
        (s) => /"rotated_sessions"/.test(s.sql) && /^\s*(select|delete)/i.test(s.sql),
      );
      // The record read, then the family's records deleted.
      expect(onTable.map((s) => s.sql.trim().split(/\s+/)[0]!.toLowerCase())).toEqual([
        "select",
        "delete",
      ]);
      for (const { sql, params } of onTable) {
        const plan = db.$client
          .query(`EXPLAIN QUERY PLAN ${sql}`)
          .all(...(params as never[])) as Array<{ detail: string }>;
        const details = plan.map((row) => row.detail);
        expect(details.some((d) => d.startsWith("SEARCH rotated_sessions USING"))).toBe(true);
        expect(details.filter((d) => /^SCAN rotated_sessions\b/.test(d))).toEqual([]);
      }
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails with a DatabaseError and revokes nothing when the record cannot be read", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { refreshToken: t0 } = yield* signIn("read-fail@example.com", "readfail");
      const t1 = (yield* auth.refreshTokens(t0)).refreshToken;
      sqlite.run("DROP TABLE rotated_sessions");

      const error = yield* Effect.flip(auth.refreshTokens(t0));

      expect(error._tag).toBe("DatabaseError");
      const live = yield* auth.verifyRefreshToken(t1);
      expect(live.familyId).toBeTruthy();
      expect(revoked).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  });
});

describe("runRotatedSessionSweep", () => {
  /** Inserts `count` rotation records for one account, all expiring at `expiresAt`. */
  const seed = (
    sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"],
    accountId: string,
    prefix: string,
    count: number,
    expiresAt: number,
  ) =>
    sqlite.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO rotated_sessions (token_hash, family_id, account_id, rotated_at, expires_at)
       SELECT ? || i, 'sfam_seed', ?, 0, ? FROM n`,
      [count, prefix, accountId, expiresAt],
    );

  it.effect("deletes expired records and keeps live ones", () => {
    const { layer, db, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile } = yield* signIn("sweep@example.com", "sweep");
      const nowMs = 1_000_000;
      seed(sqlite, profile.accountId, "dead_", 3, nowMs - 1);
      seed(sqlite, profile.accountId, "edge_", 1, nowMs);
      seed(sqlite, profile.accountId, "live_", 2, nowMs + 1);

      const result = yield* runRotatedSessionSweep({ nowMs });

      expect(result.deleted).toBe(4);
      const left = yield* Effect.promise(() => db.select().from(rotatedSessions));
      expect(left.map((r) => r.tokenHash).toSorted()).toEqual(["live_1", "live_2"]);
    }).pipe(Effect.provide(layer));
  });

  /** Rows left in `rotated_sessions`, or -1 once the table is gone. */
  const rowsLeft = (sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"]): number => {
    try {
      return (sqlite.query("SELECT COUNT(*) AS n FROM rotated_sessions").get() as { n: number }).n;
    } catch {
      return -1;
    }
  };

  /**
   * Gives the sweep turns until `done` holds, at most 100. A bun:sqlite chunk
   * delete settles in a few microtasks, and each turn runs every one queued.
   */
  const until = (done: () => boolean) =>
    Effect.gen(function* () {
      for (let i = 0; i < 100 && !done(); i++) yield* Effect.yieldNow;
    });

  /** Enough turns for the sweep to reach its next pause. */
  const settle = Effect.gen(function* () {
    for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
  });

  /**
   * Runs one sweep on the test clock. Each time the sweep stops deleting and
   * waits, the clock moves on by one pause, and the pause is counted; a sweep
   * that waited without needing to (after its last chunk) is counted too.
   * `atPauseEnd` runs just before each pause ends.
   */
  const sweepCountingPauses = (
    sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"],
    nowMs: number,
    atPauseEnd: () => void = () => {},
  ) =>
    Effect.gen(function* () {
      let finished = false;
      const fiber = yield* Effect.forkChild(
        runRotatedSessionSweep({ nowMs }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              finished = true;
            }),
          ),
        ),
      );
      let pauses = 0;
      let seen = rowsLeft(sqlite);
      for (;;) {
        yield* until(() => finished || rowsLeft(sqlite) !== seen);
        yield* settle;
        if (finished) break;
        seen = rowsLeft(sqlite);
        // Nothing more is deleted until the pause has passed.
        yield* TestClock.adjust(ROTATED_SESSION_SWEEP_PAUSE_MS - 1);
        yield* settle;
        expect(rowsLeft(sqlite)).toBe(seen);
        expect(finished).toBe(false);
        atPauseEnd();
        yield* TestClock.adjust(1);
        pauses++;
      }
      return { exit: yield* Fiber.await(fiber), pauses };
    });

  it.effect("deletes at most its chunk limit per run, and the rest on the next", () => {
    const { layer, db, sqlite } = createTestLayerWithSqlite();
    const cap = ROTATED_SESSION_SWEEP_CHUNK * ROTATED_SESSION_SWEEP_MAX_CHUNKS;
    return Effect.gen(function* () {
      const { profile } = yield* signIn("sweep-cap@example.com", "sweepcap");
      const nowMs = 1_000_000;
      seed(sqlite, profile.accountId, "dead_", cap + 200, nowMs - 1);
      seed(sqlite, profile.accountId, "live_", 1, nowMs + 1);

      const first = yield* sweepCountingPauses(sqlite, nowMs);
      expect(first.exit).toMatchObject({ _tag: "Success", value: { deleted: cap } });
      // One pause between each two chunks, none after the tenth.
      expect(first.pauses).toBe(ROTATED_SESSION_SWEEP_MAX_CHUNKS - 1);
      const expiredLeft = yield* Effect.promise(() =>
        db.select().from(rotatedSessions).where(lte(rotatedSessions.expiresAt, nowMs)),
      );
      expect(expiredLeft).toHaveLength(200);

      // A short chunk is the last: no pause after it.
      const second = yield* sweepCountingPauses(sqlite, nowMs);
      expect(second.exit).toMatchObject({ _tag: "Success", value: { deleted: 200 } });
      expect(second.pauses).toBe(0);
      const left = yield* Effect.promise(() =>
        db
          .select()
          .from(rotatedSessions)
          .where(and(eq(rotatedSessions.accountId, profile.accountId))),
      );
      expect(left.map((r) => r.tokenHash)).toEqual(["live_1"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("counts each pass's deleted rows and its time, pauses included, by table", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const recorded = vi.spyOn(metrics, "metricRetentionSweep");
    return Effect.gen(function* () {
      const { profile } = yield* signIn("sweep-metric@example.com", "sweepmetric");
      const nowMs = 1_000_000;
      seed(sqlite, profile.accountId, "dead_", 2 * ROTATED_SESSION_SWEEP_CHUNK + 1, nowMs - 1);

      const { exit, pauses } = yield* sweepCountingPauses(sqlite, nowMs);

      expect(exit._tag).toBe("Success");
      expect(pauses).toBe(2);
      expect(recorded.mock.calls).toEqual([
        [
          "rotated_sessions",
          2 * ROTATED_SESSION_SWEEP_CHUNK + 1,
          (2 * ROTATED_SESSION_SWEEP_PAUSE_MS) / 1000,
        ],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("still counts the rows earlier chunks deleted when a later chunk fails", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const recorded = vi.spyOn(metrics, "metricRetentionSweep");
    return Effect.gen(function* () {
      const { profile } = yield* signIn("sweep-fail@example.com", "sweepfail");
      const nowMs = 1_000_000;
      seed(sqlite, profile.accountId, "dead_", 2 * ROTATED_SESSION_SWEEP_CHUNK, nowMs - 1);

      // The table goes away during the first pause, so the second chunk fails.
      const { exit } = yield* sweepCountingPauses(sqlite, nowMs, () =>
        sqlite.run("DROP TABLE rotated_sessions"),
      );

      expect(exit).toMatchObject({ _tag: "Failure" });
      expect(JSON.stringify(exit)).toContain("DatabaseError");
      expect(recorded.mock.calls).toEqual([
        ["rotated_sessions", ROTATED_SESSION_SWEEP_CHUNK, ROTATED_SESSION_SWEEP_PAUSE_MS / 1000],
      ]);
    }).pipe(Effect.provide(layer));
  });
});

describe("verifyRefreshToken: an expired session's delete", () => {
  it.live("leaves a session that another verify of the token extended since", () => {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    const expiryOf = (id: string) =>
      (
        sqlite.query("SELECT expires_at AS expiresAt FROM sessions WHERE id = ?").get(id) as {
          expiresAt: number;
        } | null
      )?.expiresAt;
    return Effect.gen(function* () {
      const { refreshToken } = yield* signIn("expiry-race@example.com", "expiryrace");
      const id = hashSessionToken(refreshToken);
      const expiresAt = expiryOf(id)!;

      // One verify reads the session at its expiry second and is held at its delete.
      const clock = vi.spyOn(Date, "now").mockReturnValue(expiresAt * 1000);
      const remove = queries.hold(/^delete from "sessions"/);
      const late = yield* Effect.forkChild(Effect.result(auth.verifyRefreshToken(refreshToken)));
      yield* Effect.promise(() => remove.reached);

      // Another, a second earlier, finds it live and extends it.
      clock.mockReturnValue((expiresAt - 1) * 1000);
      yield* auth.verifyRefreshToken(refreshToken);
      remove.release();

      expect((yield* Fiber.join(late))._tag).toBe("Failure");
      expect(expiryOf(id)).toBeGreaterThan(expiresAt);
    }).pipe(Effect.provide(layer));
  });
});
