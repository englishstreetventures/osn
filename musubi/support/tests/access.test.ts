import {
  createLocalJWKSet,
  exportJWK,
  exportSPKI,
  generateKeyPair,
  SignJWT,
  UnsecuredJWT,
  type JWTPayload,
} from "jose";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { verifyAccess } from "../src/access";
import { inboxConfigOf, type Env, type InboxConfig } from "../src/env";

const TEAM = "team.example.com";
const AUDIENCE = "the-inbox-audience";
const OPERATOR = "kim@example.com";
const KID = "key-1";

const SETTINGS = {
  SUPPORT_ACCESS_TEAM: TEAM,
  SUPPORT_ACCESS_AUD: AUDIENCE,
  SUPPORT_OPERATOR_EMAIL: OPERATOR,
  SUPPORT_INBOX_ORIGIN: "https://inbox.example.com",
} satisfies Env;

const configOf = (changes: Env = {}): InboxConfig => {
  const config = inboxConfigOf({ ...SETTINGS, ...changes });
  if (config === null) throw new Error("these settings should make a config");
  return config;
};

const asking = (token?: string, headers: Record<string, string> = {}): Request =>
  new Request("https://inbox.example.com/", {
    headers: token === undefined ? headers : { ...headers, "Cf-Access-Jwt-Assertion": token },
  });

type Pair = Awaited<ReturnType<typeof generateKeyPair>>;

let trusted: Pair;
let stranger: Pair;
let published: { keys: Record<string, unknown>[] };

beforeAll(async () => {
  trusted = await generateKeyPair("RS256", { extractable: true });
  stranger = await generateKeyPair("RS256", { extractable: true });
  published = { keys: [{ ...(await exportJWK(trusted.publicKey)), kid: KID, use: "sig" }] };
});

afterEach(() => vi.unstubAllGlobals());

const RIGHT = { iss: `https://${TEAM}`, aud: [AUDIENCE], email: OPERATOR };

interface Signing {
  readonly claims?: JWTPayload;
  readonly expires?: string | null;
  readonly alg?: string;
  readonly kid?: string;
  readonly key?: CryptoKey | Uint8Array;
}

const signed = ({
  claims = RIGHT,
  expires = "1h",
  alg = "RS256",
  kid = KID,
  key = trusted.privateKey,
}: Signing = {}): Promise<string> => {
  const token = new SignJWT(claims).setProtectedHeader({ alg, kid }).setIssuedAt("-2h");
  return (expires === null ? token : token.setExpirationTime(expires)).sign(key);
};

const without = (claim: keyof typeof RIGHT): JWTPayload =>
  Object.fromEntries(Object.entries(RIGHT).filter(([name]) => name !== claim));

const verdictOn = (token: string) =>
  verifyAccess(asking(token), configOf(), createLocalJWKSet(published));

const verdictsOn = async (claims: Record<string, JWTPayload>) => {
  const verdicts: Record<string, string> = {};
  for (const [name, claim] of Object.entries(claims)) {
    verdicts[name] = await verdictOn(await signed({ claims: claim }));
  }
  return verdicts;
};

const endpoint = (answer: () => Promise<Response>) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    asked.push(url);
    return answer();
  });
  return asked;
};

describe("verifyAccess", () => {
  test("A1: refuses a request with no token, and one that carries it in the cookie alone", async () => {
    const keys = createLocalJWKSet(published);
    expect(await verifyAccess(asking(), configOf(), keys)).toBe("refused");
    expect(await verifyAccess(asking(""), configOf(), keys)).toBe("refused");
    const cookie = { Cookie: `CF_Authorization=${await signed()}` };
    expect(await verifyAccess(asking(undefined, cookie), configOf(), keys)).toBe("refused");
  });

  test("A2: refuses a token signed by another key, under the right key's id or its own", async () => {
    expect(await verdictOn(await signed({ key: stranger.privateKey }))).toBe("refused");
    expect(await verdictOn(await signed({ key: stranger.privateKey, kid: "key-2" }))).toBe(
      "refused",
    );
  });

  test("A3: refuses the right key with another audience or issuer, or with none", async () => {
    expect(
      await verdictsOn({
        otherAudience: { ...RIGHT, aud: ["another-audience"] },
        otherIssuer: { ...RIGHT, iss: "https://other.example.com" },
        noAudience: without("aud"),
        noIssuer: without("iss"),
      }),
    ).toEqual({
      otherAudience: "refused",
      otherIssuer: "refused",
      noAudience: "refused",
      noIssuer: "refused",
    });
  });

  test("A4: refuses an expired token, and one that never expires", async () => {
    expect(await verdictOn(await signed({ expires: "-1h" }))).toBe("refused");
    expect(await verdictOn(await signed({ expires: null }))).toBe("refused");
  });

  test("A5: refuses every algorithm but RS256: none, HS256 keyed with the public key, and RS512 by the right key", async () => {
    const unsigned = new UnsecuredJWT(RIGHT).setExpirationTime("1h").encode();
    const publicKey = new TextEncoder().encode(await exportSPKI(trusted.publicKey));
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      await crypto.subtle.exportKey("pkcs8", trusted.privateKey),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" },
      false,
      ["sign"],
    );
    expect(await verdictOn(unsigned)).toBe("refused");
    expect(await verdictOn(await signed({ alg: "HS256", key: publicKey }))).toBe("refused");
    expect(await verdictOn(await signed({ alg: "RS512", key: privateKey }))).toBe("refused");
  });

  test("A6: is unavailable while the keys cannot be fetched or read, and refuses when there are none", async () => {
    const token = await signed();
    const failures: Record<string, () => Promise<Response>> = {
      "500": async () => new Response("no", { status: 500 }),
      redirect: async () => new Response(null, { status: 302, headers: { Location: "/login" } }),
      network: () => Promise.reject(new TypeError("fetch failed")),
      timeout: () => Promise.reject(new DOMException("too slow", "TimeoutError")),
      html: async () => new Response("<!doctype html>"),
      "no-key-set": async () => Response.json({ message: "no" }),
      "broken-key": async () => Response.json({ keys: [{ kty: "RSA", kid: KID, e: "AQAB" }] }),
    };
    for (const [name, answer] of Object.entries(failures)) {
      const team = `${name}.example.com`;
      const asked = endpoint(answer);
      const verdict = await verifyAccess(asking(token), configOf({ SUPPORT_ACCESS_TEAM: team }));
      expect({ name, verdict, asked }).toEqual({
        name,
        verdict: "unavailable",
        asked: [`https://${team}/cdn-cgi/access/certs`],
      });
    }

    endpoint(async () => Response.json({ keys: [] }));
    const empty = configOf({ SUPPORT_ACCESS_TEAM: "empty.example.com" });
    expect(await verifyAccess(asking(token), empty)).toBe("refused");
  });

  test("A7: refuses the right token with another email, one that only folds to the owner's, or none", async () => {
    expect(
      await verdictsOn({
        another: { ...RIGHT, email: "sam@example.com" },
        kelvinSign: { ...RIGHT, email: "\u212Aim@example.com" },
        list: { ...RIGHT, email: [OPERATOR] },
        none: without("email"),
      }),
    ).toEqual({ another: "refused", kelvinSign: "refused", list: "refused", none: "refused" });
  });

  test("A8: is unavailable to the right token while a setting is missing or blank, the team is not a bare host, or the inbox's origin is not one", async () => {
    const token = await signed();
    const keys = createLocalJWKSet(published);
    const broken: Env[] = [
      ...Object.keys(SETTINGS).flatMap((name) =>
        [undefined, "", " \t\n"].map((value) => ({ [name]: value })),
      ),
      ...[
        "https://team.example.com",
        "team.example.com/",
        "team.example.com/path",
        "team.example.com?query",
        "team.example.com#hash",
        "team.example.com:8443",
        "owner@team.example.com",
        "team example.com",
        "team.example.com https://other.example.com",
        "team.example.com; script-src *",
        "team.example.com,other.example.com",
        "team.example.com\r\nX-Other: 1",
        "*.example.com",
        "team..example.com",
        ".example.com",
        "-team.example.com",
        "team",
      ].map((SUPPORT_ACCESS_TEAM) => ({ SUPPORT_ACCESS_TEAM })),
      ...[
        "null",
        "*",
        "inbox.example.com",
        "https://inbox.example.com/",
        "https://inbox.example.com/path",
        "https://owner@inbox.example.com",
        "ftp://inbox.example.com",
        "data:text/plain,x",
      ].map((SUPPORT_INBOX_ORIGIN) => ({ SUPPORT_INBOX_ORIGIN })),
    ];
    for (const changes of broken) {
      const config = inboxConfigOf({ ...SETTINGS, ...changes });
      const verdict = await verifyAccess(asking(token), config, keys);
      expect({ changes, config, verdict }).toEqual({
        changes,
        config: null,
        verdict: "unavailable",
      });
    }
  });

  test("A9: allows the right token, with the email in capitals, on keys fetched once from the team's own address", async () => {
    const asked = endpoint(async () => Response.json(published));
    const config = configOf({
      SUPPORT_ACCESS_TEAM: ` ${TEAM.toUpperCase()}\n`,
      SUPPORT_OPERATOR_EMAIL: " Kim@Example.com ",
    });
    const shouted = await signed({ claims: { ...RIGHT, email: OPERATOR.toUpperCase() } });
    expect(await verifyAccess(asking(await signed()), config)).toBe("allowed");
    expect(await verifyAccess(asking(shouted), config)).toBe("allowed");
    expect(asked).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });
});
