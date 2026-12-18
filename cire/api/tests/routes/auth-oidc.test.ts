import { describe, it, expect, beforeAll, spyOn } from "bun:test";

import { organiserSessions } from "@cire/db";
import { beginLogin } from "@shared/osn-auth-client/oidc-rp";
import type { OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import { createRateLimiter } from "@shared/rate-limit";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import {
  organiserSessionService,
  OrganiserSessionWriteError,
} from "../../src/services/organiser-session";
import { appRequest, jsonBody } from "../test-helpers";
import {
  TEST_ISSUER,
  TEST_PROFILE_ID,
  TEST_RETURN_ORIGIN,
  TEST_RETURN_TO,
  makeOidcTestIssuer,
  stubTokenEndpoint,
  tokenResponse,
} from "../test-helpers/oidc-issuer";
import type { OidcTestIssuer } from "../test-helpers/oidc-issuer";

const GUEST_COOKIE_NAME = "cire_session";
const ORGANISER_COOKIE_NAME = "cire_org_session";
const OIDC_TX_COOKIE_NAME = "cire_oidc_tx";

let issuer: OidcTestIssuer;
beforeAll(async () => {
  issuer = await makeOidcTestIssuer();
});

const freshDb = (): Db => {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
};

const permissiveLimiters = () => ({
  oidcStartLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  oidcSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
});
const mkApp = (db: Db, opts: Parameters<typeof createApp>[1] = {}) =>
  createApp(db, { ...permissiveLimiters(), ...opts });

const setCookie = (res: Response, name: string): string | undefined =>
  res.headers.getAll("set-cookie").find((c: string) => c.startsWith(`${name}=`));

const cookieValue = (header: string): string => header.split(";")[0]!.split("=")[1]!;

async function startedTx(config: OidcConfig, returnTo = TEST_RETURN_TO) {
  const started = await beginLogin(config, returnTo);
  if (!started) throw new Error("beginLogin refused an allowed return_to");
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const nonce = new URL(started.authorizeUrl).searchParams.get("nonce")!;
  return { tx: started.tx, state, nonce };
}

async function signIn(
  db: Db,
  overrides: Parameters<OidcTestIssuer["signIdToken"]>[0] = {},
): Promise<string> {
  const config = issuer.config();
  const { tx, state, nonce } = await startedTx(config);
  const idToken = await issuer.signIdToken({ nonce, ...overrides });
  const app = mkApp(db, {
    oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
  });
  const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
    headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
  });
  expect(res.status).toBe(302);
  const cookie = setCookie(res, ORGANISER_COOKIE_NAME);
  if (!cookie) throw new Error("callback set no session cookie");
  return cookieValue(cookie);
}

describe("GET /api/auth/oidc/start", () => {
  it("sends the browser to the login page when the tier has no OIDC credentials", async () => {
    const app = mkApp(freshDb());
    const res = await appRequest(app, `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}`);
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_unavailable",
    );
  });

  it("rejects a return_to outside the allowlist without redirecting", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/oidc/start?return_to=https://evil.test/steal");
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_return_to" });
    expect(res.headers.get("location")).toBeNull();
  });

  it("rejects a missing return_to", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/oidc/start");
    expect(res.status).toBe(400);
  });

  it("redirects to the issuer and remembers the transaction", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}`);
    expect(res.status).toBe(302);

    const location = new URL(res.headers.get("location")!);
    expect(location.origin).toBe(TEST_ISSUER);
    expect(location.pathname).toBe("/authorize");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");

    const tx = setCookie(res, OIDC_TX_COOKIE_NAME)!;
    expect(tx).toContain("HttpOnly");
    expect(tx).toContain("SameSite=Lax");
    expect(tx).toContain("Path=/");
    expect(tx).toContain("Max-Age=600");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("carries prompt=create through to the issuer", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(
      app,
      `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}&prompt=create`,
    );

    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("prompt")).toBe("create");
  });

  it("forwards prompt=select_account, which always shows musubi's account screen", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(
      app,
      `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}&prompt=select_account`,
    );
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("prompt")).toBe("select_account");
  });

  it("drops any other prompt rather than forwarding it", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    for (const prompt of ["none", "login", "consent", "select_account login"]) {
      const res = await appRequest(
        app,
        `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}&prompt=${prompt}`,
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.searchParams.get("prompt")).toBeNull();
    }
  });

  it("rate-limits the redirect leg (429 once the per-IP bucket is spent)", async () => {
    const app = createApp(freshDb(), {
      oidc: issuer.config(),
      oidcStartLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      oidcSessionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    });
    const first = await appRequest(app, `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}`);
    expect(first.status).toBe(302);
    const second = await appRequest(app, `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}`);
    expect(second.status).toBe(429);
  });

  it("marks the cookie Secure on an https tier only", async () => {
    const insecure = mkApp(freshDb(), { oidc: issuer.config() });
    const insecureRes = await appRequest(
      insecure,
      `/api/auth/oidc/start?return_to=${TEST_RETURN_TO}`,
    );
    expect(setCookie(insecureRes, OIDC_TX_COOKIE_NAME)).not.toContain("Secure");

    const webOrigin = "https://host.example.test";
    const secure = mkApp(freshDb(), {
      webOrigin,
      oidc: issuer.config({ allowedReturnOrigins: [webOrigin] }),
    });
    const secureRes = await appRequest(secure, `/api/auth/oidc/start?return_to=${webOrigin}/`, {
      headers: { origin: webOrigin },
    });
    expect(setCookie(secureRes, `__Host-${OIDC_TX_COOKIE_NAME}`)).toContain("Secure");
    expect(setCookie(secureRes, OIDC_TX_COOKIE_NAME)).toContain("Max-Age=0");
  });
});

describe("GET /api/auth/oidc/callback", () => {
  it("sends the browser to the login page when the tier has no OIDC credentials", async () => {
    const app = mkApp(freshDb());
    const res = await appRequest(app, "/api/auth/oidc/callback?code=c&state=s");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_unavailable",
    );
  });

  it("sends the browser home with a marker when the issuer refused", async () => {
    const config = issuer.config();
    const { tx } = await startedTx(config);
    const app = mkApp(freshDb(), { oidc: config });
    const res = await appRequest(app, "/api/auth/oidc/callback?error=access_denied", {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
    });

    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(TEST_RETURN_TO);
    expect(location.searchParams.get("auth_error")).toBe("sign_in_declined");
    expect(res.headers.get("location")).not.toContain("access_denied");
    expect(setCookie(res, OIDC_TX_COOKIE_NAME)).toContain("Max-Age=0");
  });

  it("sends the browser to the login page when the issuer refused with no transaction to land", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/oidc/callback?error=access_denied");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_declined",
    );
    expect(setCookie(res, OIDC_TX_COOKIE_NAME)).toContain("Max-Age=0");
  });

  describe("a failure on a portal's sign-in lands on that portal's sign-in page", () => {
    const HOST = "https://host.cire.test";
    const VENDOR = "https://vendor.cire.test";
    const portalApp = (config: OidcConfig | null) =>
      mkApp(freshDb(), {
        oidc: config,
        organiserOrigin: HOST,
        vendorPortalOrigin: VENDOR,
        allowedOrigins: [TEST_RETURN_ORIGIN, HOST, VENDOR],
      });
    const portalConfig = () =>
      issuer.config({ allowedReturnOrigins: [TEST_RETURN_ORIGIN, HOST, VENDOR] });

    it.each([
      ["host", HOST, "/#/w/w_1/guests"],
      ["vendor", VENDOR, "/#/orgs/org_1/threads/th_2"],
    ])(
      "a declined %s sign-in returns to its /login with the page and the marker",
      async (_, origin, path) => {
        const config = portalConfig();
        const { tx } = await startedTx(config, `${origin}${path}`);
        const res = await appRequest(
          portalApp(config),
          "/api/auth/oidc/callback?error=access_denied",
          {
            headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
          },
        );
        expect(res.status).toBe(302);
        const location = new URL(res.headers.get("location")!);
        expect(location.origin + location.pathname).toBe(`${origin}/login/`);
        expect(location.searchParams.get("returnTo")).toBe(path);
        expect(location.searchParams.get("auth_error")).toBe("sign_in_declined");
        expect(res.headers.get("location")).not.toContain("access_denied");
      },
    );

    it("a failed exchange on the vendor portal lands on the vendor's /login", async () => {
      const config = portalConfig();
      const { tx } = await startedTx(config, `${VENDOR}/`);
      const res = await appRequest(
        portalApp(config),
        "/api/auth/oidc/callback?code=c&state=forged",
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
        },
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${VENDOR}/login/`);
      expect(location.searchParams.has("returnTo")).toBe(false);
      expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
    });

    it.each([
      ["a path that only starts with /login", "/loginx"],
      ["a path that only ends with /login", "/x/login"],
    ])("carries %s on a portal as the page", async (_, path) => {
      const config = portalConfig();
      const { tx } = await startedTx(config, `${HOST}${path}`);
      const res = await appRequest(
        portalApp(config),
        "/api/auth/oidc/callback?error=access_denied",
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
        },
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${HOST}/login/`);
      expect(location.searchParams.get("returnTo")).toBe(path);
    });

    it("reads a long run of slashes in the page at once", async () => {
      const path = `/x${"/".repeat(30_000)}y`;
      const config = portalConfig();
      const { tx } = await startedTx(config, `${HOST}${path}`);
      const app = portalApp(config);
      const started = performance.now();
      const res = await appRequest(app, "/api/auth/oidc/callback?error=access_denied", {
        headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
      });
      expect(performance.now() - started).toBeLessThan(500);
      expect(new URL(res.headers.get("location")!).searchParams.get("returnTo")).toBe(path);
    });

    it.each([
      ["a protocol-relative path", "//evil.example/x"],
      ["a backslash path", "/\\evil.example/x"],
      ["the sign-in page itself", "/login?returnTo=%2Fx"],
      ["the sign-in page with a trailing slash", "/login/"],
      ["the sign-in page with two trailing slashes", "/login//"],
    ])("carries no page for %s on a portal", async (_, path) => {
      const config = portalConfig();
      const { tx } = await startedTx(config, `${HOST}${path}`);
      const res = await appRequest(
        portalApp(config),
        "/api/auth/oidc/callback?error=access_denied",
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
        },
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${HOST}/login/`);
      expect(location.searchParams.has("returnTo")).toBe(false);
      expect(location.searchParams.get("auth_error")).toBe("sign_in_declined");
    });

    it("a declined claim sign-in returns to the vendor's /login, resuming on the claim", async () => {
      const config = portalConfig();
      const { tx } = await startedTx(config, `${VENDOR}/claim/`);
      const res = await appRequest(
        portalApp(config),
        "/api/auth/oidc/callback?error=access_denied",
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
        },
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${VENDOR}/login/`);
      expect(location.searchParams.get("returnTo")).toBe("/claim/");
    });

    it("a sign-in whose session cannot be stored lands on the portal's /login as failed", async () => {
      const config = portalConfig();
      const { tx, state, nonce } = await startedTx(config, `${HOST}/#/w/w_1`);
      const idToken = await issuer.signIdToken({ nonce });
      const db = createDb(":memory:");
      seedDb(db);
      db.$client.exec("DROP TABLE organiser_sessions");
      const app = mkApp(db, {
        oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
        organiserOrigin: HOST,
        vendorPortalOrigin: VENDOR,
        allowedOrigins: [TEST_RETURN_ORIGIN, HOST, VENDOR],
      });
      const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
        headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
      });
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(`${HOST}/login/`);
      expect(location.searchParams.get("returnTo")).toBe("/#/w/w_1");
      expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
      expect(setCookie(res, ORGANISER_COOKIE_NAME)).toBeUndefined();
    });

    it("clears the transaction cookie as Secure on an https tier", async () => {
      const config = portalConfig();
      const { tx } = await startedTx(config, `${VENDOR}/`);
      const app = mkApp(freshDb(), {
        oidc: config,
        webOrigin: "https://guest.cire.test",
        organiserOrigin: HOST,
        vendorPortalOrigin: VENDOR,
        allowedOrigins: ["https://guest.cire.test", HOST, VENDOR],
      });
      const res = await appRequest(app, "/api/auth/oidc/callback?error=access_denied", {
        headers: { cookie: `__Host-${OIDC_TX_COOKIE_NAME}=${tx}` },
      });
      expect(new URL(res.headers.get("location")!).origin).toBe(VENDOR);
      const clearedHost = setCookie(res, `__Host-${OIDC_TX_COOKIE_NAME}`)!;
      expect(clearedHost).toContain("Max-Age=0");
      expect(clearedHost).toContain("Secure");
      const clearedLegacy = setCookie(res, OIDC_TX_COOKIE_NAME)!;
      expect(clearedLegacy).toContain("Max-Age=0");
      expect(clearedLegacy).toContain("Secure");
    });

    it("a guest-site sign-in keeps landing back on the guest page", async () => {
      const config = portalConfig();
      const { tx } = await startedTx(config);
      const res = await appRequest(
        portalApp(config),
        "/api/auth/oidc/callback?error=access_denied",
        {
          headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
        },
      );
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe(TEST_RETURN_TO);
      expect(location.searchParams.get("auth_error")).toBe("sign_in_declined");
    });

    it.each([
      ["the vendor portal", `${VENDOR}/#/orgs/org_1`, `${VENDOR}/login/`],
      ["the host portal", `${HOST}/`, `${HOST}/login/`],
      ["another host", "https://evil.example/login", `${HOST}/login/`],
      ["a protocol-relative path", "//evil.example/", `${HOST}/login/`],
      ["nothing", "", `${HOST}/login/`],
    ])(
      "an unavailable sign-in from %s picks only which portal's /login",
      async (_, returnTo, landing) => {
        const res = await appRequest(
          portalApp(null),
          `/api/auth/oidc/start?return_to=${encodeURIComponent(returnTo)}`,
        );
        expect(res.status).toBe(302);
        const location = new URL(res.headers.get("location")!);
        expect(location.origin + location.pathname).toBe(landing);
        expect([...location.searchParams.keys()]).toEqual(["auth_error"]);
        expect(location.searchParams.get("auth_error")).toBe("sign_in_unavailable");
      },
    );

    it.each(["/", "//"])(
      "an unavailable sign-in lands on /login/ when the organiser origin ends in %s",
      async (tail) => {
        const app = mkApp(freshDb(), {
          oidc: null,
          organiserOrigin: `${HOST}${tail}`,
          vendorPortalOrigin: VENDOR,
          allowedOrigins: [TEST_RETURN_ORIGIN, HOST, VENDOR],
        });
        const res = await appRequest(app, "/api/auth/oidc/start?return_to=");
        expect(res.status).toBe(302);
        const location = new URL(res.headers.get("location")!);
        expect(location.origin + location.pathname).toBe(`${HOST}/login/`);
      },
    );
  });

  it("refuses a mismatched state and sets no session", async () => {
    const config = issuer.config();
    const { tx } = await startedTx(config);
    const app = mkApp(freshDb(), { oidc: config });
    const res = await appRequest(app, "/api/auth/oidc/callback?code=c&state=forged", {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
    });

    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );
    expect(setCookie(res, ORGANISER_COOKIE_NAME)).toBeUndefined();
  });

  it("refuses a token with no osn_profile_id and sets no session", async () => {
    const config = issuer.config();
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce, osnProfileId: null });
    const app = mkApp(freshDb(), {
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });
    const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
    });

    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );
    expect(setCookie(res, ORGANISER_COOKIE_NAME)).toBeUndefined();
  });

  it("sets the session cookie and lands on the remembered destination", async () => {
    const config = issuer.config();
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce });
    const app = mkApp(freshDb(), {
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });
    const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(TEST_RETURN_TO);
    expect(res.headers.get("location")).not.toContain("auth_error");

    const session = setCookie(res, ORGANISER_COOKIE_NAME)!;
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Lax");
    expect(session).toContain(`Max-Age=${7 * 24 * 60 * 60}`);
    expect(setCookie(res, OIDC_TX_COOKIE_NAME)).toContain("Max-Age=0");
  });

  it("uses __Host- cookies and clears legacy cookies on an https tier, refusing unprefixed tx", async () => {
    const origin = "https://host.cire.test";
    const config = issuer.config({ allowedReturnOrigins: [origin] });
    const { tx, state, nonce } = await startedTx(config, `${origin}/`);
    const idToken = await issuer.signIdToken({ nonce });
    const db = freshDb();
    const app = mkApp(db, {
      webOrigin: origin,
      allowedOrigins: [origin],
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });

    const rejected = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}` },
    });
    expect(rejected.status).toBe(302);
    expect(new URL(rejected.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );
    expect(setCookie(rejected, `__Host-${ORGANISER_COOKIE_NAME}`)).toBeUndefined();

    const ok = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: { cookie: `__Host-${OIDC_TX_COOKIE_NAME}=${tx}` },
    });
    expect(ok.status).toBe(302);
    const hostCookie = setCookie(ok, `__Host-${ORGANISER_COOKIE_NAME}`)!;
    expect(hostCookie).toContain("Secure");
    expect(hostCookie).toContain("HttpOnly");
    expect(setCookie(ok, ORGANISER_COOKIE_NAME)).toContain("Max-Age=0");
    expect(setCookie(ok, `__Host-${OIDC_TX_COOKIE_NAME}`)).toContain("Max-Age=0");
    expect(setCookie(ok, OIDC_TX_COOKIE_NAME)).toContain("Max-Age=0");

    const tok = cookieValue(hostCookie);
    const probeLegacy = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${tok}` },
    });
    expect(await jsonBody(probeLegacy)).toEqual({ signedIn: false });

    const probeHost = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `__Host-${ORGANISER_COOKIE_NAME}=${tok}` },
    });
    expect(await jsonBody(probeHost)).toMatchObject({
      signedIn: true,
      osnProfileId: TEST_PROFILE_ID,
    });
  });

  it("revokes a pre-existing organiser session cookie once the new session is created", async () => {
    const db = freshDb();
    const prior = await signIn(db, { osnProfileId: "usr_prior", sub: "pw_prior" });
    const config = issuer.config();
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce });
    const app = mkApp(db, {
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });

    const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}; ${ORGANISER_COOKIE_NAME}=${prior}` },
    });
    expect(res.status).toBe(302);
    const nextToken = cookieValue(setCookie(res, ORGANISER_COOKIE_NAME)!);
    expect(nextToken).not.toBe(prior);

    const priorProbe = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${prior}` },
    });
    expect(await jsonBody(priorProbe)).toEqual({ signedIn: false });

    const nextProbe = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${nextToken}` },
    });
    expect(await jsonBody(nextProbe)).toMatchObject({
      signedIn: true,
      osnProfileId: TEST_PROFILE_ID,
    });
  });

  it("keeps a pre-existing organiser session live when callback validation fails", async () => {
    const db = freshDb();
    const prior = await signIn(db);
    const config = issuer.config();
    const { tx } = await startedTx(config);
    const app = mkApp(db, { oidc: config });

    const res = await appRequest(app, "/api/auth/oidc/callback?code=c&state=forged", {
      headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}; ${ORGANISER_COOKIE_NAME}=${prior}` },
    });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );

    const probe = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${prior}` },
    });
    expect(await jsonBody(probe)).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });
  });

  it("keeps a pre-existing organiser session live on ?error=access_denied or session.create failure", async () => {
    const db = freshDb();
    const prior = await signIn(db);
    const config = issuer.config();
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce });
    const app = mkApp(db, {
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });

    const denied = await appRequest(
      app,
      `/api/auth/oidc/callback?error=access_denied&state=${state}`,
      { headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}; ${ORGANISER_COOKIE_NAME}=${prior}` } },
    );
    expect(denied.status).toBe(302);
    expect(
      await jsonBody(
        await appRequest(app, "/api/auth/session", {
          headers: { cookie: `${ORGANISER_COOKIE_NAME}=${prior}` },
        }),
      ),
    ).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });

    const createSpy = spyOn(organiserSessionService, "create").mockReturnValueOnce(
      Effect.fail(new OrganiserSessionWriteError({ op: "insert", reason: "simulated write fail" })),
    );
    try {
      const failed = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
        headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}; ${ORGANISER_COOKIE_NAME}=${prior}` },
      });
      expect(failed.status).toBe(302);
      expect(new URL(failed.headers.get("location")!).searchParams.get("auth_error")).toBe(
        "sign_in_failed",
      );
      expect(setCookie(failed, ORGANISER_COOKIE_NAME)).toBeUndefined();
      expect(
        await jsonBody(
          await appRequest(app, "/api/auth/session", {
            headers: { cookie: `${ORGANISER_COOKIE_NAME}=${prior}` },
          }),
        ),
      ).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });
    } finally {
      createSpy.mockRestore();
    }
  });

  it("revokes a pre-existing __Host-cire_org_session over HTTPS while ignoring legacy unprefixed cookie", async () => {
    const db = freshDb();
    const httpsOrigin = "https://host.cire.test";
    const priorHost = await signIn(db);
    const untouchedLegacy = await signIn(db, { osnProfileId: "usr_legacy", sub: "pw_legacy" });
    const config = {
      ...issuer.config(),
      redirectUri: "https://api.cire.test/api/auth/oidc/callback",
    };
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce });
    const app = mkApp(db, {
      webOrigin: httpsOrigin,
      organiserOrigin: httpsOrigin,
      allowedOrigins: [httpsOrigin],
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });

    const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
      headers: {
        cookie: `__Host-${OIDC_TX_COOKIE_NAME}=${tx}; __Host-${ORGANISER_COOKIE_NAME}=${priorHost}; ${ORGANISER_COOKIE_NAME}=${untouchedLegacy}`,
      },
    });
    expect(res.status).toBe(302);
    const nextHeader = setCookie(res, `__Host-${ORGANISER_COOKIE_NAME}`);
    expect(nextHeader).toBeDefined();
    expect(nextHeader).toContain("Secure");
    const nextToken = nextHeader!.split(";")[0]!.slice(`__Host-${ORGANISER_COOKIE_NAME}=`.length);

    expect(
      await jsonBody(
        await appRequest(app, "/api/auth/session", {
          headers: { cookie: `__Host-${ORGANISER_COOKIE_NAME}=${priorHost}` },
        }),
      ),
    ).toEqual({ signedIn: false });
    expect(
      await jsonBody(
        await appRequest(app, "/api/auth/session", {
          headers: { cookie: `__Host-${ORGANISER_COOKIE_NAME}=${untouchedLegacy}` },
        }),
      ),
    ).toMatchObject({ signedIn: true, osnProfileId: "usr_legacy" });
    expect(
      await jsonBody(
        await appRequest(app, "/api/auth/session", {
          headers: { cookie: `__Host-${ORGANISER_COOKIE_NAME}=${nextToken}` },
        }),
      ),
    ).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });
  });

  it("completes sign-in even when revoking the pre-existing organiser session fails", async () => {
    const db = freshDb();
    const prior = await signIn(db);
    const config = issuer.config();
    const { tx, state, nonce } = await startedTx(config);
    const idToken = await issuer.signIdToken({ nonce });
    const app = mkApp(db, {
      oidc: { ...config, _fetch: stubTokenEndpoint(() => tokenResponse(idToken)).fetch },
    });
    const spy = spyOn(organiserSessionService, "revoke").mockReturnValueOnce(
      Effect.die(new Error("simulated revoke fault")),
    );
    try {
      const res = await appRequest(app, `/api/auth/oidc/callback?code=c&state=${state}`, {
        headers: { cookie: `${OIDC_TX_COOKIE_NAME}=${tx}; ${ORGANISER_COOKIE_NAME}=${prior}` },
      });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(TEST_RETURN_TO);
      expect(setCookie(res, ORGANISER_COOKIE_NAME)).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("GET /api/auth/session", () => {
  it("reports signed out rather than 401 when there is no cookie", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/session");
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ signedIn: false });
  });

  it("reports signed out for a token that was never issued", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=nosuchtoken` },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ signedIn: false });
  });

  it("returns the profile snapshot for a live session", async () => {
    const db = freshDb();
    const token = await signIn(db);
    const app = mkApp(db, { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["signedIn"]).toBe(true);
    expect(body["osnProfileId"]).toBe(TEST_PROFILE_ID);
    expect(body["email"]).toBe("person@example.test");
    expect(body["handle"]).toBe("person");
    expect(body["displayName"]).toBe("Test Person");
    expect(typeof body["expiresAt"]).toBe("string");
    expect(body["osnSub"]).toBeUndefined();
  });

  it("answers OSN's current name once the session's profile is five minutes old", async () => {
    const db = freshDb();
    const token = await signIn(db);
    db.update(organiserSessions)
      .set({ profileCheckedAt: new Date(Date.now() - 6 * 60_000) })
      .run();
    const app = mkApp(db, {
      oidc: issuer.config(),
      resolveOsnProfileDisplays: async (ids) =>
        new Map(
          ids.map((id) => [
            id,
            { handle: "person", displayName: "Person Renamed", avatarUrl: null },
          ]),
        ),
    });
    const res = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${token}` },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({ signedIn: true, displayName: "Person Renamed" });
  });

  it("ignores a guest cookie — the two session systems do not cross", async () => {
    const db = freshDb();
    const token = await signIn(db);
    const app = mkApp(db, { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${GUEST_COOKIE_NAME}=${token}` },
    });
    expect(await jsonBody(res)).toEqual({ signedIn: false });
  });
});

describe("POST /api/auth/signout", () => {
  it("kills the session and clears the cookie", async () => {
    const db = freshDb();
    const token = await signIn(db);
    const app = mkApp(db, { oidc: issuer.config() });

    const out = await appRequest(app, "/api/auth/signout", {
      method: "POST",
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${token}` },
    });
    expect(out.status).toBe(200);
    expect(setCookie(out, ORGANISER_COOKIE_NAME)).toContain("Max-Age=0");

    const after = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${token}` },
    });
    expect(await jsonBody(after)).toEqual({ signedIn: false });
  });

  it("answers 200 with no cookie — signing out is idempotent", async () => {
    const app = mkApp(freshDb(), { oidc: issuer.config() });
    const res = await appRequest(app, "/api/auth/signout", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ ok: true });
    expect(setCookie(res, ORGANISER_COOKIE_NAME)).toContain("Max-Age=0");
  });

  it("leaves the other browser signed in by default", async () => {
    const db = freshDb();
    const browser = await signIn(db);
    const phone = await signIn(db);
    const app = mkApp(db, { oidc: issuer.config() });

    await appRequest(app, "/api/auth/signout", {
      method: "POST",
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${browser}` },
    });

    const stillIn = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${phone}` },
    });
    expect(((await stillIn.json()) as Record<string, unknown>)["signedIn"]).toBe(true);
  });

  it("?all=1 signs every browser out", async () => {
    const db = freshDb();
    const browser = await signIn(db);
    const phone = await signIn(db);
    const app = mkApp(db, { oidc: issuer.config() });

    const out = await appRequest(app, "/api/auth/signout?all=1", {
      method: "POST",
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${browser}` },
    });
    expect(out.status).toBe(200);

    for (const token of [browser, phone]) {
      const res = await appRequest(app, "/api/auth/session", {
        headers: { cookie: `${ORGANISER_COOKIE_NAME}=${token}` },
      });
      expect(await jsonBody(res)).toEqual({ signedIn: false });
    }
  });

  it("?all=1 spares a different organiser's sessions", async () => {
    const db = freshDb();
    const mine = await signIn(db);
    const theirs = await signIn(db, { osnProfileId: "usr_someone_else", sub: "pw_someone_else" });
    const app = mkApp(db, { oidc: issuer.config() });

    await appRequest(app, "/api/auth/signout?all=1", {
      method: "POST",
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${mine}` },
    });

    const res = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `${ORGANISER_COOKIE_NAME}=${theirs}` },
    });
    expect(((await res.json()) as Record<string, unknown>)["osnProfileId"]).toBe(
      "usr_someone_else",
    );
  });

  it("clears both __Host-cire_org_session and legacy cire_org_session with Secure over HTTPS", async () => {
    const db = freshDb();
    const token = await signIn(db);
    const httpsOrigin = "https://host.cire.test";
    const app = mkApp(db, {
      webOrigin: httpsOrigin,
      organiserOrigin: httpsOrigin,
      allowedOrigins: [httpsOrigin],
      oidc: {
        ...issuer.config(),
        redirectUri: "https://api.cire.test/api/auth/oidc/callback",
      },
    });

    const out = await appRequest(app, "/api/auth/signout", {
      method: "POST",
      headers: { origin: httpsOrigin, cookie: `__Host-${ORGANISER_COOKIE_NAME}=${token}` },
    });
    expect(out.status).toBe(200);
    const hostCleared = setCookie(out, `__Host-${ORGANISER_COOKIE_NAME}`);
    const legacyCleared = setCookie(out, ORGANISER_COOKIE_NAME);
    expect(hostCleared).toContain("Max-Age=0");
    expect(hostCleared).toContain("Secure");
    expect(legacyCleared).toContain("Max-Age=0");
    expect(legacyCleared).toContain("Secure");

    const after = await appRequest(app, "/api/auth/session", {
      headers: { cookie: `__Host-${ORGANISER_COOKIE_NAME}=${token}` },
    });
    expect(await jsonBody(after)).toEqual({ signedIn: false });
  });
});
