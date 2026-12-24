import { it, expect, describe } from "@effect/vitest";
import { sessions as sessionRows } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { EmailService } from "@shared/email";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer, Logger } from "effect";
import { afterEach, beforeAll, vi } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { ROTATION_RACE_MESSAGE } from "../../src/lib/grant-failure";
import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import * as metrics from "../../src/metrics";
import * as accountErasure from "../../src/services/account-erasure";
import { createAuthService } from "../../src/services/auth";
import { ROTATION_GRACE } from "../../src/services/auth/constants";
import { sessionHandleFromHash } from "../../src/services/auth/helpers";
import { makeTestAuthConfig } from "../helpers/auth-config";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithSqlite,
} from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey } from "../helpers/passkey-row";
import { confirmedEmailChange, profileOf } from "../helpers/step-up-link";
import { mintStepUpToken } from "../helpers/step-up-session";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

describe("listAccountSessions", () => {
  it.effect("returns all sessions for the account and flags the caller's current one", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "list-s@example.com", "lists");
      const t1 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        { uaLabel: "Firefox on macOS" },
      );
      const t2 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        { uaLabel: "Safari on iOS" },
      );

      const currentHash = auth.hashSessionToken(t1.refreshToken);
      const { sessions } = yield* auth.listAccountSessions(profile.accountId, currentHash);
      expect(sessions).toHaveLength(2);
      expect(sessions.some((s) => s.isCurrent)).toBe(true);
      expect(sessions.filter((s) => s.isCurrent).map((s) => s.id)).toEqual([
        sessionHandleFromHash(currentHash),
      ]);
      expect(sessions.every((s) => /^[0-9a-f]{16}$/.test(s.id))).toBe(true);
      expect(sessions.map((s) => s.uaLabel).toSorted()).toEqual([
        "Firefox on macOS",
        "Safari on iOS",
      ]);
      const other = sessionHandleFromHash(auth.hashSessionToken(t2.refreshToken));
      expect(sessions.find((s) => s.id === other)?.uaLabel).toBe("Safari on iOS");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("lists when the device signed in, which a refresh keeps", () =>
    Effect.gen(function* () {
      const { layer, sqlite } = createTestLayerWithSqlite();
      return yield* Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "list-signin@example.com", "listsignin");
        const me = (yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        )).refreshToken;
        const signedIn = toEpochSeconds(now()) - 3 * 86_400;
        sqlite
          .query("UPDATE sessions SET authenticated_at = ?, created_at = ? WHERE account_id = ?")
          .run(signedIn, signedIn, profile.accountId);
        const refreshed = yield* auth.refreshTokens(me);

        const { sessions } = yield* auth.listAccountSessions(
          profile.accountId,
          auth.hashSessionToken(refreshed.refreshToken),
        );

        expect(sessions).toHaveLength(1);
        expect(sessions[0]!.signedInAt).toBe(signedIn);
        expect(sessions[0]).not.toHaveProperty("createdAt");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("lists a row with no sign-in time by when the row was written", () =>
    Effect.gen(function* () {
      const { layer, sqlite } = createTestLayerWithSqlite();
      return yield* Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "list-old@example.com", "listold");
        yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );
        const written = toEpochSeconds(now()) - 86_400;
        sqlite
          .query("UPDATE sessions SET authenticated_at = NULL, created_at = ? WHERE account_id = ?")
          .run(written, profile.accountId);

        const { sessions } = yield* auth.listAccountSessions(profile.accountId, null);

        expect(sessions.map((s) => s.signedInAt)).toEqual([written]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("lists no session past its expiry", () =>
    Effect.gen(function* () {
      const { layer, sqlite } = createTestLayerWithSqlite();
      return yield* Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "list-expired@example.com", "listexp");
        const open = (uaLabel: string) =>
          auth.issueTokens(
            profile.id,
            profile.accountId,
            profile.email,
            profile.handle,
            profile.displayName,
            undefined,
            { uaLabel },
          );
        const lapsed = (yield* open("Lapsed laptop")).refreshToken;
        yield* open("Live phone");
        sqlite
          .query("UPDATE sessions SET expires_at = ? WHERE id = ?")
          .run(toEpochSeconds(now()) - 1, auth.hashSessionToken(lapsed));

        const { sessions } = yield* auth.listAccountSessions(profile.accountId, null);

        expect(sessions.map((s) => s.uaLabel)).toEqual(["Live phone"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("does not expose sessions from other accounts", () =>
    Effect.gen(function* () {
      const alice = yield* registerWithPasskey(auth, "list-a@example.com", "lista");
      const bob = yield* registerWithPasskey(auth, "list-b@example.com", "listb");
      yield* auth.issueTokens(
        alice.id,
        alice.accountId,
        alice.email,
        alice.handle,
        alice.displayName,
      );
      yield* auth.issueTokens(bob.id, bob.accountId, bob.email, bob.handle, bob.displayName);

      const { sessions } = yield* auth.listAccountSessions(alice.accountId, null);
      expect(sessions).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a cookie the device has refreshed past still flags the device's session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "list-past@example.com", "listpast");
      const open = () =>
        auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );
      const me = (yield* open()).refreshToken;
      const other = (yield* open()).refreshToken;
      const refreshed = yield* auth.refreshTokens(me);

      const { sessions } = yield* auth.listAccountSessions(
        profile.accountId,
        auth.hashSessionToken(me),
      );

      const handle = (token: string) => auth.hashSessionToken(token).slice(0, 16);
      expect(sessions.filter((s) => s.isCurrent).map((s) => s.id)).toEqual([
        handle(refreshed.refreshToken),
      ]);
      expect(sessions.find((s) => s.id === handle(other))?.isCurrent).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a cookie rotated past by more than the grace window flags no session", () =>
    Effect.gen(function* () {
      const { layer, sqlite } = createTestLayerWithSqlite();
      return yield* Effect.gen(function* () {
        const profile = yield* registerWithPasskey(auth, "list-stale@example.com", "liststale");
        const me = (yield* auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        )).refreshToken;
        yield* auth.refreshTokens(me);
        sqlite
          .query("UPDATE rotated_sessions SET rotated_at = ?")
          .run(now().subtract(ROTATION_GRACE).epochMilliseconds - 1);

        const { sessions } = yield* auth.listAccountSessions(
          profile.accountId,
          auth.hashSessionToken(me),
        );

        expect(sessions).toHaveLength(1);
        expect(sessions.some((s) => s.isCurrent)).toBe(false);
      }).pipe(Effect.provide(layer));
    }),
  );

  for (const [elapsed, flagged] of [
    [ROTATION_GRACE.total("milliseconds"), false],
    [ROTATION_GRACE.total("milliseconds") - 1, true],
  ] as const) {
    it.effect(
      `a cookie rotated past ${elapsed} ms ago ${flagged ? "flags" : "flags no"} session`,
      () =>
        Effect.gen(function* () {
          const { layer, sqlite } = createTestLayerWithSqlite();
          return yield* Effect.gen(function* () {
            vi.setSystemTime(1_767_225_600_789);
            const profile = yield* registerWithPasskey(
              auth,
              `list-edge${elapsed}@example.com`,
              `listedge${elapsed}`,
            );
            const me = (yield* auth.issueTokens(
              profile.id,
              profile.accountId,
              profile.email,
              profile.handle,
              profile.displayName,
            )).refreshToken;
            yield* auth.refreshTokens(me);
            sqlite
              .query("UPDATE rotated_sessions SET rotated_at = ?")
              .run(now().epochMilliseconds - elapsed);

            const { sessions } = yield* auth.listAccountSessions(
              profile.accountId,
              auth.hashSessionToken(me),
            );

            expect(sessions).toHaveLength(1);
            expect(sessions.some((s) => s.isCurrent)).toBe(flagged);
          }).pipe(Effect.provide(layer), Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
        }),
    );
  }

  it.effect("a cookie rotated past within the grace window flags the live session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "list-tabs@example.com", "listtabs");
      const me = (yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )).refreshToken;
      const refreshed = yield* auth.refreshTokens(me);

      const { sessions } = yield* auth.listAccountSessions(
        profile.accountId,
        auth.hashSessionToken(me),
      );

      expect(sessions.filter((s) => s.isCurrent).map((s) => s.id)).toEqual([
        auth.hashSessionToken(refreshed.refreshToken).slice(0, 16),
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("revokeAccountSession", () => {
  it.effect("revokes a non-current session and leaves the current one intact", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "rev-s@example.com", "revs");
      const me = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const other = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const meHash = auth.hashSessionToken(me.refreshToken);
      const otherHash = auth.hashSessionToken(other.refreshToken);

      const result = yield* auth.revokeAccountSession(
        profile.accountId,
        otherHash.slice(0, 16),
        meHash,
      );
      expect(result.revokedSelf).toBe(false);

      yield* auth.verifyRefreshToken(me.refreshToken);
      const err = yield* Effect.flip(auth.verifyRefreshToken(other.refreshToken));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("revoking your own session reports revokedSelf=true", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "rev-me@example.com", "revme");
      const me = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const meHash = auth.hashSessionToken(me.refreshToken);
      const result = yield* auth.revokeAccountSession(
        profile.accountId,
        meHash.slice(0, 16),
        meHash,
      );
      expect(result.revokedSelf).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("silently ignores a handle that doesn't belong to the caller's account", () =>
    Effect.gen(function* () {
      const alice = yield* registerWithPasskey(auth, "rev-a@example.com", "reva");
      const bob = yield* registerWithPasskey(auth, "rev-b@example.com", "revb");
      const bobSess = yield* auth.issueTokens(
        bob.id,
        bob.accountId,
        bob.email,
        bob.handle,
        bob.displayName,
      );
      const bobHandle = auth.hashSessionToken(bobSess.refreshToken).slice(0, 16);
      const result = yield* auth.revokeAccountSession(alice.accountId, bobHandle, null);
      expect(result.revokedSelf).toBe(false);
      yield* auth.verifyRefreshToken(bobSess.refreshToken);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("session metadata carry-through on rotation", () => {
  it.effect("refreshTokens copies uaLabel to the rotated session row", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "rot-meta@example.com", "rotmeta");
      const original = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        { uaLabel: "Firefox on macOS" },
      );

      const rotated = yield* auth.refreshTokens(original.refreshToken);

      const { sessions } = yield* auth.listAccountSessions(
        profile.accountId,
        auth.hashSessionToken(rotated.refreshToken),
      );
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.uaLabel).toBe("Firefox on macOS");
      expect(sessions[0]!.isCurrent).toBe(true);
      expect(sessions[0]!.lastUsedAt).not.toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("revokeAllOtherAccountSessions", () => {
  it.effect("keeps the current session and kills the rest", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "revall@example.com", "revall");
      const me = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const other1 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const other2 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      yield* auth.revokeAllOtherAccountSessions(
        profile.accountId,
        auth.hashSessionToken(me.refreshToken),
      );
      yield* auth.verifyRefreshToken(me.refreshToken);
      const e1 = yield* Effect.flip(auth.verifyRefreshToken(other1.refreshToken));
      const e2 = yield* Effect.flip(auth.verifyRefreshToken(other2.refreshToken));
      expect(e1._tag).toBe("AuthError");
      expect(e2._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("revoke holds against a refresh", () => {
  function held() {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    return {
      layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
      hold: queries.hold,
      familyOf: (refreshToken: string) =>
        (
          sqlite
            .query("SELECT family_id AS familyId FROM sessions WHERE id = ?")
            .get(auth.hashSessionToken(refreshToken)) as { familyId: string } | null
        )?.familyId,
      familyRows: (familyId: string) =>
        (
          sqlite.query("SELECT COUNT(*) AS n FROM sessions WHERE family_id = ?").get(familyId) as {
            n: number;
          }
        ).n,
    };
  }

  const signIn = (email: string, handle: string) =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, email, handle);
      const { refreshToken } = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      return { profile, refreshToken };
    });

  const dead = (refreshToken: string) =>
    Effect.result(auth.verifyRefreshToken(refreshToken)).pipe(
      Effect.map((outcome) => outcome._tag === "Failure"),
    );

  it.live("a refresh that lands while the revoke is held at its delete is revoked too", () => {
    const h = held();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("rv-r1@example.com", "rvr1");
      const familyId = h.familyOf(refreshToken)!;
      const handle = auth.hashSessionToken(refreshToken).slice(0, 16);

      const remove = h.hold(/^delete from "sessions"/);
      const revoke = yield* Effect.forkChild(
        Effect.result(auth.revokeAccountSession(profile.accountId, handle, null)),
      );
      yield* Effect.promise(() => remove.reached);
      const refreshed = yield* auth.refreshTokens(refreshToken);
      remove.release();

      expect((yield* Fiber.join(revoke))._tag).toBe("Success");
      expect(yield* dead(refreshed.refreshToken)).toBe(true);
      expect(h.familyRows(familyId)).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a revoke that lands while a refresh is held at its insert leaves no session", () => {
    const h = held();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("rv-r2@example.com", "rvr2");
      const familyId = h.familyOf(refreshToken)!;
      const handle = auth.hashSessionToken(refreshToken).slice(0, 16);

      const insert = h.hold(/^insert into "sessions"/);
      const refresh = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
      yield* Effect.promise(() => insert.reached);
      yield* auth.revokeAccountSession(profile.accountId, handle, null);
      insert.release();

      expect((yield* Fiber.join(refresh))._tag).toBe("Failure");
      expect(h.familyRows(familyId)).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a revoke that lands while a refresh is held at its delete leaves no session", () => {
    const h = held();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("rv-r3@example.com", "rvr3");
      const familyId = h.familyOf(refreshToken)!;
      const handle = auth.hashSessionToken(refreshToken).slice(0, 16);

      const remove = h.hold(/^delete from "sessions"/);
      const refresh = yield* Effect.forkChild(Effect.result(auth.refreshTokens(refreshToken)));
      yield* Effect.promise(() => remove.reached);
      yield* auth.revokeAccountSession(profile.accountId, handle, null);
      remove.release();

      const outcome = yield* Fiber.join(refresh);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") expect(outcome.failure.message).toBe(ROTATION_RACE_MESSAGE);
      expect(h.familyRows(familyId)).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });

  it.effect("a handle the device has rotated away from since the list still revokes it", () =>
    Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("rv-r4@example.com", "rvr4");
      const { sessions: listed } = yield* auth.listAccountSessions(profile.accountId, null);
      expect(listed).toHaveLength(1);

      const refreshed = yield* auth.refreshTokens(refreshToken);
      const result = yield* auth.revokeAccountSession(profile.accountId, listed[0]!.id, null);

      expect(result.revokedSelf).toBe(false);
      expect(yield* dead(refreshed.refreshToken)).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a handle from another account's rotated-out token revokes nothing", () =>
    Effect.gen(function* () {
      const alice = yield* signIn("rv-r6a@example.com", "rvr6a");
      const bob = yield* signIn("rv-r6b@example.com", "rvr6b");
      const bobHandle = auth.hashSessionToken(bob.refreshToken).slice(0, 16);
      const bobNow = yield* auth.refreshTokens(bob.refreshToken);

      const result = yield* auth.revokeAccountSession(alice.profile.accountId, bobHandle, null);

      expect(result.revokedSelf).toBe(false);
      expect(yield* dead(bobNow.refreshToken)).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("searches each table by its key range, never a scan", () => {
    const { layer, db, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { profile, refreshToken } = yield* signIn("rv-r7@example.com", "rvr7");
      const handle = auth.hashSessionToken(refreshToken).slice(0, 16);
      yield* auth.refreshTokens(refreshToken);
      captured.length = 0;

      yield* auth.revokeAccountSession(profile.accountId, handle, null);

      const removal = captured.find((s) => /^\s*delete from "sessions"/i.test(s.sql));
      expect(removal).toBeDefined();
      const details = (
        db.$client
          .query(`EXPLAIN QUERY PLAN ${removal!.sql}`)
          .all(...(removal!.params as never[])) as Array<{ detail: string }>
      ).map((row) => row.detail);
      expect(
        details.some((d) =>
          /^SEARCH rotated_sessions USING .*\(token_hash>\? AND token_hash<\?\)/.test(d),
        ),
      ).toBe(true);
      expect(details.some((d) => /^SEARCH sessions USING .*\(id>\? AND id<\?\)/.test(d))).toBe(
        true,
      );
      expect(details.filter((d) => /^SCAN (rotated_sessions|sessions)\b/.test(d))).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});

describe("account-wide deletes keep the caller's device across its own refresh", () => {
  function held() {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    return {
      layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
      hold: queries.hold,
      sqlite,
      recorded: () => email.recorded(),
    };
  }
  type Held = ReturnType<typeof held>;

  const twoDevices = (handle: string) =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, `${handle}@example.com`, handle);
      const open = () =>
        auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );
      const me = (yield* open()).refreshToken;
      const otherFirst = (yield* open()).refreshToken;
      const other = (yield* auth.refreshTokens(otherFirst)).refreshToken;
      return { profile, me, otherFirst, other };
    });

  type Profile = { readonly accountId: string; readonly email: string };

  const sites: ReadonlyArray<{
    readonly name: string;
    readonly records: boolean;
    readonly prepare: (
      profile: Profile,
      h: Held,
    ) => Effect.Effect<
      (callerHash: string) => Effect.Effect<unknown, unknown, Db | EmailService>,
      unknown,
      Db | EmailService
    >;
  }> = [
    {
      name: "sign out everywhere else",
      records: false,
      prepare: (profile) =>
        Effect.succeed((hash: string) =>
          auth.revokeAllOtherAccountSessions(profile.accountId, hash),
        ),
    },
    {
      name: "passkey add and delete",
      records: false,
      prepare: (profile) =>
        Effect.succeed((hash: string) =>
          auth.invalidateOtherAccountSessions(profile.accountId, hash),
        ),
    },
    {
      name: "email change",
      records: false,
      prepare: (profile, h) =>
        Effect.gen(function* () {
          const stepUp = yield* mintStepUpToken(auth, profile.accountId, "otp", "email_change");
          const begun = yield* confirmedEmailChange(
            auth,
            profile.accountId,
            `new-${profile.email}`,
            h.recorded,
          );
          const profileId = yield* profileOf(auth, profile.accountId);
          return (hash: string) =>
            auth.completeEmailChange(
              profile.accountId,
              profileId,
              begun.requestId,
              begun.claimSecret,
              stepUp,
              hash,
            );
        }),
    },
    {
      name: "erasure",
      records: true,
      prepare: (profile) =>
        Effect.succeed((hash: string) =>
          Effect.gen(function* () {
            const { db } = yield* Db;
            const rows = yield* Effect.promise(() =>
              db
                .select({ familyId: sessionRows.familyId })
                .from(sessionRows)
                .where(eq(sessionRows.id, hash)),
            );
            return yield* accountErasure.requestErasure({
              accountId: profile.accountId,
              cancel: { sessionId: hash, familyId: rows[0]?.familyId ?? "fam_none" },
              heldHandleDigest: makeHeldHandleDigest(undefined),
            });
          }),
        ),
    },
  ];

  const dead = (refreshToken: string) =>
    Effect.result(auth.verifyRefreshToken(refreshToken)).pipe(
      Effect.map((outcome) => outcome._tag === "Failure"),
    );

  const recordOf = (h: Held, refreshToken: string) =>
    h.sqlite
      .query("SELECT token_hash FROM rotated_sessions WHERE token_hash = ?")
      .get(auth.hashSessionToken(refreshToken)) !== null;

  const ROTATION_STEPS: ReadonlyArray<{ readonly step: string; readonly pattern: RegExp }> = [
    { step: "insert of the new session", pattern: /^insert into "sessions"/ },
    { step: "rotation record", pattern: /^insert into "rotated_sessions"/ },
    { step: "swap", pattern: /^delete from "sessions"/ },
  ];

  for (const [index, site] of sites.entries()) {
    for (const [at, { step, pattern }] of ROTATION_STEPS.entries()) {
      it.live(`${site.name}: the caller's refresh held at its ${step} still completes`, () => {
        const h = held();
        return Effect.gen(function* () {
          const { profile, me, otherFirst, other } = yield* twoDevices(`wipe${index}h${at}`);
          const run = yield* site.prepare(profile, h);

          const rotation = h.hold(pattern);
          const refreshing = yield* Effect.forkChild(Effect.result(auth.refreshTokens(me)));
          yield* Effect.promise(() => rotation.reached);
          yield* run(auth.hashSessionToken(me));
          rotation.release();

          const outcome = yield* Fiber.join(refreshing);
          expect(outcome._tag).toBe("Success");
          if (outcome._tag === "Success") {
            expect(yield* dead(outcome.success.refreshToken)).toBe(false);
          }
          expect(yield* dead(other)).toBe(true);
          if (site.records) {
            expect(recordOf(h, me)).toBe(true);
            expect(recordOf(h, otherFirst)).toBe(false);
          }
        }).pipe(Effect.provide(h.layer));
      });
    }

    it.live(`${site.name}: a hash rotated out before the delete spares nothing`, () => {
      const h = held();
      return Effect.gen(function* () {
        const { profile, me, other } = yield* twoDevices(`wipe${index}stale`);
        const run = yield* site.prepare(profile, h);
        const rotated = yield* auth.refreshTokens(me);

        yield* run(auth.hashSessionToken(me));

        expect(yield* dead(rotated.refreshToken)).toBe(true);
        expect(yield* dead(other)).toBe(true);
        if (site.records) expect(recordOf(h, me)).toBe(false);
      }).pipe(Effect.provide(h.layer));
    });
  }
});

describe("logout and revoke follow the caller's device across its own refresh", () => {
  function held() {
    const { db, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    return {
      layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
      hold: queries.hold,
      familyOf: (refreshToken: string) =>
        (
          sqlite
            .query("SELECT family_id AS familyId FROM sessions WHERE id = ?")
            .get(auth.hashSessionToken(refreshToken)) as { familyId: string } | null
        )?.familyId,
      familyRows: (familyId: string) =>
        (
          sqlite.query("SELECT COUNT(*) AS n FROM sessions WHERE family_id = ?").get(familyId) as {
            n: number;
          }
        ).n,
    };
  }

  const twoDevices = (handle: string) =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, `${handle}@example.com`, handle);
      const open = () =>
        auth.issueTokens(
          profile.id,
          profile.accountId,
          profile.email,
          profile.handle,
          profile.displayName,
        );
      const me = (yield* open()).refreshToken;
      const other = (yield* open()).refreshToken;
      return { profile, me, other };
    });

  const dead = (refreshToken: string) =>
    Effect.result(auth.verifyRefreshToken(refreshToken)).pipe(
      Effect.map((outcome) => outcome._tag === "Failure"),
    );

  const handleOf = (refreshToken: string) => auth.hashSessionToken(refreshToken).slice(0, 16);

  const ROTATION_STEPS: ReadonlyArray<{ readonly step: string; readonly pattern: RegExp }> = [
    { step: "insert of the new session", pattern: /^insert into "sessions"/ },
    { step: "rotation record", pattern: /^insert into "rotated_sessions"/ },
    { step: "swap", pattern: /^delete from "sessions"/ },
  ];

  it.live("a refresh that completes while logout is held at its delete is ended too", () => {
    const h = held();
    return Effect.gen(function* () {
      const { me, other } = yield* twoDevices("lo_held");
      const familyId = h.familyOf(me)!;

      const remove = h.hold(/^delete from "sessions"/);
      const logout = yield* Effect.forkChild(auth.invalidateSession(me));
      yield* Effect.promise(() => remove.reached);
      const refreshed = yield* auth.refreshTokens(me);
      remove.release();
      yield* Fiber.join(logout);

      expect(yield* dead(refreshed.refreshToken)).toBe(true);
      expect(h.familyRows(familyId)).toBe(0);
      expect(yield* dead(other)).toBe(false);
    }).pipe(Effect.provide(h.layer));
  });

  for (const [at, { step, pattern }] of ROTATION_STEPS.entries()) {
    it.live(`logout while the caller's refresh is held at its ${step} leaves no session`, () => {
      const h = held();
      return Effect.gen(function* () {
        const { me, other } = yield* twoDevices(`lo_step${at}`);
        const familyId = h.familyOf(me)!;

        const rotation = h.hold(pattern);
        const refreshing = yield* Effect.forkChild(Effect.result(auth.refreshTokens(me)));
        yield* Effect.promise(() => rotation.reached);
        yield* auth.invalidateSession(me);
        rotation.release();

        expect((yield* Fiber.join(refreshing))._tag).toBe("Failure");
        expect(h.familyRows(familyId)).toBe(0);
        expect(yield* dead(other)).toBe(false);
      }).pipe(Effect.provide(h.layer));
    });
  }

  it.live("a refresh that completes while the revoke is held at its delete is the caller's", () => {
    const h = held();
    return Effect.gen(function* () {
      const { profile, me } = yield* twoDevices("rs_held");
      const callerHash = auth.hashSessionToken(me);

      const remove = h.hold(/^delete from "sessions"/);
      const revoke = yield* Effect.forkChild(
        auth.revokeAccountSession(profile.accountId, handleOf(me), callerHash),
      );
      yield* Effect.promise(() => remove.reached);
      const refreshed = yield* auth.refreshTokens(me);
      remove.release();

      expect((yield* Fiber.join(revoke)).revokedSelf).toBe(true);
      expect(yield* dead(refreshed.refreshToken)).toBe(true);
    }).pipe(Effect.provide(h.layer));
  });

  it.effect("a cookie the device has refreshed past still names it as the caller's", () =>
    Effect.gen(function* () {
      const { profile, me } = yield* twoDevices("rs_stalecookie");
      const refreshed = yield* auth.refreshTokens(me);

      const result = yield* auth.revokeAccountSession(
        profile.accountId,
        handleOf(refreshed.refreshToken),
        auth.hashSessionToken(me),
      );

      expect(result.revokedSelf).toBe(true);
      expect(yield* dead(refreshed.refreshToken)).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  for (const [at, { step, pattern }] of ROTATION_STEPS.entries()) {
    it.live(`a revoke while the caller's refresh is held at its ${step} is the caller's`, () => {
      const h = held();
      return Effect.gen(function* () {
        const { profile, me } = yield* twoDevices(`rs_step${at}`);
        const familyId = h.familyOf(me)!;

        const rotation = h.hold(pattern);
        const refreshing = yield* Effect.forkChild(Effect.result(auth.refreshTokens(me)));
        yield* Effect.promise(() => rotation.reached);
        const result = yield* auth.revokeAccountSession(
          profile.accountId,
          handleOf(me),
          auth.hashSessionToken(me),
        );
        rotation.release();
        yield* Fiber.join(refreshing);

        expect(result.revokedSelf).toBe(true);
        expect(h.familyRows(familyId)).toBe(0);
      }).pipe(Effect.provide(h.layer));
    });
  }

  it.effect("a cookie whose rotation record has expired ends nothing at logout", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { me } = yield* twoDevices("lo_expired");
      const refreshed = yield* auth.refreshTokens(me);
      sqlite
        .query("UPDATE rotated_sessions SET expires_at = ? WHERE token_hash = ?")
        .run(now().epochMilliseconds - 1, auth.hashSessionToken(me));

      yield* auth.invalidateSession(me);

      expect(yield* dead(refreshed.refreshToken)).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect("revoking another device is never the caller's, whatever its cookie names", () =>
    Effect.gen(function* () {
      const { profile, me, other } = yield* twoDevices("rs_other");
      const refreshed = yield* auth.refreshTokens(me);

      const result = yield* auth.revokeAccountSession(
        profile.accountId,
        handleOf(other),
        auth.hashSessionToken(me),
      );

      expect(result.revokedSelf).toBe(false);
      expect(yield* dead(other)).toBe(true);
      expect(yield* dead(refreshed.refreshToken)).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("logout of a rotated-out token", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const refreshedOnce = (handle: string) => {
    const { db: plain, sqlite, email } = createTestLayerWithSqlite();
    const queries = holdQueries(plain);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    const setUp = Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, `${handle}@example.com`, handle);
      const old = (yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )).refreshToken;
      const familyId = (
        sqlite
          .query("SELECT family_id AS familyId FROM sessions WHERE id = ?")
          .get(auth.hashSessionToken(old)) as { familyId: string }
      ).familyId;
      const current = (yield* auth.refreshTokens(old)).refreshToken;
      return { profile, old, current, familyId };
    });
    const ageRecords = (elapsedMs = ROTATION_GRACE.total("milliseconds") + 1) =>
      sqlite
        .query("UPDATE rotated_sessions SET rotated_at = ?")
        .run(now().epochMilliseconds - elapsedMs);
    const records = (accountId: string) =>
      (
        sqlite
          .query("SELECT COUNT(*) AS n FROM rotated_sessions WHERE account_id = ?")
          .get(accountId) as { n: number }
      ).n;
    return { layer, sqlite, setUp, ageRecords, records, hold: queries.hold };
  };

  const capture = () => {
    const lines: { level: string; message: unknown }[] = [];
    const layer = Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        lines.push(line);
      }),
    ]);
    const reuseLines = (level: string) =>
      lines.filter(
        (line) =>
          line.level === level && String(line.message).includes("Session token reuse detected"),
      );
    return { lines, layer, reuseLines };
  };

  const dead = (refreshToken: string) =>
    Effect.result(auth.verifyRefreshToken(refreshToken)).pipe(
      Effect.map((outcome) => outcome._tag === "Failure"),
    );

  it.effect("outside the grace window counts reuse, warns, and names no one", () => {
    const db = refreshedOnce("lo_reuse");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { profile, old, current, familyId } = yield* db.setUp;
      db.ageRecords();
      log.lines.length = 0;

      yield* auth.invalidateSession(old);

      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(log.reuseLines("WARN").map((line) => String(line.message))).toEqual([
        "Session token reuse detected at logout — family revoked",
      ]);
      expect(yield* dead(current)).toBe(true);
      expect(db.records(profile.accountId)).toBe(0);
      const written = JSON.stringify(log.lines);
      for (const secret of [profile.accountId, auth.hashSessionToken(old), familyId]) {
        expect(written).not.toContain(secret);
      }
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  for (const [elapsed, counted] of [
    [ROTATION_GRACE.total("milliseconds"), true],
    [ROTATION_GRACE.total("milliseconds") - 1, false],
  ] as const) {
    it.effect(
      `${elapsed} ms after its rotation ${counted ? "counts" : "counts no"} reuse, and ends the family`,
      () => {
        vi.setSystemTime(1_767_225_600_789);
        const db = refreshedOnce(`lo_edge${elapsed}`);
        const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
        const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
        return Effect.gen(function* () {
          const { old, current } = yield* db.setUp;
          db.ageRecords(elapsed);

          yield* auth.invalidateSession(old);

          expect(reuse).toHaveBeenCalledTimes(counted ? 1 : 0);
          expect(revoked).toHaveBeenCalledTimes(counted ? 1 : 0);
          expect(yield* dead(current)).toBe(true);
        }).pipe(Effect.provide(db.layer), Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
      },
    );
  }

  it.effect("sent with a sign-in, counts reuse once and says the sign-in found it", () => {
    const db = refreshedOnce("si_reuse");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { profile, old, current, familyId } = yield* db.setUp;
      db.ageRecords();
      log.lines.length = 0;

      yield* auth.endReplacedSession(old);

      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(log.reuseLines("WARN").map((line) => String(line.message))).toEqual([
        "Session token reuse detected at sign-in — family revoked",
      ]);
      expect(yield* dead(current)).toBe(true);
      expect(db.records(profile.accountId)).toBe(0);
      const written = JSON.stringify(log.lines);
      for (const secret of [profile.accountId, auth.hashSessionToken(old), familyId]) {
        expect(written).not.toContain(secret);
      }
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  it.live("replayed by two requests at once, counts reuse once", () => {
    const db = refreshedOnce("si_race");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { old, current } = yield* db.setUp;
      db.ageRecords();

      const records = db.hold(/^delete from "rotated_sessions"/);
      const first = yield* Effect.forkChild(auth.endReplacedSession(old));
      yield* Effect.promise(() => records.reached);
      yield* auth.invalidateSession(old);
      records.release();
      yield* Fiber.join(first);

      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(yield* dead(current)).toBe(true);
      expect(log.reuseLines("WARN").map((line) => String(line.message))).toEqual([
        "Session token reuse detected at sign-in — family revoked",
      ]);
      expect(log.reuseLines("INFO").map((line) => String(line.message))).toEqual([
        "Session token reuse detected at logout — no session of the family was left",
      ]);
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  it.live(
    "replayed at sign-in while a renewal's reuse revoke is in flight, counts reuse once",
    () => {
      const db = refreshedOnce("si_grant_race");
      const log = capture();
      const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
      const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
      return Effect.gen(function* () {
        const { old, current } = yield* db.setUp;
        db.ageRecords();

        const records = db.hold(/^delete from "rotated_sessions"/);
        const grant = yield* Effect.forkChild(Effect.result(auth.refreshTokens(old)));
        yield* Effect.promise(() => records.reached);
        yield* auth.endReplacedSession(old);
        records.release();

        expect((yield* Fiber.join(grant))._tag).toBe("Failure");
        expect(reuse).toHaveBeenCalledTimes(1);
        expect(revoked).toHaveBeenCalledTimes(1);
        expect(yield* dead(current)).toBe(true);
      }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
    },
  );

  it.effect(
    "whose records cannot be removed still ends the family, and says so in its own line",
    () => {
      const db = refreshedOnce("si_records_kept");
      const log = capture();
      const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
      return Effect.gen(function* () {
        const { profile, old, current, familyId } = yield* db.setUp;
        db.ageRecords();
        db.sqlite.run(
          "CREATE TRIGGER keep_records BEFORE DELETE ON rotated_sessions BEGIN SELECT RAISE(ABORT, 'kept'); END",
        );
        log.lines.length = 0;

        yield* auth.endReplacedSession(old);

        expect(yield* dead(current)).toBe(true);
        expect(reuse).not.toHaveBeenCalled();
        expect(
          log.lines.filter((line) => line.level === "ERROR").map((line) => String(line.message)),
        ).toEqual(["Session token reuse: the family's rotation records could not be removed"]);
        const written = JSON.stringify(log.lines);
        for (const secret of [profile.accountId, auth.hashSessionToken(old), familyId]) {
          expect(written).not.toContain(secret);
        }
      }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
    },
  );

  it.effect("counts once: a second logout with the same token finds nothing", () => {
    const db = refreshedOnce("lo_twice");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    return Effect.gen(function* () {
      const { old } = yield* db.setUp;
      db.ageRecords();

      yield* auth.invalidateSession(old);
      yield* auth.invalidateSession(old);

      expect(reuse).toHaveBeenCalledTimes(1);
      expect(log.reuseLines("WARN")).toHaveLength(1);
      expect(log.reuseLines("INFO")).toEqual([]);
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  it.effect("whose family has no session left counts reuse and logs it at info", () => {
    const db = refreshedOnce("lo_gone");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    const revoked = vi.spyOn(metrics, "metricSessionFamilyRevoked");
    return Effect.gen(function* () {
      const { profile, old, current } = yield* db.setUp;
      yield* auth.revokeAccountSession(
        profile.accountId,
        auth.hashSessionToken(current).slice(0, 16),
        null,
      );
      db.ageRecords();

      yield* auth.invalidateSession(old);

      expect(reuse).toHaveBeenCalledTimes(1);
      expect(revoked).not.toHaveBeenCalled();
      expect(log.reuseLines("WARN")).toEqual([]);
      expect(log.reuseLines("INFO").map((line) => String(line.message))).toEqual([
        "Session token reuse detected at logout — no session of the family was left",
      ]);
      expect(db.records(profile.accountId)).toBe(0);
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  it.effect("inside the grace window is the device's own race, not reuse", () => {
    const db = refreshedOnce("lo_grace");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    return Effect.gen(function* () {
      const { old, current } = yield* db.setUp;

      yield* auth.invalidateSession(old);

      expect(reuse).not.toHaveBeenCalled();
      expect(log.reuseLines("WARN")).toEqual([]);
      expect(yield* dead(current)).toBe(true);
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });

  it.effect("of a live token is not reuse, even with an old record of its hash", () => {
    const db = refreshedOnce("lo_live");
    const log = capture();
    const reuse = vi.spyOn(metrics, "metricSessionReuseDetected");
    return Effect.gen(function* () {
      const { profile, current, familyId } = yield* db.setUp;
      db.sqlite
        .query(
          "INSERT INTO rotated_sessions (token_hash, family_id, account_id, rotated_at, expires_at) VALUES (?, ?, ?, 0, ?)",
        )
        .run(
          auth.hashSessionToken(current),
          familyId,
          profile.accountId,
          now().epochMilliseconds + 60_000,
        );
      db.ageRecords();

      yield* auth.invalidateSession(current);

      expect(reuse).not.toHaveBeenCalled();
      expect(log.reuseLines("WARN")).toEqual([]);
      expect(yield* dead(current)).toBe(true);
    }).pipe(Effect.provide(db.layer), Effect.provide(log.layer));
  });
});
