import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto";
import { Effect } from "effect";
import { describe, it, expect } from "vitest";

import { registerServiceKey } from "../../src/lib/arc-middleware";
import {
  assertCorsOriginsConfigured,
  isNonLocalEnv,
  LOCAL_DEV_CORS_ORIGINS,
  resolveCorsOrigins,
} from "../../src/lib/cors-config";
import { buildApp } from "../../src/worker-app";
import { createTestDb } from "../helpers/db";

describe("cors-config", () => {
  it("uses the explicit ZAP_CORS_ORIGIN list when set", () => {
    const origins = resolveCorsOrigins({
      ZAP_CORS_ORIGIN: "https://app.example.com, https://admin.example.com/",
    });
    expect(origins).toEqual(["https://app.example.com", "https://admin.example.com"]);
  });

  it("normalises scheme/host case and trailing slash", () => {
    const origins = resolveCorsOrigins({ ZAP_CORS_ORIGIN: "HTTPS://Foo.COM/" });
    expect(origins).toEqual(["https://foo.com"]);
  });

  it("falls back to the local dev list when unset in a local env", () => {
    expect(resolveCorsOrigins({})).toEqual([...LOCAL_DEV_CORS_ORIGINS]);
  });

  it("returns an empty list (no fallback) when unset in a non-local env", () => {
    expect(resolveCorsOrigins({ ZAP_ENV: "production" })).toEqual([]);
    expect(resolveCorsOrigins({ OSN_ENV: "production" })).toEqual([]);
  });

  it("treats unset / 'local' as local", () => {
    expect(isNonLocalEnv({})).toBe(false);
    expect(isNonLocalEnv({ ZAP_ENV: "local" })).toBe(false);
    expect(isNonLocalEnv({ OSN_ENV: "staging" })).toBe(true);
  });

  it("fails closed: throws when a non-local deploy has an empty allowlist", () => {
    expect(() => assertCorsOriginsConfigured([], true)).toThrow(/ZAP_CORS_ORIGIN must be set/);
  });

  it("permits an empty allowlist in local dev (no throw)", () => {
    expect(() => assertCorsOriginsConfigured([], false)).not.toThrow();
  });

  it("buildApp fails closed when OSN_ENV is production and ZAP_CORS_ORIGIN is unset", () => {
    expect(() =>
      buildApp({
        OSN_ENV: "production",
        OSN_JWKS_URL: "https://id.musubi.social/.well-known/jwks.json",
        OSN_ISSUER_URL: "https://id.musubi.social",
      }),
    ).toThrow(/ZAP_CORS_ORIGIN must be set/);
  });

  it("registerServiceKey rejects a private JWK and writes nothing to DB", async () => {
    const { privateKey } = await generateArcKeyPair();
    const { layer, db } = createTestDb();
    const { serviceAccountKeys } = await import("@zap/db/schema");
    const err = await Effect.runPromise(
      Effect.flip(
        registerServiceKey({
          serviceId: "cire-api",
          keyId: "kid_zap_priv",
          publicKeyJwk: await exportKeyToJwk(privateKey),
          allowedScopes: "chat:c2b",
        }),
      ).pipe(Effect.provide(layer)),
    );
    expect(err._tag).toBe("InvalidPublicKeyError");
    expect(err.message).toContain("expected a public key");
    expect(await db.select().from(serviceAccountKeys)).toEqual([]);
  });
});
