import {
  accounts,
  oauthAuthorizationCodes,
  passkeys,
  recoveryCodes,
  securityEvents,
  sessions,
  totpCredentials,
} from "@osn/db/schema";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto";
import type { RecordedEmail } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import { fromEpochSeconds, now, toDbDate, toEpochSeconds, duration } from "../../src/lib/clock";
import { createDefaultAuthRateLimiters } from "../../src/routes/auth/limiters";
import { createInternalGraphRoutes } from "../../src/routes/graph-internal";
import { createAuthService } from "../../src/services/auth";
import { hashSessionToken } from "../../src/services/auth/helpers";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { signUpCaller } from "../helpers/passkey-row";
import {
  beginRecoveryThroughRoutes,
  latestRecoveryLinkTo,
  recoveredResponse,
  recoveryStatusThroughRoutes,
} from "../helpers/recovery-link";
import { createAuthRoutes } from "../helpers/routes";
import { mintingSession, mintStepUpToken } from "../helpers/step-up-session";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

function disownTokenFrom(recorded: () => readonly RecordedEmail[]): string {
  const notice = recorded().find((r) => r.template === "recovery-used");
  if (!notice) throw new Error("no recovery-used notice was sent");
  const match = /#token=([^\s"<]+)/.exec(notice.text + notice.html);
  if (!match) throw new Error("recovery-used notice carried no disown token");
  return decodeURIComponent(match[1]!);
}

describe("internal service registration public-key enforcement", () => {
  it("POST /graph/internal/register-service rejects a private JWK with 400", async () => {
    const { layer } = createTestLayerWithSqlite();
    const secret = "s".repeat(32);
    const app = createInternalGraphRoutes(layer, undefined, secret);
    const { privateKey } = await generateArcKeyPair();
    const privateJwk = await exportKeyToJwk(privateKey);

    const res = await app.handle(
      new Request("http://localhost/graph/internal/register-service", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({
          serviceId: "pulse-api",
          keyId: "kid_priv_1",
          publicKeyJwk: privateJwk,
          allowedScopes: "graph:read",
        }),
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid public key JWK" });
  });
});

describe("passkey step-up userVerification alignment", () => {
  it("beginStepUpPasskey requests userVerification: required", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("uv-req@example.com", "uvreq"));
    await db.insert(passkeys).values({
      id: "pk_uvreq_1",
      accountId: profile.accountId,
      credentialId: "cred-uv-req-1",
      publicKey: "AQIDBA==",
      counter: 0,
      transports: null,
      createdAt: toDbDate(now()),
      provenanceAmr: "webauthn",
    });

    const { options } = await svc(auth.beginStepUpPasskey(profile.accountId));
    expect(options.userVerification).toBe("required");
  });
});

describe("auth route rate limits and safe error responses", () => {
  it("enforces rate limits on POST /token, POST /logout, and POST /register/email-verification-nonce", async () => {
    const { layer } = createTestLayerWithSqlite();
    const limiters = {
      ...createDefaultAuthRateLimiters(),
      tokenRefresh: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      logout: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      emailVerificationNonce: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    };
    const app = createAuthRoutes(config, layer, Layer.empty, limiters);

    const token1 = await app.handle(json("/token", { grant_type: "refresh_token" }));
    expect(token1.status).toBe(400);
    const token2 = await app.handle(json("/token", { grant_type: "refresh_token" }));
    expect(token2.status).toBe(429);

    const logout1 = await app.handle(json("/logout", {}));
    expect(logout1.status).toBe(200);
    const logout2 = await app.handle(json("/logout", {}));
    expect(logout2.status).toBe(429);

    const nonce1 = await app.handle(json("/register/email-verification-nonce", {}));
    expect(nonce1.status).toBe(404);
    const nonce2 = await app.handle(json("/register/email-verification-nonce", {}));
    expect(nonce2.status).toBe(429);
  });

  it("never echoes raw internal error text on POST /token or GET /handle/:handle", async () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const app = createAuthRoutes(config, layer);

    const tokenRes = await app.handle(
      json("/token", { grant_type: "refresh_token" }, { cookie: "osn_session=ses_not_real" }),
    );
    expect(tokenRes.status).toBe(400);
    expect(await tokenRes.json()).toEqual({
      error: "invalid_grant",
      message: "AuthError: Invalid or expired session",
    });

    sqlite.run("DROP TABLE users");
    const handleRes = await app.handle(new Request("http://localhost/handle/alice"));
    expect(handleRes.status).toBe(500);
    const handleBody = (await handleRes.json()) as { error?: string };
    expect(handleBody).toEqual({ error: "internal_error" });
    expect(JSON.stringify(handleBody)).not.toContain("no such table");
  });
});

describe("expired sessions in classifyCallerSession and beginPasskeyRegistration", () => {
  it("treats an expired session row as stale in classifyCallerSession", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("exp-cls@example.com", "expcls"));
    const nowSec = toEpochSeconds(now());
    const token = "ses_expired_classify_test";
    const hash = hashSessionToken(token);
    await db.insert(sessions).values({
      id: hash,
      accountId: profile.accountId,
      familyId: "sfam_expcls",
      expiresAt: nowSec - 10,
      createdAt: nowSec - 60,
      authenticatedAt: nowSec - 60,
      lastUsedAt: nowSec - 60,
    });

    const resolved = await svc(
      auth.classifyCallerSession(profile.accountId, profile.id, { cookieSessionHash: hash }),
    );
    expect(resolved).toEqual({ _tag: "stale" });
  });

  it("refuses beginPasskeyRegistration without step-up when a restricted sign-up session is expired", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("exp-su@example.com", "expsu"));
    const caller = await svc(signUpCaller(profile.accountId));
    const nowSec = toEpochSeconds(now());
    await db
      .update(sessions)
      .set({ restrictedUntil: nowSec - 5, expiresAt: nowSec - 5 })
      .where(eq(sessions.id, caller.recoverySessionHash));

    const err = await svc(
      Effect.flip(auth.beginPasskeyRegistration(profile.accountId, undefined, caller)),
    );
    expect(err._tag).toBe("AuthError");
    expect(err.message).toBe("Step-up required");
  });
});

describe("concurrent recovery cooldown guard", () => {
  it("allows only one of two concurrent recovery completions on the same account", async () => {
    const { layer } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("race-rec@example.com", "racerec"));
    const { base32Decode, deriveTotpCode } = await import("@shared/crypto/totp");
    const enrolStepUp = await svc(
      mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll"),
    );
    const { totpSecret } = await svc(auth.beginTotpEnrollment(profile.accountId, enrolStepUp));
    const secret = base32Decode(totpSecret);
    const baseStep = Math.floor(now().epochMilliseconds / 1000 / 30);
    const enrolCode = await deriveTotpCode(secret, baseStep - 1);
    await svc(auth.completeTotpEnrollment(profile.accountId, enrolCode, null));

    const code1 = await deriveTotpCode(secret, baseStep);
    const code2 = await deriveTotpCode(secret, baseStep + 1);

    const [first, second] = await Promise.all([
      svc(Effect.result(auth.completeTotpRecovery(profile.email, code1))),
      svc(Effect.result(auth.completeTotpRecovery(profile.email, code2))),
    ]);

    const outcomes = [first._tag, second._tag].toSorted();
    expect(outcomes).toEqual(["Failure", "Success"]);
  });
});

describe("post-recovery provenance hold and disown cleanup", () => {
  it("holds recovery_generate, totp_enroll, totp_disable, and account_export during the 72h recovery window except for pre-recovery passkeys and exhausted recovery codes", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("hold-all@example.com", "holdall"));
    const nowSec = toEpochSeconds(now());
    const preRecoveryAt = nowSec - 3600;
    const recoveredAt = nowSec - 60;
    await db
      .update(accounts)
      .set({ lastRecoveredAt: recoveredAt })
      .where(eq(accounts.id, profile.accountId));

    const weakPasskey = {
      id: "pk_weak_1",
      provenance: "recovery" as const,
      createdAt: nowSec - 10,
    };
    const prePasskey = {
      id: "pk_pre_1",
      provenance: "webauthn" as const,
      createdAt: preRecoveryAt,
    };

    for (const [purpose, verify] of [
      [
        "recovery_generate",
        (tok: string) => auth.verifyStepUpForRecoveryGenerate(profile.accountId, tok),
      ],
      ["totp_enroll", (tok: string) => auth.verifyStepUpForTotpEnroll(profile.accountId, tok)],
      ["totp_disable", (tok: string) => auth.verifyStepUpForTotpDisable(profile.accountId, tok)],
      [
        "account_export",
        (tok: string) => auth.verifyStepUpForAccountExport(profile.accountId, tok),
      ],
    ] as const) {
      const otpTok = await svc(mintStepUpToken(auth, profile.accountId, "otp", purpose));
      const otpErr = await svc(Effect.flip(verify(otpTok)));
      expect(otpErr._tag).toBe("AuthError");

      const weakTok = await svc(
        mintStepUpToken(auth, profile.accountId, "passkey", purpose, weakPasskey),
      );
      const weakErr = await svc(Effect.flip(verify(weakTok)));
      expect(weakErr._tag).toBe("AuthError");

      const preTok = await svc(
        mintStepUpToken(auth, profile.accountId, "passkey", purpose, prePasskey),
      );
      await svc(verify(preTok));
    }

    await db.insert(recoveryCodes).values({
      id: "rc_used_1",
      accountId: profile.accountId,
      codeHash: "hash_used_only_1",
      usedAt: nowSec - 30,
      createdAt: preRecoveryAt,
    });
    const exhaustedOtpTok = await svc(
      mintStepUpToken(auth, profile.accountId, "otp", "recovery_generate"),
    );
    await svc(auth.verifyStepUpForRecoveryGenerate(profile.accountId, exhaustedOtpTok));
  });

  it("disown removes post-recovery recovery_codes, totp_credentials, and in-flight oauth_authorization_codes while preserving pre-recovery rows and invoking onRevoked", async () => {
    const { layer, db, email } = createTestLayerWithSqlite();
    const sharedConfig = { ...config, ceremonyStores: createDefaultCeremonyStores() };
    const app = createAuthRoutes(sharedConfig, layer);
    const auth = createAuthService(sharedConfig);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("disown-full@example.com", "disownfull"));
    const preSec = toEpochSeconds(now()) - 600;
    await db.insert(passkeys).values({
      id: "pk_disown_pre",
      accountId: profile.accountId,
      credentialId: "cred-disown-pre",
      publicKey: "AQIDBA==",
      counter: 0,
      transports: null,
      createdAt: toDbDate(fromEpochSeconds(preSec)),
      provenanceAmr: "webauthn",
    });
    await db.insert(recoveryCodes).values({
      id: "rc_pre_1",
      accountId: profile.accountId,
      codeHash: "hash_pre_disown",
      usedAt: null,
      createdAt: preSec,
    });
    await db.insert(totpCredentials).values({
      id: "totp_pre_1",
      accountId: profile.accountId,
      secretCiphertext: Buffer.from([1, 2, 3]),
      iv: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      keyVersion: 1,
      confirmedAt: preSec,
      lastUsedAt: null,
      lastUsedStep: null,
      createdAt: preSec,
    });

    const done = await recoveredResponse(app, () => email.recorded(), "disown-full@example.com");
    expect(done.status).toBe(201);
    const token = disownTokenFrom(() => email.recorded());
    const [acct] = await db
      .select({ lastRecoveredAt: accounts.lastRecoveredAt })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    const postSec = acct!.lastRecoveredAt! + 1;

    await db.insert(recoveryCodes).values({
      id: "rc_post_1",
      accountId: profile.accountId,
      codeHash: "hash_post_disown",
      usedAt: null,
      createdAt: postSec,
    });
    await db.insert(totpCredentials).values({
      id: "totp_post_1",
      accountId: profile.accountId,
      secretCiphertext: Buffer.from([4, 5, 6]),
      iv: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      keyVersion: 1,
      confirmedAt: null,
      lastUsedAt: null,
      lastUsedStep: null,
      createdAt: postSec,
    });
    await db.insert(oauthAuthorizationCodes).values({
      id: "oac_inflight_1",
      clientId: "cid_cire",
      accountId: profile.accountId,
      profileId: profile.id,
      redirectUri: "https://cire.example/cb",
      scope: "openid profile",
      codeChallenge: "challenge",
      nonce: "nonce",
      authTime: postSec,
      expiresAt: postSec + 300,
      createdAt: postSec,
    });

    const revokedAccounts: string[] = [];
    const disowned = await svc(
      auth.disownRecovery(token, (accountId) =>
        Effect.sync(() => {
          revokedAccounts.push(accountId);
        }),
      ),
    );
    expect(disowned).toEqual({ status: "accepted" });
    expect(revokedAccounts).toEqual([profile.accountId]);

    const remainingCodes = await db
      .select({ id: recoveryCodes.id })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.accountId, profile.accountId));
    expect(remainingCodes.map((r) => r.id)).toEqual(["rc_pre_1"]);

    const remainingTotp = await db
      .select({ id: totpCredentials.id })
      .from(totpCredentials)
      .where(eq(totpCredentials.accountId, profile.accountId));
    expect(remainingTotp.map((r) => r.id)).toEqual(["totp_pre_1"]);

    const remainingOauthCodes = await db
      .select({ id: oauthAuthorizationCodes.id })
      .from(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.accountId, profile.accountId));
    expect(remainingOauthCodes).toEqual([]);
  });

  it("completeStepUpPasskey rejects a WebAuthn assertion with UV=0", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("uv-zero@example.com", "uvzero"));
    const credentialId = "cred_uv_zero_1";
    await db.insert(passkeys).values({
      id: "pk_uv_zero_1",
      accountId: profile.accountId,
      credentialId,
      publicKey: Buffer.from([1, 2, 3, 4]).toString("base64"),
      counter: 0,
      transports: null,
      createdAt: toDbDate(now()),
      provenanceAmr: "webauthn",
    });

    const { options } = await svc(auth.beginStepUpPasskey(profile.accountId));
    const rpIdHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(config.rpId)),
    );
    const authData = new Uint8Array(37);
    authData.set(rpIdHash, 0);
    authData[32] = 0x01;
    authData[36] = 1;
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: options.challenge,
        origin: config.origin,
      }),
    ).toString("base64url");

    const minting = await svc(mintingSession(profile.accountId));
    const err = await svc(
      Effect.flip(
        auth.completeStepUpPasskey(
          minting,
          {
            id: credentialId,
            rawId: credentialId,
            type: "public-key",
            clientExtensionResults: {},
            response: {
              clientDataJSON,
              authenticatorData: Buffer.from(authData).toString("base64url"),
              signature: Buffer.from([1, 2, 3, 4]).toString("base64url"),
            },
          },
          "passkey_delete",
        ),
      ),
    );
    expect(err._tag).toBe("AuthError");
    expect(err.message).toMatch(/User verification/i);
  });

  it("refuses recovery_generate during W2 for TOTP, weak passkey even with exhausted codes, bare passkey, partial codes, and historical exhausted codes", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const auth = createAuthService(config);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("s-m1@example.com", "sm1user"));
    const nowSec = toEpochSeconds(now());
    const recoveredAt = nowSec - 60;
    await db
      .update(accounts)
      .set({ lastRecoveredAt: recoveredAt })
      .where(eq(accounts.id, profile.accountId));

    const totpTok = await svc(
      mintStepUpToken(auth, profile.accountId, "totp", "recovery_generate"),
    );
    expect(
      (await svc(Effect.flip(auth.verifyStepUpForRecoveryGenerate(profile.accountId, totpTok))))
        ._tag,
    ).toBe("AuthError");

    const barePasskeyTok = await svc(
      mintStepUpToken(auth, profile.accountId, "passkey", "recovery_generate", null),
    );
    expect(
      (
        await svc(
          Effect.flip(auth.verifyStepUpForRecoveryGenerate(profile.accountId, barePasskeyTok)),
        )
      )._tag,
    ).toBe("AuthError");

    await db.insert(recoveryCodes).values([
      {
        id: "rc_hist_1",
        accountId: profile.accountId,
        codeHash: "hash_hist_1",
        usedAt: recoveredAt - 3600,
        createdAt: recoveredAt - 7200,
      },
    ]);
    const histOtpTok = await svc(
      mintStepUpToken(auth, profile.accountId, "otp", "recovery_generate"),
    );
    expect(
      (await svc(Effect.flip(auth.verifyStepUpForRecoveryGenerate(profile.accountId, histOtpTok))))
        ._tag,
    ).toBe("AuthError");

    await db.insert(recoveryCodes).values([
      {
        id: "rc_part_used",
        accountId: profile.accountId,
        codeHash: "hash_part_used",
        usedAt: recoveredAt + 5,
        createdAt: recoveredAt - 3600,
      },
      {
        id: "rc_part_unused",
        accountId: profile.accountId,
        codeHash: "hash_part_unused",
        usedAt: null,
        createdAt: recoveredAt - 3600,
      },
    ]);
    const partialOtpTok = await svc(
      mintStepUpToken(auth, profile.accountId, "otp", "recovery_generate"),
    );
    expect(
      (
        await svc(
          Effect.flip(auth.verifyStepUpForRecoveryGenerate(profile.accountId, partialOtpTok)),
        )
      )._tag,
    ).toBe("AuthError");

    await db
      .update(recoveryCodes)
      .set({ usedAt: recoveredAt + 10 })
      .where(eq(recoveryCodes.id, "rc_part_unused"));

    const weakPasskeyTok = await svc(
      mintStepUpToken(auth, profile.accountId, "passkey", "recovery_generate", {
        id: "pk_weak_exhaust",
        provenance: "recovery",
        createdAt: nowSec - 10,
      }),
    );
    expect(
      (
        await svc(
          Effect.flip(auth.verifyStepUpForRecoveryGenerate(profile.accountId, weakPasskeyTok)),
        )
      )._tag,
    ).toBe("AuthError");

    const freshOtpTok = await svc(
      mintStepUpToken(auth, profile.accountId, "otp", "recovery_generate"),
    );
    await svc(auth.verifyStepUpForRecoveryGenerate(profile.accountId, freshOtpTok));
  });

  it("refuses beginPasskeyRegistration for a restricted session with a disallowed AMR or an expired session", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const strictAuth = createAuthService({
      ...config,
      passkeyRegisterAllowedAmr: ["webauthn"],
    });
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(strictAuth.registerProfile("s-h1@example.com", "sh1user"));
    const nowSec = toEpochSeconds(now());

    const disallowedHash = hashSessionToken("ses_disallowed_amr");
    await db.insert(sessions).values({
      id: disallowedHash,
      accountId: profile.accountId,
      familyId: "sfam_disallowed",
      expiresAt: nowSec + 600,
      createdAt: nowSec,
      authenticatedAt: nowSec,
      restrictedUntil: nowSec + 600,
      restrictedAmr: "otp",
    });
    const disallowedErr = await svc(
      Effect.flip(
        strictAuth.beginPasskeyRegistration(profile.accountId, undefined, {
          recoverySessionHash: disallowedHash,
        }),
      ),
    );
    expect(disallowedErr._tag).toBe("AuthError");
    expect(disallowedErr.message).toBe("Step-up required");

    const expiredHash = hashSessionToken("ses_expired_restricted");
    await db.insert(sessions).values({
      id: expiredHash,
      accountId: profile.accountId,
      familyId: "sfam_expired",
      expiresAt: nowSec - 10,
      createdAt: nowSec - 600,
      authenticatedAt: nowSec - 600,
      restrictedUntil: nowSec + 600,
      restrictedAmr: "signup",
    });
    const expiredErr = await svc(
      Effect.flip(
        strictAuth.beginPasskeyRegistration(profile.accountId, undefined, {
          recoverySessionHash: expiredHash,
        }),
      ),
    );
    expect(expiredErr._tag).toBe("AuthError");
    expect(expiredErr.message).toBe("Step-up required");
  });

  it("disown preserves credentials from a later recovery even after that later recovery was disowned, and clears pending TOTP enrollments", async () => {
    const { layer, db, email } = createTestLayerWithSqlite();
    const stores = createDefaultCeremonyStores();
    const sharedConfig = { ...config, ceremonyStores: stores };
    const app = createAuthRoutes(sharedConfig, layer);
    const auth = createAuthService(sharedConfig);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("disown-cap@example.com", "disowncap"));
    const done = await recoveredResponse(app, () => email.recorded(), "disown-cap@example.com");
    expect(done.status).toBe(201);
    const tokenT1 = disownTokenFrom(() => email.recorded());
    const [acct] = await db
      .select({ lastRecoveredAt: accounts.lastRecoveredAt })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    const t1 = acct!.lastRecoveredAt!;
    const t2 = t1 + 100;

    await db.insert(securityEvents).values({
      id: "sev_later_rec",
      accountId: profile.accountId,
      kind: "account_recovered",
      createdAt: t2,
      acknowledgedAt: null,
      ipHash: null,
      uaLabel: null,
    });
    await db
      .update(accounts)
      .set({ lastRecoveredAt: null })
      .where(eq(accounts.id, profile.accountId));

    await db.insert(recoveryCodes).values([
      {
        id: "rc_in_t1",
        accountId: profile.accountId,
        codeHash: "hash_t1_cap",
        usedAt: null,
        createdAt: t1 + 10,
      },
      {
        id: "rc_in_t2",
        accountId: profile.accountId,
        codeHash: "hash_t2_cap",
        usedAt: null,
        createdAt: t2 + 10,
      },
    ]);
    await db.insert(totpCredentials).values({
      id: "totp_in_t2",
      accountId: profile.accountId,
      secretCiphertext: Buffer.from([4, 5, 6]),
      iv: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      keyVersion: 1,
      confirmedAt: t2 + 10,
      lastUsedAt: null,
      lastUsedStep: null,
      createdAt: t2 + 10,
    });
    await stores.pendingTotpEnrollments.set(
      profile.accountId,
      {
        ciphertextB64: "AQID",
        ivB64: "AQIDBAUGBwgJCgsM",
        keyVersion: 1,
        expiresAt: now().add({ minutes: 1 }).epochMilliseconds,
      },
      duration({ minutes: 1 }),
    );

    const res = await svc(auth.disownRecovery(tokenT1));
    expect(res).toEqual({ status: "accepted" });

    const leftCodes = await db
      .select({ id: recoveryCodes.id })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.accountId, profile.accountId));
    expect(leftCodes.map((r) => r.id)).toEqual(["rc_in_t2"]);

    const leftTotp = await db
      .select({ id: totpCredentials.id })
      .from(totpCredentials)
      .where(eq(totpCredentials.accountId, profile.accountId));
    expect(leftTotp.map((r) => r.id)).toEqual(["totp_in_t2"]);

    expect(await stores.pendingTotpEnrollments.get(profile.accountId)).toBeNull();
  });

  it("rolls back lastRecoveredAt if security_events insert fails mid-recovery so a retry converges", async () => {
    const { layer, db, sqlite, email } = createTestLayerWithSqlite();
    const sharedConfig = { ...config, ceremonyStores: createDefaultCeremonyStores() };
    const app = createAuthRoutes(sharedConfig, layer);
    const auth = createAuthService(sharedConfig);
    const svc = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);

    const profile = await svc(auth.registerProfile("rollback-rec@example.com", "rollbackrec"));
    sqlite.run(
      `CREATE TRIGGER fail_rec_event BEFORE INSERT ON security_events
       WHEN NEW.kind = 'account_recovered'
       BEGIN SELECT RAISE(ABORT, 'injected_event_fail'); END`,
    );

    const { res: beginRes, body: begun } = await beginRecoveryThroughRoutes(
      app,
      "rollback-rec@example.com",
    );
    expect(beginRes.status).toBe(202);
    const link = latestRecoveryLinkTo(email.recorded(), "rollback-rec@example.com");
    expect(link).not.toBeNull();
    const confirmRes = await app.handle(
      json(`/email-link/${link!.requestId}/confirm`, {
        linkSecret: link!.linkSecret,
        pairingPick: begun.pairingCode,
      }),
    );
    expect(confirmRes.status).toBe(200);

    const failedStatus = await recoveryStatusThroughRoutes(app, begun.requestId, begun.claimSecret);
    expect(failedStatus.status).toBe(500);

    const [afterFail] = await db
      .select({ lastRecoveredAt: accounts.lastRecoveredAt })
      .from(accounts)
      .where(eq(accounts.id, profile.accountId));
    expect(afterFail?.lastRecoveredAt).toBeNull();

    sqlite.run("DROP TRIGGER fail_rec_event");

    const retryStatus = await recoveryStatusThroughRoutes(app, begun.requestId, begun.claimSecret);
    expect(retryStatus.status).toBe(201);
  });
});
