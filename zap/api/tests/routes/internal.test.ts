import * as sharedCrypto from "@shared/crypto";
import { exportKeyToJwk, generateArcKeyPair, signArcToken } from "@shared/crypto/jwk";
import {
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";
import { chatMembers, chats, messages, serviceAccountKeys, serviceAccounts } from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

import {
  _resetServiceKeyCacheForTests,
  registerServiceKey,
  requireArc,
  revokeServiceKey,
} from "../../src/lib/arc-middleware";
import { MAX_CHAT_MEMBERS, MAX_EXPORT_PROFILE_IDS } from "../../src/lib/limits";
import * as zapMetrics from "../../src/metrics";
import { createDefaultZapRateLimiters } from "../../src/routes/chats";
import { createInternalRoutes } from "../../src/routes/internal";
import {
  createCapturingTestLayer,
  createTestDb,
  createTestLayer,
  seedChat,
  seedMember,
  seedC2bChat,
  seedC2bMessage,
  seedMessage,
} from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { appHolds, HOLDS, osnArc } from "../helpers/osn-arc";

const SECRET = "test-internal-secret-of-32-chars!";
const KID = "test-osn-kid";

let privateKey: CryptoKey;
let publicKeyJwk: string;

beforeAll(async () => {
  const pair = await generateArcKeyPair();
  privateKey = pair.privateKey;
  publicKeyJwk = await exportKeyToJwk(pair.publicKey);
});

let osn: Awaited<ReturnType<typeof osnArc>>;

const osnToken = async (scope: string, claims: { iss?: string; aud?: string } = {}) =>
  (await osn.token(scope, claims)).replace(/^ARC /, "");

let savedOsnEnv: string | undefined;
let savedZapEnv: string | undefined;
let savedSecret: string | undefined;

beforeEach(async () => {
  _resetServiceKeyCacheForTests();
  osn = await osnArc();
  savedOsnEnv = process.env.OSN_ENV;
  savedZapEnv = process.env.ZAP_ENV;
  savedSecret = process.env.INTERNAL_SERVICE_SECRET;
  delete process.env.OSN_ENV;
  delete process.env.ZAP_ENV;
  process.env.INTERNAL_SERVICE_SECRET = SECRET;
});

afterEach(() => {
  osn.restore();
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (savedOsnEnv === undefined) delete process.env.OSN_ENV;
  else process.env.OSN_ENV = savedOsnEnv;
  if (savedZapEnv === undefined) delete process.env.ZAP_ENV;
  else process.env.ZAP_ENV = savedZapEnv;
  if (savedSecret === undefined) delete process.env.INTERNAL_SERVICE_SECRET;
  else process.env.INTERNAL_SERVICE_SECRET = savedSecret;
});

function post(
  app: ReturnType<typeof createInternalRoutes>,
  path: string,
  body: unknown,
  auth?: string,
  extraHeaders?: Record<string, string>,
) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
        ...(auth ? { authorization: auth } : {}),
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    }),
  );
}

function del(
  app: ReturnType<typeof createInternalRoutes>,
  path: string,
  auth?: string,
  extraHeaders?: Record<string, string>,
) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "DELETE",
      headers: {
        "cf-connecting-ip": "203.0.113.7",
        ...(auth ? { authorization: auth } : {}),
        ...extraHeaders,
      },
    }),
  );
}

function registerBody() {
  return {
    serviceId: "cire-api",
    keyId: KID,
    publicKeyJwk,
    allowedScopes: "chat:c2b",
  };
}

describe("zap internal routes — register-service gates", () => {
  it("returns 501 when INTERNAL_SERVICE_SECRET is unset", async () => {
    delete process.env.INTERNAL_SERVICE_SECRET;
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/register-service",
      registerBody(),
      `Bearer ${SECRET}`,
    );
    expect(res.status).toBe(501);
  });

  it("returns 401 for a wrong shared secret", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/register-service",
      registerBody(),
      "Bearer wrong-secret-oops",
    );
    expect(res.status).toBe(401);
  });

  it("rejects scopes outside the inbound allowlist", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/register-service",
      { ...registerBody(), allowedScopes: "admin:everything" },
      `Bearer ${SECRET}`,
    );
    expect(res.status).toBe(400);
  });

  it("rejects empty normalised scopes with 400", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/register-service",
      { ...registerBody(), allowedScopes: " , " },
      `Bearer ${SECRET}`,
    );
    expect(res.status).toBe(400);
  });

  it("rejects non-integer or negative expiresAt with 422", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    for (const expiresAt of [-1, 12.5]) {
      const res = await post(
        app,
        "/internal/register-service",
        { ...registerBody(), expiresAt },
        `Bearer ${SECRET}`,
      );
      expect(res.status).toBe(422);
    }
  });

  it.each([
    ["OSN_ENV", "production"],
    ["ZAP_ENV", "staging"],
  ] as const)(
    "enforces 32-char INTERNAL_SERVICE_SECRET floor (31 -> 501, 32 -> 200) in non-local tier (%s=%s)",
    async (envKey, envVal) => {
      process.env[envKey] = envVal;
      process.env.INTERNAL_SERVICE_SECRET = "s".repeat(31);
      const app = createInternalRoutes(createTestLayer(), osn.verification);
      const reg = await post(
        app,
        "/internal/register-service",
        registerBody(),
        `Bearer ${"s".repeat(31)}`,
      );
      expect(reg.status).toBe(501);
      const rev = await del(app, `/internal/service-keys/${KID}`, `Bearer ${"s".repeat(31)}`);
      expect(rev.status).toBe(501);

      const exact32 = "s".repeat(32);
      process.env.INTERNAL_SERVICE_SECRET = exact32;
      const regOk = await post(
        app,
        "/internal/register-service",
        registerBody(),
        `Bearer ${exact32}`,
      );
      expect(regOk.status).toBe(200);
      const revOk = await del(app, `/internal/service-keys/${KID}`, `Bearer ${exact32}`);
      expect(revOk.status).toBe(200);
    },
  );

  it("refuses DELETE /internal/service-keys/:keyId without valid bearer secret and leaves D1 row unrevoked", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    expect(
      (await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`)).status,
    ).toBe(200);

    expect((await del(app, `/internal/service-keys/${KID}`)).status).toBe(401);
    expect(
      (await del(app, `/internal/service-keys/${KID}`, "Bearer wrong-secret-oops")).status,
    ).toBe(401);

    delete process.env.INTERNAL_SERVICE_SECRET;
    expect((await del(app, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`)).status).toBe(501);

    const [row] = await db
      .select({ revokedAt: serviceAccountKeys.revokedAt })
      .from(serviceAccountKeys)
      .where(eq(serviceAccountKeys.keyId, KID));
    expect(row!.revokedAt).toBeNull();
  });

  it("allows a short INTERNAL_SERVICE_SECRET in local dev and sets Cache-Control: no-store", async () => {
    process.env.INTERNAL_SERVICE_SECRET = "local-dev-secret";
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const reg = await post(
      app,
      "/internal/register-service",
      registerBody(),
      "Bearer local-dev-secret",
    );
    expect(reg.status).toBe(200);
    expect(reg.headers.get("cache-control")).toBe("no-store");
  });

  it("registers an ML-DSA-65 AKP public JWK idempotently and rejects a private AKP JWK", async () => {
    const pq = await generateArcKeyPair("ML-DSA-65");
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const pqBody = {
      serviceId: "pq-svc",
      keyId: "pq-svc-kid-1",
      publicKeyJwk: await exportKeyToJwk(pq.publicKey),
      allowedScopes: "chat:c2b",
    };
    expect((await post(app, "/internal/register-service", pqBody, `Bearer ${SECRET}`)).status).toBe(
      200,
    );
    expect((await post(app, "/internal/register-service", pqBody, `Bearer ${SECRET}`)).status).toBe(
      200,
    );
    const withPriv = {
      ...pqBody,
      keyId: "pq-svc-kid-priv",
      publicKeyJwk: await exportKeyToJwk(pq.privateKey),
    };
    expect(
      (await post(app, "/internal/register-service", withPriv, `Bearer ${SECRET}`)).status,
    ).toBe(400);
  });

  it("returns 429 on missing cf-connecting-ip, rate-limit exhaustion, throwing limiter, or untrusted cf header and records metric", async () => {
    const rateLimitedSpy = vi.spyOn(zapMetrics, "metricInternalRateLimited");
    const layer = createTestLayer();
    const tightLimiters = {
      ...createDefaultZapRateLimiters(),
      registerService: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      revokeServiceKey: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      arcKeyMiss: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    };
    const app = createInternalRoutes(layer, osn.verification, undefined, tightLimiters);

    const noIp = await app.handle(
      new Request("http://localhost/internal/register-service", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
        body: JSON.stringify(registerBody()),
      }),
    );
    expect(noIp.status).toBe(429);
    expect(rateLimitedSpy).toHaveBeenCalledWith("register_service");

    const noIpDel = await app.handle(
      new Request(`http://localhost/internal/service-keys/${KID}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );
    expect(noIpDel.status).toBe(429);
    expect(rateLimitedSpy).toHaveBeenCalledWith("revoke_service_key");

    expect(
      (await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`)).status,
    ).toBe(200);
    expect(
      (await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`)).status,
    ).toBe(429);

    expect((await del(app, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`)).status).toBe(200);
    expect((await del(app, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`)).status).toBe(429);

    const missTok1 = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "unknown-miss-1",
    });
    const missTok2 = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "unknown-miss-2",
    });
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${missTok1}`,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${missTok2}`,
        )
      ).status,
    ).toBe(429);
    expect(rateLimitedSpy).toHaveBeenCalledWith("arc_key_miss");

    const directModeApp = createInternalRoutes(
      layer,
      osn.verification,
      undefined,
      createDefaultZapRateLimiters(),
      {},
    );
    expect(
      (await post(directModeApp, "/internal/register-service", registerBody(), `Bearer ${SECRET}`))
        .status,
    ).toBe(429);

    const throwingLimiter: RateLimiterBackend = {
      check: () => Promise.reject(new Error("limiter down")),
    };
    const brokenApp = createInternalRoutes(layer, osn.verification, undefined, {
      ...createDefaultZapRateLimiters(),
      registerService: throwingLimiter,
      revokeServiceKey: throwingLimiter,
    });
    expect(
      (await post(brokenApp, "/internal/register-service", registerBody(), `Bearer ${SECRET}`))
        .status,
    ).toBe(429);
    expect((await del(brokenApp, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`)).status).toBe(
      429,
    );
  });

  it("persists registered keys across isolates, revokes across isolates, and refuses revoked or mismatched kids", async () => {
    const { layer, db } = createTestDb();
    const isolateA = createInternalRoutes(layer, osn.verification);
    const isolateB = createInternalRoutes(layer, osn.verification);

    const reg = await post(
      isolateA,
      "/internal/register-service",
      registerBody(),
      `Bearer ${SECRET}`,
    );
    expect(reg.status).toBe(200);

    _resetServiceKeyCacheForTests();
    const token = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: KID,
    });
    const okOnB = await post(
      isolateB,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${token}`,
    );
    expect(okOnB.status).toBe(201);

    const mismatch = await post(
      isolateA,
      "/internal/register-service",
      { ...registerBody(), serviceId: "other-service" },
      `Bearer ${SECRET}`,
    );
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "kid_serviceid_mismatch" });

    const unknownRevoke = await del(
      isolateA,
      "/internal/service-keys/no-such-kid",
      `Bearer ${SECRET}`,
    );
    expect(unknownRevoke.status).toBe(404);
    expect(await unknownRevoke.json()).toEqual({ error: "Key not found" });

    const revoked = await del(isolateA, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`);
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({ ok: true });
    expect(revoked.headers.get("cache-control")).toBe("no-store");

    const [rowAfterFirst] = await db
      .select({ revokedAt: serviceAccountKeys.revokedAt })
      .from(serviceAccountKeys)
      .where(eq(serviceAccountKeys.keyId, KID));
    expect(rowAfterFirst!.revokedAt).not.toBeNull();

    const rejectedImmediate = await post(
      isolateA,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${token}`,
    );
    expect(rejectedImmediate.status).toBe(401);

    _resetServiceKeyCacheForTests();
    const rejectedFreshIsolate = await post(
      isolateB,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${token}`,
    );
    expect(rejectedFreshIsolate.status).toBe(401);

    await db
      .update(serviceAccountKeys)
      .set({ revokedAt: 1_000 })
      .where(eq(serviceAccountKeys.keyId, KID));
    const repeatRevoke = await del(isolateA, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`);
    expect(repeatRevoke.status).toBe(200);
    expect(await repeatRevoke.json()).toEqual({ ok: true, alreadyRevoked: true });
    const [rowAfterRepeat] = await db
      .select({ revokedAt: serviceAccountKeys.revokedAt })
      .from(serviceAccountKeys)
      .where(eq(serviceAccountKeys.keyId, KID));
    expect(rowAfterRepeat!.revokedAt).toBe(1_000);

    const reregisterRevoked = await post(
      isolateA,
      "/internal/register-service",
      registerBody(),
      `Bearer ${SECRET}`,
    );
    expect(reregisterRevoked.status).toBe(409);
    expect(await reregisterRevoked.json()).toEqual({ error: "kid_revoked" });
  });

  it("rejects expired keys and rejects malformed iss or oversized kid before querying DB", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    const reg = await post(
      app,
      "/internal/register-service",
      { ...registerBody(), keyId: "expired-kid", expiresAt: Math.floor(Date.now() / 1_000) - 10 },
      `Bearer ${SECRET}`,
    );
    expect(reg.status).toBe(200);

    const expiredToken = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "expired-kid",
    });
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${expiredToken}`,
        )
      ).status,
    ).toBe(401);

    const badIssToken = await signArcToken(privateKey, {
      iss: "INVALID ISSUER!",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "some-kid",
    });
    const longKidToken = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "k".repeat(129),
    });
    captured.length = 0;
    for (const bad of [badIssToken, longKidToken]) {
      const res = await post(
        app,
        "/internal/chats",
        { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
        `ARC ${bad}`,
      );
      expect(res.status).toBe(401);
    }
    expect(captured).toEqual([]);
  });

  it("evicts cached keys on rotation and rejects cached keys once expiresAt passes", async () => {
    const { layer } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const secondPair = await generateArcKeyPair();
    const secondPublicJwk = await exportKeyToJwk(secondPair.publicKey);

    expect(
      (await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`)).status,
    ).toBe(200);
    const firstToken = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: KID,
    });
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${firstToken}`,
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await post(
          app,
          "/internal/register-service",
          { ...registerBody(), publicKeyJwk: secondPublicJwk },
          `Bearer ${SECRET}`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${firstToken}`,
        )
      ).status,
    ).toBe(401);
    const secondToken = await signArcToken(secondPair.privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: KID,
    });
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${secondToken}`,
        )
      ).status,
    ).toBe(201);

    const baseMs = Date.now();
    vi.setSystemTime(baseMs);
    try {
      const expKid = "short-lived-kid";
      expect(
        (
          await post(
            app,
            "/internal/register-service",
            {
              ...registerBody(),
              keyId: expKid,
              expiresAt: Math.floor(baseMs / 1_000) + 30,
            },
            `Bearer ${SECRET}`,
          )
        ).status,
      ).toBe(200);
      const expToken = await signArcToken(privateKey, {
        iss: "cire-api",
        aud: "zap-api",
        scope: "chat:c2b",
        kid: expKid,
      });
      expect(
        (
          await post(
            app,
            "/internal/chats",
            { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
            `ARC ${expToken}`,
          )
        ).status,
      ).toBe(201);

      vi.setSystemTime(baseMs + 31_000);
      expect(
        (
          await post(
            app,
            "/internal/chats",
            { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
            `ARC ${expToken}`,
          )
        ).status,
      ).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects private or malformed JWK on POST /internal/register-service with 400 and writes zero rows", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const privateJwk = await exportKeyToJwk(privateKey);

    for (const badJwk of [privateJwk, "{not-valid-json"]) {
      const res = await post(
        app,
        "/internal/register-service",
        { ...registerBody(), publicKeyJwk: badJwk },
        `Bearer ${SECRET}`,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid public key JWK" });
    }

    expect(await db.select().from(serviceAccounts)).toEqual([]);
    expect(await db.select().from(serviceAccountKeys)).toEqual([]);
  });

  it("rejects cross-service issuer spoofing, enforces PERMITTED_INBOUND_SCOPES in requireArc/registerServiceKey, and negative-caches unknown keys", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    expect(
      (await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`)).status,
    ).toBe(200);

    const forgedIssuerToken = await signArcToken(privateKey, {
      iss: "other-service",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: KID,
    });
    captured.length = 0;
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${forgedIssuerToken}`,
        )
      ).status,
    ).toBe(401);
    const firstMissQueries = captured.length;
    expect(firstMissQueries).toBeGreaterThan(0);

    captured.length = 0;
    expect(
      (
        await post(
          app,
          "/internal/chats",
          { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
          `ARC ${forgedIssuerToken}`,
        )
      ).status,
    ).toBe(401);
    expect(captured).toEqual([]);

    const now = new Date();
    await Effect.runPromise(
      Effect.flatMap(Db, ({ db }) =>
        Effect.promise(async () => {
          await db.insert(serviceAccounts).values({
            serviceId: "rogue-svc",
            allowedScopes: "account:erase",
            createdAt: now,
            updatedAt: now,
          });
          await db.insert(serviceAccountKeys).values({
            keyId: "rogue-kid",
            serviceId: "rogue-svc",
            publicKeyJwk,
            registeredAt: now,
            revokedAt: null,
            expiresAt: null,
          });
        }),
      ).pipe(Effect.provide(layer)),
    );
    const rogueEraseToken = await signArcToken(privateKey, {
      iss: "rogue-svc",
      aud: "zap-api",
      scope: "account:erase",
      kid: "rogue-kid",
    });
    captured.length = 0;
    expect(
      (
        await post(
          app,
          "/internal/account-deleted",
          { accountId: "acc_x", profileIds: ["usr_x"] },
          `ARC ${rogueEraseToken}`,
        )
      ).status,
    ).toBe(401);
    expect(captured).toEqual([]);

    const badScopeExit = await Effect.runPromiseExit(
      registerServiceKey({
        serviceId: "rogue-svc",
        keyId: "rogue-kid-2",
        publicKeyJwk,
        allowedScopes: "account:erase",
      }).pipe(Effect.provide(layer)),
    );
    expect(badScopeExit._tag).toBe("Failure");
  });

  it("fails closed with 401/500 on D1 errors without leaking driver details", async () => {
    const brokenDb = new Proxy(
      {},
      {
        get() {
          return () => {
            throw new Error("D1_SECRET_INTERNAL_DRIVER_ERR");
          };
        },
      },
    );
    const failingLayer = Layer.succeed(Db, { db: brokenDb as never });
    const app = createInternalRoutes(failingLayer, osn.verification);

    const reg = await post(app, "/internal/register-service", registerBody(), `Bearer ${SECRET}`);
    expect(reg.status).toBe(500);
    expect(await reg.json()).toEqual({ error: "Internal server error" });

    const rev = await del(app, `/internal/service-keys/${KID}`, `Bearer ${SECRET}`);
    expect(rev.status).toBe(500);
    expect(await rev.json()).toEqual({ error: "Internal server error" });

    const tok = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: KID,
    });
    const verify = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${tok}`,
    );
    expect(verify.status).toBe(401);
  });

  it("keeps service_accounts atomic under concurrent registerServiceKey races and never confirms revocation on a live key", async () => {
    const { layer, db } = createTestDb();
    const sharedKid = "raced-kid";

    const [exitA, exitB] = await Effect.runPromise(
      Effect.all(
        [
          Effect.exit(
            registerServiceKey({
              serviceId: "svc-alpha",
              keyId: sharedKid,
              publicKeyJwk,
              allowedScopes: "chat:c2b",
            }),
          ),
          Effect.exit(
            registerServiceKey({
              serviceId: "svc-beta",
              keyId: sharedKid,
              publicKeyJwk,
              allowedScopes: "chat:c2b",
            }),
          ),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(layer)),
    );

    const successes = [exitA, exitB].filter((e) => e._tag === "Success");
    const failures = [exitA, exitB].filter((e) => e._tag === "Failure");
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const accounts = await db.select().from(serviceAccounts);
    const keys = await db.select().from(serviceAccountKeys);
    expect(keys).toHaveLength(1);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.serviceId).toBe(keys[0]!.serviceId);

    const raceKid2 = "raced-revoke-kid";
    const [, revOutcome] = await Effect.runPromise(
      Effect.all(
        [
          Effect.exit(
            registerServiceKey({
              serviceId: "svc-gamma",
              keyId: raceKid2,
              publicKeyJwk,
              allowedScopes: "chat:c2b",
            }),
          ),
          revokeServiceKey(raceKid2),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(layer)),
    );
    const [row2] = await db
      .select({ revokedAt: serviceAccountKeys.revokedAt })
      .from(serviceAccountKeys)
      .where(eq(serviceAccountKeys.keyId, raceKid2));
    expect(revOutcome === "unknown" || row2?.revokedAt !== null).toBe(true);
  });

  it("does not re-cache a key revoked mid-flight during a cold requireArc miss", async () => {
    const { layer } = createTestDb();
    await Effect.runPromise(
      registerServiceKey({
        serviceId: "cire-api",
        keyId: "inflight-kid",
        publicKeyJwk,
        allowedScopes: "chat:c2b",
      }).pipe(Effect.provide(layer)),
    );
    const tok = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "inflight-kid",
    });

    let releaseQuery!: () => void;
    const queryStarted = new Promise<void>((resolve) => {
      releaseQuery = resolve;
    });
    let unblockQuery!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblockQuery = resolve;
    });

    let intercepted = false;
    const runWithPause = async <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> => {
      const result = await Effect.runPromise(eff.pipe(Effect.provide(layer)));
      if (!intercepted) {
        intercepted = true;
        releaseQuery();
        await gate;
      }
      return result;
    };

    const set1: { status?: number | string } = {};
    const firstCall = requireArc(`ARC ${tok}`, set1, runWithPause, "zap-api", "chat:c2b", {
      osnIssuer: osn.verification.issuer,
      kidSecret: undefined,
    });
    await queryStarted;
    const revOutcome = await Effect.runPromise(
      revokeServiceKey("inflight-kid").pipe(Effect.provide(layer)),
    );
    expect(revOutcome).toBe("revoked");
    unblockQuery();
    expect(await firstCall).toBeNull();
    expect(set1.status).toBe(401);

    const set2: { status?: number | string } = {};
    const secondCall = await requireArc(
      `ARC ${tok}`,
      set2,
      (eff) => Effect.runPromise(eff.pipe(Effect.provide(layer))),
      "zap-api",
      "chat:c2b",
      { osnIssuer: osn.verification.issuer, kidSecret: undefined },
    );
    expect(secondCall).toBeNull();
    expect(set2.status).toBe(401);
  });
});

describe("zap internal routes — ARC-gated account-export", () => {
  it("returns 401 without an ARC token", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/account-export",
      {
        account_id: "acc_x",
        profile_ids: ["usr_x"],
      },
    );
    expect(res.status).toBe(401);
  });

  it("exports chat memberships as NDJSON with a valid ARC token", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    const chat = await Effect.runPromise(seedChat({ type: "group" }).pipe(Effect.provide(layer)));
    await Effect.runPromise(seedMember(chat.id, "usr_gone", "admin").pipe(Effect.provide(layer)));

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_gone", profile_ids: ["usr_gone"] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");

    const text = await res.text();
    const lines = text.split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as {
      section: string;
      record: { chatId: string; role: string; joinedAt: string | null };
    };
    expect(parsed.section).toBe("zap.chats");
    expect(parsed.record.chatId).toBe(chat.id);
    expect(parsed.record.role).toBe("admin");
  });

  it("returns an empty body for an empty profile set", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_gone", profile_ids: [] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("rejects an ARC token missing the account:export scope", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = await osnToken("account:erase");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_x", profile_ids: ["usr_x"] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(401);
  });

  it("includes c2b message bodies in the export but not c2c ciphertext", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    const c2bChat = await Effect.runPromise(
      seedC2bChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2bChat.id, "usr_exported", "member", c2bChat.createdAt).pipe(
        Effect.provide(layer),
      ),
    );
    await Effect.runPromise(
      seedMember(c2bChat.id, "usr_host", "admin", c2bChat.createdAt).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_host", "Hello from host!").pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_exported", "Hi there!").pipe(Effect.provide(layer)),
    );

    const c2cChat = await Effect.runPromise(
      seedChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2cChat.id, "usr_exported", "member").pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMessage(c2cChat.id, "usr_exported", "SECRET_CIPHERTEXT_XYZ", new Date()).pipe(
        Effect.provide(layer),
      ),
    );

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_exported", profile_ids: ["usr_exported"] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");

    const text = await res.text();

    expect(text).toContain("Hello from host!");
    expect(text).toContain("Hi there!");

    expect(text).toContain("zap.c2b_messages");

    expect(text).not.toContain("SECRET_CIPHERTEXT_XYZ");
    expect(text).not.toContain("ciphertext");

    const lines = text.split("\n").filter(Boolean);
    const c2bLines = lines.filter((l) => {
      const parsed = JSON.parse(l) as { section: string };
      return parsed.section === "zap.c2b_messages";
    });
    expect(c2bLines).toHaveLength(2);
    for (const line of c2bLines) {
      const parsed = JSON.parse(line) as {
        section: string;
        record: { chatId: string; body: string; createdAt: string };
      };
      expect(parsed.section).toBe("zap.c2b_messages");
      expect(parsed.record.chatId).toBe(c2bChat.id);
      expect(typeof parsed.record.body).toBe("string");
      expect(typeof parsed.record.createdAt).toBe("string");
    }
  });

  it("c2b export orders messages newest-first", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    const c2bChat = await Effect.runPromise(
      seedC2bChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2bChat.id, "usr_bounded", "member").pipe(Effect.provide(layer)),
    );

    const t0 = new Date("2024-01-01T00:00:00Z");
    const t1 = new Date("2024-01-02T00:00:00Z");
    const t2 = new Date("2024-01-03T00:00:00Z");
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_bounded", "msg-oldest", t0).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_bounded", "msg-middle", t1).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_bounded", "msg-newest", t2).pipe(Effect.provide(layer)),
    );

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_bounded", profile_ids: ["usr_bounded"] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(200);

    const text = await res.text();
    const c2bLines = text
      .split("\n")
      .filter(Boolean)
      .filter((l) => (JSON.parse(l) as { section: string }).section === "zap.c2b_messages");

    expect(c2bLines).toHaveLength(3);
    expect(text).toContain("msg-oldest");
    expect(text).toContain("msg-middle");
    expect(text).toContain("msg-newest");

    const firstRecord = (
      JSON.parse(c2bLines[0]!) as { record: { body: string; createdAt: string } }
    ).record;
    expect(firstRecord.body).toBe("msg-newest");
    expect(firstRecord.createdAt).toBe(t2.toISOString());
  });

  it("binds the profile ids as one parameter in both export reads, at the cap", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const app = createInternalRoutes(layer, osn.verification);
    const profileIds = Array.from({ length: MAX_EXPORT_PROFILE_IDS }, (_, i) => `usr_cap_${i}`);
    const c2bChat = await Effect.runPromise(
      seedC2bChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2bChat.id, profileIds.at(-1)!, "member").pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, profileIds.at(-1)!, "Last profile's message").pipe(
        Effect.provide(layer),
      ),
    );
    captured.length = 0;

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_cap", profile_ids: profileIds },
      `ARC ${arc}`,
    );

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("zap.chats");
    expect(text).toContain("Last profile's message");
    const reads = captured.filter((c) => c.sql.includes('"chat_members"."profile_id" in'));
    expect(reads.map((c) => c.params.length).toSorted()).toEqual([1, 3]);
  });

  it("rejects profile_ids over the export cap with 400", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);

    const arc = await osnToken("account:export");
    const overCap = Array.from({ length: MAX_EXPORT_PROFILE_IDS + 1 }, (_, i) => `usr_${i}`);
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_x", profile_ids: overCap },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `profile_ids exceeds max of ${MAX_EXPORT_PROFILE_IDS}`,
    });
  });

  it("keeps two distinct c2b messages that share a body and same-second createdAt (groupBy, not DISTINCT)", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);

    const c2bChat = await Effect.runPromise(
      seedC2bChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2bChat.id, "usr_dup", "member").pipe(Effect.provide(layer)),
    );

    const first = new Date("2024-06-01T12:00:00.100Z");
    const second = new Date("2024-06-01T12:00:00.900Z");
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_dup", "same body text", first).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedC2bMessage(c2bChat.id, "usr_dup", "same body text", second).pipe(Effect.provide(layer)),
    );

    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_dup", profile_ids: ["usr_dup"] },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    const c2bLines = text
      .split("\n")
      .filter(Boolean)
      .filter((l) => (JSON.parse(l) as { section: string }).section === "zap.c2b_messages");

    expect(c2bLines).toHaveLength(2);
  });

  it("someone the chat opened with exports all its messages; someone who joined, in the same second or later, only their own", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);
    const cire = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, cire, ["usr_couple"]);
    const joined = await post(
      app,
      `/internal/chats/${chatId}/members`,
      { profileId: "usr_vendor" },
      cire,
    );
    expect(joined.status).toBe(200);
    const aDayLater = new Date(Date.now() + 86_400_000);
    await Effect.runPromise(
      seedMember(chatId, "usr_colleague", "member", aDayLater).pipe(Effect.provide(layer)),
    );
    for (const senderProfileId of ["usr_couple", "usr_vendor", "usr_colleague"]) {
      const sent = await post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId, body: `From ${senderProfileId}` },
        cire,
      );
      expect(sent.status).toBe(201);
    }

    const exportedBy = async (...profileIds: string[]) => {
      const res = await post(
        app,
        "/internal/account-export",
        { account_id: "acc_x", profile_ids: profileIds },
        `ARC ${await osnToken("account:export")}`,
      );
      return (await res.text())
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { section: string; record: { body: string } })
        .filter((line) => line.section === "zap.c2b_messages")
        .map((line) => line.record.body)
        .toSorted();
    };
    const all = ["From usr_colleague", "From usr_couple", "From usr_vendor"];
    expect(await exportedBy("usr_couple")).toEqual(all);
    expect(await exportedBy("usr_vendor")).toEqual(["From usr_vendor"]);
    expect(await exportedBy("usr_colleague")).toEqual(["From usr_colleague"]);
    expect(await exportedBy("usr_vendor", "usr_couple")).toEqual(all);
  });
});

const C2B_KID = "test-cire-kid";

async function registerC2bAndMintToken(
  app: ReturnType<typeof createInternalRoutes>,
  privKey: CryptoKey,
  pubKeyJwk: string,
): Promise<string> {
  const reg = await post(
    app,
    "/internal/register-service",
    {
      serviceId: "cire-api",
      keyId: C2B_KID,
      publicKeyJwk: pubKeyJwk,
      allowedScopes: "chat:c2b",
    },
    `Bearer ${SECRET}`,
  );
  if (reg.status !== 200) throw new Error(`register-service failed: ${reg.status}`);
  return signArcToken(privKey, {
    iss: "cire-api",
    aud: "zap-api",
    scope: "chat:c2b",
    kid: C2B_KID,
  });
}

function get(
  app: ReturnType<typeof createInternalRoutes>,
  path: string,
  auth?: string,
  query?: Record<string, string>,
) {
  const url = new URL(`http://localhost${path}`);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return app.handle(
    new Request(url.toString(), {
      method: "GET",
      headers: auth ? { authorization: auth } : {},
    }),
  );
}

async function openChat(
  app: ReturnType<typeof createInternalRoutes>,
  auth: string,
  memberProfileIds: string[],
): Promise<string> {
  const res = await post(
    app,
    "/internal/chats",
    { memberProfileIds, createdByProfileId: memberProfileIds[0] },
    auth,
  );
  if (res.status !== 201) throw new Error(`opening the chat failed: ${res.status}`);
  return ((await res.json()) as { chatId: string }).chatId;
}

interface ListedMessage {
  readonly senderProfileId: string;
  readonly body: string;
  readonly side: string;
}

async function listChat(
  app: ReturnType<typeof createInternalRoutes>,
  auth: string,
  chatId: string,
): Promise<Pick<ListedMessage, "body" | "side">[]> {
  const res = await get(app, `/internal/chats/${chatId}/messages`, auth);
  if (res.status !== 200) throw new Error(`listing the chat failed: ${res.status}`);
  const { messages: listed } = (await res.json()) as { messages: ListedMessage[] };
  return listed
    .map((m) => ({ body: m.body, side: m.side }))
    .toSorted((a, b) => a.body.localeCompare(b.body));
}

describe("zap internal routes — ARC-gated /internal/chats (chat:c2b)", () => {
  it("POST /internal/chats opens a chat with one member, and refuses one with none", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;

    const none = await post(
      app,
      "/internal/chats",
      { memberProfileIds: [], createdByProfileId: "usr_couple" },
      arc,
    );
    expect(none.status).toBe(422);
    expect(await db.select().from(chats)).toEqual([]);

    const chatId = await openChat(app, arc, ["usr_couple"]);
    const members = await db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId));
    expect(members.map((m) => m.profileId)).toEqual(["usr_couple"]);
  });

  it("takes a profile id of 50 characters and no longer, on each c2b route", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const longest = `usr_${"a".repeat(46)}`;
    const tooLong = `${longest}a`;
    const chatId = await openChat(app, arc, [longest]);
    const send = async (path: string, body: Record<string, unknown>) =>
      (await post(app, path, body, arc)).status;
    const chat = `/internal/chats/${chatId}`;
    for (const [path, body] of [
      ["/internal/chats", { memberProfileIds: [tooLong], createdByProfileId: longest }],
      ["/internal/chats", { memberProfileIds: [longest], createdByProfileId: tooLong }],
      [`${chat}/members`, { profileId: tooLong }],
      [`${chat}/messages`, { senderProfileId: tooLong, body: "Hello" }],
    ] as const) {
      expect(await send(path, body)).toBe(422);
    }
    expect(await db.select().from(chats)).toHaveLength(1);
    expect(await send(`${chat}/members`, { profileId: "usr_vendor" })).toBe(200);
    expect(await send(`${chat}/messages`, { senderProfileId: longest, body: "Hello" })).toBe(201);
  });

  it("POST /internal/chats/:id/members → 401 without a token or with another scope, adding nobody", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const chat = await Effect.runPromise(
      seedC2bChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    const path = `/internal/chats/${chat.id}/members`;

    expect((await post(app, path, { profileId: "usr_vendor" })).status).toBe(401);
    const wrongScope = `ARC ${await osnToken("account:export")}`;
    expect((await post(app, path, { profileId: "usr_vendor" }, wrongScope)).status).toBe(401);
    expect(await db.select().from(chatMembers)).toEqual([]);
  });

  it("POST /internal/chats/:id/members adds a sender, and answers the same for one already there", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, arc, ["usr_couple"]);
    const send = () =>
      post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId: "usr_vendor", body: "Hello" },
        arc,
      );
    expect((await send()).status).toBe(403);

    for (let i = 0; i < 2; i++) {
      const res = await post(
        app,
        `/internal/chats/${chatId}/members`,
        { profileId: "usr_vendor" },
        arc,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ member: true });
    }
    const members = await db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId));
    expect(members.map((m) => m.profileId).toSorted()).toEqual(["usr_couple", "usr_vendor"]);
    expect((await send()).status).toBe(201);
  });

  it("POST /internal/chats/:id/members → 404 for no such chat, 409 for a c2c chat, 422 for a full one or no profile", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const c2c = await Effect.runPromise(seedChat({ type: "group" }).pipe(Effect.provide(layer)));
    const full = await openChat(
      app,
      arc,
      Array.from({ length: MAX_CHAT_MEMBERS }, (_, i) => `usr_member_${i}`),
    );
    const join = async (chatId: string, body: unknown = { profileId: "usr_vendor" }) =>
      (await post(app, `/internal/chats/${chatId}/members`, body, arc)).status;

    expect(await join("chat_nonexistent")).toBe(404);
    expect(await join(c2c.id)).toBe(409);
    expect(await join(full)).toBe(422);
    expect(await join(full, { profileId: "usr_member_1" })).toBe(200);
    expect(await join(c2c.id, { profileId: "" })).toBe(422);
    expect(await join(c2c.id, {})).toBe(422);
    const added = await db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.profileId, "usr_vendor"));
    expect(added).toEqual([]);
  });

  it("a message keeps the side it was sent from, whoever sent it", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, arc, ["usr_both"]);
    for (const [side, body] of [
      ["consumer", "1 as the couple"],
      ["business", "2 as the vendor"],
    ]) {
      const sent = await post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId: "usr_both", body, side },
        arc,
      );
      expect(sent.status).toBe(201);
    }
    expect(await listChat(app, arc, chatId)).toEqual([
      { body: "1 as the couple", side: "consumer" },
      { body: "2 as the vendor", side: "business" },
    ]);
  });

  it("a message with no side is the consumer's from the chat's creator and the business's from anyone else", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, arc, ["usr_couple", "usr_vendor"]);
    for (const [senderProfileId, body] of [
      ["usr_couple", "1 sent by the couple"],
      ["usr_vendor", "2 sent by the vendor"],
    ]) {
      const sent = await post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId, body },
        arc,
      );
      expect(sent.status).toBe(201);
    }
    const stored = await db.select().from(messages).where(eq(messages.chatId, chatId));
    expect(stored.map((m) => [m.senderProfileId, m.senderSide]).toSorted()).toEqual([
      ["usr_couple", "consumer"],
      ["usr_vendor", "business"],
    ]);

    await Effect.runPromise(
      Effect.all([
        seedC2bMessage(chatId, "usr_couple", "3 stored for the couple"),
        seedC2bMessage(chatId, "usr_vendor", "4 stored for the vendor"),
      ]).pipe(Effect.provide(layer)),
    );
    expect(await listChat(app, arc, chatId)).toEqual([
      { body: "1 sent by the couple", side: "consumer" },
      { body: "2 sent by the vendor", side: "business" },
      { body: "3 stored for the couple", side: "consumer" },
      { body: "4 stored for the vendor", side: "business" },
    ]);
  });

  it("POST messages → 422 for a side outside the two, storing nothing", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, arc, ["usr_couple"]);
    for (const side of ["vendor", "", null]) {
      const res = await post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId: "usr_couple", body: "Hello", side },
        arc,
      );
      expect(res.status).toBe(422);
    }
    expect(await db.select().from(messages)).toEqual([]);
  });

  const keyedChat = async () => {
    const { db } = createTestDb();
    const queries = holdQueries(db);
    const app = createInternalRoutes(Layer.succeed(Db, { db: queries.db }), osn.verification);
    const arc = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, arc, ["usr_couple", "usr_vendor"]);
    const send = async (message: Record<string, unknown>, chat = chatId) => {
      const res = await post(
        app,
        `/internal/chats/${chat}/messages`,
        { senderProfileId: "usr_vendor", ...message },
        arc,
      );
      return { status: res.status, answer: (await res.json()) as Record<string, unknown> };
    };
    const bodies = async () =>
      (await db.select({ body: messages.body }).from(messages)).map((m) => m.body).toSorted();
    return { db, queries, app, arc, chatId, send, bodies };
  };

  it("POST messages with a key already used answers the stored message and writes nothing", async () => {
    const { db, chatId, send, bodies } = await keyedChat();
    const key = "draft_1-A";
    const first = await send({ body: "Yes, we are free", key });
    expect(first).toEqual({
      status: 201,
      answer: {
        messageId: expect.stringMatching(/^msg_/),
        createdAt: expect.any(String),
        body: "Yes, we are free",
      },
    });
    const before = new Date("2026-01-01T00:00:00Z");
    await db.update(chats).set({ updatedAt: before }).where(eq(chats.id, chatId));

    expect(await send({ body: "Yes, we are free", key })).toEqual(first);
    expect(await send({ body: "Other words", key })).toEqual(first);
    expect(await bodies()).toEqual(["Yes, we are free"]);
    const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
    expect(chat!.updatedAt).toEqual(before);
  });

  it("POST messages with one key twice at once stores one message and answers both with it", async () => {
    const { queries, send, bodies } = await keyedChat();
    const insert = queries.hold(/^insert into "messages"/);
    const slow = send({ body: "Yes, we are free", key: "draft_1" });
    await insert.reached;
    const fast = await send({ body: "Yes, we are free", key: "draft_1" });
    insert.release();
    expect(fast.status).toBe(201);
    expect(await slow).toEqual(fast);
    expect(await bodies()).toEqual(["Yes, we are free"]);
  });

  it("a key names a message of one sender in one chat, and a message with none is always new", async () => {
    const { app, arc, send, bodies } = await keyedChat();
    const otherChat = await openChat(app, arc, ["usr_vendor"]);
    const sent = [
      await send({ body: "1", key: "k" }),
      await send({ body: "2", key: "k", senderProfileId: "usr_couple" }),
      await send({ body: "3", key: "k" }, otherChat),
      await send({ body: "4", key: "K" }),
      await send({ body: "5" }),
      await send({ body: "5" }),
    ];
    expect(sent.map((s) => s.status)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(new Set(sent.map((s) => s.answer["messageId"])).size).toBe(6);
    expect(await bodies()).toEqual(["1", "2", "3", "4", "5", "5"]);
  });

  it("POST messages → 422 for a key that is no key, storing nothing", async () => {
    const { send, bodies } = await keyedChat();
    const long = "a".repeat(64);
    for (const key of ["", `${long}a`, "a b", "a.b", "é", "a\n", 7, null]) {
      expect((await send({ body: "Hello", key })).status).toBe(422);
    }
    expect(await bodies()).toEqual([]);
    expect((await send({ body: "Hello", key: long })).status).toBe(201);
  });

  it("POST /internal/chats → 401 without any token", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/chats",
      {
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      },
    );
    expect(res.status).toBe(401);
  });

  it("POST /internal/chats/:id/messages → 401 without any token", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/chats/chat_fake/messages",
      { senderProfileId: "usr_a", body: "hello" },
    );
    expect(res.status).toBe(401);
  });

  it("GET /internal/chats/:id/messages → 401 without any token", async () => {
    const res = await get(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/chats/chat_fake/messages",
    );
    expect(res.status).toBe(401);
  });

  it("POST /internal/chats → 401 with an account:export-scoped token (wrong scope)", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(401);
  });

  it("POST /internal/chats/:id/messages → 401 with an account:export-scoped token (wrong scope)", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = await osnToken("account:export");
    const res = await post(
      app,
      "/internal/chats/chat_fake/messages",
      { senderProfileId: "usr_a", body: "hello" },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(401);
  });

  it("GET /internal/chats/:id/messages → 401 with an account:export-scoped token (wrong scope)", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = await osnToken("account:export");
    const res = await get(app, "/internal/chats/chat_fake/messages", `ARC ${arc}`);
    expect(res.status).toBe(401);
  });

  it("GET /internal/chats/:id/messages → 422 with a non-numeric limit param", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const arc = await registerC2bAndMintToken(app, privateKey, publicKeyJwk);
    const res = await get(app, "/internal/chats/chat_fake/messages", `ARC ${arc}`, {
      limit: "abc",
    });
    expect(res.status).toBe(422);
  });

  it("POST messages → 201, GET messages returns the body", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = await registerC2bAndMintToken(app, privateKey, publicKeyJwk);

    const provRes = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_guest", "usr_host"], createdByProfileId: "usr_host" },
      `ARC ${arc}`,
    );
    expect(provRes.status).toBe(201);
    const { chatId } = (await provRes.json()) as { chatId: string };
    expect(chatId).toMatch(/^chat_/);

    const sendRes = await post(
      app,
      `/internal/chats/${chatId}/messages`,
      { senderProfileId: "usr_host", body: "Hello from host!" },
      `ARC ${arc}`,
    );
    expect(sendRes.status).toBe(201);
    const sent = (await sendRes.json()) as { messageId: string; createdAt: string };
    expect(typeof sent.messageId).toBe("string");
    expect(sent.messageId).toMatch(/^msg_/);
    expect(typeof sent.createdAt).toBe("string");

    const listRes = await get(app, `/internal/chats/${chatId}/messages`, `ARC ${arc}`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as {
      messages: { id: string; senderProfileId: string; body: string; createdAt: string }[];
    };
    expect(listed.messages).toHaveLength(1);
    expect(listed.messages[0]!.id).toBe(sent.messageId);
    expect(listed.messages[0]!.body).toBe("Hello from host!");
    expect(listed.messages[0]!.senderProfileId).toBe("usr_host");
    expect(listed.messages[0]!.createdAt).toBe(sent.createdAt);
  });

  it("GET messages with an unknown before cursor → 400", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = await registerC2bAndMintToken(app, privateKey, publicKeyJwk);

    const provRes = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_guest", "usr_host"], createdByProfileId: "usr_host" },
      `ARC ${arc}`,
    );
    const { chatId } = (await provRes.json()) as { chatId: string };
    await post(
      app,
      `/internal/chats/${chatId}/messages`,
      { senderProfileId: "usr_host", body: "Hello" },
      `ARC ${arc}`,
    );

    const res = await get(app, `/internal/chats/${chatId}/messages`, `ARC ${arc}`, {
      before: "msg_nonexistent",
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toEqual({ error: "Invalid cursor" });
  });

  it("POST messages to a c2c chat → 409", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification);
    const arc = await registerC2bAndMintToken(app, privateKey, publicKeyJwk);

    const c2cChat = await Effect.runPromise(
      seedChat({ type: "group" }).pipe(Effect.provide(layer)),
    );
    await Effect.runPromise(
      seedMember(c2cChat.id, "usr_host", "member").pipe(Effect.provide(layer)),
    );

    const res = await post(
      app,
      `/internal/chats/${c2cChat.id}/messages`,
      { senderProfileId: "usr_host", body: "should be rejected" },
      `ARC ${arc}`,
    );
    expect(res.status).toBe(409);
  });
});

describe("zap internal routes — the account deletion (osn-api only)", () => {
  const ROUTES = [
    {
      path: "/internal/account-deletion-preview",
      scope: "account:deletion-preview",
      body: { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
    },
    {
      path: "/internal/account-deleted",
      scope: "account:erase",
      body: { accountId: "acc_x", profileIds: ["usr_x"], choices: {}, deleteEverything: false },
    },
  ] as const;

  for (const route of ROUTES) {
    it(`${route.path} refuses no token, another issuer, another audience, another scope, and cire-api's key`, async () => {
      const app = createInternalRoutes(
        createTestLayer(),
        osn.verification,
        memoryDeletionRecordStore(),
      );
      const pair = await generateArcKeyPair();
      const cire = await registerC2bAndMintToken(
        app,
        pair.privateKey,
        await exportKeyToJwk(pair.publicKey),
      );
      const other = route.scope === "account:erase" ? "account:export" : "account:erase";
      for (const auth of [
        undefined,
        `ARC ${await osnToken(route.scope, { iss: "cire-api" })}`,
        `ARC ${await osnToken(route.scope, { aud: "pulse-api" })}`,
        `ARC ${await osnToken(other)}`,
        `ARC ${cire}`,
      ]) {
        expect((await post(app, route.path, route.body, auth)).status).toBe(401);
      }
      expect(
        (await post(app, route.path, route.body, `ARC ${await osnToken(route.scope)}`)).status,
      ).toBe(200);
    });
  }

  it("refuses a registered key's token that claims osn-api and an account scope", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const pair = await generateArcKeyPair();
    await post(
      app,
      "/internal/register-service",
      {
        serviceId: "cire-api",
        keyId: "shadow-kid",
        publicKeyJwk: await exportKeyToJwk(pair.publicKey),
        allowedScopes: "chat:c2b",
      },
      `Bearer ${SECRET}`,
    );
    const forged = await signArcToken(pair.privateKey, {
      iss: "osn-api",
      aud: "zap-api",
      scope: "account:erase",
      kid: "shadow-kid",
    });
    const res = await post(
      app,
      "/internal/account-deleted",
      { accountId: "acc_x", profileIds: ["usr_x"] },
      `ARC ${forged}`,
    );
    expect(res.status).toBe(401);
  });

  it("never takes a token that claims osn-api to the registry, even for a scope a registered key holds", async () => {
    const app = createInternalRoutes(createTestLayer(), osn.verification);
    const pair = await generateArcKeyPair();
    await post(
      app,
      "/internal/register-service",
      {
        serviceId: "cire-api",
        keyId: "shadow-c2b-kid",
        publicKeyJwk: await exportKeyToJwk(pair.publicKey),
        allowedScopes: "chat:c2b",
      },
      `Bearer ${SECRET}`,
    );
    const forged = await signArcToken(pair.privateKey, {
      iss: "osn-api",
      aud: "zap-api",
      scope: "chat:c2b",
      kid: "shadow-c2b-kid",
    });
    const registry = vi.spyOn(sharedCrypto, "verifyArcToken");
    const res = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_a", "usr_b"], createdByProfileId: "usr_a" },
      `ARC ${forged}`,
    );
    expect(res.status).toBe(401);
    expect(registry).not.toHaveBeenCalled();
  });

  it("refuses a published key under a kid with no MAC or a wrong one, before any fetch", async () => {
    const [, expiry] = osn.kid.split(".");
    for (const kid of [
      crypto.randomUUID(),
      `${crypto.randomUUID()}.${expiry}`,
      `${crypto.randomUUID()}.${expiry}.${"A".repeat(22)}`,
      `${crypto.randomUUID()}.${expiry}.${"A".repeat(22)}.${"A".repeat(22)}`,
    ]) {
      const before = osn.fetches();
      const res = await post(
        createInternalRoutes(createTestLayer(), osn.verification),
        "/internal/account-deletion-preview",
        { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
        await osn.tokenUnderKid("account:deletion-preview", kid),
      );
      expect(res.status).toBe(401);
      expect(osn.fetches()).toBe(before);
    }
  });

  it.each([
    ["holds no secret", undefined],
    ["holds a secret too short to key the MAC", "s".repeat(31)],
  ])("admits that kid when Zap %s: the secret is what refuses it", async (_label, secret) => {
    appHolds({ kidSecret: secret });
    const [, expiry] = osn.kid.split(".");
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/account-deletion-preview",
      { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
      await osn.tokenUnderKid("account:deletion-preview", `${crypto.randomUUID()}.${expiry}`),
    );
    expect(res.status).toBe(200);
  });

  it.each([
    ["a kid of one MAC", false],
    ["a 4-part kid an earlier osn-api minted", true],
  ] as const)("Zap admits %s, after one fetch", async (_label, secondMac) => {
    const before = osn.fetches();
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/account-deletion-preview",
      { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
      await osn.tokenFromOsnHolding("account:deletion-preview", HOLDS["the kid secret"], {
        secondMac,
      }),
    );
    expect(res.status).toBe(200);
    expect(osn.fetches()).toBe(before + 1);
  });

  it("Zap refuses a key whose kid's only MAC is keyed from the service secret's value, before any fetch", async () => {
    const before = osn.fetches();
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/account-deletion-preview",
      { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
      await osn.tokenFromOsnHolding(
        "account:deletion-preview",
        HOLDS["the service secret's value"],
      ),
    );
    expect(res.status).toBe(401);
    expect(osn.fetches()).toBe(before);
  });

  it("after an erasure, the other side reads the person's consumer-to-business message as empty and unnamed, and exports only its own", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification, memoryDeletionRecordStore());
    const pair = await generateArcKeyPair();
    const cire = `ARC ${await registerC2bAndMintToken(app, pair.privateKey, await exportKeyToJwk(pair.publicKey))}`;
    const provisioned = await post(
      app,
      "/internal/chats",
      { memberProfileIds: ["usr_me", "usr_them"], createdByProfileId: "usr_them" },
      cire,
    );
    const { chatId } = (await provisioned.json()) as { chatId: string };
    for (const [sender, body] of [
      ["usr_me", "From me"],
      ["usr_them", "From them"],
    ] as const) {
      const sent = await post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId: sender, body },
        cire,
      );
      expect(sent.status).toBe(201);
    }

    const erased = await post(
      app,
      "/internal/account-deleted",
      { accountId: "acc_me", profileIds: ["usr_me"], choices: {}, deleteEverything: false },
      `ARC ${await osnToken("account:erase")}`,
    );
    expect(erased.status).toBe(200);

    const listed = await get(app, `/internal/chats/${chatId}/messages`, cire);
    expect(listed.status).toBe(200);
    const { messages: read } = (await listed.json()) as {
      messages: { senderProfileId: string; body: string }[];
    };
    expect(
      read
        .map((m) => ({ senderProfileId: m.senderProfileId, body: m.body }))
        .toSorted((a, b) => a.body.localeCompare(b.body)),
    ).toEqual([
      { senderProfileId: "deleted", body: "" },
      { senderProfileId: "usr_them", body: "From them" },
    ]);

    const exported = await post(
      app,
      "/internal/account-export",
      { account_id: "acc_them", profile_ids: ["usr_them"] },
      `ARC ${await osnToken("account:export")}`,
    );
    const c2b = (await exported.text())
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { section: string; record: { body: string } })
      .filter((line) => line.section === "zap.c2b_messages");
    expect(c2b.map((line) => line.record.body)).toEqual(["From them"]);
  });

  it("erasing a chat's only member deletes the chat and its messages, and a read, a send or a join then answers 404", async () => {
    const { layer, db } = createTestDb();
    const app = createInternalRoutes(layer, osn.verification, memoryDeletionRecordStore());
    const cire = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, cire, ["usr_couple"]);
    const send = () =>
      post(
        app,
        `/internal/chats/${chatId}/messages`,
        { senderProfileId: "usr_couple", body: "Are you free?", side: "consumer" },
        cire,
      );
    expect((await send()).status).toBe(201);

    const erased = await post(
      app,
      "/internal/account-deleted",
      { accountId: "acc_couple", profileIds: ["usr_couple"] },
      `ARC ${await osnToken("account:erase")}`,
    );
    expect(erased.status).toBe(200);

    expect(await db.select().from(chats)).toEqual([]);
    expect(await db.select().from(messages)).toEqual([]);
    expect((await get(app, `/internal/chats/${chatId}/messages`, cire)).status).toBe(404);
    expect((await send()).status).toBe(404);
    const joined = await post(
      app,
      `/internal/chats/${chatId}/members`,
      { profileId: "usr_vendor" },
      cire,
    );
    expect(joined.status).toBe(404);
    expect(await db.select().from(chatMembers)).toEqual([]);
  });

  it("erasing the chat's creator once someone has joined keeps the chat, with each message on its side", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification, memoryDeletionRecordStore());
    const cire = `ARC ${await registerC2bAndMintToken(app, privateKey, publicKeyJwk)}`;
    const chatId = await openChat(app, cire, ["usr_couple"]);
    const joined = await post(
      app,
      `/internal/chats/${chatId}/members`,
      { profileId: "usr_vendor" },
      cire,
    );
    expect(joined.status).toBe(200);
    await Effect.runPromise(
      Effect.all([
        seedC2bMessage(chatId, "usr_couple", "Are you free?"),
        seedC2bMessage(chatId, "usr_vendor", "We are"),
      ]).pipe(Effect.provide(layer)),
    );

    const erased = await post(
      app,
      "/internal/account-deleted",
      { accountId: "acc_couple", profileIds: ["usr_couple"] },
      `ARC ${await osnToken("account:erase")}`,
    );
    expect(erased.status).toBe(200);
    expect(await listChat(app, cire, chatId)).toEqual([
      { body: "", side: "consumer" },
      { body: "We are", side: "business" },
    ]);
  });

  it("refuses to register a key for osn-api, which publishes its own", async () => {
    const res = await post(
      createInternalRoutes(createTestLayer(), osn.verification),
      "/internal/register-service",
      { ...registerBody(), serviceId: "osn-api" },
      `Bearer ${SECRET}`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "service_id_reserved" });
  });

  it("the preview answers no actions, and the erasure what Zap kept", async () => {
    const layer = createTestLayer();
    const app = createInternalRoutes(layer, osn.verification, memoryDeletionRecordStore());
    const preview = await post(
      app,
      "/internal/account-deletion-preview",
      { profileIds: ["usr_x"], deletesAt: 1_900_000_000 },
      `ARC ${await osnToken("account:deletion-preview")}`,
    );
    expect(await preview.json()).toEqual({ openActions: [] });

    const chat = await Effect.runPromise(seedChat({ type: "group" }).pipe(Effect.provide(layer)));
    await Effect.runPromise(seedMember(chat.id, "usr_x", "admin").pipe(Effect.provide(layer)));
    await Effect.runPromise(seedMember(chat.id, "usr_y", "member").pipe(Effect.provide(layer)));
    await Effect.runPromise(
      seedMessage(chat.id, "usr_x", "c2lwaGVy", new Date()).pipe(Effect.provide(layer)),
    );
    const erased = await post(
      app,
      "/internal/account-deleted",
      {
        accountId: "acc_x",
        profileIds: ["usr_x"],
        choices: {},
        deleteEverything: true,
      },
      `ARC ${await osnToken("account:erase")}`,
    );
    expect(erased.status).toBe(200);
    expect(await erased.json()).toEqual({
      kept: [
        {
          what: "Encrypted messages you sent in chats that still have other members, without your name",
          erasedOn: null,
          requestUrl: null,
        },
      ],
    });
  });
});

describe("zap internal routes — the deletion record of an erasure", () => {
  const ERASED = "usr_erased";
  const STAYS = "usr_stays";
  const BODY = { accountId: "acc_erased", profileIds: [ERASED], choices: {} };

  async function seeded(store: DeletionRecordStore) {
    const { layer, db } = createTestDb();
    const chat = await Effect.runPromise(
      Effect.gen(function* () {
        const made = yield* seedChat({ type: "group", createdByProfileId: ERASED });
        yield* seedMember(made.id, ERASED, "admin");
        yield* seedMember(made.id, STAYS);
        return made;
      }).pipe(Effect.provide(layer)),
    );
    const app = createInternalRoutes(layer, osn.verification, store);
    const membersOf = async (profileId: string) =>
      (await db.select().from(chatMembers).where(eq(chatMembers.profileId, profileId))).length;
    return { app, chat, membersOf };
  }

  it("records the erasure it accepts, with the account's and its profiles' ids only", async () => {
    const store = memoryDeletionRecordStore();
    const { app, membersOf } = await seeded(store);
    const res = await post(
      app,
      "/internal/account-deleted",
      BODY,
      await osn.token("account:erase"),
    );
    expect(res.status).toBe(200);
    expect(store.records()).toEqual([
      {
        v: 1,
        kind: "account_erased",
        at: expect.any(Number),
        accountId: "acc_erased",
        profileIds: [ERASED],
      },
    ]);
    expect(JSON.stringify(store.records())).not.toContain(STAYS);
    expect(await membersOf(ERASED)).toBe(0);
    expect(await membersOf(STAYS)).toBe(1);
  });

  it("records nothing for a caller refused at the token check", async () => {
    const store = memoryDeletionRecordStore();
    const { app, membersOf } = await seeded(store);
    for (const auth of [undefined, await osn.token("account:erase", { iss: "cire-api" })]) {
      expect((await post(app, "/internal/account-deleted", BODY, auth)).status).toBe(401);
    }
    expect(store.records()).toEqual([]);
    expect(await membersOf(ERASED)).toBe(1);
  });

  it("answers 500, erasing nothing, for an account id the record refuses", async () => {
    const store = memoryDeletionRecordStore();
    const { app, membersOf } = await seeded(store);
    const res = await post(
      app,
      "/internal/account-deleted",
      { ...BODY, accountId: "acc erased" },
      await osn.token("account:erase"),
    );
    expect(res.status).toBe(500);
    expect(store.records()).toEqual([]);
    expect(await membersOf(ERASED)).toBe(1);
  });

  it("answers 503, erasing nothing, when the record cannot be written, so osn-api calls again", async () => {
    const { app, membersOf } = await seeded(missingDeletionRecordStore());
    const res = await post(
      app,
      "/internal/account-deleted",
      BODY,
      await osn.token("account:erase"),
    );
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 503,
      body: { error: "not_recorded" },
    });
    expect(await membersOf(ERASED)).toBe(1);
    expect(await membersOf(STAYS)).toBe(1);
  });
});
