import { sha256Base64Url } from "@shared/crypto/tokens";
import { Temporal } from "@shared/temporal";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  beginLogin,
  completeLogin,
  decodeTx,
  encodeTx,
  isAllowedReturnTo,
  readReturnTo,
} from "../src/oidc-rp";
import type { OidcConfig } from "../src/oidc-rp";
import {
  TEST_CLIENT_ID,
  TEST_CLIENT_SECRET,
  TEST_ISSUER,
  TEST_PAIRWISE_SUB,
  TEST_PROFILE_ID,
  TEST_REDIRECT_URI,
  TEST_RETURN_ORIGIN,
  TEST_RETURN_TO,
  TEST_TX_HMAC_INFO,
  makeOidcTestIssuer,
  stubTokenEndpoint,
  tokenResponse,
} from "../src/testing/oidc-issuer";
import type { OidcTestIssuer } from "../src/testing/oidc-issuer";

let issuer: OidcTestIssuer;
beforeAll(async () => {
  issuer = await makeOidcTestIssuer();
});

const forgeTx = (shape: Record<string, unknown>, secret: string): Promise<string> =>
  encodeTx(shape as unknown as Parameters<typeof encodeTx>[0], secret, TEST_TX_HMAC_INFO);

async function startLogin(config: OidcConfig, returnTo = TEST_RETURN_TO) {
  const started = await beginLogin(config, returnTo);
  if (!started) throw new Error("beginLogin refused an allowed return_to");
  const tx = await decodeTx(started.tx, config.clientSecret, config.txHmacInfo);
  if (!tx) throw new Error("decodeTx rejected a freshly minted transaction");
  return { started, tx, cookie: started.tx };
}

describe("isAllowedReturnTo", () => {
  const allowed = [TEST_RETURN_ORIGIN, "https://host.example.test"];

  it("accepts any path or query on an allowlisted origin", () => {
    expect(isAllowedReturnTo(TEST_RETURN_ORIGIN, allowed)).toBe(true);
    expect(isAllowedReturnTo(`${TEST_RETURN_ORIGIN}/home?tab=guests`, allowed)).toBe(true);
    expect(isAllowedReturnTo("https://host.example.test/deep/path#frag", allowed)).toBe(true);
  });

  it("rejects an origin that is not on the list", () => {
    expect(isAllowedReturnTo("https://evil.test/", allowed)).toBe(false);
    expect(isAllowedReturnTo("https://evil-host.example.test/", allowed)).toBe(false);
    expect(isAllowedReturnTo("http://host.example.test/", allowed)).toBe(false);
    expect(isAllowedReturnTo("https://host.example.test:8443/", allowed)).toBe(false);
  });

  it("rejects non-http(s) schemes and unparseable input", () => {
    expect(isAllowedReturnTo("javascript:alert(1)", allowed)).toBe(false);
    expect(isAllowedReturnTo("data:text/html,x", allowed)).toBe(false);
    expect(isAllowedReturnTo("/home", allowed)).toBe(false);
    expect(isAllowedReturnTo("", allowed)).toBe(false);
  });

  it("rejects everything when the allowlist is empty", () => {
    expect(isAllowedReturnTo(TEST_RETURN_TO, [])).toBe(false);
  });
});

describe("beginLogin", () => {
  it("refuses a return_to outside the allowlist", async () => {
    expect(await beginLogin(issuer.config(), "https://evil.test/steal")).toBeNull();
    expect(await beginLogin(issuer.config(), "")).toBeNull();
  });

  it("builds an authorize URL with the registered client and redirect URI", async () => {
    const { started } = await startLogin(issuer.config());
    const url = new URL(started.authorizeUrl);
    expect(url.origin).toBe(TEST_ISSUER);
    expect(url.pathname).toBe("/authorize");
    expect(url.searchParams.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(url.searchParams.get("redirect_uri")).toBe(TEST_REDIRECT_URI);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid profile email");
  });

  it("sends the S256 challenge for the verifier it remembers (PKCE)", async () => {
    const { started, tx } = await startLogin(issuer.config());
    const url = new URL(started.authorizeUrl);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(await sha256Base64Url(tx.cv));
    expect(url.searchParams.get("code_challenge")).not.toBe(tx.cv);
  });

  it("echoes its state and nonce into the URL and remembers both", async () => {
    const { started, tx } = await startLogin(issuer.config());
    const url = new URL(started.authorizeUrl);
    expect(url.searchParams.get("state")).toBe(tx.s);
    expect(url.searchParams.get("nonce")).toBe(tx.n);
    expect(tx.s).not.toBe(tx.n);
  });

  it("sends no prompt unless the caller asks for one", async () => {
    const { started } = await startLogin(issuer.config());
    expect(new URL(started.authorizeUrl).searchParams.get("prompt")).toBeNull();
  });

  it("asks the issuer to lead with sign-up when told to", async () => {
    const started = await beginLogin(issuer.config(), TEST_RETURN_TO, { prompt: "create" });
    if (!started) throw new Error("beginLogin refused an allowed return_to");
    expect(new URL(started.authorizeUrl).searchParams.get("prompt")).toBe("create");
  });

  it("asks the issuer to show its account screen when told to", async () => {
    const started = await beginLogin(issuer.config(), TEST_RETURN_TO, {
      prompt: "select_account",
    });
    if (!started) throw new Error("beginLogin refused an allowed return_to");
    expect(new URL(started.authorizeUrl).searchParams.get("prompt")).toBe("select_account");
  });

  it("names no max_age unless the caller asks for one", async () => {
    const { started, tx } = await startLogin(issuer.config());
    expect(new URL(started.authorizeUrl).searchParams.has("max_age")).toBe(false);
    expect(tx).not.toHaveProperty("a");
  });

  it.each([43_200, 0])("sends the caller's max_age of %d seconds", async (maxAge) => {
    const started = await beginLogin(issuer.config(), TEST_RETURN_TO, { maxAge });
    if (!started) throw new Error("beginLogin refused an allowed return_to");
    expect(new URL(started.authorizeUrl).searchParams.getAll("max_age")).toEqual([String(maxAge)]);
  });

  it("mints fresh state, nonce and verifier on every call", async () => {
    const a = await startLogin(issuer.config());
    const b = await startLogin(issuer.config());
    expect(a.tx.s).not.toBe(b.tx.s);
    expect(a.tx.n).not.toBe(b.tx.n);
    expect(a.tx.cv).not.toBe(b.tx.cv);
  });

  it("remembers the destination and expires the transaction in ten minutes", async () => {
    const before = Temporal.Now.instant().epochMilliseconds;
    const { started, tx } = await startLogin(issuer.config(), `${TEST_RETURN_ORIGIN}/home/x`);
    expect(tx.v).toBe(1);
    expect(tx.r).toBe(`${TEST_RETURN_ORIGIN}/home/x`);
    expect(started.txMaxAgeSeconds).toBe(600);
    expect(tx.x).toBeGreaterThanOrEqual(before + 600_000);
    expect(tx.x).toBeLessThanOrEqual(Temporal.Now.instant().epochMilliseconds + 600_000);
  });
});

describe("readReturnTo", () => {
  it("returns the remembered destination", async () => {
    const config = issuer.config();
    const { cookie } = await startLogin(config, `${TEST_RETURN_ORIGIN}/vendors`);
    expect(await readReturnTo(config, cookie)).toBe(`${TEST_RETURN_ORIGIN}/vendors`);
  });

  it("returns null for a missing or malformed cookie", async () => {
    const config = issuer.config();
    expect(await readReturnTo(config, null)).toBeNull();
    expect(await readReturnTo(config, "not-base64url-json")).toBeNull();
    expect(
      await readReturnTo(
        config,
        await forgeTx({ v: 9, s: "", n: "", cv: "", r: "", x: 0 }, config.clientSecret),
      ),
    ).toBeNull();
  });

  it("returns null when the remembered origin is no longer allowed", async () => {
    const { cookie } = await startLogin(issuer.config());
    const narrowed = issuer.config({ allowedReturnOrigins: ["https://other.test"] });
    expect(await readReturnTo(narrowed, cookie)).toBeNull();
  });
});

describe("tx cookie integrity (HMAC)", () => {
  const state = {
    v: 1 as const,
    s: "st",
    n: "no",
    cv: "cv",
    r: TEST_RETURN_TO,
    x: Temporal.Now.instant().epochMilliseconds,
  };
  const info = TEST_TX_HMAC_INFO;

  it("round-trips a freshly signed transaction", async () => {
    const secret = TEST_CLIENT_SECRET;
    const decoded = await decodeTx(await encodeTx(state, secret, info), secret, info);
    expect(decoded).toEqual(state);
  });

  it("round-trips the earliest sign-in time, and refuses one that is not a number", async () => {
    const secret = TEST_CLIENT_SECRET;
    const timed = { ...state, a: 1_700_000_000 };
    expect(await decodeTx(await encodeTx(timed, secret, info), secret, info)).toEqual(timed);
    for (const a of ["1700000000", null]) {
      expect(await decodeTx(await forgeTx({ ...state, a }, secret), secret, info)).toBeNull();
    }
  });

  it("carries a MAC — the value is `<payload>.<mac>`", async () => {
    const cookie = await encodeTx(state, TEST_CLIENT_SECRET, info);
    expect(cookie.split(".")).toHaveLength(2);
    expect(cookie).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("rejects a tampered payload (session-fixation guard)", async () => {
    const secret = TEST_CLIENT_SECRET;
    const cookie = await encodeTx(state, secret, info);
    const [payload, mac] = cookie.split(".");
    const forgedPayload = btoa(
      String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ ...state, s: "attacker" }))),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await decodeTx(`${forgedPayload}.${mac}`, secret, info)).toBeNull();
    const flipped = mac!.slice(0, -1) + (mac!.endsWith("A") ? "B" : "A");
    expect(await decodeTx(`${payload}.${flipped}`, secret, info)).toBeNull();
  });

  it.each([
    ["set to 0", 0],
    ["taken out", undefined],
  ])("refuses a transaction whose earliest sign-in time was %s", async (_, a) => {
    const maxAge = 43_200;
    const config = issuer.config();
    const started = await beginLogin(config, TEST_RETURN_TO, { maxAge });
    if (!started) throw new Error("beginLogin refused an allowed return_to");
    const tx = await decodeTx(started.tx, config.clientSecret, config.txHmacInfo);
    if (!tx) throw new Error("decodeTx rejected a freshly minted transaction");
    const idToken = await issuer.signIdToken({ nonce: tx.n, authTime: tx.a! - maxAge });
    const complete = (cookie: string) =>
      completeLogin(
        { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
        { code: "c", state: tx.s, tx: cookie },
      );
    expect(await complete(started.tx)).toEqual({
      ok: false,
      reason: "token_invalid",
      returnTo: TEST_RETURN_TO,
    });
    const payload = btoa(JSON.stringify({ ...tx, a }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await complete(`${payload}.${started.tx.split(".")[1]}`)).toEqual({
      ok: false,
      reason: "state_mismatch",
      returnTo: null,
    });
  });

  it("rejects a cookie signed under a different secret", async () => {
    const cookie = await encodeTx(state, "secret-one", info);
    expect(await decodeTx(cookie, "secret-two", info)).toBeNull();
  });

  it("rejects a cookie minted by another product under the same secret", async () => {
    const cookie = await encodeTx(state, TEST_CLIENT_SECRET, "cire-oidc-tx-hmac-v1");
    expect(await decodeTx(cookie, TEST_CLIENT_SECRET, "pulse-oidc-tx-hmac-v1")).toBeNull();
  });

  it("rejects an unsigned legacy cookie (no MAC segment)", async () => {
    const bare = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(state))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await decodeTx(bare, TEST_CLIENT_SECRET, info)).toBeNull();
  });
});

describe("completeLogin — transaction checks", () => {
  it("fails with state_mismatch when there is no transaction cookie", async () => {
    const result = await completeLogin(issuer.config(), { code: "c", state: "s", tx: null });
    expect(result).toEqual({ ok: false, reason: "state_mismatch", returnTo: null });
  });

  it("fails with state_mismatch when the issuer echoed no state", async () => {
    const config = issuer.config();
    const { cookie } = await startLogin(config);
    const result = await completeLogin(config, { code: "c", state: null, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("state_mismatch");
    expect(result.returnTo).toBe(TEST_RETURN_TO);
  });

  it("fails with state_mismatch when the echoed state is wrong", async () => {
    const config = issuer.config();
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, {
      code: "c",
      state: `${tx.s}x`,
      tx: cookie,
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("state_mismatch");
  });

  it("fails with state_mismatch once the transaction has expired", async () => {
    const config = issuer.config();
    const { tx } = await startLogin(config);
    const stale = await encodeTx(
      { ...tx, x: Temporal.Now.instant().epochMilliseconds - 1_000 },
      config.clientSecret,
      config.txHmacInfo,
    );
    const result = await completeLogin(config, { code: "c", state: tx.s, tx: stale });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("state_mismatch");
  });

  it("fails with bad_request when the issuer sent no code", async () => {
    const config = issuer.config();
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, { code: null, state: tx.s, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("bad_request");
  });

  it("refuses without exchanging when the cookie names a disallowed origin", async () => {
    const { cookie, tx } = await startLogin(issuer.config());
    const stub = stubTokenEndpoint(() => new Response(null, { status: 200 }));
    const narrowed = issuer.config({
      allowedReturnOrigins: ["https://other.test"],
      _fetch: stub.fetch,
    });
    const result = await completeLogin(narrowed, { code: "c", state: tx.s, tx: cookie });
    expect(result).toEqual({ ok: false, reason: "bad_request", returnTo: null });
    expect(stub.calls).toHaveLength(0);
  });
});

describe("completeLogin — token exchange", () => {
  it("posts the code, verifier and client credentials in the body", async () => {
    const started = await startLogin(issuer.config());
    const { cookie, tx } = started;
    const stub = stubTokenEndpoint(async () =>
      tokenResponse(await issuer.signIdToken({ nonce: tx.n })),
    );
    const config = issuer.config({ _fetch: stub.fetch });
    const result = await completeLogin(config, { code: "the-code", state: tx.s, tx: cookie });
    expect(result.ok).toBe(true);

    expect(stub.calls).toHaveLength(1);
    const [call] = stub.calls;
    expect(call!.url).toBe(`${TEST_ISSUER}/oidc/token`);
    expect(call!.params.get("grant_type")).toBe("authorization_code");
    expect(call!.params.get("code")).toBe("the-code");
    expect(call!.params.get("code_verifier")).toBe(tx.cv);
    expect(call!.params.get("redirect_uri")).toBe(TEST_REDIRECT_URI);
    expect(call!.params.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(call!.params.get("client_secret")).toBe(TEST_CLIENT_SECRET);
    expect(call!.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(call!.headers.get("authorization")).toBeNull();
  });

  it("fails with exchange_failed when the token endpoint refuses", async () => {
    const stub = stubTokenEndpoint(() => new Response("nope", { status: 400 }));
    const config = issuer.config({ _fetch: stub.fetch });
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, { code: "c", state: tx.s, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("exchange_failed");
    expect(result.returnTo).toBe(TEST_RETURN_TO);
  });

  it("fails with exchange_failed when the token endpoint is unreachable", async () => {
    const stub = stubTokenEndpoint(() => {
      throw new TypeError("network down");
    });
    const config = issuer.config({ _fetch: stub.fetch });
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, { code: "c", state: tx.s, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("exchange_failed");
  });

  it("fails with exchange_failed on a non-JSON body", async () => {
    const stub = stubTokenEndpoint(() => new Response("<html>", { status: 200 }));
    const config = issuer.config({ _fetch: stub.fetch });
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, { code: "c", state: tx.s, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("exchange_failed");
  });

  it("fails with exchange_failed when the response carries no id_token", async () => {
    const stub = stubTokenEndpoint(
      () =>
        new Response(JSON.stringify({ access_token: "at" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const config = issuer.config({ _fetch: stub.fetch });
    const { cookie, tx } = await startLogin(config);
    const result = await completeLogin(config, { code: "c", state: tx.s, tx: cookie });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("exchange_failed");
  });
});

describe("completeLogin — ID token verification", () => {
  async function completeWith(
    overrides: Parameters<OidcTestIssuer["signIdToken"]>[0] = {},
    configOverrides: Partial<OidcConfig> = {},
  ) {
    const config = issuer.config(configOverrides);
    const { cookie, tx } = await startLogin(config);
    const idToken = await issuer.signIdToken({ nonce: tx.n, ...overrides });
    const exchange = stubTokenEndpoint(() => tokenResponse(idToken));
    return completeLogin(
      { ...config, _fetch: exchange.fetch },
      { code: "c", state: tx.s, tx: cookie },
    );
  }

  it("returns the identity from a good token", async () => {
    const result = await completeWith();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.returnTo).toBe(TEST_RETURN_TO);
    expect(result.identity).toEqual({
      osnProfileId: TEST_PROFILE_ID,
      osnSub: TEST_PAIRWISE_SUB,
      email: "person@example.test",
      handle: "person",
      displayName: "Test Person",
      avatarUrl: "https://cdn.test.invalid/a.png",
    });
  });

  it("tolerates a token with no profile scope claims", async () => {
    const result = await completeWith({
      email: null,
      handle: null,
      displayName: null,
      avatarUrl: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.identity.email).toBeNull();
    expect(result.identity.handle).toBeNull();
    expect(result.identity.displayName).toBeNull();
    expect(result.identity.avatarUrl).toBeNull();
  });

  it("leaves out an address the issuer does not say is proven", async () => {
    const result = await completeWith({ emailVerified: false });
    if (!result.ok) throw new Error("unreachable");
    expect(result.identity).toMatchObject({ osnProfileId: TEST_PROFILE_ID, email: null });
  });

  it("refuses a token with no osn_profile_id (not first-party)", async () => {
    const result = await completeWith({ osnProfileId: null });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses a token minted for another client", async () => {
    const result = await completeWith({ audience: "cid_someone_else" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses a token from another issuer", async () => {
    const result = await completeWith({ issuer: "https://evil.test" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses an expired token", async () => {
    const result = await completeWith({ expiresIn: "-5m" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses a replayed token whose nonce belongs to another transaction", async () => {
    const config = issuer.config();
    const first = await startLogin(config);
    const second = await startLogin(config);
    const idToken = await issuer.signIdToken({ nonce: first.tx.n });
    const exchange = stubTokenEndpoint(() => tokenResponse(idToken));
    const result = await completeLogin(
      { ...config, _fetch: exchange.fetch },
      { code: "c", state: second.tx.s, tx: second.cookie },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses a token with no nonce at all", async () => {
    const config = issuer.config();
    const { cookie, tx } = await startLogin(config);
    const idToken = await issuer.signIdToken();
    const exchange = stubTokenEndpoint(() => tokenResponse(idToken));
    const result = await completeLogin(
      { ...config, _fetch: exchange.fetch },
      { code: "c", state: tx.s, tx: cookie },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });

  it("refuses a token signed by a key that is not the issuer's", async () => {
    const impostor = await makeOidcTestIssuer();
    const config = issuer.config();
    const { cookie, tx } = await startLogin(config);
    const idToken = await impostor.signIdToken({ nonce: tx.n });
    const exchange = stubTokenEndpoint(() => tokenResponse(idToken));
    const result = await completeLogin(
      { ...config, _fetch: exchange.fetch },
      { code: "c", state: tx.s, tx: cookie },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("token_invalid");
  });
});

describe("completeLogin — the age asked for", () => {
  const START = 1_800_000_000;
  const MAX_AGE = 43_200;
  const TOLERANCE = 30;

  afterEach(() => {
    vi.useRealTimers();
  });

  async function completeAt(authTime: number | undefined, maxAge: number | undefined) {
    vi.setSystemTime(START * 1000 + 999);
    const config = issuer.config();
    const started = await beginLogin(
      config,
      TEST_RETURN_TO,
      maxAge === undefined ? {} : { maxAge },
    );
    if (!started) throw new Error("beginLogin refused an allowed return_to");
    const { searchParams } = new URL(started.authorizeUrl);
    vi.setSystemTime((START + 9 * 60) * 1000);
    const idToken = await issuer.signIdToken({ nonce: searchParams.get("nonce")!, authTime });
    const exchange = stubTokenEndpoint(() => tokenResponse(idToken));
    return completeLogin(
      { ...config, _fetch: exchange.fetch },
      { code: "c", state: searchParams.get("state"), tx: started.tx },
    );
  }

  const REFUSED = { ok: false, reason: "token_invalid", returnTo: TEST_RETURN_TO };

  it.each([
    ["exactly that old at the start", START - MAX_AGE, MAX_AGE],
    ["older by the clock tolerance", START - MAX_AGE - TOLERANCE, MAX_AGE],
    ["made after the start", START + 60, MAX_AGE],
    ["made after the start, for an age of 0", START + 60, 0],
  ])("takes a sign-in %s", async (_, authTime, maxAge) => {
    expect((await completeAt(authTime, maxAge)).ok).toBe(true);
  });

  it.each([
    ["a second past the clock tolerance", START - MAX_AGE - TOLERANCE - 1, MAX_AGE],
    ["from before the start, for an age of 0", START - TOLERANCE - 1, 0],
    ["whose time the token leaves out", undefined, MAX_AGE],
    ["whose time the token leaves out, for an age of 0", undefined, 0],
  ])("refuses a sign-in %s", async (_, authTime, maxAge) => {
    expect(await completeAt(authTime, maxAge)).toEqual(REFUSED);
  });

  it.each([START - 10 * MAX_AGE, undefined])(
    "checks no time when no age was asked for (auth_time %s)",
    async (authTime) => {
      expect((await completeAt(authTime, undefined)).ok).toBe(true);
    },
  );
});
