import { Temporal } from "@shared/temporal";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import { describe, expect, it, beforeAll, beforeEach } from "vitest";

import { clearJwksCache } from "../src/jwks-cache";
import * as verifyModule from "../src/verify";
import { extractClaims } from "../src/verify";

describe("extractClaims", () => {
  let signKey: CryptoKey;
  let verifyKey: CryptoKey;
  let kid: string;

  beforeAll(async () => {
    const pair = await generateKeyPair("ES256");
    signKey = pair.privateKey;
    verifyKey = pair.publicKey;
    kid = "test-kid-1";
    const jwk = await exportJWK(verifyKey);
    const keys = [{ ...jwk, kid, alg: "ES256", use: "sig" }];
    (globalThis as typeof globalThis & { fetch: typeof fetch }).fetch = (async (
      input: Parameters<typeof fetch>[0],
    ) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch: ${input}`);
    }) as typeof fetch;
  });

  beforeEach(() => {
    clearJwksCache();
  });

  it("returns null for missing auth header", async () => {
    const result = await extractClaims(undefined, "http://test/.well-known/jwks.json");
    expect(result).toBeNull();
  });

  it("returns null for non-Bearer auth header", async () => {
    const result = await extractClaims("Basic abc", "http://test/.well-known/jwks.json");
    expect(result).toBeNull();
  });

  it("returns claims for a valid token via _testKey", async () => {
    const token = await new SignJWT({ email: "alice@example.com", handle: "alice" })
      .setProtectedHeader({ alg: "ES256", kid })
      .setSubject("usr_alice")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(signKey);

    const result = await extractClaims(`Bearer ${token}`, "http://test/.well-known/jwks.json", {
      testKey: verifyKey,
    });
    expect(result).toEqual({
      profileId: "usr_alice",
      email: "alice@example.com",
      handle: "alice",
      displayName: null,
    });
  });

  it("returns claims via JWKS fetch", async () => {
    const token = await new SignJWT({ displayName: "Alice" })
      .setProtectedHeader({ alg: "ES256", kid })
      .setSubject("usr_alice")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(signKey);

    const result = await extractClaims(`Bearer ${token}`, "http://test/.well-known/jwks.json");
    expect(result).not.toBeNull();
    expect(result?.profileId).toBe("usr_alice");
    expect(result?.displayName).toBe("Alice");
  });

  it("returns null for expired token", async () => {
    const past = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) - 120;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid })
      .setSubject("usr_alice")
      .setIssuedAt(past - 60)
      .setExpirationTime(past)
      .sign(signKey);

    const result = await extractClaims(`Bearer ${token}`, "http://test/.well-known/jwks.json", {
      testKey: verifyKey,
    });
    expect(result).toBeNull();
  });

  it("returns null for a token with no exp claim", async () => {
    const token = await new SignJWT({ email: "alice@example.com", handle: "alice" })
      .setProtectedHeader({ alg: "ES256", kid })
      .setSubject("usr_alice")
      .setIssuedAt()
      .sign(signKey);

    const result = await extractClaims(`Bearer ${token}`, "http://test/.well-known/jwks.json", {
      testKey: verifyKey,
    });
    expect(result).toBeNull();
  });

  it("does not export DEFAULT_JWKS_URL (env reads stay app-side)", () => {
    expect("DEFAULT_JWKS_URL" in verifyModule).toBe(false);
  });
});

describe("extractClaims — negative + rotation paths", () => {
  const JWKS_URL = "http://issuer/.well-known/jwks.json";

  let keyA: { signKey: CryptoKey; jwk: Record<string, unknown> };
  let keyB: { signKey: CryptoKey; jwk: Record<string, unknown> };
  const kidA = "kid-a";

  let servedKeys: Record<string, unknown>[] = [];
  let fetchCount = 0;

  async function makeKey(kid: string) {
    const pair = await generateKeyPair("ES256");
    const jwk = { ...(await exportJWK(pair.publicKey)), kid, alg: "ES256", use: "sig" };
    return { signKey: pair.privateKey, jwk };
  }

  beforeAll(async () => {
    keyA = await makeKey(kidA);
    keyB = await makeKey(kidA);
    (globalThis as typeof globalThis & { fetch: typeof fetch }).fetch = (async (
      _input: Parameters<typeof fetch>[0],
    ) => {
      fetchCount++;
      return new Response(JSON.stringify({ keys: servedKeys }), {
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
  });

  beforeEach(() => {
    clearJwksCache();
    fetchCount = 0;
    servedKeys = [keyA.jwk];
  });

  it("rejects a non-ES256 (HS256) token — alg-confusion gate", async () => {
    const secret = new TextEncoder().encode("a".repeat(32));
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", kid: kidA })
      .setSubject("usr_a")
      .setExpirationTime("5m")
      .sign(secret);
    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result).toBeNull();
    expect(fetchCount).toBe(0);
  });

  it("rejects a kid-less token", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256" })
      .setSubject("usr_a")
      .setExpirationTime("5m")
      .sign(keyA.signKey);
    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result).toBeNull();
    expect(fetchCount).toBe(0);
  });

  it("unknown kid → null with NO forced refresh, repeats hit the negative cache", async () => {
    const junkKidKey = await makeKey("junk-kid");
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: "junk-kid" })
      .setSubject("usr_a")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(junkKidKey.signKey);

    expect(await extractClaims(`Bearer ${token}`, JWKS_URL)).toBeNull();
    expect(fetchCount).toBe(1);

    expect(await extractClaims(`Bearer ${token}`, JWKS_URL)).toBeNull();
    expect(await extractClaims(`Bearer ${token}`, JWKS_URL)).toBeNull();
    expect(fetchCount).toBe(1);
  });

  it("expired token → null with NO refresh fetch", async () => {
    const past = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) - 120;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuedAt(past - 60)
      .setExpirationTime(past)
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result).toBeNull();
    expect(fetchCount).toBe(1);
  });

  it("wrong-audience token → null with NO refresh fetch", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setAudience("osn-step-up")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL, { audience: "osn-access" });
    expect(result).toBeNull();
    expect(fetchCount).toBe(1);
  });

  it("key rotation: stale cached key, rotated JWKS on refresh → claims resolve", async () => {
    const tokenA = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);
    const primed = await extractClaims(`Bearer ${tokenA}`, JWKS_URL);
    expect(primed?.profileId).toBe("usr_a");
    expect(fetchCount).toBe(1);

    servedKeys = [keyB.jwk];
    const tokenB = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_b")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyB.signKey);

    fetchCount = 0;
    const rotated = await extractClaims(`Bearer ${tokenB}`, JWKS_URL);
    expect(rotated?.profileId).toBe("usr_b");
    expect(fetchCount).toBe(1);
  });

  const ISS = "https://osn-api.example.com";

  it("issuer set + mismatched iss → null, terminal (NO refresh fetch)", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer("https://evil.example.com")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL, { issuer: ISS });
    expect(result).toBeNull();
    expect(fetchCount).toBe(1);
  });

  it("tolerates a trailing slash on either side of the issuer", async () => {
    const withSlash = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer(`${ISS}/`)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    expect((await extractClaims(`Bearer ${withSlash}`, JWKS_URL, { issuer: ISS }))?.profileId).toBe(
      "usr_a",
    );
    const plain = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer(ISS)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);
    expect(
      (await extractClaims(`Bearer ${plain}`, JWKS_URL, { issuer: `${ISS}/` }))?.profileId,
    ).toBe("usr_a");
  });

  it("issuer set + token carrying no iss → null", async () => {
    const noIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    expect(await extractClaims(`Bearer ${noIssuer}`, JWKS_URL, { issuer: ISS })).toBeNull();
  });

  it("issuer set to an empty string → null, and never reaches the network", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer(ISS)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    const before = fetchCount;
    const result = await extractClaims(`Bearer ${token}`, JWKS_URL, { issuer: "" });
    expect(result).toBeNull();
    expect(fetchCount).toBe(before);
  });

  it("issuer explicitly undefined → treated as unset, not as empty", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer("https://anything.example.com")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL, { issuer: undefined });
    expect(result?.profileId).toBe("usr_a");
  });

  it("issuer UNSET → any iss accepted (rollout safety: pre-O1 tokens verify)", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuer("https://anything.example.com")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result?.profileId).toBe("usr_a");

    const noIss = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_b")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keyA.signKey);
    const result2 = await extractClaims(`Bearer ${noIss}`, JWKS_URL);
    expect(result2?.profileId).toBe("usr_b");
  });

  it("token expired 10s ago → still accepted (within 30s clockTolerance)", async () => {
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuedAt(now - 70)
      .setExpirationTime(now - 10)
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result?.profileId).toBe("usr_a");
  });

  it("token issued 10s in the future → accepted (nbf/iat within 30s skew)", async () => {
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setNotBefore(now + 10)
      .setIssuedAt(now + 10)
      .setExpirationTime(now + 300)
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result?.profileId).toBe("usr_a");
  });

  it("token expired 60s ago → rejected (outside 30s clockTolerance)", async () => {
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: kidA })
      .setSubject("usr_a")
      .setIssuedAt(now - 120)
      .setExpirationTime(now - 60)
      .sign(keyA.signKey);

    const result = await extractClaims(`Bearer ${token}`, JWKS_URL);
    expect(result).toBeNull();
  });

  it("rejects an ML-DSA-65 token by default with zero JWKS fetch, and accepts when allowlisted", async () => {
    const pq = await generateKeyPair("ML-DSA-65");
    const pqKid = "pq-kid-1";
    const pqJwk = { ...(await exportJWK(pq.publicKey)), kid: pqKid, alg: "ML-DSA-65", use: "sig" };
    servedKeys = [keyA.jwk, pqJwk];

    const token = await new SignJWT({ email: "pq@example.com" })
      .setProtectedHeader({ alg: "ML-DSA-65", kid: pqKid })
      .setSubject("usr_pq")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(pq.privateKey);

    expect(await extractClaims(`Bearer ${token}`, JWKS_URL)).toBeNull();
    expect(fetchCount).toBe(0);

    expect(await extractClaims(`Bearer ${token}`, JWKS_URL, { algorithms: [] })).toBeNull();
    expect(fetchCount).toBe(0);

    const claims = await extractClaims(`Bearer ${token}`, JWKS_URL, {
      algorithms: ["ES256", "ML-DSA-65"],
    });
    expect(claims?.profileId).toBe("usr_pq");
    expect(fetchCount).toBe(1);
  });
});
