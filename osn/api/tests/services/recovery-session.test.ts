import { it, expect, describe } from "@effect/vitest";
import { accounts, passkeys, securityEvents, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { extractClaims } from "@shared/osn-auth-client/verify";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll, afterEach, vi } from "vitest";

import { resolveAccessTokenPrincipal, resolveAccountId } from "../../src/lib/auth-derive";
import { fromEpochSeconds, now as clockNow, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { buildSessionCookies, readSessionCookie } from "../../src/lib/cookie-session";
import {
  ACCESS_TOKEN_AUDIENCE,
  MAX_PASSKEYS_PER_ACCOUNT,
  MAX_SESSIONS_PER_ACCOUNT,
  RECOVERY_COOLDOWN,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
  RECOVERY_SESSION_TTL,
  RECOVERY_TOKEN_AUDIENCE,
  isReservedOidcClientId,
} from "../../src/services/auth/constants";
import type { PasskeyProvenance } from "../../src/services/auth/types";
import { holdQueries } from "../helpers/held-query";
import { registerWithPasskey, signUpCaller } from "../helpers/passkey-row";

const reclaimOutcomes = vi.hoisted(() => [] as string[]);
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
  vi.restoreAllMocks();
});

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

const seedPasskey = (
  db: ReturnType<typeof makeHarness>["db"],
  accountId: string,
  id: string,
  credentialId: string,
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
      createdAt: options?.createdAt ?? toDbDate(clockNow()),
      label: null,
      provenanceAmr: options?.provenanceAmr ?? null,
      lastUsedAt: null,
      aaguid: null,
      backupEligible: false,
      backupState: false,
      updatedAt: toEpochSeconds(clockNow()),
    }),
  );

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
      expect(typeof payload["osn_sid"]).toBe("string");

      const row = yield* sessionRow(db, restricted.refreshToken);
      expect(row?.restrictedUntil).not.toBeNull();
      expect(row!.expiresAt).toBe(row!.restrictedUntil);
      expect(row!.expiresAt - row!.createdAt).toBe(RECOVERY_SESSION_TTL.total("seconds"));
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
    expect(isReservedOidcClientId(RECOVERY_TOKEN_AUDIENCE)).toBe(true);
    expect(isReservedOidcClientId(ACCESS_TOKEN_AUDIENCE)).toBe(true);
  });
});

describe("restricted recovery session — every verifier rejects it", () => {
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

      expect(payloadOf(rotated.accessToken)["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);

      const after = yield* sessionRow(db, rotated.refreshToken);
      expect(after?.restrictedUntil).toBe(before!.restrictedUntil);
      expect(after!.expiresAt).toBe(before!.expiresAt);
    }).pipe(Effect.provide(layer));
  });

  it.effect("the sliding window never extends a restricted session", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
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

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(clockNow().add({ hours: 16 * 24 }).epochMilliseconds);

      yield* auth.verifyRefreshToken(ordinary.refreshToken);

      const after = yield* sessionRow(db, ordinary.refreshToken);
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

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(clockNow().add(RECOVERY_SESSION_TTL).add({ seconds: 60 }).epochMilliseconds);

      const err = yield* Effect.flip(auth.refreshTokens(restricted.refreshToken));
      expect(err._tag).toBe("AuthError");

      const stillGood = yield* auth.refreshTokens(ordinary.refreshToken);
      expect(payloadOf(stillGood.accessToken)["aud"]).toBe(ACCESS_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a rotation late in the window mints a token that dies with the row", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const base = Temporal.Instant.from("2026-01-01T12:00:00Z").epochMilliseconds;
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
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

      const remaining = 30;
      vi.setSystemTime(base + RECOVERY_SESSION_TTL.total("milliseconds") - remaining * 1000);

      const rotated = yield* auth.refreshTokens(restricted.refreshToken);

      expect(rotated.expiresIn).toBe(remaining);
      const payload = payloadOf(rotated.accessToken);
      expect((payload["exp"] as number) - (payload["iat"] as number)).toBe(remaining);
      expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
    }).pipe(Effect.provide(layer));
  });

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
        const restrictedUntil = fromEpochSeconds(row!.restrictedUntil!);

        const clockSpy = vi.spyOn(Temporal.Now, "instant");
        clockSpy.mockReturnValueOnce(restrictedUntil.subtract({ seconds: 5 }));
        clockSpy.mockReturnValue(restrictedUntil);

        const rotated = yield* auth.refreshTokens(restricted.refreshToken);
        clockSpy.mockRestore();

        expect(rotated.expiresIn).toBe(1);
        const payload = payloadOf(rotated.accessToken);
        expect((payload["exp"] as number) - (payload["iat"] as number)).toBe(1);
        expect(payload["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect(
    "a configured TTL above the window is capped at mint, and only for the restricted session",
    () => {
      const { layer } = makeHarness();
      return Effect.gen(function* () {
        const longTtl = RECOVERY_SESSION_TTL.total("seconds") * 2;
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
        expect(restricted.expiresIn).toBe(RECOVERY_SESSION_TTL.total("seconds"));
        expect((restrictedPayload["exp"] as number) - (restrictedPayload["iat"] as number)).toBe(
          RECOVERY_SESSION_TTL.total("seconds"),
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
      const user = yield* auth.registerProfile("rs-cookie@example.com", "rscookie");
      const restricted = yield* auth.issueRecoverySession(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
        "otp",
      );

      const setCookie = buildSessionCookies(restricted.refreshToken, COOKIE_CONFIG);
      const cookieHeader = setCookie.map((c) => c.split(";")[0]).join("; ");
      const token = readSessionCookie(cookieHeader, COOKIE_CONFIG);
      expect(token).toBe(restricted.refreshToken);

      const caller = yield* auth.classifyCallerSession(user.accountId, user.id, {
        cookieSessionHash: auth.hashSessionToken(token!),
        sessionBinding: null,
      });
      expect(caller._tag).toBe("resolved");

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
      expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(
        RECOVERY_SESSION_TTL.total("seconds"),
      );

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
      expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(
        RECOVERY_SESSION_TTL.total("seconds"),
      );
    }).pipe(Effect.provide(layer));
  });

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
          expect(row!.expiresAt - row!.createdAt).toBeGreaterThan(
            RECOVERY_SESSION_TTL.total("seconds"),
          );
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

        expect(yield* sessionRow(db, rotated.refreshToken)).toBeUndefined();
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("leaves an ordinary caller's session expiry alone", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-lift2@example.com", "rslift2");
      const ordinary = yield* auth.issueTokens(
        user.id,
        user.accountId,
        user.email,
        user.handle,
        user.displayName,
      );
      const before = yield* sessionRow(db, ordinary.refreshToken);

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(clockNow().add({ minutes: 1 }).epochMilliseconds);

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

      const refused = yield* Effect.flip(auth.beginPasskeyRegistration(user.accountId));
      expect(refused._tag).toBe("AuthError");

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
      expect((yield* sessionRow(db, ordinary.refreshToken))?.restrictedAmr).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to mint on a factor the register allow-list does not admit", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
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

      const viaOrdinary = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken(ordinary.refreshToken),
        }),
      );
      expect(viaOrdinary._tag).toBe("AuthError");

      const viaOther = yield* Effect.flip(
        auth.beginPasskeyRegistration(user.accountId, undefined, {
          recoverySessionHash: auth.hashSessionToken(othersRecovery.refreshToken),
        }),
      );
      expect(viaOther._tag).toBe("AuthError");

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

      const allowed = yield* auth.beginPasskeyRegistration(user.accountId, undefined, caller);
      expect(allowed.options.challenge).toBeTruthy();

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(clockNow().add(RECOVERY_SESSION_TTL).add({ seconds: 60 }).epochMilliseconds);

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

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(clockNow().add(RECOVERY_SESSION_TTL).add({ seconds: 60 }).epochMilliseconds);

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
  it.effect("a recovery session counts against the per-account session cap", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-scap@example.com", "rsscap");
      const nowSec = toEpochSeconds(clockNow());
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
  const attestation = () =>
    ({
      id: "x",
      rawId: "x",
      response: {},
      type: "public-key",
      clientExtensionResults: {},
    }) as never;

  const NOW = clockNow().epochMilliseconds;
  const RECOVERED_AT_SEC = Math.floor(NOW / 1000) - 60;
  const LENT_BY_THIS = toDbDate(fromEpochSeconds(RECOVERED_AT_SEC + 5));
  const MATURED = toDbDate(
    Temporal.Instant.fromEpochMilliseconds(NOW).subtract(RECOVERY_COOLDOWN).subtract({ hours: 1 }),
  );

  const stampRecovery = (
    db: ReturnType<typeof makeHarness>["db"],
    accountId: string,
    atSec = RECOVERED_AT_SEC,
  ) =>
    Effect.promise(() =>
      db.update(accounts).set({ lastRecoveredAt: atSec }).where(eq(accounts.id, accountId)),
    );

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

  const enrol = (accountId: string, sessionHash: string) =>
    Effect.gen(function* () {
      yield* auth.beginPasskeyRegistration(accountId, undefined, {
        recoverySessionHash: sessionHash,
      });
      yield* auth.completePasskeyRegistration(accountId, attestation(), sessionHash);
    });

  const lastOutcome = () => reclaimOutcomes.at(-1);

  it.effect("an account with no passkey that recovers enrols its first one as `recovery`", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-first@example.com", "rsfirst");
      const sessionHash = yield* recoverySessionFor(user);
      const stepsBefore = registerSteps.length;

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.provenanceAmr)).toEqual(["recovery"]);
      expect(registerSteps.slice(stepsBefore)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a first passkey a recovery code's session enrols is `recovery` too", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-code@example.com", "rscode");
      yield* stampRecovery(db, user.accountId);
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
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-old@example.com", "rsold");
      yield* stampRecovery(
        db,
        user.accountId,
        toEpochSeconds(clockNow().subtract(RECOVERY_COOLDOWN)) - 1,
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

  for (const [sinceRecovery, provenance] of [
    [RECOVERY_COOLDOWN.total("seconds"), "webauthn"],
    [RECOVERY_COOLDOWN.total("seconds") - 1, "recovery"],
  ] as const) {
    it.effect(
      `a first passkey enrolled ${sinceRecovery} s after a recovery is \`${provenance}\``,
      () => {
        const { layer, db } = makeHarness();
        return Effect.gen(function* () {
          vi.setSystemTime(1_767_225_600_000);
          const user = yield* auth.registerProfile(
            `rs-edge${sinceRecovery}@example.com`,
            `rsedge${sinceRecovery}`,
          );
          yield* stampRecovery(db, user.accountId, toEpochSeconds(clockNow()) - sinceRecovery);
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
          expect(rows.map((r) => r.provenanceAmr)).toEqual([provenance]);
        }).pipe(Effect.provide(layer));
      },
    );
  }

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
      const user = yield* auth.registerProfile("rs-matured@example.com", "rsmatured");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
        yield* seedPasskey(db, user.accountId, `pk_m${i}`, `matured-credential-${i}`);
      }
      yield* seedPasskey(db, user.accountId, "pk_matured", "matured-loan", {
        provenanceAmr: "recovery",
        createdAt: MATURED,
      });
      yield* stampRecovery(db, user.accountId);
      const sessionHash = yield* recoverySessionFor(user);

      yield* enrol(user.accountId, sessionHash);

      const rows = yield* passkeyRows(db, user.accountId);
      expect(rows.map((r) => r.id)).toContain("pk_matured");
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING + 1);
      expect(lastOutcome()).toBe("ceiling_yielded");
    }).pipe(Effect.provide(layer));
  });

  it.effect("reclaims a credential THIS episode lent, so one episode adds one credential", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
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
      expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
      expect(rows.map((r) => r.id)).not.toContain("pk_lent");
      expect(rows.filter((r) => r.provenanceAmr === "recovery")).toHaveLength(1);
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });

  it.effect("takes this episode's loan and leaves an earlier, matured one standing", () => {
    const { layer, db } = makeHarness();
    return Effect.gen(function* () {
      const user = yield* auth.registerProfile("rs-newest@example.com", "rsnewest");
      for (let i = 0; i < MAX_PASSKEYS_PER_ACCOUNT - 1; i++) {
        yield* seedPasskey(db, user.accountId, `pk_n${i}`, `newest-credential-${i}`);
      }
      yield* seedPasskey(db, user.accountId, "pk_matured", "matured-credential", {
        provenanceAmr: "recovery",
        createdAt: MATURED,
      });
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
      const user = yield* auth.registerProfile("rs-pre@example.com", "rspre");
      for (const [id, credential, provenanceAmr] of [
        ["pk_p_webauthn", "pre-webauthn", "webauthn"],
        ["pk_p_otp", "pre-otp", "otp"],
        ["pk_p_totp", "pre-totp", "totp"],
      ] as const) {
        yield* seedPasskey(db, user.accountId, id, credential, {
          provenanceAmr,
          createdAt: LENT_BY_THIS,
        });
      }
      yield* seedPasskey(db, user.accountId, "pk_p_null", "pre-null", {
        createdAt: LENT_BY_THIS,
      });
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
      expect((yield* events()).filter((r) => r.kind === "passkey_reclaimed")).toHaveLength(0);
      expect(lastOutcome()).toBe("headroom_used");

      yield* seedPasskey(db, user.accountId, "pk_s_lent", "sev-lent", {
        provenanceAmr: "recovery",
        createdAt: LENT_BY_THIS,
      });
      yield* enrol(user.accountId, yield* recoverySessionFor(user));

      expect((yield* events()).filter((r) => r.kind === "passkey_reclaimed")).toHaveLength(1);
      expect(lastOutcome()).toBe("reclaimed");
    }).pipe(Effect.provide(layer));
  });
});
