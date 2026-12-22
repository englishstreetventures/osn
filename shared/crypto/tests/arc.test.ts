import { it as effectIt } from "@effect/vitest";
import { serviceAccounts, serviceAccountKeys } from "@osn/db";
import { Db } from "@osn/db/service";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import {
  publicKeyCacheSize,
  _setPublicKeyCacheMaxSizeForTest,
  _resetPublicKeyCacheMaxSize,
  _publicKeyAccessRankForTest,
  createArcToken,
  verifyArcToken,
  resolvePublicKey,
  clearPublicKeyCache,
  evictPublicKeyCacheEntry,
  getOrCreateArcToken,
  clearTokenCache,
  evictExpiredTokens,
  tokenCacheSize,
} from "../src/arc";
import {
  generateArcKeyPair,
  exportKeyToJwk,
  importKeyFromJwk,
  importPublicKeyFromJwk,
  signingAlgorithmOf,
  subtleSignAlgorithmOf,
  thumbprintKid,
  ArcTokenError,
} from "../src/jwk";
import { createTestLayer } from "./helpers/db";

describe("exportKeyToJwk / importKeyFromJwk", () => {
  it("round-trips a public key through JWK", async () => {
    const { publicKey } = await generateArcKeyPair();
    const jwk = await exportKeyToJwk(publicKey);
    const parsed = JSON.parse(jwk);
    expect(parsed.kty).toBe("EC");
    expect(parsed.crv).toBe("P-256");

    const imported = await importKeyFromJwk(jwk);
    expect(imported.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
  });

  it("round-trips a private key through JWK", async () => {
    const { privateKey } = await generateArcKeyPair();
    const jwk = await exportKeyToJwk(privateKey);
    const imported = await importKeyFromJwk(jwk);
    expect(imported.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
  });

  it("rejects JWK with wrong kty", async () => {
    const badJwk = JSON.stringify({ kty: "RSA", n: "abc", e: "AQAB" });
    await expect(importKeyFromJwk(badJwk)).rejects.toThrow('expected kty "EC"');
  });

  it("rejects JWK with wrong curve", async () => {
    const badJwk = JSON.stringify({ kty: "EC", crv: "P-384", x: "abc", y: "def" });
    await expect(importKeyFromJwk(badJwk)).rejects.toThrow('expected crv "P-256"');
  });

  it("rejects JWK missing coordinates", async () => {
    const badJwk = JSON.stringify({ kty: "EC", crv: "P-256" });
    await expect(importKeyFromJwk(badJwk)).rejects.toThrow("missing x or y");
  });

  it("round-trips an ML-DSA-65 AKP key pair and thumbprint", async () => {
    const { privateKey, publicKey } = await generateArcKeyPair("ML-DSA-65");
    expect(signingAlgorithmOf(publicKey)).toBe("ML-DSA-65");
    expect(subtleSignAlgorithmOf(privateKey)).toEqual({ name: "ML-DSA-65" });

    const pubJwk = await exportKeyToJwk(publicKey);
    const parsedPub = JSON.parse(pubJwk);
    expect(parsedPub.kty).toBe("AKP");
    expect(parsedPub.alg).toBe("ML-DSA-65");
    expect(typeof parsedPub.pub).toBe("string");
    expect(parsedPub.priv).toBeUndefined();

    const importedPub = await importPublicKeyFromJwk(pubJwk);
    expect(signingAlgorithmOf(importedPub)).toBe("ML-DSA-65");
    expect(await thumbprintKid(importedPub)).toBe(await thumbprintKid(publicKey));

    const privJwk = await exportKeyToJwk(privateKey);
    const importedPriv = await importKeyFromJwk(privJwk);
    expect(signingAlgorithmOf(importedPriv)).toBe("ML-DSA-65");
  });

  it("rejects malformed or disallowed AKP and mixed EC/AKP JWKs", async () => {
    const { publicKey } = await generateArcKeyPair("ML-DSA-65");
    const pubJwk = JSON.parse(await exportKeyToJwk(publicKey)) as Record<string, unknown>;

    await expect(importPublicKeyFromJwk(pubJwk, { algorithms: ["ES256"] })).rejects.toThrow(
      'algorithm "ML-DSA-65" is not allowed',
    );
    await expect(importPublicKeyFromJwk({ ...pubJwk, pub: "" })).rejects.toThrow(
      "missing AKP pub material",
    );
    await expect(importPublicKeyFromJwk({ ...pubJwk, alg: "ML-DSA-99" })).rejects.toThrow(
      "unsupported AKP alg",
    );
    await expect(importPublicKeyFromJwk({ ...pubJwk, crv: "P-256" })).rejects.toThrow(
      "AKP key carries EC members",
    );
    await expect(
      importPublicKeyFromJwk({
        kty: "EC",
        crv: "P-256",
        x: "abc",
        y: "def",
        alg: "ML-DSA-65",
      }),
    ).rejects.toThrow("mismatched alg");
    await expect(importKeyFromJwk(pubJwk, { algorithms: [] })).rejects.toThrow(
      "Invalid algorithm allowlist",
    );
  });
});

describe("importPublicKeyFromJwk", () => {
  it("imports a valid public ES256 JWK", async () => {
    const { publicKey } = await generateArcKeyPair();
    const jwk = await exportKeyToJwk(publicKey);
    const imported = await importPublicKeyFromJwk(jwk);
    expect(imported.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
    expect(imported.type).toBe("public");
  });

  it("rejects a JWK carrying a private scalar d", async () => {
    const { privateKey } = await generateArcKeyPair();
    const jwk = await exportKeyToJwk(privateKey);
    await expect(importPublicKeyFromJwk(jwk)).rejects.toThrow("expected a public key");
  });

  it("rejects a JWK carrying a priv parameter", async () => {
    const { publicKey } = await generateArcKeyPair();
    const jwk = { ...JSON.parse(await exportKeyToJwk(publicKey)), priv: "secret" };
    await expect(importPublicKeyFromJwk(jwk)).rejects.toThrow("expected a public key");
  });

  it("rejects an ML-DSA private AKP JWK on public import", async () => {
    const { privateKey } = await generateArcKeyPair("ML-DSA-65");
    const jwk = await exportKeyToJwk(privateKey);
    await expect(importPublicKeyFromJwk(jwk)).rejects.toThrow("expected a public key");
  });
});

describe("createArcToken / verifyArcToken", () => {
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;

  beforeEach(async () => {
    const keyPair = await generateArcKeyPair();
    privateKey = keyPair.privateKey;
    publicKey = keyPair.publicKey;
  });

  it("creates a valid JWT that verifies successfully", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });

    expect(typeof token).toBe("string");
    expect(token.split(".")).toHaveLength(3);

    const payload = await verifyArcToken(token, publicKey, "osn-core", undefined, "pulse-api");
    expect(payload.iss).toBe("pulse-api");
    expect(payload.aud).toBe("osn-core");
    expect(payload.scope).toBe("graph:read");
    expect(payload.exp).toBeGreaterThan(payload.iat);
  });

  it("respects custom TTL", async () => {
    const token = await createArcToken(
      privateKey,
      { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" },
      60,
    );
    const payload = await verifyArcToken(token, publicKey, "osn-core", undefined, "pulse-api");
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(61);
    expect(payload.exp - payload.iat).toBeGreaterThanOrEqual(59);
  });

  it("rejects TTL of 0", async () => {
    await expect(
      createArcToken(privateKey, { iss: "a", aud: "b", scope: "graph:read", kid: "k" }, 0),
    ).rejects.toThrow("Invalid TTL");
  });

  it("rejects TTL > 600", async () => {
    await expect(
      createArcToken(privateKey, { iss: "a", aud: "b", scope: "graph:read", kid: "k" }, 700),
    ).rejects.toThrow("Invalid TTL");
  });

  it("accepts TTL at boundary: 1", async () => {
    const token = await createArcToken(
      privateKey,
      { iss: "a", aud: "b", scope: "graph:read", kid: "k" },
      1,
    );
    expect(typeof token).toBe("string");
  });

  it("accepts TTL at boundary: 600", async () => {
    const token = await createArcToken(
      privateKey,
      { iss: "a", aud: "b", scope: "graph:read", kid: "k" },
      600,
    );
    expect(typeof token).toBe("string");
  });

  it("rejects wrong audience", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });

    await expect(
      verifyArcToken(token, publicKey, "wrong-service", undefined, "pulse-api"),
    ).rejects.toThrow("ARC token verification failed");
  });

  it("rejects token signed with a different key", async () => {
    const otherKeyPair = await generateArcKeyPair();
    const token = await createArcToken(otherKeyPair.privateKey, {
      iss: "evil",
      aud: "osn-core",
      scope: "graph:read",
      kid: "evil-kid",
    });

    await expect(verifyArcToken(token, publicKey, "osn-core", undefined, "evil")).rejects.toThrow(
      "ARC token verification failed",
    );
  });

  it("validates required scope", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });

    const payload = await verifyArcToken(token, publicKey, "osn-core", "graph:read", "pulse-api");
    expect(payload.scope).toBe("graph:read");

    await expect(
      verifyArcToken(token, publicKey, "osn-core", "graph:write", "pulse-api"),
    ).rejects.toThrow("missing required scope: graph:write");
  });

  it("supports comma-separated scopes", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read,graph:write",
      kid: "test-kid",
    });

    const payload = await verifyArcToken(token, publicKey, "osn-core", "graph:read", "pulse-api");
    expect(payload.scope).toBe("graph:read,graph:write");

    const payload2 = await verifyArcToken(token, publicKey, "osn-core", "graph:write", "pulse-api");
    expect(payload2.scope).toBe("graph:read,graph:write");
  });

  it("normalises scope to lowercase", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "Graph:Read",
      kid: "test-kid",
    });
    const payload = await verifyArcToken(token, publicKey, "osn-core", "graph:read", "pulse-api");
    expect(payload.scope).toBe("graph:read");
  });

  it("rejects invalid scope format", async () => {
    await expect(
      createArcToken(privateKey, { iss: "a", aud: "b", scope: "bad scope!", kid: "k" }),
    ).rejects.toThrow("Invalid scope format");
  });

  it("accepts a token whose iss matches expectedIssuer", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });
    const payload = await verifyArcToken(token, publicKey, "osn-core", "graph:read", "pulse-api");
    expect(payload.iss).toBe("pulse-api");
  });

  it("rejects a token whose iss differs from expectedIssuer (X1)", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });
    await expect(
      verifyArcToken(token, publicKey, "osn-core", "graph:read", "evil-api"),
    ).rejects.toThrow("ARC token verification failed");
  });

  it("refuses an empty expectedIssuer rather than leave iss unchecked", async () => {
    const token = await createArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });
    const refused = verifyArcToken(token, publicKey, "osn-core", "graph:read", "");
    await expect(refused).rejects.toBeInstanceOf(ArcTokenError);
    await expect(refused).rejects.toThrow("ARC token verification needs an expected issuer");
  });

  it("fails closed on empty or unknown algorithm allowlists and cross-algorithm verification", async () => {
    const mldsa = await generateArcKeyPair("ML-DSA-65");
    const mldsaToken = await createArcToken(mldsa.privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "pq-kid",
    });

    await expect(
      verifyArcToken(mldsaToken, mldsa.publicKey, "osn-core", "graph:read", "pulse-api", {
        algorithms: [],
      }),
    ).rejects.toThrow("valid algorithm allowlist");

    await expect(
      verifyArcToken(mldsaToken, publicKey, "osn-core", "graph:read", "pulse-api", {
        algorithms: ["ES256", "ML-DSA-65"],
      }),
    ).rejects.toThrow("ARC token verification failed");

    const ok = await verifyArcToken(
      mldsaToken,
      mldsa.publicKey,
      "osn-core",
      "graph:read",
      "pulse-api",
      { algorithms: ["ML-DSA-65"] },
    );
    expect(ok.iss).toBe("pulse-api");
  });
});

describe("getOrCreateArcToken", () => {
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;

  beforeEach(async () => {
    clearTokenCache();
    const keyPair = await generateArcKeyPair();
    privateKey = keyPair.privateKey;
    publicKey = keyPair.publicKey;
  });

  it("caches tokens and returns the same token on repeat calls", async () => {
    const claims = { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" };
    const token1 = await getOrCreateArcToken(privateKey, claims);
    const token2 = await getOrCreateArcToken(privateKey, claims);
    expect(token1).toBe(token2);
  });

  it("returns different tokens for different claims", async () => {
    const token1 = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });
    const token2 = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:write",
      kid: "test-kid",
    });
    expect(token1).not.toBe(token2);
  });

  it("cached token is valid", async () => {
    const claims = { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" };
    const token = await getOrCreateArcToken(privateKey, claims);
    const payload = await verifyArcToken(token, publicKey, "osn-core", undefined, "pulse-api");
    expect(payload.iss).toBe("pulse-api");
  });

  it("validates TTL before caching", async () => {
    await expect(
      getOrCreateArcToken(privateKey, { iss: "a", aud: "b", scope: "graph:read", kid: "k" }, 0),
    ).rejects.toThrow("Invalid TTL");
  });

  it("reissues token within 30s of expiry", async () => {
    const claims = { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" };
    const token1 = await getOrCreateArcToken(privateKey, claims, 31);

    vi.useFakeTimers();
    vi.advanceTimersByTime(2_000);

    const token2 = await getOrCreateArcToken(privateKey, claims, 31);
    expect(token2).not.toBe(token1);

    vi.useRealTimers();
  });

  it("does not reuse a cached token across differing TTLs (X3)", async () => {
    const base = { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" };
    const token60 = await getOrCreateArcToken(privateKey, base, 60);
    const token120 = await getOrCreateArcToken(privateKey, base, 120);
    expect(token120).not.toBe(token60);
    expect(tokenCacheSize()).toBe(2);
    const token60Again = await getOrCreateArcToken(privateKey, base, 60);
    expect(token60Again).toBe(token60);
    expect(tokenCacheSize()).toBe(2);
  });

  it("collapses formatting-only scope differences onto one cache entry (X3)", async () => {
    const a = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read",
      kid: "test-kid",
    });
    const b = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: " Graph:Read ",
      kid: "test-kid",
    });
    expect(b).toBe(a);
    expect(tokenCacheSize()).toBe(1);
  });

  it("keeps differing scope order as distinct cache entries (X3, unsorted)", async () => {
    const ab = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:read,graph:write",
      kid: "test-kid",
    });
    const ba = await getOrCreateArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-core",
      scope: "graph:write,graph:read",
      kid: "test-kid",
    });
    expect(ba).not.toBe(ab);
    expect(tokenCacheSize()).toBe(2);
  });
});

describe("evictExpiredTokens", () => {
  beforeEach(() => {
    clearTokenCache();
  });

  it("removes expired entries", async () => {
    const keyPair = await generateArcKeyPair();
    const claims = { iss: "pulse-api", aud: "osn-core", scope: "graph:read", kid: "test-kid" };

    await getOrCreateArcToken(keyPair.privateKey, claims, 1);
    expect(tokenCacheSize()).toBe(1);

    vi.useFakeTimers();
    vi.advanceTimersByTime(2_000);

    evictExpiredTokens();
    expect(tokenCacheSize()).toBe(0);

    vi.useRealTimers();
  });

  it("preserves non-expired entries", async () => {
    const keyPair = await generateArcKeyPair();

    await getOrCreateArcToken(
      keyPair.privateKey,
      { iss: "a", aud: "b", scope: "graph:read", kid: "k1" },
      300,
    );
    await getOrCreateArcToken(
      keyPair.privateKey,
      { iss: "c", aud: "d", scope: "graph:read", kid: "k2" },
      1,
    );
    expect(tokenCacheSize()).toBe(2);

    vi.useFakeTimers();
    vi.advanceTimersByTime(2_000);

    evictExpiredTokens();
    expect(tokenCacheSize()).toBe(1);

    vi.useRealTimers();
  });

  it("is a no-op on empty cache", () => {
    expect(tokenCacheSize()).toBe(0);
    evictExpiredTokens();
    expect(tokenCacheSize()).toBe(0);
  });
});

describe("resolvePublicKey", () => {
  beforeEach(() => {
    clearPublicKeyCache();
  });

  effectIt.effect("resolves a registered service's public key", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "test-key-1";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "pulse-api",
            allowedScopes: "graph:read,graph:write",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert service_accounts failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "pulse-api",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        catch: (e) =>
          new ArcTokenError({ message: "insert service_account_keys failed", cause: e }),
      });

      const resolvedKey = yield* resolvePublicKey(keyId, "pulse-api");
      expect(resolvedKey.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });

      const token = yield* Effect.promise(() =>
        createArcToken(keyPair.privateKey, {
          iss: "pulse-api",
          aud: "osn-core",
          scope: "graph:read",
          kid: keyId,
        }),
      );
      const payload = yield* Effect.promise(() =>
        verifyArcToken(token, resolvedKey, "osn-core", undefined, "pulse-api"),
      );
      expect(payload.iss).toBe("pulse-api");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("fails for unknown key id", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(resolvePublicKey("no-such-key", "unknown-service"));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("Unknown or invalid key");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("validates token scopes against allowedScopes", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "limited-key-1";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "limited-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "limited-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const key = yield* resolvePublicKey(keyId, "limited-svc", ["graph:read"]);
      expect(key).toBeDefined();

      const error = yield* Effect.flip(resolvePublicKey(keyId, "limited-svc", ["graph:write"]));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("not authorised for scope");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("rejects a revoked key", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "revoked-key-1";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "revoked-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "revoked-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) - 60,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const error = yield* Effect.flip(resolvePublicKey(keyId, "revoked-svc"));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("Unknown or invalid key");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("rejects an expired key", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "expired-key-1";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "expired-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "expired-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) - 60,
            revokedAt: null,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const error = yield* Effect.flip(resolvePublicKey(keyId, "expired-svc"));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("Unknown or invalid key");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("enforces scope on cache-hit path without re-querying DB", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "cache-hit-scope-key";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "cache-hit-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "cache-hit-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const key = yield* resolvePublicKey(keyId, "cache-hit-svc", ["graph:read"]);
      expect(key).toBeDefined();

      const error = yield* Effect.flip(resolvePublicKey(keyId, "cache-hit-svc", ["graph:write"]));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("not authorised for scope");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("evictPublicKeyCacheEntry forces DB re-lookup and sees revocation", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "evict-cache-key";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "evict-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "evict-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const cachedKey = yield* resolvePublicKey(keyId, "evict-svc");
      expect(cachedKey).toBeDefined();

      yield* Effect.tryPromise({
        try: () =>
          db
            .update(serviceAccountKeys)
            .set({ revokedAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) })
            .where(eq(serviceAccountKeys.keyId, keyId)),
        catch: (e) => new ArcTokenError({ message: "revoke failed", cause: e }),
      });

      const staleKey = yield* resolvePublicKey(keyId, "evict-svc");
      expect(staleKey).toBeDefined();

      evictPublicKeyCacheEntry(keyId);
      const error = yield* Effect.flip(resolvePublicKey(keyId, "evict-svc"));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("Unknown or invalid key");
    }).pipe(Effect.provide(createTestLayer())),
  );

  effectIt.effect("cache hit for one issuer does not satisfy another issuer's lookup", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const keyPair = yield* Effect.promise(() => generateArcKeyPair());
      const jwk = yield* Effect.promise(() => exportKeyToJwk(keyPair.publicKey));
      // oxlint-disable-next-line house/no-date -- drizzle takes a Date
      const now = new Date();
      const keyId = "shared-kid";

      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccounts).values({
            serviceId: "owner-svc",
            allowedScopes: "graph:read",
            createdAt: now,
            updatedAt: now,
          }),
        catch: (e) => new ArcTokenError({ message: "insert failed", cause: e }),
      });
      yield* Effect.tryPromise({
        try: () =>
          db.insert(serviceAccountKeys).values({
            keyId,
            serviceId: "owner-svc",
            publicKeyJwk: jwk,
            registeredAt: now,
            expiresAt: null,
            revokedAt: null,
          }),
        catch: (e) => new ArcTokenError({ message: "insert key failed", cause: e }),
      });

      const ownerKey = yield* resolvePublicKey(keyId, "owner-svc");
      expect(ownerKey).toBeDefined();

      const error = yield* Effect.flip(resolvePublicKey(keyId, "victim-svc"));
      expect(error._tag).toBe("ArcTokenError");
      expect(error.message).toContain("Unknown or invalid key");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("publicKeyCache LRU eviction", () => {
  async function seedAndResolve(
    layer: ReturnType<typeof createTestLayer>,
    serviceId: string,
    keyId: string,
  ): Promise<CryptoKey> {
    const run = <A>(eff: Effect.Effect<A, unknown, Db>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

    const kp = await generateArcKeyPair();
    const jwk = await exportKeyToJwk(kp.publicKey);
    // oxlint-disable-next-line house/no-date -- drizzle takes a Date
    const now = new Date();

    await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccounts).values({
              serviceId,
              allowedScopes: "graph:read",
              createdAt: now,
              updatedAt: now,
            }),
          catch: (e) => e,
        });
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccountKeys).values({
              keyId,
              serviceId,
              publicKeyJwk: jwk,
              registeredAt: now,
              expiresAt: null,
              revokedAt: null,
            }),
          catch: (e) => e,
        });
      }),
    );

    return run(resolvePublicKey(keyId, serviceId));
  }

  beforeEach(() => {
    clearPublicKeyCache();
    _setPublicKeyCacheMaxSizeForTest(3);
  });

  afterEach(() => {
    clearPublicKeyCache();
    _resetPublicKeyCacheMaxSize();
  });

  it("evicts the least-recently-used entry, not the first-inserted one", async () => {
    const layer = createTestLayer();
    const run = <A>(eff: Effect.Effect<A, unknown, Db>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

    await seedAndResolve(layer, "svc-a", "key-a");
    await seedAndResolve(layer, "svc-b", "key-b");
    await seedAndResolve(layer, "svc-c", "key-c");
    expect(publicKeyCacheSize()).toBe(3);

    await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise({
          try: () => db.delete(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, "key-b")),
          catch: (e) => e,
        });
      }),
    );

    await run(resolvePublicKey("key-a", "svc-a"));

    await seedAndResolve(layer, "svc-d", "key-d");
    expect(publicKeyCacheSize()).toBe(3);

    const [resA, resB, resC, resD] = await Promise.all([
      Effect.runPromise(
        Effect.result(resolvePublicKey("key-a", "svc-a")).pipe(Effect.provide(layer)),
      ),
      Effect.runPromise(
        Effect.result(resolvePublicKey("key-b", "svc-b")).pipe(Effect.provide(layer)),
      ),
      Effect.runPromise(
        Effect.result(resolvePublicKey("key-c", "svc-c")).pipe(Effect.provide(layer)),
      ),
      Effect.runPromise(
        Effect.result(resolvePublicKey("key-d", "svc-d")).pipe(Effect.provide(layer)),
      ),
    ]);

    expect(resA._tag).toBe("Success");
    expect(resB._tag).toBe("Failure");
    expect(resC._tag).toBe("Success");
    expect(resD._tag).toBe("Success");
  });

  it("gives every access a distinct, increasing rank", async () => {
    const layer = createTestLayer();
    const run = <A>(eff: Effect.Effect<A, unknown, Db>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

    await seedAndResolve(layer, "rank-svc-a", "rank-key-a");
    await seedAndResolve(layer, "rank-svc-b", "rank-key-b");

    const ranks: number[] = [];
    for (let i = 0; i < 8; i++) {
      const kid = i % 2 === 0 ? "rank-key-a" : "rank-key-b";
      const svc = i % 2 === 0 ? "rank-svc-a" : "rank-svc-b";
      await run(resolvePublicKey(kid, svc));
      const rank = _publicKeyAccessRankForTest(svc, kid);
      expect(rank).toBeDefined();
      ranks.push(rank as number);
    }

    for (let i = 1; i < ranks.length; i++) {
      expect(ranks[i]).toBeGreaterThan(ranks[i - 1] as number);
    }
  });

  it("cache size stays bounded at the configured max", async () => {
    const layer = createTestLayer();
    await seedAndResolve(layer, "svc-0", "key-0");
    await seedAndResolve(layer, "svc-1", "key-1");
    await seedAndResolve(layer, "svc-2", "key-2");
    await seedAndResolve(layer, "svc-3", "key-3");
    await seedAndResolve(layer, "svc-4", "key-4");
    await seedAndResolve(layer, "svc-5", "key-5");
    expect(publicKeyCacheSize()).toBe(3);
  });

  it("scope-failure hit does not update lastAccess — entry still gets evicted", async () => {
    const layer = createTestLayer();
    const run = <A>(eff: Effect.Effect<A, unknown, Db>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);

    await seedAndResolve(layer, "ts1-svc-a", "ts1-key-a");
    await seedAndResolve(layer, "ts1-svc-b", "ts1-key-b");
    await seedAndResolve(layer, "ts1-svc-c", "ts1-key-c");
    expect(publicKeyCacheSize()).toBe(3);

    await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise({
          try: () => db.delete(serviceAccountKeys).where(eq(serviceAccountKeys.keyId, "ts1-key-a")),
          catch: (e) => e,
        });
      }),
    );

    await run(
      Effect.gen(function* () {
        const err = yield* Effect.flip(resolvePublicKey("ts1-key-a", "ts1-svc-a", ["graph:write"]));
        expect(err._tag).toBe("ArcTokenError");
      }),
    );

    await seedAndResolve(layer, "ts1-svc-d", "ts1-key-d");
    expect(publicKeyCacheSize()).toBe(3);

    const resA = await Effect.runPromise(
      Effect.result(resolvePublicKey("ts1-key-a", "ts1-svc-a")).pipe(Effect.provide(layer)),
    );
    const resB = await Effect.runPromise(
      Effect.result(resolvePublicKey("ts1-key-b", "ts1-svc-b")).pipe(Effect.provide(layer)),
    );
    expect(resA._tag).toBe("Failure");
    expect(resB._tag).toBe("Success");
  });

  it("rejects public key JWK with empty key_ops and private JWK in resolvePublicKey", async () => {
    const { publicKey, privateKey } = await generateArcKeyPair();
    const emptyOpsJwk = JSON.parse(await exportKeyToJwk(publicKey)) as Record<string, unknown>;
    emptyOpsJwk["key_ops"] = [];
    await expect(importPublicKeyFromJwk(JSON.stringify(emptyOpsJwk))).rejects.toThrow(
      ArcTokenError,
    );

    const layer = createTestLayer();
    const privateJwk = await exportKeyToJwk(privateKey);
    // oxlint-disable-next-line house/no-date -- drizzle takes a Date
    const now = new Date();
    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccounts).values({
              serviceId: "bad-key-svc",
              allowedScopes: "graph:read",
              createdAt: now,
              updatedAt: now,
            }),
          catch: (e) => e,
        });
        yield* Effect.tryPromise({
          try: () =>
            db.insert(serviceAccountKeys).values({
              keyId: "bad-priv-kid",
              serviceId: "bad-key-svc",
              publicKeyJwk: privateJwk,
              registeredAt: now,
            }),
          catch: (e) => e,
        });
        const err = yield* Effect.flip(resolvePublicKey("bad-priv-kid", "bad-key-svc"));
        expect(err._tag).toBe("ArcTokenError");
      }).pipe(Effect.provide(layer)),
    );
  });
});
