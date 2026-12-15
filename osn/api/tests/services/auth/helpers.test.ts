import { Effect, Logger, References } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mailboxKey } from "../../../src/services/auth/helpers";

const EMAIL = "guest@example.com";
const LINK = "https://musubi.example/verify/stepup_0123456789ab#";

async function freshLogDevLink(osnEnv: string | undefined) {
  vi.resetModules();
  if (osnEnv === undefined) delete process.env.OSN_ENV;
  else process.env.OSN_ENV = osnEnv;
  const mod = await import("../../../src/services/auth/helpers");
  return mod.logDevLink;
}

async function capture(effect: Effect.Effect<void>): Promise<string[]> {
  const lines: string[] = [];
  await Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            lines.push(String(message));
          }),
        ]),
      ),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
    ),
  );
  return lines;
}

describe("logDevLink", () => {
  const originalEnv = process.env.OSN_ENV;

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.OSN_ENV;
    else process.env.OSN_ENV = originalEnv;
    vi.resetModules();
  });

  it("logs the purpose and link locally", async () => {
    const logDevLink = await freshLogDevLink("local");
    const lines = await capture(logDevLink("registration", `${LINK}123456`));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("registration");
    expect(lines[0]).toContain(`${LINK}123456`);
  });

  it("never emits the recipient address", async () => {
    const logDevLink = await freshLogDevLink("local");
    const lines = await capture(logDevLink("email-change", `${LINK}654321`));
    expect(lines[0]).not.toContain(EMAIL);
    expect(lines[0]).not.toContain("@");
    expect(lines[0]).not.toMatch(/to=/);
  });

  it.each(["staging", "production"])("emits nothing when OSN_ENV is %s", async (env) => {
    const logDevLink = await freshLogDevLink(env);
    const lines = await capture(logDevLink("step-up", `${LINK}999999`));
    expect(lines).toEqual([]);
  });

  it("treats an unset OSN_ENV as local", async () => {
    const logDevLink = await freshLogDevLink(undefined);
    const lines = await capture(logDevLink("registration", `${LINK}111111`));
    expect(lines).toHaveLength(1);
  });

  it.each(["dev", "staging", "production"])(
    "emits nothing when the stamped tier is %s, whatever process.env says",
    async (tier) => {
      vi.resetModules();
      delete process.env.OSN_ENV;
      const mod = await import("../../../src/services/auth/helpers");
      mod.setRuntimeTier(tier);
      const lines = await capture(mod.logDevLink("step-up", `${LINK}999999`));
      expect(lines).toEqual([]);
    },
  );

  it("emits nothing when the binding is absent", async () => {
    vi.resetModules();
    delete process.env.OSN_ENV;
    const mod = await import("../../../src/services/auth/helpers");
    mod.setRuntimeTier(undefined);
    const lines = await capture(mod.logDevLink("registration", `${LINK}222222`));
    expect(lines).toEqual([]);
  });

  it("still logs when the stamped tier is local", async () => {
    vi.resetModules();
    process.env.OSN_ENV = "production";
    const mod = await import("../../../src/services/auth/helpers");
    mod.setRuntimeTier("local");
    const lines = await capture(mod.logDevLink("registration", `${LINK}333333`));
    expect(lines).toHaveLength(1);
  });
});

describe("logDevLink", () => {
  const originalEnv = process.env.OSN_ENV;
  const URL_WITH_SECRET = "https://musubi.example/verify/signup_abc#secret-value";

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.OSN_ENV;
    else process.env.OSN_ENV = originalEnv;
    vi.resetModules();
  });

  async function freshDevLinkLogger(osnEnv: string) {
    vi.resetModules();
    process.env.OSN_ENV = osnEnv;
    const mod = await import("../../../src/services/auth/helpers");
    return mod.logDevLink;
  }

  it("logs the purpose and the whole link locally", async () => {
    const logDevLink = await freshDevLinkLogger("local");
    const lines = await capture(logDevLink("registration", URL_WITH_SECRET));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("registration");
    expect(lines[0]).toContain(URL_WITH_SECRET);
  });

  it.each(["dev", "staging", "production"])("emits nothing when OSN_ENV is %s", async (env) => {
    const logDevLink = await freshDevLinkLogger(env);
    const lines = await capture(logDevLink("registration", URL_WITH_SECRET));
    expect(lines).toEqual([]);
  });

  it.each(["dev", "staging", "production"])(
    "emits nothing when the stamped tier is %s, whatever process.env says",
    async (tier) => {
      vi.resetModules();
      process.env.OSN_ENV = "local";
      const mod = await import("../../../src/services/auth/helpers");
      mod.setRuntimeTier(tier);
      const lines = await capture(mod.logDevLink("registration", URL_WITH_SECRET));
      expect(lines).toEqual([]);
    },
  );
});

describe("mailboxKey", () => {
  it.each([
    ["drops a +tag on any domain", "a+x@custom.example", "a@custom.example"],
    ["drops a +tag that holds a dot", "name+a.b@example.com", "name@example.com"],
    ["drops dots on gmail.com", "n.a.me@gmail.com", "name@gmail.com"],
    ["drops dots and the +tag on gmail.com", "n.ame+x@gmail.com", "name@gmail.com"],
    ["reads googlemail.com as gmail.com", "n.ame+x@googlemail.com", "name@gmail.com"],
    ["lowercases a Gmail address before folding it", "N.Ame+Tag@GMail.com", "name@gmail.com"],
    ["keeps the dots of an Outlook address", "first.last@outlook.com", "first.last@outlook.com"],
    ["keeps the dots on any other domain", "first.last@example.com", "first.last@example.com"],
    ["lowercases", "Name+Tag@Example.COM", "name@example.com"],
    ["leaves an address with no + alone", "plain@example.com", "plain@example.com"],
    ["keeps a local part that starts with +", "+x@example.com", "+x@example.com"],
  ])("%s", (_, address, folded) => {
    expect(mailboxKey(address)).toBe(folded);
  });

  it("gives every address that reaches one Gmail mailbox one key", () => {
    const keys = new Set(
      ["x@gmail.com", "x+a@gmail.com", "x+b@gmail.com", "X@googlemail.com", "x.+c@GMAIL.com"].map(
        mailboxKey,
      ),
    );
    expect([...keys]).toEqual(["x@gmail.com"]);
    expect(mailboxKey("a.b@gmail.com")).toBe(mailboxKey("ab+z@googlemail.com"));
    expect(mailboxKey("a.b@gmail.com")).toBe(mailboxKey("ab@gmail.com"));
  });

  it("gives every +tag variant of a local part one key on any domain", () => {
    expect(mailboxKey("a+x@custom.example")).toBe(mailboxKey("a+y@custom.example"));
    expect(mailboxKey("a+x@custom.example")).toBe(mailboxKey("a@custom.example"));
    expect(mailboxKey("a+x@outlook.com")).toBe(mailboxKey("a@outlook.com"));
  });

  it("never gives a different local part the same key", () => {
    expect(mailboxKey("a@custom.example")).not.toBe(mailboxKey("b@custom.example"));
    expect(mailboxKey("a.b@outlook.com")).not.toBe(mailboxKey("ab@outlook.com"));
    expect(mailboxKey("a@custom.example")).not.toBe(mailboxKey("a@other.example"));
  });

  it("returns a value with no @, such as a probe key, as given", () => {
    expect(mailboxKey("prb_0123456789ab")).toBe("prb_0123456789ab");
  });
});

describe("signJwt and verifyJwt take the algorithm from the configured key", () => {
  const ISSUER = "https://id.example";
  const claims = { sub: "usr_signing", aud: "osn-access", scope: "openid" };

  const ecdsa = () =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const ed25519 = async (): Promise<CryptoKeyPair> => {
    const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    if (!("privateKey" in keys)) throw new Error("Ed25519 generateKey returned one key");
    return keys;
  };

  it("signs and verifies with an Ed25519 key pair", async () => {
    const { signJwt, verifyJwt } = await import("../../../src/services/auth/helpers");
    const { privateKey, publicKey } = await ed25519();
    const token = await signJwt(claims, privateKey, "kid-ed", 60, ISSUER);
    expect(JSON.parse(atob(token.split(".")[0]!)).alg).toBe("EdDSA");
    await expect(verifyJwt(token, publicKey, ISSUER)).resolves.toMatchObject(claims);
  });

  it("refuses an EdDSA token at a verifier holding an ES256 key", async () => {
    const { signJwt, verifyJwt } = await import("../../../src/services/auth/helpers");
    const signer = await ed25519();
    const verifier = await ecdsa();
    const token = await signJwt(claims, signer.privateKey, "kid-ed", 60, ISSUER);
    await expect(verifyJwt(token, verifier.publicKey, ISSUER)).rejects.toThrow(
      /"alg" \(Algorithm\) Header Parameter value not allowed/,
    );
  });

  it("refuses an ES256 token at a verifier holding an Ed25519 key", async () => {
    const { signJwt, verifyJwt } = await import("../../../src/services/auth/helpers");
    const signer = await ecdsa();
    const verifier = await ed25519();
    const token = await signJwt(claims, signer.privateKey, "kid-ec", 60, ISSUER);
    await expect(verifyJwt(token, verifier.publicKey, ISSUER)).rejects.toThrow(
      /"alg" \(Algorithm\) Header Parameter value not allowed/,
    );
  });

  it("refuses to sign with a key of another algorithm", async () => {
    const { signJwt } = await import("../../../src/services/auth/helpers");
    const { privateKey } = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    await expect(signJwt(claims, privateKey, "kid-rsa", 60, ISSUER)).rejects.toThrow(
      /No JWT algorithm for a RSASSA-PKCS1-v1_5 key/,
    );
  });

  it("refuses its own tokens when the private and public keys differ in algorithm", async () => {
    const { signJwt, verifyJwt } = await import("../../../src/services/auth/helpers");
    const signer = await ed25519();
    const verifier = await ecdsa();
    const token = await signJwt(claims, signer.privateKey, "kid-mixed", 60, ISSUER);
    await expect(verifyJwt(token, verifier.publicKey, ISSUER)).rejects.toThrow(
      /"alg" \(Algorithm\) Header Parameter value not allowed/,
    );
  });
});
