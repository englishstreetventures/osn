import { it, expect, describe } from "@effect/vitest";
import { sessions, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll } from "vitest";

import { now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";
import { registerWithPasskey } from "../helpers/passkey-row";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

describe("session binding (osn_sid)", () => {
  it.effect("issueTokens mints a binding that resolves back to that session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sid-mint@example.com", "sidmint");
      const t1 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const t2 = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      const claims = yield* auth.verifyAccessToken(t1.accessToken);
      expect(claims.sessionBinding).toMatch(/^[0-9a-f]{32}$/);

      const resolved = yield* auth.resolveSessionByBinding(
        profile.accountId,
        profile.id,
        claims.sessionBinding!,
      );
      expect(resolved).toBe(auth.hashSessionToken(t1.refreshToken));
      expect(resolved).not.toBe(auth.hashSessionToken(t2.refreshToken));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a binding from another profile of the same account does not resolve", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sid-profile@example.com", "sidprofile");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { db } = yield* Db;
      const secondId = "usr_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const ts = toDbDate(now());
      yield* Effect.promise(() =>
        db.insert(users).values({
          id: secondId,
          accountId: profile.accountId,
          handle: "sidprofile2",
          displayName: "Second",
          avatarUrl: null,
          isDefault: false,
          createdAt: ts,
          updatedAt: ts,
        }),
      );

      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      const wrongProfile = yield* auth.resolveSessionByBinding(
        profile.accountId,
        secondId,
        claims.sessionBinding!,
      );
      expect(wrongProfile).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("switchProfile re-derives the binding for the target profile", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sid-switch@example.com", "sidswitch");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { db } = yield* Db;
      const secondId = "usr_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const ts = toDbDate(now());
      yield* Effect.promise(() =>
        db.insert(users).values({
          id: secondId,
          accountId: profile.accountId,
          handle: "sidswitch2",
          displayName: "Second",
          avatarUrl: null,
          isDefault: false,
          createdAt: ts,
          updatedAt: ts,
        }),
      );

      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      const switched = yield* auth.switchProfile(
        profile.accountId,
        secondId,
        auth.hashSessionToken(tokens.refreshToken),
      );
      const switchedClaims = yield* auth.verifyAccessToken(switched.accessToken);

      expect(switchedClaims.sessionBinding).not.toBe(claims.sessionBinding);
      const resolved = yield* auth.resolveSessionByBinding(
        profile.accountId,
        secondId,
        switchedClaims.sessionBinding!,
      );
      expect(resolved).toBe(auth.hashSessionToken(tokens.refreshToken));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refreshTokens binds the new access token to the rotated-in session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sid-rotate@example.com", "sidrotate");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const rotated = yield* auth.refreshTokens(tokens.refreshToken);
      const claims = yield* auth.verifyAccessToken(rotated.accessToken);

      const resolved = yield* auth.resolveSessionByBinding(
        profile.accountId,
        profile.id,
        claims.sessionBinding!,
      );
      expect(resolved).toBe(auth.hashSessionToken(rotated.refreshToken));
      expect(resolved).not.toBe(auth.hashSessionToken(tokens.refreshToken));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a binding never resolves against a different account's sessions", () =>
    Effect.gen(function* () {
      const alice = yield* registerWithPasskey(auth, "sid-alice@example.com", "sidalice");
      const bob = yield* registerWithPasskey(auth, "sid-bob@example.com", "sidbob");
      const tokens = yield* auth.issueTokens(
        alice.id,
        alice.accountId,
        alice.email,
        alice.handle,
        alice.displayName,
      );
      yield* auth.issueTokens(bob.id, bob.accountId, bob.email, bob.handle, bob.displayName);

      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      const resolved = yield* auth.resolveSessionByBinding(
        bob.accountId,
        alice.id,
        claims.sessionBinding!,
      );
      expect(resolved).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a rotation keeps the session's authentication time", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "sid-authtime@example.com", "sidauthtime");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const { db } = yield* Db;
      const sid = auth.hashSessionToken(tokens.refreshToken);
      const aged = toEpochSeconds(now()) - 100_000;
      yield* Effect.promise(() =>
        db.update(sessions).set({ authenticatedAt: aged }).where(eq(sessions.id, sid)),
      );

      const rotated = yield* auth.refreshTokens(tokens.refreshToken);
      const info = yield* auth.verifyRefreshToken(rotated.refreshToken);

      expect(info.authenticatedAt).toBe(aged);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("classifyCallerSession (destructive-path resolution)", () => {
  it.effect("returns `none` when neither a cookie nor a binding is presented", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "cls-none@example.com", "clsnone");
      yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const r = yield* auth.classifyCallerSession(profile.accountId, profile.id, {});
      expect(r._tag).toBe("none");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns `resolved` when the binding names a live session", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "cls-live@example.com", "clslive");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      const r = yield* auth.classifyCallerSession(profile.accountId, profile.id, {
        sessionBinding: claims.sessionBinding,
      });
      expect(r).toEqual({
        _tag: "resolved",
        sessionHash: auth.hashSessionToken(tokens.refreshToken),
        restricted: false,
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returns `stale` when a binding is presented but its session is gone", () =>
    Effect.gen(function* () {
      const profile = yield* registerWithPasskey(auth, "cls-stale@example.com", "clsstale");
      const tokens = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const claims = yield* auth.verifyAccessToken(tokens.accessToken);
      yield* auth.invalidateSession(tokens.refreshToken);

      const r = yield* auth.classifyCallerSession(profile.accountId, profile.id, {
        sessionBinding: claims.sessionBinding,
      });
      expect(r._tag).toBe("stale");
    }).pipe(Effect.provide(createTestLayer())),
  );
});
