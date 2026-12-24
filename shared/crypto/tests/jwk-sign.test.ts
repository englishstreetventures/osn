import { describe, it, expect } from "vitest";

import { verifyArcToken } from "../src/arc";
import { ArcTokenError, generateArcKeyPair, signArcToken } from "../src/jwk";

describe("signArcToken (Worker-safe ARC signer)", () => {
  it("mints a token that verifyArcToken accepts (round-trip)", async () => {
    const { privateKey, publicKey } = await generateArcKeyPair();
    const token = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "osn-api",
      scope: "graph:read",
      kid: "kid-1",
    });

    const payload = await verifyArcToken(token, publicKey, "osn-api", "graph:read", "cire-api");
    expect(payload.iss).toBe("cire-api");
    expect(payload.aud).toBe("osn-api");
    expect(payload.scope).toBe("graph:read");
    expect(payload.exp - payload.iat).toBe(300);
  });

  it("carries the kid in the JWT header", async () => {
    const { privateKey } = await generateArcKeyPair();
    const token = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "osn-api",
      scope: "graph:read",
      kid: "my-kid",
    });
    const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString());
    expect(header.kid).toBe("my-kid");
    expect(header.alg).toBe("ES256");
  });

  it("rejects an out-of-range TTL", async () => {
    const { privateKey } = await generateArcKeyPair();
    await expect(
      signArcToken(privateKey, { iss: "a", aud: "b", scope: "graph:read", kid: "k" }, 0),
    ).rejects.toBeInstanceOf(ArcTokenError);
    await expect(
      signArcToken(privateKey, { iss: "a", aud: "b", scope: "graph:read", kid: "k" }, 700),
    ).rejects.toBeInstanceOf(ArcTokenError);
  });

  it("rejects a malformed scope", async () => {
    const { privateKey } = await generateArcKeyPair();
    await expect(
      signArcToken(privateKey, { iss: "a", aud: "b", scope: "bad scope!", kid: "k" }),
    ).rejects.toBeInstanceOf(ArcTokenError);
  });

  it("accepts the hyphenated scopes in the deployed taxonomy (round-trip)", async () => {
    const { privateKey, publicKey } = await generateArcKeyPair();
    const scope = "step-up:verify,app-enrollment:write,graph:resolve-account";
    const token = await signArcToken(privateKey, {
      iss: "pulse-api",
      aud: "osn-api",
      scope,
      kid: "kid-hyphen",
    });
    const payload = await verifyArcToken(
      token,
      publicKey,
      "osn-api",
      "app-enrollment:write",
      "pulse-api",
    );
    expect(payload.scope).toBe(scope);
  });

  it("signs ML-DSA-65 tokens and verifies only when ML-DSA-65 is allowlisted", async () => {
    const { privateKey, publicKey } = await generateArcKeyPair("ML-DSA-65");
    const token = await signArcToken(privateKey, {
      iss: "cire-api",
      aud: "osn-api",
      scope: "graph:read",
      kid: "pq-kid-1",
    });

    const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString());
    expect(header.kid).toBe("pq-kid-1");
    expect(header.alg).toBe("ML-DSA-65");

    await expect(
      verifyArcToken(token, publicKey, "osn-api", "graph:read", "cire-api"),
    ).rejects.toThrow("not permitted by allowlist");

    const payload = await verifyArcToken(token, publicKey, "osn-api", "graph:read", "cire-api", {
      algorithms: ["ES256", "ML-DSA-65"],
    });
    expect(payload.iss).toBe("cire-api");
    expect(payload.scope).toBe("graph:read");
  });
});
