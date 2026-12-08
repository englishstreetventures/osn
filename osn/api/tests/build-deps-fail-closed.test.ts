import { generateArcKeyPair } from "@shared/crypto";
import { exportJWK } from "jose";
import { describe, it, expect, beforeAll } from "vitest";

import {
  buildAppDeps,
  loadJwtKeyPair,
  parseRefreshTokenTtl,
  parseTrustedProxyCount,
} from "../src/build-deps";
import { handler, type Env } from "../src/index";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import {
  createTotpKeyRing,
  decryptTotpSecret,
  encryptTotpSecret,
  importTotpEncryptionKey,
  TotpSecretUnreadableError,
  TOTP_KEY_VERSION,
} from "../src/lib/totp-secret-crypto";
import { osnLoggerLayer } from "../src/observability";
import { createFakeNamespace } from "./helpers/coordination-namespace";
import { createTestLayer } from "./helpers/db";
import { userTierBindings } from "./helpers/rate-limit-bindings";

/**
 * Non-local fail-closed guards: each case below asserts that a misconfigured
 * non-local deployment refuses to boot rather than falling back to a weaker
 * dev posture.
 *
 *   loadJwtKeyPair         — missing JWT keys in non-local ⇒ throw.
 *   buildAppDeps           — short/absent OSN_SESSION_IP_PEPPER ⇒ throw.
 *   handler.fetch          — no COORDINATION binding in any tier ⇒ 503.
 *   parseTrustedProxyCount — malformed counts ⇒ throw.
 */

// A REAL ES256 JWK pair (base64-encoded JWK JSON, exactly the wrangler-secret
// shape) generated once so the pepper / email guards are what fire — not a
// JWK-import failure. `loadJwtKeyPair` runs BEFORE those guards and calls
// `importKeyFromJwk`, which rejects a malformed JWK, so the fixture must be a
// genuine key.
let privB64 = "";
let pubB64 = "";
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64");

beforeAll(async () => {
  const { privateKey, publicKey } = await generateArcKeyPair();
  privB64 = b64(await exportJWK(privateKey));
  pubB64 = b64(await exportJWK(publicKey));
});

function nonLocalParts() {
  return {
    coordination: () => createInMemoryCoordination(),
    dbAndEmailLayer: createTestLayer(),
    observabilityLayer: osnLoggerLayer,
    includeObservabilityPlugin: false,
  };
}

describe("loadJwtKeyPair non-local guard", () => {
  it("throws in non-local when the JWT key pair is absent", async () => {
    await expect(loadJwtKeyPair({ OSN_ENV: "production" })).rejects.toThrow(
      /OSN_JWT_PRIVATE_KEY and OSN_JWT_PUBLIC_KEY must be set/,
    );
  });

  it("does NOT throw in local when the JWT key pair is absent (ephemeral)", async () => {
    const pair = await loadJwtKeyPair({});
    expect(pair.ephemeral).toBe(true);
  });
});

describe("loadJwtKeyPair sign-usage guard", () => {
  it("throws when the PUBLIC JWK is pasted into the private slot", async () => {
    await expect(
      loadJwtKeyPair({ OSN_JWT_PRIVATE_KEY: pubB64, OSN_JWT_PUBLIC_KEY: pubB64 }),
    ).rejects.toThrow(/does not import as a signing key/);
  });

  it("accepts a genuine private key", async () => {
    const pair = await loadJwtKeyPair({
      OSN_JWT_PRIVATE_KEY: privB64,
      OSN_JWT_PUBLIC_KEY: pubB64,
    });
    expect(pair.ephemeral).toBeUndefined();
    expect(pair.privateKey.usages).toContain("sign");
  });
});

describe("buildAppDeps OSN_ORIGIN non-local guard", () => {
  it("throws in non-local when OSN_ORIGIN is absent", async () => {
    await expect(
      buildAppDeps(
        {
          OSN_ENV: "production",
          OSN_ISSUER_URL: "https://api.osn.test",
          OSN_CORS_ORIGIN: "https://app.osn.test",
          OSN_RP_ID: "osn.test",
          OSN_JWT_PRIVATE_KEY: privB64,
          OSN_JWT_PUBLIC_KEY: pubB64,
          OSN_SESSION_IP_PEPPER: "x".repeat(32),
          OSN_PAIRWISE_SALT: "p".repeat(32),
          INTERNAL_SERVICE_SECRET: "i".repeat(32),
          OSN_ARC_KID_SECRET: "k".repeat(32),
          OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
        },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/OSN_ORIGIN must be set in non-local environments/);
  });
});

describe("buildAppDeps TOTP-encryption-key non-local guard", () => {
  // Deliberately declared AFTER the OSN_ORIGIN and pairwise-salt guards, and
  // the boot check is ordered to match: those tests supply no TOTP key, so a
  // check placed earlier would make them assert the wrong error.
  // A function, not a const: `privB64` / `pubB64` are filled in by `beforeAll`,
  // which runs after the describe body is evaluated.
  const nonLocalEnv = () => ({
    OSN_ENV: "production",
    OSN_ISSUER_URL: "https://api.osn.test",
    OSN_CORS_ORIGIN: "https://app.osn.test",
    OSN_ORIGIN: "https://app.osn.test",
    OSN_RP_ID: "osn.test",
    OSN_JWT_PRIVATE_KEY: privB64,
    OSN_JWT_PUBLIC_KEY: pubB64,
    OSN_SESSION_IP_PEPPER: "x".repeat(32),
    OSN_PAIRWISE_SALT: "p".repeat(32),
    INTERNAL_SERVICE_SECRET: "i".repeat(32),
    OSN_ARC_KID_SECRET: "k".repeat(32),
  });

  it("throws in non-local when OSN_TOTP_ENCRYPTION_KEY is absent", async () => {
    // Storing a second factor in plain text is not an option, so a deployed
    // tier without the key refuses to boot rather than degrading.
    await expect(buildAppDeps(nonLocalEnv(), nonLocalParts())).rejects.toThrow(
      /OSN_TOTP_ENCRYPTION_KEY must be set to 32 base64-encoded random bytes/,
    );
  });

  it("throws in EVERY tier when the key is the wrong length", async () => {
    // Not just deployed ones: a mistyped key must be loud where it is set,
    // rather than quiet until somebody tries to enrol.
    await expect(
      buildAppDeps(
        { OSN_TOTP_ENCRYPTION_KEY: Buffer.from("short").toString("base64") },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/must decode to exactly 32 bytes/);
    await expect(
      buildAppDeps(
        { ...nonLocalEnv(), OSN_TOTP_ENCRYPTION_KEY: Buffer.from("short").toString("base64") },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/must decode to exactly 32 bytes/);
  });

  it("boots in non-local with a valid key", async () => {
    const built = await buildAppDeps(
      {
        ...nonLocalEnv(),
        OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
      },
      nonLocalParts(),
    );
    // One key, at the version the column defaults to.
    expect(built.deps.authConfig.totpEncryptionKeys?.size).toBe(1);
    expect([...(built.deps.authConfig.totpEncryptionKeys?.keys() ?? [])]).toEqual([
      TOTP_KEY_VERSION,
    ]);
  });

  it("boots in LOCAL with no key at all, using an ephemeral one", async () => {
    // Same bargain the ephemeral JWT pair already makes: the devloop needs no
    // provisioned secret, and credentials enrolled locally stop decrypting
    // after a restart.
    const built = await buildAppDeps({}, nonLocalParts());
    expect(built.deps.authConfig.totpEncryptionKeys?.size).toBe(1);
  });

  it("carries BOTH keys when the previous one is set, current above previous", async () => {
    // The argument order of `createTotpKeyRing(current, previous)` cannot be
    // checked by the compiler — both parameters are `CryptoKey` — and swapping
    // them is silently catastrophic: every new credential would be written
    // under the OUTGOING key, the drain would appear to complete, and deleting
    // the old secret would then destroy the lot. So this asserts which key
    // ended up current by using it, not by trusting the slot numbers.
    const current = Buffer.from("c".repeat(32)).toString("base64");
    const previous = Buffer.from("p".repeat(32)).toString("base64");
    const built = await buildAppDeps(
      {
        ...nonLocalEnv(),
        OSN_TOTP_ENCRYPTION_KEY: current,
        OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: previous,
      },
      nonLocalParts(),
    );

    const ring = built.deps.authConfig.totpEncryptionKeys;
    expect(ring?.size).toBe(2);
    expect([...(ring?.keys() ?? [])].toSorted((a, b) => a - b)).toEqual([
      TOTP_KEY_VERSION,
      TOTP_KEY_VERSION + 1,
    ]);

    const row = await encryptTotpSecret(ring ?? new Map(), "acc_ring", new Uint8Array(20).fill(3));
    // A ring holding only OSN_TOTP_ENCRYPTION_KEY must open it...
    await expect(
      decryptTotpSecret(createTotpKeyRing(await importTotpEncryptionKey(current)), "acc_ring", {
        secretCiphertext: row.ciphertext,
        iv: row.iv,
        keyVersion: row.keyVersion,
      }),
    ).resolves.toBeDefined();
    // ...and one holding only the PREVIOUS key must not.
    await expect(
      decryptTotpSecret(createTotpKeyRing(await importTotpEncryptionKey(previous)), "acc_ring", {
        secretCiphertext: row.ciphertext,
        iv: row.iv,
        keyVersion: row.keyVersion,
      }),
    ).rejects.toBeInstanceOf(TotpSecretUnreadableError);
  });

  it("throws when the PREVIOUS key is present but malformed, naming that variable", async () => {
    // Optional, not lenient. Booting on past a bad previous key would leave
    // every credential not yet re-encrypted silently unverifiable while the
    // rotation looked staged. The message must name `_PREVIOUS`, or the
    // operator checks the wrong secret during a rotation.
    await expect(
      buildAppDeps(
        {
          ...nonLocalEnv(),
          OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
          OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: Buffer.from("short").toString("base64"),
        },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/^OSN_TOTP_ENCRYPTION_KEY_PREVIOUS must decode to exactly 32 bytes$/);
  });
});

describe("buildAppDeps session-IP-pepper non-local guard", () => {
  it("throws in non-local when OSN_SESSION_IP_PEPPER is absent", async () => {
    await expect(
      buildAppDeps(
        {
          OSN_ENV: "production",
          OSN_ISSUER_URL: "https://api.osn.test",
          OSN_CORS_ORIGIN: "https://app.osn.test",
          OSN_RP_ID: "osn.test",
          OSN_JWT_PRIVATE_KEY: privB64,
          OSN_JWT_PUBLIC_KEY: pubB64,
        },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/OSN_SESSION_IP_PEPPER must be set to at least 32 bytes/);
  });

  it("throws in non-local when OSN_SESSION_IP_PEPPER is too short (<32 bytes)", async () => {
    await expect(
      buildAppDeps(
        {
          OSN_ENV: "production",
          OSN_ISSUER_URL: "https://api.osn.test",
          OSN_CORS_ORIGIN: "https://app.osn.test",
          OSN_RP_ID: "osn.test",
          OSN_JWT_PRIVATE_KEY: privB64,
          OSN_JWT_PUBLIC_KEY: pubB64,
          OSN_SESSION_IP_PEPPER: "tooshort",
        },
        nonLocalParts(),
      ),
    ).rejects.toThrow(/OSN_SESSION_IP_PEPPER must be set to at least 32 bytes/);
  });
});

// No per-isolate stand-in is safe for the shared stores, in any tier.
describe("handler.fetch without the COORDINATION binding", () => {
  const deployedEnv = (tier: string): Env => ({
    OSN_ENV: tier,
    DB: {} as Env["DB"],
    OSN_ISSUER_URL: "https://api.osn.test",
    OSN_CORS_ORIGIN: "https://app.osn.test",
    OSN_ORIGIN: "https://app.osn.test",
    OSN_RP_ID: "osn.test",
    OSN_JWT_PRIVATE_KEY: privB64,
    OSN_JWT_PUBLIC_KEY: pubB64,
    OSN_SESSION_IP_PEPPER: "x".repeat(32),
    OSN_PAIRWISE_SALT: "p".repeat(32),
    INTERNAL_SERVICE_SECRET: "i".repeat(32),
    OSN_ARC_KID_SECRET: "k".repeat(32),
    OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
    CLOUDFLARE_ACCOUNT_ID: "acct",
    CLOUDFLARE_EMAIL_API_TOKEN: "tok",
    ...userTierBindings(),
    // COORDINATION deliberately absent.
  });

  it.each([
    ["local", { DB: {} as Env["DB"] } as Env],
    ["dev", deployedEnv("dev")],
    ["production", deployedEnv("production")],
  ])("answers 503 naming it on %s", async (_tier, env) => {
    const res = await handler.fetch(new Request("https://api.osn.test/"), env);
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("Worker misconfigured: missing COORDINATION");
  });

  it("boots once the binding is there", async () => {
    const res = await handler.fetch(new Request("https://api.osn.test/"), {
      ...deployedEnv("production"),
      COORDINATION: createFakeNamespace().ns,
      ...userTierBindings(),
    });
    expect(res.status).toBe(200);
  });
});

describe("buildAll email fail-closed + degraded opt-in (non-local)", () => {
  // Shared non-local env with every OTHER guard satisfied so the EMAIL guard is
  // the one under test. CF creds + OSN_EMAIL_OPTIONAL are toggled per case.
  function emailEnv(over: Partial<Env>): Env {
    return {
      OSN_ENV: "production",
      DB: {} as Env["DB"],
      OSN_ISSUER_URL: "https://api.osn.test",
      OSN_CORS_ORIGIN: "https://app.osn.test",
      OSN_ORIGIN: "https://app.osn.test",
      OSN_RP_ID: "osn.test",
      OSN_JWT_PRIVATE_KEY: privB64,
      OSN_JWT_PUBLIC_KEY: pubB64,
      OSN_SESSION_IP_PEPPER: "x".repeat(32),
      OSN_PAIRWISE_SALT: "p".repeat(32),
      INTERNAL_SERVICE_SECRET: "i".repeat(32),
      OSN_ARC_KID_SECRET: "k".repeat(32),
      OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
      COORDINATION: createFakeNamespace().ns,
      ...userTierBindings(),
      ...over,
    } as Env;
  }

  it("creds absent + opt-in UNSET → 503 at the edge (safe default preserved)", async () => {
    const res = await handler.fetch(new Request("https://api.osn.test/"), emailEnv({}));
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain("Worker misconfigured");
    expect(json.error).toContain("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN");
  });

  it("creds absent + OSN_EMAIL_OPTIONAL=true → boots (200)", async () => {
    const res = await handler.fetch(
      new Request("https://api.osn.test/"),
      emailEnv({ OSN_EMAIL_OPTIONAL: "true" }),
    );
    // Boots degraded — the root route answers instead of a misconfig 503.
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status: string; service: string };
    expect(json.status).toBe("ok");
    expect(json.service).toBe("osn-auth");
  });
});

// Every app refuses osn-api's ARC calls whose key id carries no MAC under the
// kid secret, so a deployed tier without a usable one refuses to serve at all.
describe("handler.fetch without a usable OSN_ARC_KID_SECRET", () => {
  const kidEnv = (kidSecret: string | undefined): Env =>
    ({
      OSN_ENV: "production",
      DB: {} as Env["DB"],
      OSN_ISSUER_URL: "https://api.osn.test",
      OSN_CORS_ORIGIN: "https://app.osn.test",
      OSN_ORIGIN: "https://app.osn.test",
      OSN_RP_ID: "osn.test",
      OSN_JWT_PRIVATE_KEY: privB64,
      OSN_JWT_PUBLIC_KEY: pubB64,
      OSN_SESSION_IP_PEPPER: "x".repeat(32),
      OSN_PAIRWISE_SALT: "p".repeat(32),
      INTERNAL_SERVICE_SECRET: "i".repeat(32),
      OSN_ARC_KID_SECRET: kidSecret,
      OSN_TOTP_ENCRYPTION_KEY: Buffer.from("t".repeat(32)).toString("base64"),
      CLOUDFLARE_ACCOUNT_ID: "acct",
      CLOUDFLARE_EMAIL_API_TOKEN: "tok",
      COORDINATION: createFakeNamespace().ns,
      ...userTierBindings(),
    }) as Env;

  it.each([
    ["unset", undefined, /OSN_ARC_KID_SECRET must be set to at least 32 characters/],
    ["31 characters", "k".repeat(31), /OSN_ARC_KID_SECRET must be set to at least 32 characters/],
    ["INTERNAL_SERVICE_SECRET's value", "i".repeat(32), /must not equal INTERNAL_SERVICE_SECRET/],
  ])("answers 503 when it is %s, never naming the value", async (_case, kidSecret, message) => {
    const res = await handler.fetch(new Request("https://api.osn.test/"), kidEnv(kidSecret));
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/^Worker misconfigured: /);
    expect(json.error).toMatch(message);
    // Neither the kid secret's value nor the service secret's.
    expect(json.error).not.toContain("k".repeat(31));
    expect(json.error).not.toContain("i".repeat(32));
  });

  it("boots with a kid secret of 32 characters of its own", async () => {
    const res = await handler.fetch(new Request("https://api.osn.test/"), kidEnv("k".repeat(32)));
    expect(res.status).toBe(200);
  });
});

describe("parseRefreshTokenTtl", () => {
  it.each(["0", "-1", "1.5", "x", "Infinity"])("throws on %j", (raw) => {
    expect(() => parseRefreshTokenTtl(raw)).toThrow(/OSN_REFRESH_TOKEN_TTL must be a whole number/);
  });

  it("defaults to 30 days when unset or blank", () => {
    expect(parseRefreshTokenTtl(undefined)).toBe(2_592_000);
    expect(parseRefreshTokenTtl("")).toBe(2_592_000);
    expect(parseRefreshTokenTtl("  ")).toBe(2_592_000);
  });

  it("parses a positive whole number of seconds", () => {
    expect(parseRefreshTokenTtl("3600")).toBe(3600);
  });

  it("refuses to boot with a malformed value", async () => {
    await expect(buildAppDeps({ OSN_REFRESH_TOKEN_TTL: "30d" }, nonLocalParts())).rejects.toThrow(
      /OSN_REFRESH_TOKEN_TTL must be a whole number/,
    );
  });
});

describe("parseTrustedProxyCount", () => {
  it("throws on a negative count", () => {
    expect(() => parseTrustedProxyCount("-1")).toThrow(/non-negative integer/);
  });

  it("throws on a non-numeric value", () => {
    expect(() => parseTrustedProxyCount("x")).toThrow(/non-negative integer/);
  });

  it("throws on a non-integer value", () => {
    expect(() => parseTrustedProxyCount("1.5")).toThrow(/non-negative integer/);
  });

  it("returns 0 for undefined / blank (default direct mode)", () => {
    expect(parseTrustedProxyCount(undefined)).toBe(0);
    expect(parseTrustedProxyCount("")).toBe(0);
    expect(parseTrustedProxyCount("   ")).toBe(0);
  });

  it("parses a valid non-negative integer", () => {
    expect(parseTrustedProxyCount("2")).toBe(2);
    expect(parseTrustedProxyCount("0")).toBe(0);
  });
});
