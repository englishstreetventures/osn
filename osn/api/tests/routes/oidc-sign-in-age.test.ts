import { beginLogin, completeLogin, type OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/server")>()),
  verifyAuthenticationResponse: vi.fn(async () => ({
    verified: true,
    authenticationInfo: { newCounter: 0 },
  })),
}));

const { hashClientSecret } = await import("../../src/services/auth/oidc");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createTestLayerWithSqlite } = await import("../helpers/db");
const { registerThroughRoutes } = await import("../helpers/registration");
const { createAuthRoutes } = await import("../helpers/routes");

const CLIENT_ID = "cid_portal";
const CLIENT_SECRET = "portal-client-secret";
const REDIRECT_URI = "https://api.portal.example/callback";
const RETURN_TO = "https://portal.example/weddings";
const TWELVE_HOURS = 43_200;
const HOUR = 3_600;

let authConfig: Awaited<ReturnType<typeof makeTestAuthConfig>>;
beforeAll(async () => {
  authConfig = await makeTestAuthConfig();
});

const pair = (line: string): string => line.split(";")[0]!;

const sessionIn = (lines: readonly string[]): string => {
  const line = lines.find((l) => l.startsWith("osn_session=") && pair(l) !== "osn_session=");
  if (!line) throw new Error("no session cookie was set");
  return pair(line);
};

function setup() {
  const { layer, sqlite, email } = createTestLayerWithSqlite();
  const app = createAuthRoutes(authConfig, layer);
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at, app)
     VALUES ('oc_portal', ?, 'Portal', NULL, ?, ?, 'portal.example', 'openid profile email', 1, ?, NULL, NULL)`,
    [
      CLIENT_ID,
      JSON.stringify([REDIRECT_URI]),
      hashClientSecret(CLIENT_SECRET),
      toEpochSeconds(now()),
    ],
  );

  const portal: OidcConfig = {
    issuer: authConfig.issuerUrl,
    jwksUrl: `${authConfig.issuerUrl}/.well-known/jwks.json`,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    allowedReturnOrigins: [new URL(RETURN_TO).origin],
    txHmacInfo: "portal-oidc-tx-hmac-v1",
    _testKey: authConfig.jwtPublicKey,
    _fetch: (input, init) => app.handle(new Request(String(input), init)),
  };

  const post = (path: string, body: unknown, cookie: string) =>
    app.handle(
      new Request(`${authConfig.issuerUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(body),
      }),
    );

  const person = async (handle: string) => {
    const identifier = `${handle}@example.com`;
    const { cookies } = await registerThroughRoutes(
      app,
      () => email.recorded(),
      identifier,
      handle,
    );
    const { credentialId } = sqlite
      .query(
        `SELECT p.credential_id AS credentialId FROM passkeys p
           JOIN users u ON u.account_id = p.account_id WHERE u.handle = ?`,
      )
      .get(handle) as { credentialId: string };
    return { identifier, credentialId, cookie: sessionIn(cookies) };
  };

  const signInAgain = async (who: { identifier: string; credentialId: string; cookie: string }) => {
    const { identifier, credentialId } = who;
    expect((await post("/login/passkey/begin", { identifier }, "")).status).toBe(200);
    const assertion = {
      id: credentialId,
      rawId: credentialId,
      response: {},
      type: "public-key",
      clientExtensionResults: {},
    };
    const done = await post("/login/passkey/complete", { identifier, assertion }, who.cookie);
    expect(done.status).toBe(200);
    return sessionIn(done.headers.getSetCookie());
  };

  const ageSessions = (seconds: number) =>
    sqlite.run("UPDATE sessions SET authenticated_at = authenticated_at - ?", [seconds]);

  const leave = async (options: Parameters<typeof beginLogin>[2] = { maxAge: TWELVE_HOURS }) => {
    const started = await beginLogin(portal, RETURN_TO, options);
    if (!started) throw new Error("beginLogin refused the portal's own address");
    return started;
  };

  const open = async (address: string, cookie: string) => {
    const res = await app.handle(new Request(address, { headers: { cookie } }));
    expect(res.status).toBe(302);
    const binding = res.headers.getSetCookie().map(pair).join("; ");
    const { searchParams } = new URL(res.headers.get("location")!);
    return { binding, searchParams };
  };

  const approve = async (requestId: string, binding: string, session: string) => {
    const cookie = `${session}; ${binding}`;
    const context = await app.handle(
      new Request(`${authConfig.issuerUrl}/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await context.json()) as { profiles: { id: string }[] };
    return post(
      "/authorize/decision",
      { requestId, profileId: profiles[0]!.id, approved: true, consentShown: false },
      cookie,
    );
  };

  const arrive = (searchParams: URLSearchParams, tx: string) =>
    completeLogin(portal, {
      code: searchParams.get("code"),
      state: searchParams.get("state"),
      tx,
    });

  return { person, signInAgain, ageSessions, leave, open, approve, arrive };
}

describe("a relying party that asks for a sign-in made in the last 12 hours", () => {
  it("sends an older session through a new passkey sign-in before it gets a code", async () => {
    const h = setup();
    const ada = await h.person("ada");
    h.ageSessions(13 * HOUR);
    const started = await h.leave();

    const silent = new URL(started.authorizeUrl);
    silent.searchParams.set("prompt", "none");
    const refused = await h.open(silent.toString(), ada.cookie);
    expect(refused.searchParams.get("error")).toBe("login_required");

    const parked = await h.open(started.authorizeUrl, ada.cookie);
    expect(parked.searchParams.get("reason")).toBe("login");
    const requestId = parked.searchParams.get("request")!;

    const early = await h.approve(requestId, parked.binding, ada.cookie);
    expect(early.status).toBe(400);
    expect(await early.json()).toMatchObject({ error: "login_required" });

    const fresh = await h.signInAgain(ada);
    const approved = await h.approve(requestId, parked.binding, fresh);
    expect(approved.status).toBe(200);
    const { redirectTo } = (await approved.json()) as { redirectTo: string };
    const done = await h.arrive(new URL(redirectTo).searchParams, started.tx);
    expect(done).toMatchObject({ ok: true, returnTo: RETURN_TO, identity: { handle: "ada" } });
  });

  it("gives a session 11 hours old its code at once, and the relying party takes it", async () => {
    const h = setup();
    const ada = await h.person("ada");
    h.ageSessions(11 * HOUR);
    const started = await h.leave();
    const back = await h.open(started.authorizeUrl, ada.cookie);
    expect(back.searchParams.has("code")).toBe(true);
    expect(await h.arrive(back.searchParams, started.tx)).toMatchObject({ ok: true });
  });

  it("checks the age of the sign-in behind a code for itself", async () => {
    const h = setup();
    const ada = await h.person("ada");
    h.ageSessions(13 * HOUR);
    const started = await h.leave();
    const address = new URL(started.authorizeUrl);
    address.searchParams.delete("max_age");
    const back = await h.open(address.toString(), ada.cookie);
    expect(back.searchParams.has("code")).toBe(true);
    expect(await h.arrive(back.searchParams, started.tx)).toEqual({
      ok: false,
      reason: "token_invalid",
      returnTo: RETURN_TO,
    });
  });

  it.each([
    ["select_account", 13, "login"],
    ["select_account", 1, "select_account"],
    ["create", 1, "create"],
  ] as const)(
    "answers prompt=%s from a session aged %d h with reason=%s",
    async (prompt, hours, reason) => {
      const h = setup();
      const ada = await h.person("ada");
      h.ageSessions(hours * HOUR);
      const started = await h.leave({ prompt, maxAge: TWELVE_HOURS });
      const parked = await h.open(started.authorizeUrl, ada.cookie);
      expect(parked.searchParams.get("reason")).toBe(reason);
    },
  );

  it("goes by the session of the account that is chosen, not the one that arrived", async () => {
    const h = setup();
    const bob = await h.person("bob");
    h.ageSessions(13 * HOUR);
    const ada = await h.person("ada");
    const started = await h.leave({ prompt: "select_account", maxAge: TWELVE_HOURS });
    const parked = await h.open(started.authorizeUrl, ada.cookie);
    const requestId = parked.searchParams.get("request")!;

    const older = await h.approve(requestId, parked.binding, bob.cookie);
    expect(older.status).toBe(400);
    expect(await older.json()).toMatchObject({ error: "login_required" });

    const fresh = await h.approve(requestId, parked.binding, await h.signInAgain(bob));
    expect(fresh.status).toBe(200);
    const { redirectTo } = (await fresh.json()) as { redirectTo: string };
    expect(await h.arrive(new URL(redirectTo).searchParams, started.tx)).toMatchObject({
      ok: true,
      identity: { handle: "bob" },
    });
  });
});
