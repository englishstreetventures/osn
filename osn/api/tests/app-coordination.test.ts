import { serviceAccountKeys, serviceAccounts } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import {
  clearPublicKeyCache,
  createArcToken,
  exportKeyToJwk,
  generateArcKeyPair,
} from "@shared/crypto";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { Effect } from "effect";
import { exportJWK } from "jose";
import { beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../src/app";
import { buildAppDeps, type EnvVars } from "../src/build-deps";
import { now as clockNow, toDbDate, toEpochSeconds } from "../src/lib/clock";
import { createDurableCoordination } from "../src/lib/coordination/durable";
import { osnLoggerLayer } from "../src/observability";
import { createAuthService } from "../src/services/auth";
import { createFakeNamespace, type FakeNamespace } from "./helpers/coordination-namespace";
import { createTestLayerWithSqlite } from "./helpers/db";

let env: EnvVars;
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64");
const IP = "203.0.113.9";
const ORIGIN = "http://localhost:5173";

beforeAll(async () => {
  const { privateKey, publicKey } = await generateArcKeyPair();
  env = {
    OSN_ENV: "local",
    OSN_JWT_PRIVATE_KEY: b64(await exportJWK(privateKey)),
    OSN_JWT_PUBLIC_KEY: b64(await exportJWK(publicKey)),
    TRUSTED_PROXY_COUNT: "1",
    OSN_CORS_ORIGIN: ORIGIN,
  };
});

async function signedIn() {
  const fake = createFakeNamespace();
  const { layer, sqlite } = createTestLayerWithSqlite();
  const built = await buildAppDeps(env, {
    coordination: (onError) => createDurableCoordination(fake.ns, onError),
    dbAndEmailLayer: layer,
    observabilityLayer: osnLoggerLayer,
    includeObservabilityPlugin: false,
    deletionRecords: memoryDeletionRecordStore(),
  });
  const auth = createAuthService(built.deps.authConfig);
  const profile = await Effect.runPromise(
    auth.registerProfile("wired@example.com", "wired").pipe(Effect.provide(layer)),
  );
  const { accessToken, refreshToken } = await Effect.runPromise(
    auth
      .issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      )
      .pipe(Effect.provide(layer)),
  );
  const live = await Effect.runPromise(
    auth
      .resolveLiveOrdinarySession(profile.accountId, profile.id, {
        cookieSessionHash: auth.hashSessionToken(refreshToken),
        sessionBinding: null,
      })
      .pipe(Effect.provide(layer)),
  );
  if (!live) throw new Error("the signed-in session is not live");
  return {
    app: createApp(built.deps),
    fake,
    auth,
    layer,
    handle: profile.handle,
    accountId: profile.accountId,
    profileId: profile.id,
    accessToken,
    refreshToken,
    minting: { accountId: profile.accountId, familyId: live.familyId },
    sqlite,
  };
}

const HELD_PASSKEY = {
  id: "pk_aaaaaaaaaaaa",
  provenance: "webauthn",
  createdAt: toEpochSeconds(clockNow()) - 30 * 24 * 60 * 60,
} as const;

const callsOn = (fake: FakeNamespace, store: string) =>
  fake.calls.filter((call) => call.store === store).map((call) => call.op);

async function pulseVerifier(h: Awaited<ReturnType<typeof signedIn>>) {
  clearPublicKeyCache();
  const kp = await generateArcKeyPair();
  const keyId = crypto.randomUUID();
  const now = toDbDate(clockNow());
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(serviceAccounts).values({
          serviceId: "pulse-api",
          allowedScopes: "step-up:verify",
          createdAt: now,
          updatedAt: now,
        }),
      );
      yield* Effect.promise(async () =>
        db.insert(serviceAccountKeys).values({
          keyId,
          serviceId: "pulse-api",
          publicKeyJwk: await exportKeyToJwk(kp.publicKey),
          registeredAt: now,
          expiresAt: null,
          revokedAt: null,
        }),
      );
    }).pipe(Effect.provide(h.layer)),
  );
  const arc = await createArcToken(kp.privateKey, {
    iss: "pulse-api",
    aud: "osn-api",
    scope: "step-up:verify",
    kid: keyId,
  });
  return (token: string, purpose: string, profileId: string = h.profileId) =>
    h.app.handle(
      new Request("http://localhost/internal/step-up/verify", {
        method: "POST",
        headers: { authorization: `ARC ${arc}`, "content-type": "application/json" },
        body: JSON.stringify({ token, purpose, profile_id: profileId }),
      }),
    );
}

describe("createApp wires the coordination bundle into the account routes", () => {
  it("GET /account/export spends the shared per-IP and per-account budgets and step-up guard", async () => {
    const h = await signedIn();
    const exportOnce = async () =>
      h.app.handle(
        new Request("http://localhost/account/export", {
          headers: {
            "x-forwarded-for": IP,
            authorization: `Bearer ${h.accessToken}`,
            "x-step-up-token": await Effect.runPromise(
              h.auth.issueStepUpToken(h.minting, "otp", "account_export"),
            ),
          },
        }),
      );

    const first = await exportOnce();
    expect(first.status).toBe(200);
    await first.body?.cancel();

    const second = await exportOnce();
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ error: "rate_limited" });

    expect(callsOn(h.fake, "account.export_ip")).toEqual(["increment", "increment"]);
    expect(callsOn(h.fake, "step_up_jti")).toEqual(["claim", "claim"]);
    expect(callsOn(h.fake, "account.export")).toEqual(["increment", "increment"]);
  });

  it("GET /account/deletion-status spends the shared erasure budget", async () => {
    const h = await signedIn();
    const res = await h.app.handle(
      new Request("http://localhost/account/deletion-status", {
        headers: { "x-forwarded-for": IP, authorization: `Bearer ${h.accessToken}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(callsOn(h.fake, "account.deletion_status")).toEqual(["increment"]);
  });

  it("DELETE /account claims its step-up token on the shared store", async () => {
    const h = await signedIn();
    const res = await h.app.handle(
      new Request("http://localhost/account", {
        method: "DELETE",
        headers: {
          "x-forwarded-for": IP,
          origin: ORIGIN,
          authorization: `Bearer ${h.accessToken}`,
          "content-type": "application/json",
          "x-step-up-token": await Effect.runPromise(
            h.auth.issueStepUpToken(h.minting, "otp", "account_delete"),
          ),
        },
        body: JSON.stringify({ confirm_handle: h.handle }),
      }),
    );
    expect(res.status).toBe(202);
    expect(callsOn(h.fake, "step_up_jti")).toEqual(["claim"]);
  });

  it("POST /internal/step-up/verify claims its step-up token on the shared store", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "passkey", "pulse_app_delete", HELD_PASSKEY),
    );

    expect(await (await verify(token, "pulse_app_delete")).json()).toEqual({
      ok: true,
      account_id: h.accountId,
    });
    expect(await (await verify(token, "pulse_app_delete")).json()).toEqual({
      ok: false,
      reason: "consumed",
    });
    expect(callsOn(h.fake, "step_up_jti")).toEqual(["claim", "claim"]);
  });
});

describe("POST /internal/step-up/verify refusals", () => {
  it("refuses a token whose minting session has ended, and claims nothing on the shared store", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "passkey", "pulse_app_delete", HELD_PASSKEY),
    );
    await Effect.runPromise(h.auth.invalidateSession(h.refreshToken).pipe(Effect.provide(h.layer)));

    const res = await verify(token, "pulse_app_delete");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: "invalid" });
    expect(callsOn(h.fake, "step_up_jti")).toEqual([]);
  });

  it("answers a database fault while it reads the family as a 500, and claims nothing", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "passkey", "pulse_app_delete", HELD_PASSKEY),
    );
    h.sqlite.run("DROP TABLE sessions");

    const res = await verify(token, "pulse_app_delete");
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
    expect(callsOn(h.fake, "step_up_jti")).toEqual([]);
  });

  it("refuses a token of another account than the one owning Pulse's caller, and claims nothing", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "passkey", "pulse_app_delete", HELD_PASSKEY),
    );
    const someoneElse = await Effect.runPromise(
      h.auth
        .registerProfile("someone-else@example.com", "someoneelse")
        .pipe(Effect.provide(h.layer)),
    );

    for (const profileId of [someoneElse.id, "usr_000000000000"]) {
      const res = await verify(token, "pulse_app_delete", profileId);
      expect(await res.json()).toEqual({ ok: false, reason: "invalid" });
    }
    expect(callsOn(h.fake, "step_up_jti")).toEqual([]);

    expect(await (await verify(token, "pulse_app_delete")).json()).toEqual({
      ok: true,
      account_id: h.accountId,
    });
  });

  it("refuses another app's deletion purpose to Pulse, and claims nothing", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "passkey", "zap_app_delete", HELD_PASSKEY),
    );

    expect(await (await verify(token, "zap_app_delete")).json()).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(callsOn(h.fake, "step_up_jti")).toEqual([]);
  });

  it("refuses the account_delete purpose before reading the token", async () => {
    const h = await signedIn();
    const verify = await pulseVerifier(h);
    const token = await Effect.runPromise(
      h.auth.issueStepUpToken(h.minting, "otp", "account_delete"),
    );

    const res = await verify(token, "account_delete");
    expect(res.status).toBe(422);
    await res.body?.cancel();
    expect(callsOn(h.fake, "step_up_jti")).toEqual([]);
  });
});
