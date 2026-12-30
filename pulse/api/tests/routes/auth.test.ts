import { pulseWebSessions } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import type { OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import {
  makeOidcTestIssuer,
  stubTokenEndpoint,
  tokenResponse,
  TEST_PAIRWISE_SUB,
  TEST_PROFILE_ID,
  type OidcTestIssuer,
  type TokenEndpointCall,
} from "@shared/osn-auth-client/testing/oidc-issuer";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(),
}));

import { createAuthRoutes } from "../../src/routes/auth";
import * as bridge from "../../src/services/graphBridge";
import {
  webSessionService,
  WebSessionWriteError,
  type WebIdentity,
} from "../../src/services/webSession";
import { createTestLayer } from "../helpers/db";

const RETURN_ORIGIN = "https://pulse.test.invalid";
const RETURN_TO = `${RETURN_ORIGIN}/home`;
const LOGIN_FALLBACK = `${RETURN_ORIGIN}/login`;
const PROXIED = { trustedProxyCount: 1 } as const;
const IP_HEADER = { "x-forwarded-for": "203.0.113.7" };

const allow: RateLimiterBackend = { check: () => true };
const block: RateLimiterBackend = { check: () => false };

let issuer: OidcTestIssuer;

beforeAll(async () => {
  issuer = await makeOidcTestIssuer({ returnOrigin: RETURN_ORIGIN });
});

interface HarnessOptions {
  oidc?: OidcConfig | null;
  startLimiter?: RateLimiterBackend;
  sessionLimiter?: RateLimiterBackend;
  secureCookies?: boolean;
  respond?: (call: TokenEndpointCall) => Response | Promise<Response>;
}

const harness = (options: HarnessOptions = {}) => {
  const layer: Layer.Layer<Db> = createTestLayer();
  const idToken = { value: "" };
  const stub = stubTokenEndpoint(options.respond ?? (() => tokenResponse(idToken.value)));
  const oidc = options.oidc === undefined ? issuer.config({ _fetch: stub.fetch }) : options.oidc;

  const app = createAuthRoutes(layer, {
    oidc,
    secureCookies: options.secureCookies ?? true,
    loginFallbackUrl: LOGIN_FALLBACK,
    startLimiter: options.startLimiter ?? allow,
    sessionLimiter: options.sessionLimiter ?? allow,
    clientIpConfig: PROXIED,
  });

  return { app, runtime: ManagedRuntime.make(layer), idToken, stub };
};

type App = ReturnType<typeof harness>["app"];

const get = (app: App, path: string, headers: Record<string, string> = {}) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { ...IP_HEADER, ...headers } }));

const post = (app: App, path: string, headers: Record<string, string> = {}) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { ...IP_HEADER, ...headers },
    }),
  );

const cookieFrom = (res: Response, name: string): string | null => {
  const header = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  return header ? (header.split(";")[0] ?? null) : null;
};

const startLogin = async (
  app: App,
  query = `?return_to=${encodeURIComponent(RETURN_TO)}`,
  secureCookies = true,
) => {
  const res = await get(app, `/api/auth/oidc/start${query}`);
  expect(res.status).toBe(302);
  const authorizeUrl = new URL(res.headers.get("location") ?? "");
  const txName = secureCookies ? "__Host-pulse_oidc_tx" : "pulse_oidc_tx";
  const cookie = cookieFrom(res, txName);
  expect(cookie).not.toBeNull();
  return {
    res,
    authorizeUrl,
    cookie: cookie ?? "",
    state: authorizeUrl.searchParams.get("state") ?? "",
    nonce: authorizeUrl.searchParams.get("nonce") ?? "",
  };
};

const identity: WebIdentity = {
  osnProfileId: "usr_alice",
  osnSub: "pairwise-sub-for-pulse",
  email: "alice@example.com",
  handle: "alice",
  displayName: "Alice",
  avatarUrl: null,
};

describe("GET /api/auth/oidc/start", () => {
  it("redirects to the issuer with PKCE and remembers the transaction", async () => {
    const { app } = harness();
    const { authorizeUrl, res } = await startLogin(app);

    expect(authorizeUrl.origin).toBe("https://id.test.invalid");
    expect(authorizeUrl.pathname).toBe("/authorize");
    expect(authorizeUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizeUrl.searchParams.get("client_id")).toBe("cid_test");
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(authorizeUrl.searchParams.get("state")).toBeTruthy();
    expect(authorizeUrl.searchParams.get("nonce")).toBeTruthy();
    expect(authorizeUrl.searchParams.get("redirect_uri")).not.toContain("return_to");
    expect(authorizeUrl.searchParams.has("max_age")).toBe(false);

    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("__Host-pulse_oidc_tx="));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(res.headers.getSetCookie()).toContainEqual(expect.stringContaining("pulse_oidc_tx=;"));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("forwards prompt=create and prompt=select_account and drops every other prompt value", async () => {
    const { app } = harness();
    const created = await startLogin(
      app,
      `?return_to=${encodeURIComponent(RETURN_TO)}&prompt=create`,
    );
    expect(created.authorizeUrl.searchParams.get("prompt")).toBe("create");
    expect(created.authorizeUrl.searchParams.has("max_age")).toBe(false);

    const pick = await startLogin(
      app,
      `?return_to=${encodeURIComponent(RETURN_TO)}&prompt=select_account`,
    );
    expect(pick.authorizeUrl.searchParams.get("prompt")).toBe("select_account");
    expect(pick.authorizeUrl.searchParams.has("max_age")).toBe(false);

    const silent = await startLogin(app, `?return_to=${encodeURIComponent(RETURN_TO)}&prompt=none`);
    expect(silent.authorizeUrl.searchParams.get("prompt")).toBeNull();
    expect(silent.authorizeUrl.searchParams.has("max_age")).toBe(false);
  });

  it("400s a return_to outside the allowlist rather than starting a login", async () => {
    const { app } = harness();
    const res = await get(app, "/api/auth/oidc/start?return_to=https%3A%2F%2Fevil.test%2Fsteal");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_return_to" });
    expect(cookieFrom(res, "__Host-pulse_oidc_tx")).toBeNull();
  });

  it("bounces to the login page when the tier has no OIDC credentials", async () => {
    const { app } = harness({ oidc: null });
    const res = await get(app, `/api/auth/oidc/start?return_to=${encodeURIComponent(RETURN_TO)}`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(LOGIN_FALLBACK);
    expect(location.searchParams.get("auth_error")).toBe("sign_in_unavailable");
  });

  it("429s over the per-IP ceiling, and with no resolvable IP at all", async () => {
    const { app } = harness({ startLimiter: block });
    const limited = await get(
      app,
      `/api/auth/oidc/start?return_to=${encodeURIComponent(RETURN_TO)}`,
    );
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: "rate_limited" });

    const { app: open } = harness();
    const unresolved = await open.handle(
      new Request(
        `http://localhost/api/auth/oidc/start?return_to=${encodeURIComponent(RETURN_TO)}`,
      ),
    );
    expect(unresolved.status).toBe(429);
  });
});

describe("GET /api/auth/oidc/callback", () => {
  it("exchanges the code and lands the browser back with a session cookie", async () => {
    const { app, idToken, stub } = harness();
    const { state, nonce, cookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce });

    const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, { cookie });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(RETURN_TO);
    expect(stub.calls).toHaveLength(1);

    const session = cookieFrom(res, "__Host-pulse_web_session");
    expect(session).toMatch(/^__Host-pulse_web_session=.+/);
    const sessionHeader = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-pulse_web_session="));
    expect(sessionHeader).toContain("Max-Age=604800");
    expect(sessionHeader).toContain("HttpOnly");
    expect(sessionHeader).toContain("Secure");
    expect(res.headers.getSetCookie()).toContainEqual(
      expect.stringContaining("pulse_web_session=;"),
    );
    expect(res.headers.getSetCookie()).toContainEqual(
      expect.stringContaining("__Host-pulse_oidc_tx=;"),
    );
    expect(res.headers.getSetCookie()).toContainEqual(expect.stringContaining("pulse_oidc_tx=;"));

    const probe = await get(app, "/api/auth/session", { cookie: session ?? "" });
    expect(await probe.json()).toMatchObject({
      signedIn: true,
      osnProfileId: TEST_PROFILE_ID,
      email: "person@example.test",
      handle: "person",
    });
    expect(TEST_PROFILE_ID).not.toBe(TEST_PAIRWISE_SUB);
  });

  it("reports a refusal from the issuer without echoing its error string", async () => {
    const { app } = harness();
    const { cookie } = await startLogin(app);

    const res = await get(
      app,
      "/api/auth/oidc/callback?error=access_denied&error_description=user%20said%20no",
      { cookie },
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(RETURN_TO);
    expect(location.searchParams.get("auth_error")).toBe("sign_in_declined");
    expect(location.search).not.toContain("access_denied");
    expect(cookieFrom(res, "__Host-pulse_web_session")).toBeNull();
  });

  it("refuses a state that does not match the transaction cookie", async () => {
    const { app, stub } = harness();
    const { cookie } = await startLogin(app);

    const res = await get(app, "/api/auth/oidc/callback?code=abc&state=not-the-state", { cookie });
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
    expect(stub.calls).toHaveLength(0);
    expect(cookieFrom(res, "__Host-pulse_web_session")).toBeNull();
  });

  it("falls back to the login page when there is no transaction cookie", async () => {
    const { app } = harness();
    const res = await get(app, "/api/auth/oidc/callback?code=abc&state=whatever");
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(LOGIN_FALLBACK);
    expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
  });

  it("refuses an ID token with no osn_profile_id claim", async () => {
    const { app, idToken } = harness();
    const { state, nonce, cookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce, osnProfileId: null });

    const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, { cookie });
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
    expect(cookieFrom(res, "__Host-pulse_web_session")).toBeNull();
  });

  it("refuses an ID token minted for a different nonce", async () => {
    const { app, idToken } = harness();
    const { state, cookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce: "some-other-login" });

    const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, { cookie });
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("auth_error")).toBe("sign_in_failed");
    expect(cookieFrom(res, "__Host-pulse_web_session")).toBeNull();
  });

  it("bounces to the login page when the tier has no OIDC credentials", async () => {
    const { app } = harness({ oidc: null });
    const res = await get(app, "/api/auth/oidc/callback?code=abc&state=x");
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("auth_error")).toBe("sign_in_unavailable");
  });

  it("refuses an unprefixed pulse_oidc_tx cookie when secureCookies is true", async () => {
    const { app, idToken, stub } = harness({ secureCookies: true });
    const { state, nonce, cookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce });
    const stripped = cookie.replace("__Host-", "");

    const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, {
      cookie: stripped,
    });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );
    expect(stub.calls).toHaveLength(0);
    expect(cookieFrom(res, "__Host-pulse_web_session")).toBeNull();
  });

  it("revokes a pre-existing web session cookie once the new session is created", async () => {
    const { app, runtime, idToken } = harness();
    const prior = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const { state, nonce, cookie: txCookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce });

    const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, {
      cookie: `${txCookie}; __Host-pulse_web_session=${prior.token}`,
    });
    expect(res.status).toBe(302);
    const nextSession = cookieFrom(res, "__Host-pulse_web_session");
    expect(nextSession).toMatch(/^__Host-pulse_web_session=.+/);

    const priorProbe = await get(app, "/api/auth/session", {
      cookie: `__Host-pulse_web_session=${prior.token}`,
    });
    expect(await priorProbe.json()).toEqual({ signedIn: false });

    const nextProbe = await get(app, "/api/auth/session", { cookie: nextSession ?? "" });
    expect(await nextProbe.json()).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });
  });

  it("leaves a pre-existing web session live when callback validation fails", async () => {
    const { app, runtime } = harness();
    const prior = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const { cookie: txCookie } = await startLogin(app);

    const res = await get(app, "/api/auth/oidc/callback?code=abc&state=wrong-state", {
      cookie: `${txCookie}; __Host-pulse_web_session=${prior.token}`,
    });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );

    const priorProbe = await get(app, "/api/auth/session", {
      cookie: `__Host-pulse_web_session=${prior.token}`,
    });
    expect(await priorProbe.json()).toMatchObject({ signedIn: true, osnProfileId: "usr_alice" });
  });

  it("leaves a pre-existing web session live on ?error=access_denied or session.create failure", async () => {
    const { app, runtime, idToken } = harness();
    const prior = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const { state, nonce, cookie: txCookie } = await startLogin(app);

    const denied = await get(app, `/api/auth/oidc/callback?error=access_denied&state=${state}`, {
      cookie: `${txCookie}; __Host-pulse_web_session=${prior.token}`,
    });
    expect(denied.status).toBe(302);
    expect(
      await (
        await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${prior.token}` })
      ).json(),
    ).toMatchObject({ signedIn: true, osnProfileId: "usr_alice" });

    idToken.value = await issuer.signIdToken({ nonce });
    const createSpy = vi
      .spyOn(webSessionService, "create")
      .mockReturnValueOnce(
        Effect.fail(new WebSessionWriteError({ op: "insert", reason: "simulated write fail" })),
      );
    try {
      const failed = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, {
        cookie: `${txCookie}; __Host-pulse_web_session=${prior.token}`,
      });
      expect(failed.status).toBe(302);
      expect(new URL(failed.headers.get("location") ?? "").searchParams.get("auth_error")).toBe(
        "sign_in_failed",
      );
      expect(cookieFrom(failed, "__Host-pulse_web_session")).toBeNull();
      expect(
        await (
          await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${prior.token}` })
        ).json(),
      ).toMatchObject({ signedIn: true, osnProfileId: "usr_alice" });
    } finally {
      createSpy.mockRestore();
    }
  });

  it("completes sign-in even if revoking the pre-existing web session fails", async () => {
    const { app, runtime, idToken } = harness();
    const prior = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const { state, nonce, cookie: txCookie } = await startLogin(app);
    idToken.value = await issuer.signIdToken({ nonce });
    const spy = vi
      .spyOn(webSessionService, "revoke")
      .mockReturnValueOnce(Effect.die(new Error("simulated revoke fault")));

    try {
      const res = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, {
        cookie: `${txCookie}; __Host-pulse_web_session=${prior.token}`,
      });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(RETURN_TO);
      expect(cookieFrom(res, "__Host-pulse_web_session")).toMatch(/^__Host-pulse_web_session=.+/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("GET /api/auth/session", () => {
  it("answers 200 `signedIn: false` for a visitor, not 401", async () => {
    const { app } = harness();
    const res = await get(app, "/api/auth/session");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ signedIn: false });
  });

  it("returns the login-time snapshot for a live session", async () => {
    const { app, runtime } = harness();
    const created = await runtime.runPromise(webSessionService.create(identity, new Date()));

    const res = await get(app, "/api/auth/session", {
      cookie: `__Host-pulse_web_session=${created.token}`,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      signedIn: true,
      osnProfileId: "usr_alice",
      email: "alice@example.com",
      handle: "alice",
      displayName: "Alice",
      avatarUrl: null,
    });
    expect(new Date(String(body["expiresAt"])).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(body)).not.toContain(created.token);
  });

  it("answers OSN's current name for a session whose profile is over five minutes old", async () => {
    vi.mocked(bridge.getProfileDisplays).mockReturnValue(
      Effect.succeed(
        new Map([
          [
            "usr_alice",
            { id: "usr_alice", handle: "alice", displayName: "Alice Renamed", avatarUrl: null },
          ],
        ]),
      ),
    );
    const { app, runtime } = harness();
    const created = await runtime.runPromise(webSessionService.create(identity, new Date()));
    await runtime.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.update(pulseWebSessions).set({ profileCheckedAt: new Date(Date.now() - 6 * 60_000) }),
        );
      }),
    );

    const res = await get(app, "/api/auth/session", {
      cookie: `__Host-pulse_web_session=${created.token}`,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ signedIn: true, displayName: "Alice Renamed" });
  });

  it("answers `signedIn: false` for an unknown or expired cookie", async () => {
    const { app, runtime } = harness();
    const stale = await runtime.runPromise(webSessionService.create(identity, new Date(), -1));

    expect(
      await (
        await get(app, "/api/auth/session", { cookie: "__Host-pulse_web_session=nope" })
      ).json(),
    ).toEqual({ signedIn: false });
    expect(
      await (
        await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${stale.token}` })
      ).json(),
    ).toEqual({ signedIn: false });
    const live = await runtime.runPromise(webSessionService.create(identity, new Date()));
    expect(
      await (
        await get(app, "/api/auth/session", { cookie: `pulse_web_session=${live.token}` })
      ).json(),
    ).toEqual({ signedIn: false });
  });

  it("429s over the per-IP ceiling", async () => {
    const { app } = harness({ sessionLimiter: block });
    const res = await get(app, "/api/auth/session");
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "rate_limited" });
  });
});

describe("POST /api/auth/signout", () => {
  it("clears the cookie and drops the session row", async () => {
    const { app, runtime } = harness();
    const created = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const cookie = `__Host-pulse_web_session=${created.token}`;

    const res = await post(app, "/api/auth/signout", { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const clearedHost = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-pulse_web_session="));
    expect(clearedHost).toContain("__Host-pulse_web_session=;");
    expect(clearedHost).toContain("Max-Age=0");
    expect(clearedHost).toContain("Secure");
    const clearedLegacy = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("pulse_web_session="));
    expect(clearedLegacy).toContain("pulse_web_session=;");
    expect(clearedLegacy).toContain("Max-Age=0");
    expect(clearedLegacy).toContain("Secure");

    expect(await (await get(app, "/api/auth/session", { cookie })).json()).toEqual({
      signedIn: false,
    });
  });

  it("ignores a live legacy unprefixed cookie for revocation over HTTPS while clearing both headers with Secure", async () => {
    const { app, runtime } = harness();
    const created = await runtime.runPromise(webSessionService.create(identity, new Date()));

    const res = await post(app, "/api/auth/signout", {
      cookie: `pulse_web_session=${created.token}`,
    });
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    const clearedHost = setCookies.find((c) => c.startsWith("__Host-pulse_web_session="));
    const clearedLegacy = setCookies.find((c) => c.startsWith("pulse_web_session="));
    expect(clearedHost).toContain("Max-Age=0");
    expect(clearedHost).toContain("Secure");
    expect(clearedLegacy).toContain("Max-Age=0");
    expect(clearedLegacy).toContain("Secure");

    const stillLive = await get(app, "/api/auth/session", {
      cookie: `__Host-pulse_web_session=${created.token}`,
    });
    expect(await stillLive.json()).toMatchObject({ signedIn: true, osnProfileId: "usr_alice" });
  });

  it("answers 200 with no cookie, and for an unknown __Host- or legacy token", async () => {
    const { app } = harness();
    expect((await post(app, "/api/auth/signout")).status).toBe(200);

    const unknownHost = await post(app, "/api/auth/signout", {
      cookie: "__Host-pulse_web_session=never-issued",
    });
    expect(unknownHost.status).toBe(200);
    expect(await unknownHost.json()).toEqual({ ok: true });

    const unknownLegacy = await post(app, "/api/auth/signout", {
      cookie: "pulse_web_session=never-issued",
    });
    expect(unknownLegacy.status).toBe(200);
    expect(await unknownLegacy.json()).toEqual({ ok: true });
  });

  it("?all=1 signs the profile out of every browser", async () => {
    const { app, runtime } = harness();
    const here = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const elsewhere = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const other = await runtime.runPromise(
      webSessionService.create({ ...identity, osnProfileId: "usr_bob" }, new Date()),
    );

    const res = await post(app, "/api/auth/signout?all=1", {
      cookie: `__Host-pulse_web_session=${here.token}`,
    });
    expect(res.status).toBe(200);

    for (const token of [here.token, elsewhere.token]) {
      expect(
        await (
          await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${token}` })
        ).json(),
      ).toEqual({ signedIn: false });
    }
    expect(
      await (
        await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${other.token}` })
      ).json(),
    ).toMatchObject({ signedIn: true, osnProfileId: "usr_bob" });
  });

  it("?all=1 with a cookie that signs nobody in ends no other session and leaves no mark", async () => {
    const { app, runtime } = harness();
    const live = await runtime.runPromise(webSessionService.create(identity, new Date()));
    const expired = await runtime.runPromise(webSessionService.create(identity, new Date(), -1));

    for (const token of [expired.token, "never-issued"]) {
      const res = await post(app, "/api/auth/signout?all=1", {
        cookie: `__Host-pulse_web_session=${token}`,
      });
      expect(res.status).toBe(200);
    }

    expect(
      await (
        await get(app, "/api/auth/session", { cookie: `__Host-pulse_web_session=${live.token}` })
      ).json(),
    ).toMatchObject({ signedIn: true });
    const rows = await runtime.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.promise(() =>
          db.select({ id: pulseWebSessions.id }).from(pulseWebSessions),
        );
      }),
    );
    expect(rows.map((row) => row.id.slice(0, 4))).toEqual(["pws_"]);
  });

  it("429s over the per-IP ceiling", async () => {
    const { app } = harness({ sessionLimiter: block });
    const res = await post(app, "/api/auth/signout");
    expect(res.status).toBe(429);
  });
});

describe("secureCookies: false (plain HTTP local dev)", () => {
  it("uses single unprefixed cookies without Secure across start, callback, session, and signout", async () => {
    const { app, idToken } = harness({ secureCookies: false });
    const startRes = await get(
      app,
      `/api/auth/oidc/start?return_to=${encodeURIComponent(RETURN_TO)}`,
    );
    expect(startRes.status).toBe(302);
    const startCookies = startRes.headers.getSetCookie();
    expect(startCookies).toHaveLength(1);
    expect(startCookies[0]).toMatch(/^pulse_oidc_tx=/);
    expect(startCookies[0]).not.toContain("__Host-");
    expect(startCookies[0]).not.toContain("Secure");

    const authUrl = new URL(startRes.headers.get("location") ?? "");
    const state = authUrl.searchParams.get("state") ?? "";
    const nonce = authUrl.searchParams.get("nonce") ?? "";
    const txCookie = startCookies[0]!.split(";")[0]!;

    idToken.value = await issuer.signIdToken({ nonce });
    const cbRes = await get(app, `/api/auth/oidc/callback?code=abc&state=${state}`, {
      cookie: txCookie,
    });
    expect(cbRes.status).toBe(302);
    const cbCookies = cbRes.headers.getSetCookie();
    expect(cbCookies).toHaveLength(2);
    const sessHeader = cbCookies.find((c) => c.startsWith("pulse_web_session="));
    const clearTx = cbCookies.find((c) => c.startsWith("pulse_oidc_tx="));
    expect(sessHeader).toBeDefined();
    expect(sessHeader).not.toContain("Secure");
    expect(clearTx).toContain("Max-Age=0");
    expect(clearTx).not.toContain("Secure");
    expect(cbCookies.some((c) => c.startsWith("__Host-"))).toBe(false);

    const sessionCookie = sessHeader!.split(";")[0]!;
    const probe = await get(app, "/api/auth/session", { cookie: sessionCookie });
    expect(await probe.json()).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });

    const out = await post(app, "/api/auth/signout", { cookie: sessionCookie });
    expect(out.status).toBe(200);
    const outCookies = out.headers.getSetCookie();
    expect(outCookies).toHaveLength(1);
    expect(outCookies[0]).toMatch(/^pulse_web_session=;/);
    expect(outCookies[0]).toContain("Max-Age=0");
    expect(outCookies[0]).not.toContain("Secure");
  });
});
