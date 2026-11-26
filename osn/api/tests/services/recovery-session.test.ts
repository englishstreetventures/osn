/**
 * The restricted recovery session (`aud: "osn-recovery"`).
 *
 * Account recovery has to end in something that can enrol a fresh passkey and
 * do nothing else. Every assertion here corresponds to one way that restriction
 * could fail open, so each is written to go red on a specific mistake rather
 * than to describe the happy path.
 *
 * Two families of test live here and they are proved differently:
 *
 *  - **Pins.** `verifyAccessToken` and the downstream JWKS verifier already
 *    reject every audience but `osn-access`; these tests do not add a guard, they
 *    nail down that the recovery session is minted on the far side of one. Their
 *    red is minting the session with the ordinary audience.
 *  - **Guards.** The no-slide rule, the rotation carry-forward and the
 *    restriction lift are guards; each goes red on its own edit.
 *
 * See `[[wiki/osn/sessions]]` and `wiki/osn/account-recovery-factors.md` §B.
 */

import { it, expect, describe } from "@effect/vitest";
import { accounts, passkeys, securityEvents, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { extractClaims } from "@shared/osn-auth-client/verify";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll, afterEach, vi } from "vitest";

import { resolveAccessTokenPrincipal, resolveAccountId } from "../../src/lib/auth-derive";
import { buildSessionCookies, readSessionCookie } from "../../src/lib/cookie-session";
import {
  ACCESS_TOKEN_AUDIENCE,
  MAX_PASSKEYS_PER_ACCOUNT,
  MAX_SESSIONS_PER_ACCOUNT,
  RECOVERY_COOLDOWN_MS,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
  RECOVERY_SESSION_TTL_SEC,
  RECOVERY_TOKEN_AUDIENCE,
  isReservedOidcClientId,
} from "../../src/services/auth/constants";
import type { PasskeyProvenance } from "../../src/services/auth/types";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey, signUpCaller } from "../helpers/passkey-row";

/**
 * Every `metricRecoveryPasskeyReclaim` call, in order.
 *
 * The three values are the only thing that separates "the headroom was spent",
 * "a loan was called in" and "the ceiling gave way" from the outside: all three
 * answer the caller identically, and two of them leave the same row count. A
 * swapped label would go undetected on the database assertions alone, which is
 * what this spy exists to stop. It calls through, so nothing else changes.
 *
 * Mirrors `tests/routes/recovery-cooldown.test.ts`, which does the same for
 * `metricRecoveryDisown` and for the same reason.
 */
const reclaimOutcomes = vi.hoisted(() => [] as string[]);
/** Every `metricAuthRegisterStep` call: a recovery's first passkey is no sign-up's. */
const registerSteps = vi.hoisted(() => [] as string[]);
vi.mock("../../src/metrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/metrics")>();
  return {
    ...actual,
    metricAuthRegisterStep: (step: string) => {
      registerSteps.push(step);
      actual.metricAuthRegisterStep(step as Parameters<typeof actual.metricAuthRegisterStep>[0]);
    },
    metricRecoveryPasskeyReclaim: (result: string) => {
      reclaimOutcomes.push(result);
      actual.metricRecoveryPasskeyReclaim(
        result as Parameters<typeof actual.metricRecoveryPasskeyReclaim>[0],
      );
    },
  };
});

// `completePasskeyRegistration` runs a real WebAuthn attestation through
// `@simplewebauthn/server`, which no unit test can produce. Only the verifier is
// stubbed, so `generateRegistrationOptions` still plants a real challenge.
vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => ({
      verified: true,
      registrationInfo: {
        credential: {
          id: `cred-${Math.random().toString(16).slice(2, 10)}`,
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: undefined,
        },
        aaguid: "00000000-0000-0000-0000-000000000000",
        credentialBackedUp: false,
        credentialDeviceType: "singleDevice",
      },
    })),
  };
});

// Imported AFTER the mock is registered.
const { createAuthService } = await import("../../src/services/auth");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createTestLayerWithSqlite } = await import("../helpers/db");

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

afterEach(() => {
  vi.useRealTimers();
  // A `Date.now` spy a failed case left in place would pin the clock for the
  // cases after it.
  vi.restoreAllMocks();
});

/** A fresh in-memory database plus the Drizzle handle, so tests can read the row. */
function makeHarness() {
  const { layer, db } = createTestLayerWithSqlite();
  return { layer, db };
}

const sessionRow = (db: ReturnType<typeof makeHarness>["db"], refreshToken: string) =>
  Effect.promise(async () => {
    const rows = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, auth.hashSessionToken(refreshToken)))
      .limit(1);
    return rows[0];
  });

/**
 * Seeds one credential on an account, so it is past the point where the
 * step-up gate starts asking for a token.
 */
const seedPasskey = (
  db: ReturnType<typeof makeHarness>["db"],
  accountId: string,
  id: string,
  credentialId: string,
  /**
   * Provenance and creation instant, for the ceiling tests. Left at the
   * defaults a NULL provenance reads as `webauthn`, which is what every caller
   * that only needs "the account holds a credential" wants.
   *
   * `createdAt` is passed explicitly rather than defaulted per row wherever a
   * test turns on ordering: the column is unix SECONDS, so two `new Date()`
   * calls land in the same second most of the time but not always, and a tie
   * test built on that would go green by luck.
   */
  options?: { provenanceAmr?: PasskeyProvenance; createdAt?: Date },
) =>
  Effect.promise(() =>
    db.insert(passkeys).values({
      id,
      accountId,
      credentialId,
      publicKey: "AQIDBA==",
      counter: 0,
      transports: null,
      createdAt: options?.createdAt ?? new Date(),
      label: null,
      provenanceAmr: options?.provenanceAmr ?? null,
      lastUsedAt: null,
      aaguid: null,
      backupEligible: false,
      backupState: false,
      updatedAt: Math.floor(Date.now() / 1000),
    }),
  );

/** Decodes a JWT payload without verifying it — these tests assert on `aud`. */
function payloadOf(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1]!;
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

const COOKIE_CONFIG = { secure: false } as const;
const JWKS_URL = "https://id.example.test/.well-known/jwks.json";

describe("restricted recovery session — minting", () => {
  it.effect("mints an access token on the recovery audience, still session-bound", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-mint@example.com", "rsmint");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const payload = payloadOf(restricted.accessToken);
      expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
      // `osn_sid` still rides along: the enrolment sweep has to be able to name
      // the caller's own session on a cookieless call.
      expect(typeof payload["osn_sid"]).toBe("string");

      // The absolute deadline. `expiresAt` IS `restrictedUntil` — the session
      // cannot outlive the window in which enrolling a passkey is plausible.
      const row = yield* sessionRow(db, restricted.refreshToken);
      expect(row?.restrictedUntil).not.toBeNull();
      expect(row!.expiresAt).toBe(row!.restrictedUntil);
      expect(row!.expiresAt - row!.createdAt).toBe(RECOVERY_SESSION_TTL_SEC);
    }).pipe(Effect.provide(layer));
  });

  it.effect("an ordinary session is untouched: access audience, 30-day expiry", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-ord@example.com", "rsord");
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      expect(payloadOf(ordinary.accessToken)["aud"]).toBe(ACCESS_TOKEN_AUDIENCE);
      const row = yield* sessionRow(db, ordinary.refreshToken);
      expect(row?.restrictedUntil).toBeNull();
      expect(row!.expiresAt - row!.createdAt).toBe(2592000);
    }).pipe(Effect.provide(layer));
  });

  it("reserves the audience as an OIDC client id", () => {
    // A relying party registered under this name would mint OIDC tokens whose
    // `aud` collides with the recovery audience's pin.
    expect(isReservedOidcClientId(RECOVERY_TOKEN_AUDIENCE)).toBe(true);
    expect(isReservedOidcClientId(ACCESS_TOKEN_AUDIENCE)).toBe(true);
  });
});

describe("restricted recovery session — every verifier rejects it", () => {
  // These are pins, not guards: `verifyAccessToken` already rejects a foreign
  // audience. What they prove is that the recovery session is minted on the far
  // side of that pin. Each carries an ordinary-token control, so a harness that
  // is broken for an unrelated reason fails loudly instead of passing green.

  it.effect("verifyAccessToken rejects it; accepts an ordinary token", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-vat@example.com", "rsvat");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      const err = yield* Effect.flip(auth.verifyAccessToken(restricted.accessToken));
      expect(err._tag).toBe("AuthError");

      const ok = yield* auth.verifyAccessToken(ordinary.accessToken);
      expect(ok.profileId).toBe(user.id);
    }).pipe(Effect.provide(layer));
  });

  it.effect("verifyRecoveryAccessToken is the mirror: takes recovery, refuses ordinary", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-vrat@example.com", "rsvrat");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      const ok = yield* auth.verifyRecoveryAccessToken(restricted.accessToken);
      expect(ok.profileId).toBe(user.id);

      // The narrow verifier must not become a second way in for a full token.
      const err = yield* Effect.flip(auth.verifyRecoveryAccessToken(ordinary.accessToken));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("resolveAccessTokenPrincipal and resolveAccountId both return null", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-derive@example.com", "rsderive");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const runWithDb = <A, E>(eff: Effect.Effect<A, E, Db>) =>
        Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

      expect(
        yield* Effect.promise(() =>
          resolveAccessTokenPrincipal(auth, `Bearer ${restricted.accessToken}`),
        ),
      ).toBeNull();
      expect(
        yield* Effect.promise(() =>
          resolveAccessTokenPrincipal(auth, `Bearer ${ordinary.accessToken}`),
        ),
      ).not.toBeNull();

      expect(
        yield* Effect.promise(() =>
          resolveAccountId(auth, runWithDb, `Bearer ${restricted.accessToken}`),
        ),
      ).toBeNull();
      expect(
        yield* Effect.promise(() =>
          resolveAccountId(auth, runWithDb, `Bearer ${ordinary.accessToken}`),
        ),
      ).toEqual({ accountId: user.accountId });
    }).pipe(Effect.provide(layer));
  });

  it.effect("the downstream JWKS verifier rejects it — stands in for pulse, zap and cire", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      // `@shared/osn-auth-client` is how pulse/api, zap/api and cire/api all
      // verify an OSN access token, and none of them can reach this service's
      // database. This is the only test in the repository that runs a token
      // minted here through the verifier they actually use, so it is what
      // stands in for all three.
      //
      // Both calls share one key and one audience option; only the token
      // differs. Without the ordinary-token control this would also pass with
      // the wrong key, which is a test that cannot go red.
      const user = yield* auth.registerProfile("rs-jwks@example.com", "rsjwks");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const options = { testKey: config.jwtPublicKey, audience: ACCESS_TOKEN_AUDIENCE };

      const rejected = yield* Effect.promise(() =>
        extractClaims(`Bearer ${restricted.accessToken}`, JWKS_URL, options),
      );
      expect(rejected).toBeNull();

      const accepted = yield* Effect.promise(() =>
        extractClaims(`Bearer ${ordinary.accessToken}`, JWKS_URL, options),
      );
      expect(accepted?.profileId).toBe(user.id);
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — rotation and expiry", () => {
  it.effect("refresh re-mints the recovery audience and does not move the deadline", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-rot@example.com", "rsrot");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const before = yield* sessionRow(db, restricted.refreshToken);

      const rotated = yield* auth.refreshTokens(restricted.refreshToken);

      // Without the carry-forward the restriction would die on the first silent
      // refresh, five minutes in, and this token would be a full one.
      expect(payloadOf(rotated.accessToken)["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);

      const after = yield* sessionRow(db, rotated.refreshToken);
      expect(after?.restrictedUntil).toBe(before!.restrictedUntil);
      // The absolute deadline survives rotation. `nowSec + refreshTokenTtl`
      // here would silently hand the session 30 days.
      expect(after!.expiresAt).toBe(before!.expiresAt);
    }).pipe(Effect.provide(layer));
  });

  it.effect("the sliding window never extends a restricted session", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The guard this pins is not optional bookkeeping. `shouldExtend` is
      // `expiresAt - now < halfTtl`, and a restricted session's whole 15-minute
      // life sits far inside half of a 30-day TTL — so the comparison ALONE is
      // always true, and without an explicit `restrictedUntil === null` the one
      // session that must expire on schedule is the one that gets extended.
      const user = yield* auth.registerProfile("rs-slide@example.com", "rsslide");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const before = yield* sessionRow(db, restricted.refreshToken);

      // `verifyRefreshToken` is where the sliding write happens.
      yield* auth.verifyRefreshToken(restricted.refreshToken, { allowRestricted: true });

      const after = yield* sessionRow(db, restricted.refreshToken);
      expect(after!.expiresAt).toBe(before!.expiresAt);
    }).pipe(Effect.provide(layer));
  });

  it.effect("an ordinary session DOES slide — the control for the test above", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* registerWithPasskey(auth, "rs-slide2@example.com", "rsslide2");
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const before = yield* sessionRow(db, ordinary.refreshToken);

      // Past the half-TTL, where the sliding window fires. Only `Date` is
      // faked: faking timers wholesale would stall Effect's scheduler.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.now() + 16 * 24 * 60 * 60 * 1000));

      yield* auth.verifyRefreshToken(ordinary.refreshToken);

      const after = yield* sessionRow(db, ordinary.refreshToken);
      // Strictly greater. Equality would pass on a session that never slid.
      expect(after!.expiresAt).toBeGreaterThan(before!.expiresAt);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a restricted session is dead 15 minutes after issue", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* registerWithPasskey(auth, "rs-exp@example.com", "rsexp");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.now() + (RECOVERY_SESSION_TTL_SEC + 60) * 1000));

      // Refresh with the OPAQUE token, never the JWT — the access token's own
      // 5-minute `exp` has also lapsed under the moved clock, so asserting on
      // the JWT would prove nothing about the session.
      const err = yield* Effect.flip(auth.refreshTokens(restricted.refreshToken));
      expect(err._tag).toBe("AuthError");

      // Same instant, same clock: an ordinary session is still alive. This is
      // what separates "the restriction expired it" from "the harness moved
      // time and everything died".
      const stillGood = yield* auth.refreshTokens(ordinary.refreshToken);
      expect(payloadOf(stillGood.accessToken)["aud"]).toBe(ACCESS_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(layer));
  });

  /**
   * The row's deadline caps the token, not only the other way round.
   *
   * A restricted session does not extend on rotation, so a grant late in the
   * window would otherwise hand out a full-length access token that outlives
   * the row authorising it. Nothing is *granted* by such a token — the
   * enrolment bypass tests the row, not the token — but the browser holding it
   * is told a deadline the server will not honour, and a screen built on that
   * promise keeps a live button every request refuses.
   *
   * Red without the cap: `expiresIn` and the JWT's lifetime are both 300.
   */
  it.effect("a rotation late in the window mints a token that dies with the row", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      // The clock is frozen before the session is issued and moved by a whole
      // number of seconds after, so the deadline and the rotation read the
      // same base. Reading the real clock between the two would let a second
      // boundary fall in the gap and leave 29 seconds instead of 30.
      const base = Date.UTC(2026, 0, 1, 12, 0, 0);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(base);

      const user = yield* auth.registerProfile("rs-cap@example.com", "rscap");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      // Thirty seconds short of the deadline — the last grant the screen makes.
      const remaining = 30;
      vi.setSystemTime(base + (RECOVERY_SESSION_TTL_SEC - remaining) * 1000);

      const rotated = yield* auth.refreshTokens(restricted.refreshToken);

      expect(rotated.expiresIn).toBe(remaining);
      const payload = payloadOf(rotated.accessToken);
      expect((payload["exp"] as number) - (payload["iat"] as number)).toBe(remaining);
      // Still restricted: the cap shortens the token, it does not quietly
      // promote the session.
      expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(layer));
  });

  /**
   * `sessionBoundTtl` floors at 1 for the sub-second TOCTOU between
   * `verifyRefreshToken`'s clock read and `refreshTokens`' own later one: a row
   * that is still alive at the first read can have crossed `restrictedUntil` by
   * the second. Without the floor, `signJwt` would be called with `ttlSec <= 0`
   * for a session caught in that race — surfacing only as an intermittent
   * production failure under load, never in a test that reads the clock once.
   *
   * `Date.now` is mocked to move between reads within this single
   * `refreshTokens` call — the only way to reach the floor without genuinely
   * racing a clock, since `verifyRefreshToken` already rejects a row that has
   * really expired by the time its own read happens.
   *
   * Red without the floor: `expiresIn` is `0` (or negative, one clock tick
   * later), and `signJwt` mints a token whose `exp` is at or before its `iat`.
   */
  it.effect(
    "the TOCTOU floor: the clock crosses the deadline between the two reads in one refresh",
    () => {
      const { layer, db } = makeHarness();
      return Effect.gen(function* () {
        const user = yield* auth.registerProfile("rs-toctou@example.com", "rstoctou");
        const restricted = yield* auth.issueRecoverySession(
          user.id,
          user.accountId,
          user.email,
          user.handle,
          user.displayName,
          "otp",
        );
        const row = yield* sessionRow(db, restricted.refreshToken);
        const restrictedUntilMs = row!.restrictedUntil! * 1000;

        const dateNowSpy = vi.spyOn(Date, "now");
        // `verifyRefreshToken`'s own clock read: a second before the deadline,
        // so the row is still admitted.
        dateNowSpy.mockReturnValueOnce(restrictedUntilMs - 1000);
        // Every read after that — including `refreshTokens`' own, later one —
        // lands exactly ON the deadline: `restrictedUntil - nowSec` is 0.
        dateNowSpy.mockReturnValue(restrictedUntilMs);

        const rotated = yield* auth.refreshTokens(restricted.refreshToken);
        dateNowSpy.mockRestore();

        expect(rotated.expiresIn).toBe(1);
        const payload = payloadOf(rotated.accessToken);
        expect((payload["exp"] as number) - (payload["iat"] as number)).toBe(1);
        // Still restricted, and still rotated — the floor changes the TTL it
        // mints with, not whether the grant succeeds.
        expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
      }).pipe(Effect.provide(layer));
    },
  );

  /**
   * The same rule at mint, where it bites only if an operator sets
   * `OSN_ACCESS_TOKEN_TTL` above the recovery window. Both halves matter: the
   * restricted session is capped to its window, and an ordinary one from the
   * identical config still gets the full configured lifetime — which is what
   * separates "the cap works" from "the TTL is broken for everybody".
   */
  it.effect(
    "a configured TTL above the window is capped at mint, and only for the restricted session",
    () => {
      const { layer } = makeHarness();
      return Effect.gen(function* () {
        const longTtl = RECOVERY_SESSION_TTL_SEC * 2;
        const generous = createAuthService({ ...config, accessTokenTtl: longTtl });

        const user = yield* generous.registerProfile("rs-capmint@example.com", "rscapmint");
        const restricted = yield* generous.issueRecoverySession(
          user.id,
          user.accountId,
          user.email,
          user.handle,
          user.displayName,
          "otp",
        );
        const ordinary = yield* generous.issueTokens(
          user.id,
          user.accountId,
          user.email,
          user.handle,
          user.displayName,
        );

        const restrictedPayload = payloadOf(restricted.accessToken);
        expect(restricted.expiresIn).toBe(RECOVERY_SESSION_TTL_SEC);
        expect((restrictedPayload["exp"] as number) - (restrictedPayload["iat"] as number)).toBe(
          RECOVERY_SESSION_TTL_SEC,
        );

        const ordinaryPayload = payloadOf(ordinary.accessToken);
        expect(ordinary.expiresIn).toBe(longTtl);
        expect((ordinaryPayload["exp"] as number) - (ordinaryPayload["iat"] as number)).toBe(
          longTtl,
        );
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("verifyRefreshToken refuses a restricted session unless asked", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      // The default is what keeps a recovery cookie out of `GET /authorize`,
      // which resolves the signed-in user from the cookie rather than from an
      // access token. Without it a restricted session would complete an OIDC
      // authorization and sign the user into every relying party — full access
      // at a different service, from a session that has none here.
      const user = yield* auth.registerProfile("rs-vrt@example.com", "rsvrt");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const err = yield* Effect.flip(auth.verifyRefreshToken(restricted.refreshToken));
      expect(err._tag).toBe("AuthError");

      const allowed = yield* auth.verifyRefreshToken(restricted.refreshToken, {
        allowRestricted: true,
      });
      expect(allowed.accountId).toBe(user.accountId);
      expect(allowed.restrictedUntil).not.toBeNull();
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — the session cookie", () => {
  it.effect("round-trips through the cookie the recovery route sets", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      // `completePasskeyRegistration`'s sweep derives the caller from this
      // cookie and answers `session_stale` (409) when it cannot, so a recovery
      // route that forgets `buildSessionCookies` leaves a session that cannot
      // enrol a passkey.
      const user = yield* auth.registerProfile("rs-cookie@example.com", "rscookie");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      // Exactly what `POST /login/recovery/complete` does with its token set.
      const setCookie = buildSessionCookies(restricted.refreshToken, COOKIE_CONFIG);
      const cookieHeader = setCookie.map((c) => c.split(";")[0]).join("; ");
      const token = readSessionCookie(cookieHeader, COOKIE_CONFIG);
      expect(token).toBe(restricted.refreshToken);

      const caller = yield* auth.classifyCallerSession(user.accountId, user.id, {
        cookieSessionHash: auth.hashSessionToken(token!),
        sessionBinding: null,
      });
      expect(caller._tag).toBe("resolved");

      // The failure it is protecting against: a cookie that names no live row
      // is `stale`, which the route turns into the 409.
      const stale = yield* auth.classifyCallerSession(user.accountId, user.id, {
        cookieSessionHash: auth.hashSessionToken("ses_deadbeef"),
        sessionBinding: null,
      });
      expect(stale._tag).toBe("stale");
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — enrolling a passkey lifts the restriction", () => {
  const fakeAttestation = () =>
    ({
      id: "x",
      rawId: "x",
      response: {},
      type: "public-key",
      clientExtensionResults: {},
    }) as never;

  it.effect("clears restrictedUntil, and the next token is an ordinary one", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-lift@example.com", "rslift");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const callerHash = auth.hashSessionToken(restricted.refreshToken);

      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* auth.completePasskeyRegistration(user.accountId, fakeAttestation(), callerHash);

      const row = yield* sessionRow(db, restricted.refreshToken);
      expect(row?.restrictedUntil).toBeNull();
      // The 15-minute deadline goes with it: the session the user is holding
      // must not die a few minutes after they have finished recovering.
      expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(RECOVERY_SESSION_TTL_SEC);

      const rotated = yield* auth.refreshTokens(restricted.refreshToken);
      expect(payloadOf(rotated.accessToken)["aud"]).toBe(ACCESS_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(layer));
  });

  it.live("a lift that lands while the session's refresh is held stays lifted", () => {
    const { db, email } = createTestLayerWithSqlite();
    const queries = holdQueries(db);
    const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-liftrace@example.com", "rsliftrace");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const callerHash = auth.hashSessionToken(restricted.refreshToken);

      // The refresh has read the session restricted and waits at its insert.
      const insert = queries.hold(/^insert into "sessions"/);
      const refresh = yield* Effect.forkChild(
        Effect.result(auth.refreshTokens(restricted.refreshToken)),
      );
      yield* Effect.promise(() => insert.reached);
      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* Effect.result(
        auth.completePasskeyRegistration(user.accountId, fakeAttestation(), callerHash),
      );
      insert.release();

      const outcome = yield* Fiber.join(refresh);
      expect(outcome._tag).toBe("Success");
      if (outcome._tag !== "Success") return;
      const row = yield* sessionRow(db, outcome.success.refreshToken);
      expect(row?.restrictedUntil).toBeNull();
      expect(row?.restrictedAmr).toBeNull();
      expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(RECOVERY_SESSION_TTL_SEC);
    }).pipe(Effect.provide(layer));
  });

  // Past its insert, the refresh has written the new session restricted, as it
  // copied the old row before the lift. The lift reaches it through the family.
  const PAST_INSERT = [
    { step: "rotation record", pattern: /^insert into "rotated_sessions"/ },
    { step: "swap", pattern: /^delete from "sessions"/ },
  ] as const;
  for (const [at, { step, pattern }] of PAST_INSERT.entries()) {
    it.live(
      `a lift that lands while the session's refresh is held at its ${step} lifts the new session`,
      () => {
        const { db, email } = createTestLayerWithSqlite();
        const queries = holdQueries(db);
        const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
        return Effect.gen(function* () {
          const user = yield* auth.registerProfile(
            `rs-liftheld${at}@example.com`,
            `rsliftheld${at}`,
          );
          const restricted = yield* auth.issueRecoverySession(
            user.id,
            user.accountId,
            user.email,
            user.handle,
            user.displayName,
            "otp",
          );
          const callerHash = auth.hashSessionToken(restricted.refreshToken);

          const held = queries.hold(pattern);
          const refresh = yield* Effect.forkChild(
            Effect.result(auth.refreshTokens(restricted.refreshToken)),
          );
          yield* Effect.promise(() => held.reached);
          yield* auth.beginPasskeyRegistration(
            user.accountId,
            undefined,
            yield* signUpCaller(user.accountId),
          );
          yield* auth.completePasskeyRegistration(user.accountId, fakeAttestation(), callerHash);
          held.release();

          const outcome = yield* Fiber.join(refresh);
          expect(outcome._tag).toBe("Success");
          if (outcome._tag !== "Success") return;
          const row = yield* sessionRow(db, outcome.success.refreshToken);
          expect(row?.restrictedUntil).toBeNull();
          expect(row?.restrictedAmr).toBeNull();
          expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(RECOVERY_SESSION_TTL_SEC);
        }).pipe(Effect.provide(layer));
      },
    );
  }

  it.effect(
    "a lift whose session a refresh has already replaced leaves no restricted session",
    () => {
      const { layer, db } = makeHarness();
      return Effect.gen(function* () {
        const user = yield* auth.registerProfile("rs-liftgone@example.com", "rsliftgone");
        const restricted = yield* auth.issueRecoverySession(
          user.id,
          user.accountId,
          user.email,
          user.handle,
          user.displayName,
          "otp",
        );
        const callerHash = auth.hashSessionToken(restricted.refreshToken);
        const rotated = yield* auth.refreshTokens(restricted.refreshToken);

        yield* auth.beginPasskeyRegistration(
          user.accountId,
          undefined,
          yield* signUpCaller(user.accountId),
        );
        yield* auth.completePasskeyRegistration(user.accountId, fakeAttestation(), callerHash);

        // A rotated-out hash lifts nothing and spares nothing: the replacement
        // goes with every other session rather than staying restricted.
        expect(yield* sessionRow(db, rotated.refreshToken)).toBeUndefined();
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("leaves an ordinary caller's session expiry alone", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // `liftSessionRestriction` runs on every passkey registration, so it has
      // to be inert on the everyday path — an ordinary add must not quietly
      // reset the caller's session clock.
      const user = yield* auth.registerProfile("rs-lift2@example.com", "rslift2");
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const before = yield* sessionRow(db, ordinary.refreshToken);

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.now() + 60_000));

      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* auth.completePasskeyRegistration(
        user.accountId,
        fakeAttestation(),
        auth.hashSessionToken(ordinary.refreshToken),
      );

      const after = yield* sessionRow(db, ordinary.refreshToken);
      expect(after!.expiresAt).toBe(before!.expiresAt);
      expect(after?.restrictedUntil).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("a recovery session enrols past the step-up gate; an ordinary one does not", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The common recovery case, not an edge: losing a phone does not delete
      // its passkey row, so the account still has ≥1 credential and the
      // step-up gate would otherwise make recovery impossible.
      const user = yield* auth.registerProfile("rs-gate@example.com", "rsgate");
      yield* seedPasskey(db, user.accountId, "pk_seeded00001", "seeded-credential");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      // No step-up token, account already holds a passkey.
      const refused = yield* Effect.flip(auth.beginPasskeyRegistration(user.accountId));
      expect(refused._tag).toBe("AuthError");

      // An ordinary live session of the same account, named the same way, is
      // refused too: the bypass belongs to the restricted session alone.
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const refusedOrdinary = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken(ordinary.refreshToken),
        }),
      );
      expect(refusedOrdinary._tag).toBe("AuthError");

      const allowed = yield* auth.beginPasskeyRegistration(user.accountId, undefined, {
        recoverySessionHash: auth.hashSessionToken(restricted.refreshToken),
      });
      expect(allowed.options.challenge).toBeTruthy();
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — the factor the bypass rests on", () => {
  // Enrolling past the step-up gate is the one privilege this session has, and
  // the argument for it is that the ceremony which minted the session was
  // already strong enough for that gate. These tests are what make that an
  // enforced precondition rather than a claim in a comment: the factor is
  // named at mint time, refused when the allow-list does not admit it, written
  // to the row, carried across rotation, and read back at the gate.

  it.effect("records the minting factor on the session row", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-amr@example.com", "rsamr");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "totp",
      );
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      expect((yield* sessionRow(db, restricted.refreshToken))?.restrictedAmr).toBe("totp");
      // The control: an ordinary session records no factor, so nothing on the
      // everyday path can ever satisfy the gate's allow-list check.
      expect((yield* sessionRow(db, ordinary.refreshToken))?.restrictedAmr).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to mint on a factor the register allow-list does not admit", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // A deployment that narrows `passkeyRegisterAllowedAmr` is saying an
      // emailed OTP is not strong enough to bind a new authenticator. A
      // recovery session minted from one would hand that account exactly the
      // strength the operator just withdrew.
      const narrowed = createAuthService({ ...config, passkeyRegisterAllowedAmr: ["webauthn"] });
      const user = yield* narrowed.registerProfile("rs-amrno@example.com", "rsamrno");

      const err = yield* Effect.flip(
        narrowed.issueRecoverySession(
          user.id,
          user.accountId,
          user.email,
          user.handle,
          user.displayName,
          "otp",
        ),
      );
      expect(err._tag).toBe("AuthError");
      // Refused at mint time means no session at all, not a session that fails
      // later: only the admitted factor's row exists.
      const admitted = yield* narrowed.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "webauthn",
      );
      const rows = yield* Effect.promise(() =>
        db.select().from(sessions).where(eq(sessions.accountId, user.accountId)),
      );
      expect(rows.map((r) => r.restrictedAmr)).toEqual(["webauthn"]);
      expect(admitted.accessToken).toBeTruthy();
    }).pipe(Effect.provide(layer));
  });

  it.effect("rotation carries the factor forward with the deadline", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // Dropping it on rotation would retire the bypass on the first silent
      // refresh — five minutes in, mid-recovery, with no error anywhere.
      const user = yield* auth.registerProfile("rs-amrrot@example.com", "rsamrrot");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "totp",
      );

      const rotated = yield* auth.refreshTokens(restricted.refreshToken);

      expect((yield* sessionRow(db, rotated.refreshToken))?.restrictedAmr).toBe("totp");
    }).pipe(Effect.provide(layer));
  });

  it.effect("the gate reads the recorded factor, not the caller's word for it", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // Same session, same hash, two services that disagree about which factors
      // may bind an authenticator. The one that does not admit `otp` must refuse
      // the bypass — which it can only do by reading the row.
      const user = yield* auth.registerProfile("rs-amrgate@example.com", "rsamrgate");
      yield* seedPasskey(db, user.accountId, "pk_amrgate0001", "amr-gate-credential");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const caller = { recoverySessionHash: auth.hashSessionToken(restricted.refreshToken) };

      const narrowed = createAuthService({ ...config, passkeyRegisterAllowedAmr: ["webauthn"] });
      const refused = yield* Effect.flip(
        narrowed.beginPasskeyRegistration(user.accountId, undefined, caller),
      );
      expect(refused._tag).toBe("AuthError");

      // The control, on the same row: the default allow-list admits `otp`.
      const allowed = yield* auth.beginPasskeyRegistration(user.accountId, undefined, caller);
      expect(allowed.options.challenge).toBeTruthy();
    }).pipe(Effect.provide(layer));
  });

  it.effect("a hash that is not a live restricted session of this account admits nothing", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-amrbad@example.com", "rsamrbad");
      yield* seedPasskey(db, user.accountId, "pk_amrbad00001", "amr-bad-credential");
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const other = yield* auth.registerProfile("rs-amrbad2@example.com", "rsamrbad2");
      const othersRecovery = yield* auth.issueRecoverySession(
        other.id,
        other.accountId,
        other.email,
        other.handle,
        other.displayName,
        "otp",
      );

      // The caller's own ORDINARY session: restricted_until is null, so there
      // is no ceremony behind it to inherit strength from.
      const viaOrdinary = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken(ordinary.refreshToken),
        }),
      );
      expect(viaOrdinary._tag).toBe("AuthError");

      // Another account's restricted session. Scoped by `account_id`, so a
      // borrowed hash buys nothing.
      const viaOther = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken(othersRecovery.refreshToken),
        }),
      );
      expect(viaOther._tag).toBe("AuthError");

      // A hash matching no row at all.
      const viaNothing = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken("ses_nothing"),
        }),
      );
      expect(viaNothing._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });

  it.effect("a restricted session past its deadline does not open the gate", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // `liveSessionRows` has no expiry term, so a row an instant past its
      // deadline is still nameable as the caller's session. The gate checks the
      // deadline itself rather than trusting that.
      const user = yield* auth.registerProfile("rs-amrexp@example.com", "rsamrexp");
      yield* seedPasskey(db, user.accountId, "pk_amrexp00001", "amr-exp-credential");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const caller = { recoverySessionHash: auth.hashSessionToken(restricted.refreshToken) };

      // The control first, while the session is alive.
      const allowed = yield* auth.beginPasskeyRegistration(user.accountId, undefined, caller);
      expect(allowed.options.challenge).toBeTruthy();

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.now() + (RECOVERY_SESSION_TTL_SEC + 60) * 1000));

      const refused = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, caller),
      );
      expect(refused._tag).toBe("AuthError");
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — what the lift refuses to do", () => {
  const fakeAttestation = () =>
    ({
      id: "x",
      rawId: "x",
      response: {},
      type: "public-key",
      clientExtensionResults: {},
    }) as never;

  it.effect("does not revive a restricted session that is already past its deadline", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The deadline is absolute, and the enrolment path is the one place that
      // could undo it: `liveSessionRows` still names an expired restricted row,
      // so without a liveness term the lift would turn a dead 15-minute session
      // into a live 30-day one. Expiry is otherwise enforced in
      // `verifyRefreshToken`, which enrolment never calls.
      const user = yield* auth.registerProfile("rs-liftexp@example.com", "rsliftexp");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      const before = yield* sessionRow(db, restricted.refreshToken);
      const callerHash = auth.hashSessionToken(restricted.refreshToken);

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.now() + (RECOVERY_SESSION_TTL_SEC + 60) * 1000));

      // The account holds no passkey yet, so the enrolment itself still runs —
      // this is the lift being refused, not the ceremony.
      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* auth.completePasskeyRegistration(user.accountId, fakeAttestation(), callerHash);

      const after = yield* sessionRow(db, restricted.refreshToken);
      expect(after?.restrictedUntil).toBe(before!.restrictedUntil);
      expect(after!.expiresAt).toBe(before!.expiresAt);
      expect(after?.restrictedAmr).toBe("otp");
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not lift a session belonging to another account", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // `completePasskeyRegistration` takes the caller's hash as a plain
      // parameter, so the predicate is what stops one account's enrolment
      // clearing the restriction on another account's recovery session. Its two
      // siblings over this table both scope by account for the same reason.
      const victim = yield* auth.registerProfile("rs-liftown@example.com", "rsliftown");
      const other = yield* auth.registerProfile("rs-liftown2@example.com", "rsliftown2");
      const restricted = yield* auth.issueRecoverySession(
        victim.id,
        victim.accountId,
        victim.email,
        victim.handle,
        victim.displayName,
        "otp",
      );
      const before = yield* sessionRow(db, restricted.refreshToken);

      yield* auth.beginPasskeyRegistration(
        other.accountId,
        undefined,
        yield* signUpCaller(other.accountId),
      );
      yield* auth.completePasskeyRegistration(
        other.accountId,
        fakeAttestation(),
        auth.hashSessionToken(restricted.refreshToken),
      );

      const after = yield* sessionRow(db, restricted.refreshToken);
      expect(after?.restrictedUntil).toBe(before!.restrictedUntil);
      expect(after!.expiresAt).toBe(before!.expiresAt);
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — the caps it does not lift", () => {
  // Documented in `[[wiki/osn/sessions]]`, and a documented property with no
  // test quietly stops being true.

  it.effect("a recovery session counts against the per-account session cap", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // It takes a slot like any other session — an account at the cap loses
      // its least recently used one to make room, rather than the recovery
      // session failing to issue.
      const user = yield* auth.registerProfile("rs-scap@example.com", "rsscap");
      const nowSec = Math.floor(Date.now() / 1000);
      yield* Effect.promise(() =>
        db.insert(sessions).values(
          Array.from({ length: MAX_SESSIONS_PER_ACCOUNT }, (_, i) => ({
            id: `seeded-session-${i}`,
            accountId: user.accountId,
            familyId: `sfam_seeded_${i}`,
            expiresAt: nowSec + 2592000,
            createdAt: nowSec,
            authenticatedAt: nowSec,
            uaLabel: null,
            // Ascending, so `seeded-session-0` is the least recently used and
            // the one eviction should take.
            lastUsedAt: nowSec + i,
            restrictedUntil: null,
            restrictedAmr: null,
          })),
        ),
      );

      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const rows = yield* Effect.promise(() =>
        db.select().from(sessions).where(eq(sessions.accountId, user.accountId)),
      );
      expect(rows).toHaveLength(MAX_SESSIONS_PER_ACCOUNT);
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(auth.hashSessionToken(restricted.refreshToken));
      expect(ids).not.toContain("seeded-session-0");
    }).pipe(Effect.provide(layer));
  });
});

describe("restricted recovery session — the passkey ceiling", () => {
  // An enrolment from a restricted recovery session is exempt from
  // `MAX_PASSKEYS_PER_ACCOUNT` and is never refused for want of a slot. What
  // keeps the count from ratcheting instead is a reclaim, and the reclaim can
  // only take back what THIS recovery episode lent —
  // `recovery`-provenance rows created at or after `accounts.last_recovered_at`.
  //
  // Both halves are load-bearing, and the second one is a security property
  // rather than housekeeping.
  //
  // The exemption is what keeps an account that holds the cap and has lost every
  // device reachable at all: it cannot enrol past the cap, and it cannot delete
  // to make room, because `passkeyDeleteAllowedAmr` is WebAuthn-only and a
  // restricted session cannot mint a step-up.
  //
  // The episode bound is what stops the reclaim becoming a deletion primitive
  // for whoever holds the mailbox. `provenance_amr` is stamped at insert and
  // never updated, so a `recovery` row keeps that value for the life of the
  // account — including long after it has matured into the account's real,
  // daily device. And the cooldown puts the earliest second recovery at the
  // moment the first lent credential matures, so a provenance-only filter meets
  // exactly one candidate in the case that actually occurs: the matured one.
  // The tests below name that case directly.

  const attestation = () =>
    ({
      id: "x",
      rawId: "x",
      response: {},
      type: "public-key",
      clientExtensionResults: {},
    }) as never;

  /**
   * The instant this test's recovery episode landed, and the instants either
   * side of it that the seeds are placed against.
   *
   * Everything is pinned to explicit `Date`s rather than to `new Date()` at seed
   * time. `passkeys.created_at` and `accounts.last_recovered_at` are both unix
   * SECONDS, so rows written by real time land in the same second more often
   * than not, and a test that turns on which side of the recovery a credential
   * falls would go green by luck.
   */
  const NOW = Date.now();
  /** The current episode: `accounts.last_recovered_at`. */
  const RECOVERED_AT_SEC = Math.floor(NOW / 1000) - 60;
  /** A credential this episode lent — created after the recovery stamped. */
  const LENT_BY_THIS = new Date((RECOVERED_AT_SEC + 5) * 1000);
  /**
   * A credential an EARLIER recovery lent, since matured — past its own W1
   * window, and so indistinguishable from a credential the owner uses daily.
   */
  const MATURED = new Date(NOW - RECOVERY_COOLDOWN_MS - 60 * 60 * 1000);

  /** Stamps the account's recovery window, as `completeRecoveryFactor` does. */
  const stampRecovery = (
    db: ReturnType<typeof makeHarness>["db"],
    accountId: string,
    atSec = RECOVERED_AT_SEC,
  ) =>
    Effect.promise(() =>
      db.update(accounts).set({ lastRecoveredAt: atSec }).where(eq(accounts.id, accountId)),
    );

  /** Mints a restricted recovery session and returns its hashed id. */
  const recoverySessionFor = (user: {
    id: string;
    accountId: string;
    email: string;
    handle: string;
    displayName: string | null;
  }) =>
    Effect.gen(function* () {
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );
      return auth.hashSessionToken(restricted.refreshToken);
    });

  const passkeyRows = (db: ReturnType<typeof makeHarness>["db"], accountId: string) =>
    Effect.promise(() => db.select().from(passkeys).where(eq(passkeys.accountId, accountId)));

  /** Runs one whole recovery enrolment ceremony against the given session. */
  const enrol = (accountId: string, sessionHash: string) =>
    Effect.gen(function* () {
      yield* auth.beginPasskeyRegistration(accountId, undefined, {
        recoverySessionHash: sessionHash,
      });
      yield* auth.completePasskeyRegistration(accountId, attestation(), sessionHash);
    });

  /** The label the ceremony just emitted. See `reclaimOutcomes`. */
  const lastOutcome = () => reclaimOutcomes.at(-1);

  it.effect("an account with no passkey that recovers enrols its first one as `recovery`", () => {
    // Red on stamping every first passkey `webauthn`: a passkey enrolled from
    // a session an emailed link opened would remove an app's data, or change
    // the email, at once, with no hold.
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-first@example.com", "rsfirst");
      // No recovery stamped on the account, as after a disown lands between a
      // recovery's stamp and its session: the restricted session alone decides.
      const sessionHash = yield* recoverySessionFor(user);
      const stepsBefore = registerSteps.length;

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.provenanceAmr)).toEqual(["recovery"]);
      // Not a sign-up's first passkey, so the funnel does not count it.
      expect(registerSteps.slice(stepsBefore)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a first passkey a recovery code's session enrols is `recovery` too", () => {
    // Red on keying the stamp on the session's kind alone: a recovery code
    // signs in with an ordinary session, and the recovery it records on the
    // account is what the hold answers to.
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-code@example.com", "rscode");
      yield* stampRecovery(db, user.accountId);
      // The ordinary session a recovery code signs in with.
      const signedIn = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* auth.completePasskeyRegistration(
        user.accountId,
        attestation(),
        auth.hashSessionToken(signedIn.refreshToken),
      );

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.provenanceAmr)).toEqual(["recovery"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a first passkey enrolled once a recovery's 72 hours are over is `webauthn`", () => {
    // Red on stamping every first passkey after any recovery, however old.
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-old@example.com", "rsold");
      yield* stampRecovery(
        db,
        user.accountId,
        Math.floor((Date.now() - RECOVERY_COOLDOWN_MS) / 1000) - 1,
      );
      const signedIn = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );

      yield* auth.beginPasskeyRegistration(
        user.accountId,
        undefined,
        yield* signUpCaller(user.accountId),
      );
      yield* auth.completePasskeyRegistration(
        user.accountId,
        attestation(),
        auth.hashSessionToken(signedIn.refreshToken),
      );

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.provenanceAmr)).toEqual(["webauthn"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("an account at the cap can recover, and ends up one credential above it", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-cap@example.com", "rscap");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_cap${i}`, `cap-credential-${i}`);
      }
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      const begun = yield* auth.beginPasskeyRegistration(user.accountId, undefined, {
        recoverySessionHash: sessionHash,
      });
      expect(begun.options.challenge).toBeTruthy();
      yield* auth.completePasskeyRegistration(user.accountId, attestation(), sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      // The headroom was spent, nothing was reclaimed, and every credential the
      // account already held survived.
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
      expect(rows.filter((r) => r.provenanceAmr === "recovery")).toHaveLength(1);
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        expect(rows.map((r) => r.id)).toContain(`pk_cap${i}`);
      }
      expect(lastOutcome()).toBe("headroom_used");
    }).pipe(Effect.provide(layer));
  });

  it.effect("never reclaims a credential an EARLIER recovery lent, once it has matured", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The boundary that matters, and the one a real second recovery always
      // meets. An account that recovers at the cap ends on the ceiling with one
      // `recovery` row; `accounts.last_recovered_at` is stamped when that
      // session is minted, so the cooldown makes the EARLIEST permitted second
      // recovery the moment that credential matures. The sole candidate is
      // therefore matured, every time — and `provenance_amr` is never updated
      // after insert, so it still says `recovery` however long the owner has
      // been using the device.
      //
      // Selecting on provenance alone deletes it here, which hands a
      // mailbox-only attacker the owner's last working credential with no
      // step-up presented anywhere. The episode bound is what refuses that: the
      // credential predates this recovery, so this recovery may not have it.
      //
      // Goes red on selecting candidates by provenance alone —
      // `.filter((pk) => pk.provenanceAmr === "recovery")` with no bound on
      // `created_at`.
      const user = yield* auth.registerProfile("rs-matured@example.com", "rsmatured");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_m${i}`, `matured-credential-${i}`);
      }
      // The slot the previous recovery lent, now the account's real device: a
      // full cooldown plus an hour old, so its own W1 window has elapsed and it
      // can already delete anything. That is precisely what makes it the owner
      // acting rather than a loan outstanding.
      yield* seedPasskey(db, user.accountId, "pk_matured", "matured-loan", {
        provenanceAmr: "recovery",
        createdAt: MATURED,
      });
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      // Kept: a credential older than this recovery is out of its reach.
      expect(rows.map((r) => r.id)).toContain("pk_matured");
      // And the enrolment still happened — the threshold gave way, not the
      // credential. A refusal here would leave an account at the cap with no
      // way back in.
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING + 1);
      expect(lastOutcome()).toBe("ceiling_yielded");
    }).pipe(Effect.provide(layer));
  });

  it.effect("reclaims a credential THIS episode lent, so one episode adds one credential", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The other half. A single episode can land two completes — the
      // over-count `completePasskeyRegistration` documents — and the second one
      // takes back the first one's slot rather than stacking on it. Nothing here
      // predates the recovery, so nothing here is out of reach.
      const user = yield* auth.registerProfile("rs-ratchet@example.com", "rsratchet");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_r${i}`, `ratchet-credential-${i}`);
      }
      yield* seedPasskey(db, user.accountId, "pk_lent", "lent-credential", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      // Back on the ceiling: the slot was reclaimed and re-lent.
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
      expect(rows.map((r) => r.id)).not.toContain("pk_lent");
      expect(rows.filter((r) => r.provenanceAmr === "recovery")).toHaveLength(1);
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });

  it.effect("takes this episode's loan and leaves an earlier, matured one standing", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // Both kinds of `recovery` row on one account, which is the state the
      // double-complete over-count produces on an account that recovered before.
      // The choice between them is the whole rule in one assertion.
      const user = yield* auth.registerProfile("rs-newest@example.com", "rsnewest");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT - 1; i++) {
        yield* seedPasskey(db, user.accountId, `pk_n${i}`, `newest-credential-${i}`);
      }
      // The owner recovered long ago and has used this credential ever since.
      yield* seedPasskey(db, user.accountId, "pk_matured", "matured-credential", {
        provenanceAmr: "recovery",
        createdAt: MATURED,
      });
      // Minted by the recovery now in progress. This is the slot to take.
      yield* seedPasskey(db, user.accountId, "pk_fresh", "fresh-credential", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const ids = (yield* passkeyRows(db, user.accountId)).map((r) => r.id);
      expect(ids).not.toContain("pk_fresh");
      expect(ids).toContain("pk_matured");
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });

  it.effect("never reclaims a pre-recovery credential, whatever the ordering", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The hard constraint on provenance, alongside the one on time: a
      // restricted session must not be able to remove a credential the account
      // established for itself. Only `recovery` provenance is reclaimable —
      // `webauthn`, `otp`, `totp` and a NULL column (which reads as `webauthn`)
      // are all out of reach, even when they were created after the recovery.
      const user = yield* auth.registerProfile("rs-pre@example.com", "rspre");
      for (const [id, credential, provenanceAmr] of [
        ["pk_p_webauthn", "pre-webauthn", "webauthn"],
        ["pk_p_otp", "pre-otp", "otp"],
        ["pk_p_totp", "pre-totp", "totp"],
      ] as const) {
        yield* seedPasskey(db, user.accountId, id, credential, {
          provenanceAmr,
          // After the recovery, so only the provenance keeps them safe.
          createdAt: LENT_BY_THIS,
        });
      }
      yield* seedPasskey(db, user.accountId, "pk_p_null", "pre-null", {
        createdAt: LENT_BY_THIS,
      });
      // The lent slot, so the account sits above the ceiling and the reclaim
      // actually fires — otherwise this test would pass on the headroom branch
      // without ever exercising the choice it is named for.
      yield* seedPasskey(db, user.accountId, "pk_p_lent", "pre-lent", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT - 4; i++) {
        yield* seedPasskey(db, user.accountId, `pk_p${i}`, `pre-credential-${i}`);
      }
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const ids = (yield* passkeyRows(db, user.accountId)).map((r) => r.id);
      // The `recovery` row paid for the slot; every other provenance survived.
      expect(ids).not.toContain("pk_p_lent");
      for (const kept of ["pk_p_webauthn", "pk_p_otp", "pk_p_totp", "pk_p_null"]) {
        expect(ids).toContain(kept);
      }
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });

  it.effect("breaks a same-second tie deterministically, and safely", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // `passkeys.created_at` is unix SECONDS, so two credentials written in the
      // same second are indistinguishable by time. The tie is CONSTRUCTED here —
      // one explicit Date passed to both seeds — rather than hoped for from two
      // `new Date()` calls, which land in the same second most of the time but
      // not always.
      //
      // Either tied row is equally safe to take: both are rows this same episode
      // lent. What must hold is that exactly one goes, the account lands back on
      // the ceiling, and the pre-recovery credentials are untouched.
      const user = yield* auth.registerProfile("rs-tie@example.com", "rstie");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT - 1; i++) {
        yield* seedPasskey(db, user.accountId, `pk_t${i}`, `tie-credential-${i}`);
      }
      for (const [id, credential] of [
        ["pk_tie_a", "tie-a"],
        ["pk_tie_b", "tie-b"],
      ] as const) {
        yield* seedPasskey(db, user.accountId, id, credential, {
          provenanceAmr: "recovery",
          createdAt: LENT_BY_THIS,
        });
      }
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
      const survivors = rows.map((r) => r.id);
      // Exactly one of the tied pair went.
      expect(survivors.filter((id) => id === "pk_tie_a" || id === "pk_tie_b")).toHaveLength(1);
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT - 1; i++) {
        expect(survivors).toContain(`pk_t${i}`);
      }
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });

  it.effect("is admitted above the ceiling with nothing of its own to reclaim", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // Nothing on the account is reclaimable and the account is over the
      // threshold anyway. The enrolment is still admitted: a refusal here is an
      // account nobody can reach again, which is the failure this path exists to
      // remove. The threshold gives way and the counter says so.
      const user = yield* auth.registerProfile("rs-none@example.com", "rsnone");
      for (let i = 0; i < RECOVERY_ENROLMENT_PASSKEY_CEILING; i++) {
        yield* seedPasskey(db, user.accountId, `pk_none${i}`, `none-credential-${i}`, {
          provenanceAmr: "webauthn",
        });
      }
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING + 1);
      for (let i = 0; i < RECOVERY_ENROLMENT_PASSKEY_CEILING; i++) {
        expect(rows.map((r) => r.id)).toContain(`pk_none${i}`);
      }
      expect(lastOutcome()).toBe("ceiling_yielded");
    }).pipe(Effect.provide(layer));
  });

  it.effect("reclaims nothing when the account has no recovery on record", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // Fail-closed on the bound itself. With `last_recovered_at` NULL there is
      // no episode to measure against, so nothing can be shown to be this
      // episode's own and nothing is taken — not even a `recovery`-provenance
      // row sitting right there.
      const user = yield* auth.registerProfile("rs-nowindow@example.com", "rsnowindow");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_w${i}`, `window-credential-${i}`);
      }
      yield* seedPasskey(db, user.accountId, "pk_w_lent", "window-lent", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.id)).toContain("pk_w_lent");
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING + 1);
      expect(lastOutcome()).toBe("ceiling_yielded");
    }).pipe(Effect.provide(layer));
  });

  it.effect("an ordinary enrolment at the cap is still refused, ceiling or no ceiling", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      // The exemption belongs to the recovery bypass alone. A caller holding a
      // real step-up token gets `MAX_PASSKEYS_PER_ACCOUNT` and nothing more —
      // otherwise the cap would have been raised for everyone by accident.
      const user = yield* auth.registerProfile("rs-ord@example.com", "rsord");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_o${i}`, `ordinary-credential-${i}`);
      }
      yield* stampRecovery(db, user.accountId);

      const refused = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, "any-token"),
      );
      expect(refused._tag).toBe("AuthError");
      expect((refused as { message: string }).message).toContain("Passkey limit reached");
    }).pipe(Effect.provide(layer));
  });

  it.effect("writes a passkey_reclaimed security event only when something was reclaimed", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-sev@example.com", "rssev");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_s${i}`, `sev-credential-${i}`);
      }
      yield* stampRecovery(db, user.accountId);
      yield* enrol(user.accountId, yield* recoverySessionFor(user));

      const events = () =>
        Effect.promise(() =>
          db.select().from(securityEvents).where(eq(securityEvents.accountId, user.accountId)),
        );
      // Headroom only — a credential was added, none was taken.
      expect((yield* events()).filter((r) => r.kind === "passkey_reclaimed")).toHaveLength(0);
      expect(lastOutcome()).toBe("headroom_used");

      // Put a loan from this same episode on the account, so the next ceremony
      // has something of its own to call in.
      yield* seedPasskey(db, user.accountId, "pk_s_lent", "sev-lent", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      yield* enrol(user.accountId, yield* recoverySessionFor(user));

      // The audit row is the only record that a credential vanished on a path
      // nobody drove, so it is not optional.
      expect((yield* events()).filter((r) => r.kind === "passkey_reclaimed")).toHaveLength(1);
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });
});
