/**
 * OIDC provider route tests.
 *
 * The load-bearing rule under test is the two-tier error delivery of RFC 6749
 * §4.1.2.1: until the client and its redirect URI are both known-good, an error
 * must be RENDERED. Redirecting to a URI the request itself supplied would make
 * the identity provider an open redirect, which is the first link in most
 * account-takeover chains — so the "renders, does not redirect" assertions here
 * are security tests, not shape tests.
 *
 * See [[wiki/osn/oidc-provider]].
 */

import { createHash } from "node:crypto";

import type { Db } from "@osn/db/service";
import { makeLogEmailLive, type RecordedEmail } from "@shared/email";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeAll, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps } from "../../src/build-deps";
import type { CeremonyStore } from "../../src/lib/ceremony-store";
import { createDurableCeremonyStore } from "../../src/lib/coordination/durable";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import { osnLoggerLayer } from "../../src/observability";
import { createDefaultAuthRateLimiters } from "../../src/routes/auth/limiters";
import { AUTHORIZE_ERROR_HEADERS, renderAuthorizeErrorPage } from "../../src/routes/auth/oidc";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import { createTestLayerWithSqlite } from "../helpers/db";
// Wrapped factory (trust XFF under app.handle). See helpers/routes.
import { registeredResponse, registerThroughRoutes } from "../helpers/registration";
import { createAuthRoutes, type AuthRateLimiters } from "../helpers/routes";
import { noneAttestation, type CreationOptions } from "../helpers/soft-authenticator";

const REDIRECT_URI = "https://rp.example.com/callback";
const VERIFIER = "test-code-verifier-0123456789abcdefghijklmnopqrstuvwxyz";

const base64Url = (buf: Buffer): string =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const CHALLENGE = base64Url(createHash("sha256").update(VERIFIER).digest());

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

/** Anything that answers a `Request`: the auth routes alone, or the whole app. */
interface HandlesRequests {
  handle: (request: Request) => Promise<Response>;
}

interface Harness {
  app: ReturnType<typeof createAuthRoutes>;
  /** Every mail the log transport captured, for reading a sign-up link back. */
  recorded: () => readonly RecordedEmail[];
  seedClient: (overrides?: Partial<SeedClient>) => void;
  /** Raw DB handle — used to age sessions for auth_time / max_age tests. */
  sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"];
  /**
   * The harness's own layer, for tests that need to drive the auth service
   * directly rather than through a route — minting a restricted recovery
   * session, which no route does.
   */
  layer: ReturnType<typeof createTestLayerWithSqlite>["layer"];
}

interface SeedClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  clientSecretHash: string | null;
  firstParty: boolean;
}

/** Inserts a relying party into `oauth_clients` on the given database. */
function seedClientRow(
  sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"],
  overrides: Partial<SeedClient> = {},
): void {
  const c: SeedClient = {
    clientId: "cid_rp",
    name: "Relying Party",
    redirectUris: [REDIRECT_URI],
    clientSecretHash: null,
    firstParty: false,
    ...overrides,
  };
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, 'openid profile email', ?, ?, NULL)`,
    [
      `oc_${c.clientId}`,
      c.clientId,
      c.name,
      JSON.stringify(c.redirectUris),
      c.clientSecretHash,
      new URL(c.redirectUris[0]).host,
      c.firstParty ? 1 : 0,
      Math.floor(Date.now() / 1000),
    ],
  );
}

function setup(
  configOverrides: Partial<AuthConfig> = {},
  rateLimiters?: AuthRateLimiters,
): Harness {
  const { layer, sqlite } = createTestLayerWithSqlite();
  const rec = makeLogEmailLive();
  const app = createAuthRoutes(
    { ...config, ...configOverrides },
    Layer.merge(layer, rec.layer),
    undefined,
    rateLimiters,
  );

  return {
    app,
    sqlite,
    layer,
    recorded: () => rec.recorded(),
    seedClient: (overrides = {}) => seedClientRow(sqlite, overrides),
  };
}

/**
 * Registers an account and adds its first passkey; returns its session cookie
 * + a bearer access token, both of the ordinary session the passkey earns.
 */
async function register(
  h: Harness,
  email: string,
  handle: string,
): Promise<{ cookie: string; accessToken: string }> {
  const done = await registerThroughRoutes(h.app, h.recorded, email, handle);
  const token = done.cookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("osn_session="));
  expect(token).toContain("osn_session=");
  return { cookie: token!, accessToken: done.accessToken };
}

/** Registers an account and returns its session cookie header value. */
async function signIn(h: Harness, email: string, handle: string): Promise<string> {
  return (await register(h, email, handle)).cookie;
}

/**
 * Ages every session in the harness by `seconds`, so a "signed in a while
 * ago" device can be simulated without waiting.
 */
function ageSessions(h: Harness, seconds: number): void {
  // `authenticated_at` is the real auth_time (survives rotation); `created_at`
  // is kept in lockstep so the aged session is internally consistent.
  h.sqlite.run(
    `UPDATE sessions SET created_at = created_at - ${seconds}, authenticated_at = COALESCE(authenticated_at, created_at) - ${seconds}`,
  );
}

function authorizeUrl(params: Record<string, string>): string {
  const url = new URL("http://localhost/authorize");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/** The parameter set every well-formed request in these tests starts from. */
const goodParams = {
  client_id: "cid_rp",
  redirect_uri: REDIRECT_URI,
  response_type: "code",
  scope: "openid profile",
  state: "st_123",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
};

/**
 * Both places `GET /authorize` renders its own page serve it under a policy
 * that allows its inline style and nothing else, and with no MIME sniffing.
 */
function expectErrorPageHeaders(res: Response): void {
  expect(res.headers.get("content-security-policy")).toBe(
    AUTHORIZE_ERROR_HEADERS["content-security-policy"],
  );
  expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
}

describe("GET /authorize", () => {
  it("renders (never redirects) an unknown client_id", async () => {
    const h = setup();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, client_id: "cid_nope" })),
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    // A top-level navigation renders a branded HTML page, not raw JSON.
    expect(res.headers.get("content-type")).toContain("text/html");
    expectErrorPageHeaders(res);
    const body = await res.text();
    expect(body).toContain("We don't recognise the app that sent you here");
    expect(body).toContain("<!doctype html>");
  });

  it("renders (never redirects) an unregistered redirect_uri", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, redirect_uri: "https://attacker.example/steal" })),
    );

    expect(res.status).toBe(400);
    // The open-redirect guard: nothing may point a browser at an unvalidated URI.
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("This sign-in link is malformed or has expired");
    // Never reflect the attacker-supplied redirect URI into the page.
    expect(body).not.toContain("attacker.example");
  });

  it("sets cache-control: no-store", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl(goodParams)));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("redirects protocol errors back to the client with state preserved", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, response_type: "token" })),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("unsupported_response_type");
    expect(loc.searchParams.get("state")).toBe("st_123");
    // RFC 9207: the issuer identifier rides along on the error redirect too.
    expect(loc.searchParams.get("iss")).toBeTruthy();
  });

  it("rejects a plain code_challenge_method", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, code_challenge_method: "plain" })),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("invalid_request");
  });

  it("answers prompt=none with login_required when no session exists", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl({ ...goodParams, prompt: "none" })));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("login_required");
    expect(loc.searchParams.get("state")).toBe("st_123");
  });

  it("sends a signed-out visitor to the interaction UI with reason=login", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl(goodParams)));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/authorize");
    expect(loc.searchParams.get("request")).toMatch(/^oar_[a-f0-9]{12}$/);
    expect(loc.searchParams.get("reason")).toBe("login");
  });

  it("answers 503, and sends the browser nowhere, when the request cannot be parked", async () => {
    // A redirect to the consent UI carrying an id that was never stored would
    // strand the user on a screen that cannot load; a 503 says retry.
    const fake = createFakeNamespace();
    fake.failWhen((call) => call.store === "oidc_authorize_request");
    const h = setup({
      ceremonyStores: {
        ...createDefaultCeremonyStores(),
        authorizeRequests: createDurableCeremonyStore(fake.ns, "oidc_authorize_request", () => {}),
      },
    });
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl(goodParams)));

    expect(res.status).toBe(503);
    expect(res.headers.get("location")).toBeNull();
    expect(((await res.json()) as { error: string }).error).toBe("temporarily_unavailable");
    expect(fake.calls).toEqual([{ store: "oidc_authorize_request", op: "write" }]);
  });

  it("sends a signed-in visitor with no consent to the interaction UI", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "consent@example.com", "consent_user");

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("consent");
  });

  it("sends a rotated-out cookie to sign-in even when its rotation record cannot be read", async () => {
    // Reuse detection fails closed on a read error, but at the authorization
    // endpoint a cookie that does not resolve is "not signed in", never a 5xx.
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "rotated@example.com", "rotated_user");
    const rotated = await h.app.handle(
      new Request("http://localhost/token", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ grant_type: "refresh_token" }),
      }),
    );
    expect(rotated.status).toBe(200);
    h.sqlite.run("DROP TABLE rotated_sessions");

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/authorize");
    expect(loc.searchParams.get("reason")).toBe("login");
  });

  it("answers a signed-in prompt=none with consent_required when unlinked", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "silent@example.com", "silent_user");

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), { headers: { cookie } }),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("consent_required");
  });

  it("returns a code straight away for a first-party client", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "first@example.com", "first_user");

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("code")).toMatch(/^cod_/);
    expect(loc.searchParams.get("state")).toBe("st_123");
  });

  it("honours prompt=select_account even for a first-party client", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "select@example.com", "select_user");

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "select_account" }), {
        headers: { cookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("select_account");
  });

  /**
   * `prompt=select_account` is how a relying party on a shared browser stops a
   * previous person's account being re-granted silently, so it must park even
   * when a consent covering the scopes is on record — the case where every
   * other branch would hand back a code with no screen.
   */
  it("parks prompt=select_account when a third-party consent is on record", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "selectc@example.com", "selectc_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    // The consent is live: a plain request is answered silently.
    const silent = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie: sessionCookie } }),
    );
    expect(new URL(silent.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "select_account" }), {
        headers: { cookie: sessionCookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("select_account");
    expect(loc.searchParams.get("code")).toBeNull();
  });

  it("parks prompt=select_account for a first-party client with consent on record", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "selectfp@example.com", "selectfp_user");
    // The first-party short-cut records consent as it hands back the code.
    const first = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie } }),
    );
    expect(new URL(first.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);
    expect(
      h.sqlite.query("SELECT COUNT(*) AS n FROM oauth_consents WHERE client_id = 'cid_rp'").get(),
    ).toEqual({ n: 1 });

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "select_account" }), {
        headers: { cookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("select_account");
    expect(loc.searchParams.get("code")).toBeNull();
  });

  it("leads with registration for prompt=create even when a session exists", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "create@example.com", "create_user");

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "create" }), { headers: { cookie } }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("create");
  });

  it("rejects prompt=create combined with prompt=none", async () => {
    const h = setup();
    h.seedClient();

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none create" })),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("invalid_request");
  });

  it("serves the rendered rate_limited error page when the oidcAuthorize limiter denies", async () => {
    const { layer } = createTestLayerWithSqlite();
    const rec = makeLogEmailLive();
    const limiters: AuthRateLimiters = {
      ...createDefaultAuthRateLimiters(),
      oidcAuthorize: { check: async () => false },
    };
    const app = createAuthRoutes(config, Layer.merge(layer, rec.layer), undefined, limiters);

    const res = await app.handle(new Request(authorizeUrl(goodParams)));

    expect(res.status).toBe(429);
    expect(res.headers.get("content-type")).toContain("text/html");
    expectErrorPageHeaders(res);
    const body = await res.text();
    expect(body).toContain("Too many sign-in attempts");
  });
});

describe("renderAuthorizeErrorPage", () => {
  // The page names the trouble in words; the wire code means nothing to the
  // person reading and is printed nowhere in it.
  it("renders each known code's own copy, and never the code", () => {
    const invalidClient = renderAuthorizeErrorPage("invalid_client", "Musubi");
    expect(invalidClient).toContain("We don't recognise the app that sent you here");
    // The three codes are distinguishable, not three copies of one assertion.
    expect(invalidClient).not.toContain("This sign-in link is malformed or has expired");

    const invalidRequest = renderAuthorizeErrorPage("invalid_request", "Musubi");
    expect(invalidRequest).toContain("This sign-in link is malformed or has expired");

    const rateLimited = renderAuthorizeErrorPage("rate_limited", "Musubi");
    expect(rateLimited).toContain("Too many sign-in attempts");

    for (const [code, html] of [
      ["invalid_client", invalidClient],
      ["invalid_request", invalidRequest],
      ["rate_limited", rateLimited],
    ] as const) {
      expect(html).not.toContain(code);
      expect(html).not.toContain("<code");
    }
  });

  it("falls back to the invalid_request copy for an unrecognised code", () => {
    const html = renderAuthorizeErrorPage("server_error", "Musubi");
    expect(html).toContain("This sign-in link is malformed or has expired");
    expect(html).not.toContain("server_error");
  });

  it("does not leak the built-in Object.prototype.constructor", () => {
    const html = renderAuthorizeErrorPage("constructor", "Musubi");
    expect(html).toContain("This sign-in link is malformed or has expired");
    expect(html).not.toContain("native code");
  });

  it("does not resolve a planted Object.prototype member as copy", () => {
    // Guard pin matching the house form in
    // musubi/social/tests/components/AuthorizePage.test.tsx. Non-enumerable, so
    // no unrelated `for...in` loop across the test run can see it, and
    // removed again in `finally`.
    const proto = Object.prototype as Record<string, unknown>;
    expect(Object.hasOwn(proto, "plantedCopy")).toBe(false);
    Object.defineProperty(proto, "plantedCopy", {
      value: "Leaked copy",
      configurable: true,
      enumerable: false,
      writable: true,
    });
    try {
      const html = renderAuthorizeErrorPage("plantedCopy", "Musubi");
      expect(html).not.toContain("Leaked copy");
      expect(html).toContain("This sign-in link is malformed or has expired");
    } finally {
      delete proto.plantedCopy;
    }
  });
});

describe("GET /authorize/context", () => {
  it("404s an unknown request id", async () => {
    const h = setup();
    const res = await h.app.handle(
      new Request("http://localhost/authorize/context?request=oar_aaaaaaaaaaaa"),
    );

    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_request");
  });

  it("describes the client, the scopes and the signed-in profiles", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "ctx@example.com", "ctx_user");

    const { requestId, binding } = await startAuthorize(h, sessionCookie);

    const res = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie: `${sessionCookie}; ${binding}` },
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      client: { clientId: string; name: string; firstParty: boolean; redirectDomain: string };
      scopes: string[];
      signedIn: boolean;
      profiles: { id: string }[];
      linkedProfileId: string | null;
    };
    expect(body.client.clientId).toBe("cid_rp");
    expect(body.client.firstParty).toBe(false);
    // Verifiable identity signal: the host the code is delivered to.
    expect(body.client.redirectDomain).toBe("rp.example.com");
    expect(body.scopes).toEqual(["openid", "profile"]);
    expect(body.signedIn).toBe(true);
    expect(body.profiles).toHaveLength(1);
    expect(body.linkedProfileId).toBeNull();
  });

  it("reports signedIn: false without a session cookie", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const res = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie: binding },
      }),
    );

    const body = (await res.json()) as { signedIn: boolean; profiles: unknown[] };
    expect(body.signedIn).toBe(false);
    expect(body.profiles).toEqual([]);
  });

  /** Reads the context for a parked request with the given Cookie header. */
  async function readContext(
    h: Harness,
    requestId: string,
    cookie: string,
  ): Promise<{
    status: number;
    body: { signedIn: boolean; profiles: { id: string }[]; linkedProfileId: string | null };
  }> {
    const res = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    return {
      status: res.status,
      body: (await res.json()) as {
        signedIn: boolean;
        profiles: { id: string }[];
        linkedProfileId: string | null;
      },
    };
  }

  it("names the profile a stored consent links, and only for that client", async () => {
    const h = setup();
    h.seedClient();
    h.seedClient({ clientId: "cid_other", name: "Other Party" });
    const sessionCookie = await signIn(h, "linkedctx@example.com", "linkedctx_user");

    const first = await parkRequest(h, sessionCookie);
    const decision = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: first.cookie },
        body: JSON.stringify({
          requestId: first.requestId,
          profileId: first.profileId,
          approved: true,
        }),
      }),
    );
    expect(decision.status).toBe(200);

    // A covered consent skips the screen, so the returning visit asks for it.
    const again = await startAuthorize(h, sessionCookie, { ...goodParams, prompt: "consent" });
    const linked = await readContext(h, again.requestId, `${sessionCookie}; ${again.binding}`);
    expect(linked.status).toBe(200);
    expect(linked.body.profiles).toHaveLength(1);
    expect(linked.body.linkedProfileId).toBe(linked.body.profiles[0]!.id);
    expect(linked.body.linkedProfileId).toBe(first.profileId);

    // The same account has no consent on record for a second client.
    const other = await startAuthorize(h, sessionCookie, {
      ...goodParams,
      client_id: "cid_other",
    });
    const unlinked = await readContext(h, other.requestId, `${sessionCookie}; ${other.binding}`);
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.profiles).toHaveLength(1);
    expect(unlinked.body.linkedProfileId).toBeNull();
  });

  it("reads a revoked session's cookie as signed out", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "revokedctx@example.com", "revokedctx_user");
    const first = await parkRequest(h, sessionCookie);
    const decision = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: first.cookie },
        body: JSON.stringify({
          requestId: first.requestId,
          profileId: first.profileId,
          approved: true,
        }),
      }),
    );
    expect(decision.status).toBe(200);
    const { requestId, binding } = await startAuthorize(h, sessionCookie, {
      ...goodParams,
      prompt: "consent",
    });

    const logout = await h.app.handle(
      new Request("http://localhost/logout", {
        method: "POST",
        headers: { cookie: sessionCookie },
      }),
    );
    expect(logout.status).toBe(200);
    expect(h.sqlite.query("SELECT id FROM sessions").all()).toEqual([]);

    const ctx = await readContext(h, requestId, `${sessionCookie}; ${binding}`);
    expect(ctx.status).toBe(200);
    expect(ctx.body.signedIn).toBe(false);
    expect(ctx.body.profiles).toEqual([]);
    expect(ctx.body.linkedProfileId).toBeNull();
  });

  it("reads a session cookie that names no session as signed out", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const ctx = await readContext(h, requestId, `osn_session=garbage; ${binding}`);
    expect(ctx.status).toBe(200);
    expect(ctx.body.signedIn).toBe(false);
    expect(ctx.body.profiles).toEqual([]);
    expect(ctx.body.linkedProfileId).toBeNull();
  });
});

/**
 * Starts an authorize flow that needs interaction. Returns the parked request
 * id and the browser-binding cookie the response set as a `name=value`
 * pair ready to join onto a Cookie header.
 */
async function startAuthorize(
  h: { app: HandlesRequests },
  cookie: string | null,
  params: Record<string, string> = goodParams,
  headers: Record<string, string> = {},
): Promise<{ requestId: string; binding: string }> {
  const res = await h.app.handle(
    new Request(authorizeUrl(params), {
      headers: cookie === null ? headers : { ...headers, cookie },
    }),
  );
  const requestId = new URL(res.headers.get("location")!).searchParams.get("request")!;
  const binding = (res.headers.get("set-cookie") ?? "").split(";")[0];
  expect(binding).toContain(`osn_${requestId}=oab_`);
  return { requestId, binding };
}

/**
 * Drives a third-party request to the consent screen and returns its inputs.
 * `cookie` is the session + binding pair every context/decision call needs.
 */
async function parkRequest(
  h: Harness,
  sessionCookie: string,
): Promise<{ requestId: string; profileId: string; cookie: string }> {
  const { requestId, binding } = await startAuthorize(h, sessionCookie);
  const cookie = `${sessionCookie}; ${binding}`;
  const ctxRes = await h.app.handle(
    new Request(`http://localhost/authorize/context?request=${requestId}`, { headers: { cookie } }),
  );
  const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };
  return { requestId, profileId: profiles[0].id, cookie };
}

/**
 * `store`, and `pairs(k)`: the next `2k` calls that read an entry — `get`, and
 * the single-use `consume` — run as they arrive, two at a time, and neither of
 * a pair answers until both have run. Every other call goes straight through.
 * A read left without its pair for two seconds fails, saying so; a passing run
 * never reaches the bound.
 */
function readsInPairs<V>(store: CeremonyStore<V>) {
  let left = 0;
  let waiting: (() => void)[] = [];
  const paired = async <A>(read: Promise<A>): Promise<A> => {
    const value = await read;
    if (left === 0) return value;
    left -= 1;
    await new Promise<void>((resolve, reject) => {
      const bound = setTimeout(
        () => reject(new Error("a read waited two seconds for its pair")),
        2_000,
      );
      waiting.push(() => {
        clearTimeout(bound);
        resolve();
      });
      if (waiting.length < 2) return;
      const pair = waiting;
      waiting = [];
      for (const answer of pair) answer();
    });
    return value;
  };
  const wrapped: CeremonyStore<V> = {
    ...store,
    get: (key) => paired(store.get(key)),
    consume: (key, expected) => paired(store.consume(key, expected)),
  };
  return {
    store: wrapped,
    pairs: (k: number) => {
      left = 2 * k;
    },
  };
}

describe("POST /authorize/decision", () => {
  it("401s when the decider is not signed in", async () => {
    const h = setup();
    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: "oar_aaaaaaaaaaaa",
          profileId: "usr_x",
          approved: true,
        }),
      }),
    );

    expect(res.status).toBe(401);
  });

  it("returns the code redirect as JSON on approval", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "approve@example.com", "approve_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );

    expect(res.status).toBe(200);
    // JSON, not a 302: a fetch would follow a redirect instead of handing it
    // to the consent screen.
    expect(res.headers.get("location")).toBeNull();
    // The consumed binding cookie is expired rather than left to linger.
    expect(res.headers.get("set-cookie")).toContain(`osn_${requestId}=;`);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    const body = (await res.json()) as { redirectTo: string };
    const loc = new URL(body.redirectTo);
    expect(loc.searchParams.get("code")).toMatch(/^cod_/);
    expect(loc.searchParams.get("state")).toBe("st_123");
  });

  it("returns access_denied on refusal", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "refuse@example.com", "refuse_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: false }),
      }),
    );

    const body = (await res.json()) as { redirectTo: string };
    expect(new URL(body.redirectTo).searchParams.get("error")).toBe("access_denied");
    // A refusal consumes the request too, so its binding cookie clears as well.
    expect(res.headers.get("set-cookie")).toContain(`osn_${requestId}=;`);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("retires the request id, so a replayed decision cannot mint a second code", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "replay@example.com", "replay_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);

    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId, approved: true }),
        }),
      );

    expect((await decide()).status).toBe(200);
    const second = await decide();
    expect(second.status).toBe(400);
    expect(((await second.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("answers exactly one of two decisions sent at once on one request", async () => {
    // Each decision reads the parked request, then claims it. Both reads run
    // before either answers, and both claims likewise, so the claim alone
    // decides: one that read the entry and then deleted it would let both
    // decisions through.
    const stores = createDefaultCeremonyStores();
    const reads = readsInPairs(stores.authorizeRequests);
    const h = setup({ ceremonyStores: { ...stores, authorizeRequests: reads.store } });
    h.seedClient();
    const sessionCookie = await signIn(h, "race@example.com", "race_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    reads.pairs(2);

    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId, approved: true }),
        }),
      );

    const statuses = (await Promise.all([decide(), decide()])).map((res) => res.status);
    expect(statuses.toSorted()).toEqual([200, 400]);
  });

  /**
   * "Use another account" on the account screen: the request was parked under
   * one account, a second account signs in on the same browser (replacing the
   * session cookie), and that second account answers. The binding cookie ties
   * the request to the browser, not to the account that parked it, so the code
   * goes to the account that decided.
   */
  it("lets the account that signed in after parking answer a select_account request", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const firstCookie = await signIn(h, "first@example.com", "first_user");
    const { requestId, binding } = await startAuthorize(h, firstCookie, {
      ...goodParams,
      prompt: "select_account",
    });
    const secondCookie = await signIn(h, "second@example.com", "second_user");
    const cookie = `${secondCookie}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await ctxRes.json()) as { profiles: { id: string; handle: string }[] };
    expect(profiles.map((p) => p.handle)).toEqual(["second_user"]);

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId: profiles[0].id, approved: true }),
      }),
    );

    expect(res.status).toBe(200);
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expect(new URL(redirectTo).searchParams.get("code")).toMatch(/^cod_/);
    expect(h.sqlite.query("SELECT profile_id FROM oauth_authorization_codes").all()).toEqual([
      { profile_id: profiles[0].id },
    ]);
  });

  it("refuses a profile the deciding account does not own", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "owner@example.com", "owner_user");
    const otherCookie = await signIn(h, "other@example.com", "other_user");
    const { requestId, cookie } = await parkRequest(h, sessionCookie);
    // The other account learns its own profile id from its own flow.
    const { profileId: otherProfileId } = await parkRequest(h, otherCookie);

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId: otherProfileId, approved: true }),
      }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("makes the next silent request succeed once consent is on record", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "linked@example.com", "linked_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: sessionCookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("code")).toMatch(/^cod_/);
    expect(loc.searchParams.get("error")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// POST /authorize/decline — a refusal from a browser that holds no session.
//
// The binding cookie is the only proof that this browser started the flow, so
// each test below pins what that proof buys: it ends its own parked request
// with `access_denied`, once, through the decision's rate limit, and nothing
// more. Never a code, never another browser's request, never a value the page
// chose, and never a read of the session cookie.
// ---------------------------------------------------------------------------

const DECLINE_URL = "http://localhost/authorize/decline";
const UNKNOWN_REQUEST_ID = "oar_ffffffffffff";

/** A decline for `requestId`, with `cookie` as the Cookie header when given. */
function declineRequest(
  requestId: string,
  cookie: string | null,
  options: { extra?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Request {
  return new Request(DECLINE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie === null ? {} : { cookie }),
      ...options.headers,
    },
    body: JSON.stringify({ requestId, ...options.extra }),
  });
}

/** An approval sent to `/authorize/decision`. */
function approvalRequest(
  requestId: string,
  profileId: string,
  cookie: string | null,
  headers: Record<string, string> = {},
): Request {
  return new Request("http://localhost/authorize/decision", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie === null ? {} : { cookie }),
      ...headers,
    },
    body: JSON.stringify({ requestId, profileId, approved: true }),
  });
}

/** The profile a signed-in browser would approve with, read from the context. */
async function firstProfileId(h: Harness, requestId: string, cookie: string): Promise<string> {
  const res = await h.app.handle(
    new Request(`http://localhost/authorize/context?request=${requestId}`, { headers: { cookie } }),
  );
  const { profiles } = (await res.json()) as { profiles: { id: string }[] };
  return profiles[0]!.id;
}

/**
 * Asserts the refusal a `goodParams` request must produce: the registered
 * redirect URI with exactly these four parameters — so a `code`, a second
 * `state` or anything the body sent fails it.
 */
function expectRefusalRedirect(redirectTo: string): void {
  const url = new URL(redirectTo);
  expect(url.origin + url.pathname).toBe(REDIRECT_URI);
  expect(url.hash).toBe("");
  expect([...url.searchParams].map(([k, v]) => `${k}=${v}`).toSorted()).toEqual([
    "error=access_denied",
    "error_description=The user refused the request",
    `iss=${config.issuerUrl}`,
    "state=st_123",
  ]);
}

/** A harness whose parked requests live in the Durable Object store, as deployed. */
function setupWithDurableRequests(rateLimiters?: AuthRateLimiters) {
  const fake = createFakeNamespace();
  const h = setup(
    {
      ceremonyStores: {
        ...createDefaultCeremonyStores(),
        authorizeRequests: createDurableCeremonyStore(fake.ns, "oidc_authorize_request", () => {}),
      },
    },
    rateLimiters,
  );
  return { h, fake };
}

describe("POST /authorize/decline", () => {
  it("sends a signed-out browser back to the app with access_denied", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const res = await h.app.handle(declineRequest(requestId, binding));

    expect(res.status).toBe(200);
    // JSON, not a 302: the page navigates itself.
    expect(res.headers.get("location")).toBeNull();
    // The body carries the app's `state`; no cache may keep it.
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expectRefusalRedirect(redirectTo);
  });

  it("expires the binding cookie of the request it ends", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const res = await h.app.handle(declineRequest(requestId, binding));

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`osn_${requestId}=;`);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("answers a missing, wrong or borrowed binding cookie exactly like an unknown id, and burns nothing", async () => {
    const h = setup();
    h.seedClient();
    const a = await startAuthorize(h, null);
    const b = await startAuthorize(h, null);
    const secretOf = (binding: string) => binding.slice(binding.indexOf("=") + 1);

    const unknown = await h.app.handle(declineRequest(UNKNOWN_REQUEST_ID, null));
    expect(unknown.status).toBe(400);
    const unknownBody = await unknown.text();
    expect(JSON.parse(unknownBody)).toEqual({
      error: "invalid_request",
      error_description: "Unknown or expired request",
    });

    for (const cookie of [
      null,
      // Another request's cookie, as that browser holds it.
      b.binding,
      // Another request's secret under this request's cookie name.
      `osn_${a.requestId}=${secretOf(b.binding)}`,
    ]) {
      const res = await h.app.handle(declineRequest(a.requestId, cookie));
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(unknownBody);
      // A refusal leaves the real browser's cookie alone.
      expect(res.headers.get("set-cookie")).toBeNull();
    }

    // The real browser's flow is untouched: it signs in and approves.
    const session = await signIn(h, "survivor@example.com", "survivor_user");
    const cookie = `${session}; ${a.binding}`;
    const profileId = await firstProfileId(h, a.requestId, cookie);
    const approved = await h.app.handle(approvalRequest(a.requestId, profileId, cookie));
    expect(approved.status).toBe(200);
    const { redirectTo } = (await approved.json()) as { redirectTo: string };
    expect(new URL(redirectTo).searchParams.get("code")).toMatch(/^cod_/);
  });

  it("answers an expired request exactly like an unknown id", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);
    const unknownBody = await (await h.app.handle(declineRequest(UNKNOWN_REQUEST_ID, null))).text();

    // Past the request's 600-second life.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 601_000);
    const res = await (async () => {
      try {
        return await h.app.handle(declineRequest(requestId, binding));
      } finally {
        clock.mockRestore();
      }
    })();

    expect(res.status).toBe(400);
    expect(await res.text()).toBe(unknownBody);
  });

  it("leaves approval to a session: a binding cookie alone cannot approve", async () => {
    const h = setup();
    h.seedClient();
    const session = await signIn(h, "bindonly@example.com", "bindonly_user");
    const { requestId, binding } = await startAuthorize(h, session);
    const profileId = await firstProfileId(h, requestId, `${session}; ${binding}`);

    const bindingOnly = await h.app.handle(approvalRequest(requestId, profileId, binding));
    expect(bindingOnly.status).toBe(401);
    expect(h.sqlite.query("SELECT 1 FROM oauth_authorization_codes").all()).toEqual([]);

    // The request survives: with the session as well, the approval goes through.
    const withSession = await h.app.handle(
      approvalRequest(requestId, profileId, `${session}; ${binding}`),
    );
    expect(withSession.status).toBe(200);
  });

  it("treats approved and profileId in the body as a decline, and mints nothing", async () => {
    const h = setup();
    h.seedClient();
    const session = await signIn(h, "extras@example.com", "extras_user");
    const { requestId, binding } = await startAuthorize(h, session);
    const cookie = `${session}; ${binding}`;
    const profileId = await firstProfileId(h, requestId, cookie);

    const res = await h.app.handle(
      declineRequest(requestId, cookie, { extra: { approved: true, profileId } }),
    );

    expect(res.status).toBe(200);
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expectRefusalRedirect(redirectTo);
    expect(h.sqlite.query("SELECT 1 FROM oauth_authorization_codes").all()).toEqual([]);
    expect(h.sqlite.query("SELECT 1 FROM oauth_consents").all()).toEqual([]);
  });

  it("builds the redirect from the parked request, whatever the body sends", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const res = await h.app.handle(
      declineRequest(requestId, binding, {
        extra: {
          redirect_uri: "https://evil.example/cb",
          redirectUri: "https://evil.example/cb",
          state: "forged",
          error: "server_error",
          error_description: "forged",
          iss: "https://evil.example",
        },
      }),
    );

    expect(res.status).toBe(200);
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expectRefusalRedirect(redirectTo);
  });

  it("answers a replayed decline as an unknown id", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    expect((await h.app.handle(declineRequest(requestId, binding))).status).toBe(200);
    const replay = await h.app.handle(declineRequest(requestId, binding));

    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toBe("invalid_request");
  });

  // Two identical declines run in lockstep, so a read followed by a delete
  // would let both through; only an atomic claim answers one of them.
  it.each([
    ["in-memory", () => setup()],
    ["Durable Object", () => setupWithDurableRequests().h],
  ])("answers exactly one of two declines sent at once, on the %s store", async (_store, make) => {
    const h = make();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const statuses = (
      await Promise.all([
        h.app.handle(declineRequest(requestId, binding)),
        h.app.handle(declineRequest(requestId, binding)),
      ])
    ).map((res) => res.status);

    expect(statuses.toSorted()).toEqual([200, 400]);
  });

  it("answers exactly one of a decline and an approval sent at once", async () => {
    const h = setup();
    h.seedClient();
    const session = await signIn(h, "raceboth@example.com", "raceboth_user");
    const { requestId, binding } = await startAuthorize(h, session);
    const cookie = `${session}; ${binding}`;
    const profileId = await firstProfileId(h, requestId, cookie);

    const statuses = (
      await Promise.all([
        h.app.handle(declineRequest(requestId, binding)),
        h.app.handle(approvalRequest(requestId, profileId, cookie)),
      ])
    ).map((res) => res.status);

    expect(statuses.toSorted()).toEqual([200, 400]);
  });

  it("draws on the decision's rate limit: an eleventh request in a minute is refused", async () => {
    const h = setup();
    const ip = { "x-forwarded-for": "198.51.100.1" };
    for (let i = 0; i < 5; i++) {
      const res = await h.app.handle(approvalRequest(UNKNOWN_REQUEST_ID, "usr_x", null, ip));
      expect(res.status).toBe(401);
    }
    for (let i = 0; i < 5; i++) {
      const res = await h.app.handle(declineRequest(UNKNOWN_REQUEST_ID, null, { headers: ip }));
      expect(res.status).toBe(400);
    }

    const eleventh = await h.app.handle(declineRequest(UNKNOWN_REQUEST_ID, null, { headers: ip }));
    expect(eleventh.status).toBe(429);
    expect(await eleventh.json()).toEqual({ error: "rate_limited" });

    // Another address keeps its own budget.
    const other = await h.app.handle(
      declineRequest(UNKNOWN_REQUEST_ID, null, { headers: { "x-forwarded-for": "198.51.100.2" } }),
    );
    expect(other.status).toBe(400);
  });

  it("spends the decision's budget: ten declines leave no approval in that minute", async () => {
    const h = setup();
    const ip = { "x-forwarded-for": "198.51.100.3" };
    for (let i = 0; i < 10; i++) {
      const res = await h.app.handle(declineRequest(UNKNOWN_REQUEST_ID, null, { headers: ip }));
      expect(res.status).toBe(400);
    }

    const approval = await h.app.handle(approvalRequest(UNKNOWN_REQUEST_ID, "usr_x", null, ip));
    expect(approval.status).toBe(429);
  });

  it("refuses at the rate limit before it reads the parked request", async () => {
    let allow = false;
    const { h, fake } = setupWithDurableRequests({
      ...createDefaultAuthRateLimiters(),
      oidcAuthorizeDecision: { check: async () => allow },
    });
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);
    const parked = [{ store: "oidc_authorize_request", op: "write" }];
    expect(fake.calls).toEqual(parked);

    const refused = await h.app.handle(declineRequest(requestId, binding));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(fake.calls).toEqual(parked);

    allow = true;
    expect((await h.app.handle(declineRequest(requestId, binding))).status).toBe(200);
  });

  it("answers with redirectTo alone, signed in or not", async () => {
    const h = setup();
    h.seedClient();
    const signedOut = await startAuthorize(h, null);
    const session = await signIn(h, "keys@example.com", "keys_user");
    const signedIn = await startAuthorize(h, session);

    for (const res of [
      await h.app.handle(declineRequest(signedOut.requestId, signedOut.binding)),
      await h.app.handle(declineRequest(signedIn.requestId, `${session}; ${signedIn.binding}`)),
    ]) {
      expect(res.status).toBe(200);
      expect(Object.keys((await res.json()) as object)).toEqual(["redirectTo"]);
    }
  });

  it("never reads the session cookie", async () => {
    const h = setup();
    h.seedClient();
    const session = await signIn(h, "untouched@example.com", "untouched_user");
    const { requestId, binding } = await startAuthorize(h, session);
    const hourAgo = Math.floor(Date.now() / 1000) - 3600;
    h.sqlite.run("UPDATE sessions SET last_used_at = ?", [hourAgo]);
    const lastUsed = () => h.sqlite.query("SELECT last_used_at FROM sessions").all();

    const res = await h.app.handle(declineRequest(requestId, `${session}; ${binding}`));

    expect(res.status).toBe(200);
    expect(lastUsed()).toEqual([{ last_used_at: hourAgo }]);
    // The control: a route that does resolve this cookie stamps the column.
    await startAuthorize(h, session);
    expect(lastUsed()).not.toEqual([{ last_used_at: hourAgo }]);
  });

  it("has no GET form, which a link on another site could fire", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const get = await h.app.handle(
      new Request(`${DECLINE_URL}?requestId=${requestId}`, { headers: { cookie: binding } }),
    );
    expect(get.status).toBe(404);

    expect((await h.app.handle(declineRequest(requestId, binding))).status).toBe(200);
  });

  it("declines a request that demanded a fresh sign-in, with no session at all", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null, {
      ...goodParams,
      prompt: "login",
    });

    const res = await h.app.handle(declineRequest(requestId, binding));

    expect(res.status).toBe(200);
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expectRefusalRedirect(redirectTo);
  });

  it("answers 503, and expires no cookie, when the parked request cannot be read", async () => {
    const { h, fake } = setupWithDurableRequests();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);
    fake.failWhen((call) => call.op === "read");

    const res = await h.app.handle(declineRequest(requestId, binding));

    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("temporarily_unavailable");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("answers 503, and sends the app nothing, when the claim cannot be made", async () => {
    const { h, fake } = setupWithDurableRequests();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);
    fake.failWhen((call) => call.store === "oidc_authorize_request" && call.op === "remove");

    const res = await h.app.handle(declineRequest(requestId, binding));

    // An unclaimed request is still live, so no refusal may reach the app
    // and the binding cookie stays.
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("temporarily_unavailable");
    expect(res.headers.get("set-cookie")).toBeNull();

    // Once the store answers, the same decline goes through.
    fake.failWhen(null);
    expect((await h.app.handle(declineRequest(requestId, binding))).status).toBe(200);
  });

  it("rejects a malformed or missing request id before it reaches the store", async () => {
    const { h, fake } = setupWithDurableRequests();

    const malformed = await h.app.handle(declineRequest("oar_XYZ", null));
    const missing = await h.app.handle(
      new Request(DECLINE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    );

    expect(malformed.status).toBe(422);
    expect(missing.status).toBe(422);
    expect(fake.calls).toEqual([]);
  });
});

/** A client address for whole-app requests; the app trusts one proxy hop. */
const FULL_APP_IP = { "x-forwarded-for": "203.0.113.7" };
/** An origin the local CORS fallback allows, so a POST clears the Origin guard. */
const ALLOWED_ORIGIN = "http://localhost:1422";

/**
 * The whole app on the local tier, built as the Workers entry builds it: no
 * observability plugin, so no ahead-of-time compilation either.
 */
async function buildFullApp() {
  const { layer, sqlite } = createTestLayerWithSqlite();
  const built = await buildAppDeps(
    { OSN_ENV: "local", TRUSTED_PROXY_COUNT: "1" },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer: layer,
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
    },
  );
  expect(built.deps.aot).toBe(false);
  seedClientRow(sqlite);
  return { app: createApp(built.deps), sqlite };
}

describe("POST /authorize/decline in the whole app", () => {
  it("stays behind the Origin guard", async () => {
    const { app } = await buildFullApp();
    const send = (origin: string | null) =>
      app.handle(
        declineRequest(UNKNOWN_REQUEST_ID, null, {
          headers: { ...FULL_APP_IP, ...(origin === null ? {} : { origin }) },
        }),
      );

    expect((await send(null)).status).toBe(403);
    expect((await send("https://evil.example")).status).toBe(403);
    // The control: an allowed origin reaches the route, which knows no such id.
    expect((await send(ALLOWED_ORIGIN)).status).toBe(400);
  });

  // The compiled handler strips unknown body fields before it validates, so
  // the route tests above see a plain decline. This one validates first, so
  // the same body fails validation. Either way, nothing mints a code.
  it("refuses approved and profileId in the body on the Workers handler, and mints nothing", async () => {
    const { app, sqlite } = await buildFullApp();
    const { requestId, binding } = await startAuthorize({ app }, null, goodParams, FULL_APP_IP);
    const send = (extra: Record<string, unknown>) =>
      app.handle(
        declineRequest(requestId, binding, {
          headers: { ...FULL_APP_IP, origin: ALLOWED_ORIGIN },
          extra,
        }),
      );

    const withExtras = await send({ approved: true, profileId: "usr_x" });
    expect(withExtras.status).toBe(422);
    expect(await withExtras.text()).not.toContain("cod_");
    expect(sqlite.query("SELECT 1 FROM oauth_authorization_codes").all()).toEqual([]);

    // The refused body burnt nothing: a plain decline still ends the request.
    const plain = await send({});
    expect(plain.status).toBe(200);
    const url = new URL(((await plain.json()) as { redirectTo: string }).redirectTo);
    expect(url.origin + url.pathname).toBe(REDIRECT_URI);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("code")).toBeNull();
  });
});

/** Runs a whole authorization and hands back a redeemable code. */
async function mintCode(h: Harness, email: string, handle: string): Promise<string> {
  const sessionCookie = await signIn(h, email, handle);
  const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
  const res = await h.app.handle(
    new Request("http://localhost/authorize/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ requestId, profileId, approved: true }),
    }),
  );
  const { redirectTo } = (await res.json()) as { redirectTo: string };
  return new URL(redirectTo).searchParams.get("code")!;
}

function tokenRequest(form: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/oidc/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(form).toString(),
  });
}

describe("POST /oidc/token", () => {
  it("exchanges a code for an id_token and an access token", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "token@example.com", "token_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      access_token: string;
      id_token: string;
      token_type: string;
      scope: string;
    };
    expect(body.token_type).toBe("Bearer");
    expect(body.scope).toBe("openid profile");
    // A pairwise subject, never the profile id itself.
    const claims = JSON.parse(
      Buffer.from(body.id_token.split(".")[1], "base64url").toString("utf8"),
    ) as { sub: string; aud: string; iss: string };
    expect(claims.sub).toMatch(/^pw_/);
    expect(claims.aud).toBe("cid_rp");
    expect(claims.iss).toBe(config.issuerUrl);
  });

  it("withholds osn_profile_id from a third-party client", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "third@example.com", "third_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );

    const { id_token } = (await res.json()) as { id_token: string };
    const claims = JSON.parse(
      Buffer.from(id_token.split(".")[1], "base64url").toString("utf8"),
    ) as {
      osn_profile_id?: string;
    };
    expect(claims.osn_profile_id).toBeUndefined();
  });

  it("carries the real profile id to a first-party client alongside the pairwise sub", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "fp@example.com", "fp_user");
    // First party skips consent, so /authorize hands back a code directly.
    const authRes = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie } }),
    );
    const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );

    expect(res.status).toBe(200);
    const { id_token } = (await res.json()) as { id_token: string };
    const claims = JSON.parse(
      Buffer.from(id_token.split(".")[1], "base64url").toString("utf8"),
    ) as {
      sub: string;
      osn_profile_id: string;
    };
    const profile = h.sqlite.query("SELECT id FROM users LIMIT 1").get() as { id: string };
    expect(claims.osn_profile_id).toBe(profile.id);
    // The subject stays pairwise — the extra claim is additive, not a swap.
    expect(claims.sub).toMatch(/^pw_/);
    expect(claims.sub).not.toBe(profile.id);
  });

  it("rejects a wrong code_verifier", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "pkce@example.com", "pkce_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: "not-the-verifier-not-the-verifier-not-the-verifi",
        client_id: "cid_rp",
      }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("rejects a replayed code", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "once@example.com", "once_user");
    const exchange = () =>
      h.app.handle(
        tokenRequest({
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
          client_id: "cid_rp",
        }),
      );

    expect((await exchange()).status).toBe(200);
    const second = await exchange();
    expect(second.status).toBe(400);
    expect(((await second.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("rejects a redirect_uri that differs from the one the code was bound to", async () => {
    const h = setup();
    h.seedClient({ redirectUris: [REDIRECT_URI, "https://rp.example.com/other"] });
    const code = await mintCode(h, "bound@example.com", "bound_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: "https://rp.example.com/other",
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("rejects two client authentication methods at once", async () => {
    const h = setup();
    h.seedClient();

    const res = await h.app.handle(
      tokenRequest(
        {
          grant_type: "authorization_code",
          code: "cod_whatever",
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
          client_id: "cid_rp",
        },
        { authorization: `Basic ${Buffer.from("cid_rp:secret").toString("base64")}` },
      ),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("answers a failed Basic authentication with 401 + WWW-Authenticate", async () => {
    const h = setup();
    h.seedClient();

    const res = await h.app.handle(
      tokenRequest(
        {
          grant_type: "authorization_code",
          code: "cod_whatever",
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
        },
        { authorization: `Basic ${Buffer.from("cid_unknown:secret").toString("base64")}` },
      ),
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Basic realm="oidc"');
    expect(((await res.json()) as { error: string }).error).toBe("invalid_client");
  });

  it("refuses a secret from a public client", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "public@example.com", "public_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
        client_secret: "cs_made_up",
      }),
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_client");
  });

  it("rejects any grant type other than authorization_code", async () => {
    const h = setup();
    const res = await h.app.handle(
      tokenRequest({ grant_type: "refresh_token", client_id: "cid_rp" }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("unsupported_grant_type");
  });

  it("requires code, redirect_uri and code_verifier together", async () => {
    const h = setup();
    const res = await h.app.handle(
      tokenRequest({ grant_type: "authorization_code", client_id: "cid_rp" }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
  });
});

describe("browser binding", () => {
  it("sets an HttpOnly short-TTL binding cookie on the interaction redirect", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl(goodParams)));

    const setCookie = res.headers.get("set-cookie")!;
    const requestId = new URL(res.headers.get("location")!).searchParams.get("request")!;
    expect(setCookie).toContain(`osn_${requestId}=oab_`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Max-Age=600");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("404s a context read from a browser without the binding cookie", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "bindctx@example.com", "bindctx_user");
    const { requestId } = await startAuthorize(h, cookie);

    // Session cookie present, binding cookie absent — another signed-in
    // browser that somehow learned the request id.
    const res = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );

    expect(res.status).toBe(404);
  });

  it("refuses a decision from a browser without the binding cookie, without burning the request", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "bind@example.com", "bind_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);

    const forged = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: sessionCookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    expect(forged.status).toBe(400);
    expect(((await forged.json()) as { error: string }).error).toBe("invalid_request");

    // The parked request survives the forged attempt: the real browser,
    // holding the binding cookie, can still approve it.
    const real = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    expect(real.status).toBe(200);
  });

  it("a decision without the binding cookie reads exactly like an unknown id", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "oracle@example.com", "oracle_user");
    const { requestId, profileId } = await parkRequest(h, sessionCookie);

    const decideWithout = (id: string) =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: sessionCookie },
          body: JSON.stringify({ requestId: id, profileId, approved: true }),
        }),
      );

    const real = await decideWithout(requestId);
    const fake = await decideWithout("oar_ffffffffffff");
    expect(real.status).toBe(400);
    expect(fake.status).toBe(400);
    // Byte-identical bodies: a real-but-unbound id must not be distinguishable.
    expect(await real.json()).toEqual(await fake.json());
  });
});

describe("auth freshness", () => {
  it("forces re-login when the session is older than max_age", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "stale@example.com", "stale_user");
    ageSessions(h, 7200);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, max_age: "3600" }), { headers: { cookie } }),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("login");
  });

  it("answers prompt=none with login_required when max_age is exceeded", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "stalenone@example.com", "stalenone_user");
    ageSessions(h, 7200);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, max_age: "3600", prompt: "none" }), {
        headers: { cookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("login_required");
  });

  it("redirects an unparseable max_age back as invalid_request", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(new Request(authorizeUrl({ ...goodParams, max_age: "-1" })));

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("invalid_request");
  });

  it("refuses a prompt=login decision from the pre-existing session until it is re-created", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "fresh@example.com", "fresh_user");
    // The session predates the parked request by a comfortable margin.
    ageSessions(h, 60);

    const { requestId, binding } = await startAuthorize(h, sessionCookie, {
      ...goodParams,
      prompt: "login",
    });
    const cookie = `${sessionCookie}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };

    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId: profiles[0].id, approved: true }),
        }),
      );

    const staleAttempt = await decide();
    expect(staleAttempt.status).toBe(400);
    expect(((await staleAttempt.json()) as { error: string }).error).toBe("login_required");

    // Simulate the fresh sign-in the screen would drive: the session row is
    // re-created (created_at moves past the park instant). Same request id.
    h.sqlite.run(
      `UPDATE sessions SET created_at = created_at + 120, authenticated_at = COALESCE(authenticated_at, created_at) + 120`,
    );
    const freshAttempt = await decide();
    expect(freshAttempt.status).toBe(200);
  });

  it("refuses a prompt=create decision from the pre-existing session too", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "newacct@example.com", "newacct_user");
    ageSessions(h, 60);

    const { requestId, binding } = await startAuthorize(h, sessionCookie, {
      ...goodParams,
      prompt: "create",
    });
    const cookie = `${sessionCookie}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };

    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId: profiles[0].id, approved: true }),
        }),
      );

    // The account the registration screen makes is a new session, so the same
    // freshness rule that backs prompt=login has to hold here.
    const staleAttempt = await decide();
    expect(staleAttempt.status).toBe(400);
    expect(((await staleAttempt.json()) as { error: string }).error).toBe("login_required");

    h.sqlite.run(
      `UPDATE sessions SET created_at = created_at + 120, authenticated_at = COALESCE(authenticated_at, created_at) + 120`,
    );
    expect((await decide()).status).toBe(200);
  });

  it("stamps auth_time from the session, not from the code mint", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "authtime@example.com", "authtime_user");
    ageSessions(h, 7200);

    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    const decisionRes = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    const { redirectTo } = (await decisionRes.json()) as { redirectTo: string };
    const code = new URL(redirectTo).searchParams.get("code")!;

    const tokenRes = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );
    const { id_token } = (await tokenRes.json()) as { id_token: string };
    const claims = JSON.parse(
      Buffer.from(id_token.split(".")[1], "base64url").toString("utf8"),
    ) as { auth_time: number };
    // The session is two hours old; auth_time must say so.
    expect(claims.auth_time).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) - 7000);
  });

  it("prompt=login parked signed-out still demands a fresh session at decision", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "strip@example.com", "strip_user");
    ageSessions(h, 60);

    // The attacker path: strip the session cookie on the /authorize
    // navigation so the park records no session — the freshness demand must
    // be recorded anyway.
    const { requestId, binding } = await startAuthorize(h, null, {
      ...goodParams,
      prompt: "login",
    });
    const cookie = `${sessionCookie}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };

    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId: profiles[0]!.id, approved: true }),
        }),
      );

    const stale = await decide();
    expect(stale.status).toBe(400);
    expect(((await stale.json()) as { error: string }).error).toBe("login_required");

    // A session created after the park (a real re-login) is accepted.
    h.sqlite.run(
      `UPDATE sessions SET created_at = created_at + 120, authenticated_at = COALESCE(authenticated_at, created_at) + 120`,
    );
    expect((await decide()).status).toBe(200);
  });
});

describe("token typing", () => {
  it("marks the OIDC access token typ: at+jwt and leaves the id_token untyped", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "typ@example.com", "typ_user");

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );
    const { access_token, id_token } = (await res.json()) as {
      access_token: string;
      id_token: string;
    };
    const header = (t: string) =>
      JSON.parse(Buffer.from(t.split(".")[0], "base64url").toString("utf8")) as { typ?: string };
    expect(header(access_token).typ).toBe("at+jwt");
    expect(header(id_token).typ).toBeUndefined();
  });

  it.each(["osn-access", "osn-recovery"])(
    "treats a client registered under the reserved audience %s as unknown",
    async (clientId) => {
      const h = setup();
      h.seedClient({ clientId });

      const res = await h.app.handle(
        new Request(authorizeUrl({ ...goodParams, client_id: clientId })),
      );

      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toContain("We don't recognise the app that sent you here");
    },
  );
});

describe("connections", () => {
  /** Registers, links the account to cid_rp, returns the bearer token. */
  async function linkAccount(h: Harness, email: string, handle: string): Promise<string> {
    const { cookie: sessionCookie, accessToken } = await register(h, email, handle);
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    expect(res.status).toBe(200);
    return accessToken;
  }

  it("401s without a bearer token", async () => {
    const h = setup();
    const res = await h.app.handle(new Request("http://localhost/oidc/connections"));
    expect(res.status).toBe(401);
  });

  it("lists the linked apps and revokes one", async () => {
    const h = setup();
    h.seedClient();
    const accessToken = await linkAccount(h, "conn@example.com", "conn_user");
    const authed = { authorization: `Bearer ${accessToken}` };

    const listRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", { headers: authed }),
    );
    expect(listRes.status).toBe(200);
    const { connections } = (await listRes.json()) as {
      connections: { clientId: string; clientName: string | null; scope: string }[];
    };
    expect(connections).toHaveLength(1);
    expect(connections[0].clientId).toBe("cid_rp");
    expect(connections[0].clientName).toBe("Relying Party");

    const revokeRes = await h.app.handle(
      new Request("http://localhost/oidc/connections/cid_rp", {
        method: "DELETE",
        headers: authed,
      }),
    );
    expect(revokeRes.status).toBe(200);

    const emptyRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", { headers: authed }),
    );
    const after = (await emptyRes.json()) as { connections: unknown[] };
    expect(after.connections).toHaveLength(0);

    // Revoking again finds nothing live.
    const again = await h.app.handle(
      new Request("http://localhost/oidc/connections/cid_rp", {
        method: "DELETE",
        headers: authed,
      }),
    );
    expect(again.status).toBe(404);
  });

  it("makes the next silent request fail once revoked", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "unlink@example.com",
      "unlink_user",
    );
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    const decision = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    expect(decision.status).toBe(200);

    // The consent is on record: a silent request gets a code before the revoke.
    const before = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(new URL(before.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);

    const revoked = await h.app.handle(
      new Request("http://localhost/oidc/connections/cid_rp", {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );
    expect(revoked.status).toBe(200);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: sessionCookie },
      }),
    );
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("consent_required");
  });

  it("kills an authorization code in flight when the consent is revoked", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "inflight@example.com",
      "inflight_user",
    );
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    const decisionRes = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true }),
      }),
    );
    const { redirectTo } = (await decisionRes.json()) as { redirectTo: string };
    const code = new URL(redirectTo).searchParams.get("code")!;

    await h.app.handle(
      new Request("http://localhost/oidc/connections/cid_rp", {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("the token exchange refuses a code whose consent was revoked mid-flight", async () => {
    const h = setup();
    h.seedClient();
    const code = await mintCode(h, "midflight@example.com", "midflight_user");

    // Revoke directly in the DB — simulating the race where a code slips past
    // the revoke route's delete — so only the exchange-time re-check can act.
    h.sqlite.run(`UPDATE oauth_consents SET revoked_at = 1 WHERE client_id = 'cid_rp'`);

    const res = await h.app.handle(
      tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "cid_rp",
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_grant");
  });
});

describe("auth freshness boundaries", () => {
  it("does not force re-login when the session age is within max_age", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "within@example.com", "within_user");
    ageSessions(h, 3600);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, max_age: "3605" }), { headers: { cookie } }),
    );

    // Not stale — the flow proceeds to the consent question, not to login.
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("consent");
  });

  it("treats max_age=0 as a demand for fresh authentication", async () => {
    const h = setup();
    h.seedClient();
    const cookie = await signIn(h, "zero@example.com", "zero_user");
    ageSessions(h, 10);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, max_age: "0" }), { headers: { cookie } }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("reason")).toBe("login");
  });

  it("rejects a max_age above the ceiling as invalid_request", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, max_age: "999999999" })),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("invalid_request");
  });

  it("rejects a code_challenge that is not exactly 43 base64url characters", async () => {
    const h = setup();
    h.seedClient();
    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, code_challenge: `${CHALLENGE}A` })),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("invalid_request");
  });
});

describe("re-consent (recordConsent conflict path)", () => {
  /** Full authorize→context→decision round for the given params. */
  async function approve(
    h: Harness,
    sessionCookie: string,
    params: Record<string, string>,
  ): Promise<Response> {
    const { requestId, binding } = await startAuthorize(h, sessionCookie, params);
    const cookie = `${sessionCookie}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };
    return h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId: profiles[0]!.id, approved: true }),
      }),
    );
  }

  it("widens the stored scope to the union on re-consent", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "widen@example.com",
      "widen_user",
    );

    expect((await approve(h, sessionCookie, { ...goodParams, scope: "openid" })).status).toBe(200);
    // The second request asks for more than the recorded grant covers, so it
    // interacts again; approving merges rather than replaces.
    expect((await approve(h, sessionCookie, goodParams)).status).toBe(200);

    const listRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", {
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );
    const { connections } = (await listRes.json()) as { connections: { scope: string }[] };
    expect(connections).toHaveLength(1);
    expect(connections[0]!.scope.split(" ").toSorted()).toEqual(["openid", "profile"]);
  });

  it("re-links after a revoke: consent live again, silent requests succeed", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "relink@example.com",
      "relink_user",
    );
    const authed = { authorization: `Bearer ${accessToken}` };

    expect((await approve(h, sessionCookie, goodParams)).status).toBe(200);
    expect(
      (
        await h.app.handle(
          new Request("http://localhost/oidc/connections/cid_rp", {
            method: "DELETE",
            headers: authed,
          }),
        )
      ).status,
    ).toBe(200);

    // Re-approving a revoked consent is the RE-GRANT arm of the conflict
    // branch: revoked_at must clear, and the link must read as live again.
    expect((await approve(h, sessionCookie, goodParams)).status).toBe(200);

    const listRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", { headers: authed }),
    );
    const { connections } = (await listRes.json()) as { connections: unknown[] };
    expect(connections).toHaveLength(1);

    const silent = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: sessionCookie },
      }),
    );
    const loc = new URL(silent.headers.get("location")!);
    expect(loc.searchParams.get("code")).toMatch(/^cod_/);
    expect(loc.searchParams.get("error")).toBeNull();
  });

  it("re-consent after a revoke grants only what was just approved", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "narrow@example.com",
      "narrow_user",
    );
    const authed = { authorization: `Bearer ${accessToken}` };

    const approveScope = async (params: Record<string, string>) => {
      const { requestId, binding } = await startAuthorize(h, sessionCookie, params);
      const cookie = `${sessionCookie}; ${binding}`;
      const ctxRes = await h.app.handle(
        new Request(`http://localhost/authorize/context?request=${requestId}`, {
          headers: { cookie },
        }),
      );
      const { profiles } = (await ctxRes.json()) as { profiles: { id: string }[] };
      const res = await h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId: profiles[0]!.id, approved: true }),
        }),
      );
      expect(res.status).toBe(200);
    };

    await approveScope(goodParams); // openid profile
    await h.app.handle(
      new Request("http://localhost/oidc/connections/cid_rp", {
        method: "DELETE",
        headers: authed,
      }),
    );
    await approveScope({ ...goodParams, scope: "openid" });

    const listRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", { headers: authed }),
    );
    const { connections } = (await listRes.json()) as { connections: { scope: string }[] };
    // The withdrawn "profile" scope must NOT resurrect — only what the user
    // just saw on the consent screen is granted.
    expect(connections[0]!.scope).toBe("openid");
  });
});

// ---------------------------------------------------------------------------
// A restricted recovery session must not be a signed-in session here.
//
// `/authorize` resolves the visitor from the HttpOnly session cookie, not from
// an access token — so the `osn-recovery` audience, which every access-token
// verifier rejects, does not reach this decision at all. A restricted session
// sets that cookie (it has to: the passkey-enrolment sweep resolves the caller
// from it), and without the guard in `verifyRefreshToken` this endpoint would
// hand the holder an authorization code and sign them into every relying
// party — full access at pulse, cire and zap from a session that has none here.
// ---------------------------------------------------------------------------
describe("GET /authorize with a restricted recovery session", () => {
  it("treats the recovery cookie exactly like no cookie at all", async () => {
    const h = setup();
    h.seedClient();
    const ordinaryCookie = await signIn(h, "rs-oidc@example.com", "rs_oidc_user");

    const auth = createAuthService(config);
    const run = <A>(eff: Effect.Effect<A, unknown, Db>): Promise<A> =>
      Effect.runPromise(eff.pipe(Effect.provide(h.layer)) as Effect.Effect<A, never, never>);
    const profile = await run(auth.findProfileByEmail("rs-oidc@example.com"));
    const restricted = await run(
      auth.issueRecoverySession(
        profile!.id,
        profile!.accountId,
        profile!.email,
        profile!.handle,
        profile!.displayName,
        "otp",
      ),
    );
    const recoveryCookie = `osn_session=${restricted.refreshToken}`;

    const withRecovery = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie: recoveryCookie } }),
    );
    const withNothing = await h.app.handle(new Request(authorizeUrl(goodParams)));
    const withOrdinary = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie: ordinaryCookie } }),
    );

    // Signed out: off to the interaction UI to log in.
    expect(new URL(withRecovery.headers.get("location")!).searchParams.get("reason")).toBe("login");
    expect(new URL(withNothing.headers.get("location")!).searchParams.get("reason")).toBe("login");
    // The control. The same account's ORDINARY cookie is recognised and gets as
    // far as consent — so `reason=login` above is the restriction talking, not
    // a broken cookie or an unseeded client.
    expect(new URL(withOrdinary.headers.get("location")!).searchParams.get("reason")).toBe(
      "consent",
    );
  });

  it("prompt=none with a recovery cookie answers login_required, never a code", async () => {
    const h = setup();
    h.seedClient();
    await signIn(h, "rs-oidc2@example.com", "rs_oidc_user2");

    const auth = createAuthService(config);
    const run = <A>(eff: Effect.Effect<A, unknown, Db>): Promise<A> =>
      Effect.runPromise(eff.pipe(Effect.provide(h.layer)) as Effect.Effect<A, never, never>);
    const profile = await run(auth.findProfileByEmail("rs-oidc2@example.com"));
    const restricted = await run(
      auth.issueRecoverySession(
        profile!.id,
        profile!.accountId,
        profile!.email,
        profile!.handle,
        profile!.displayName,
        "otp",
      ),
    );

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: `osn_session=${restricted.refreshToken}` },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("login_required");
    expect(loc.searchParams.get("code")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A sign-up's session before its first passkey must not be a signed-in
// session here either.
//
// The completing status poll sets the session cookie, because enrolling the
// first passkey resolves the caller from it, but the account has no
// credential yet. Read as signed in, it would complete an authorization for an
// account nobody can sign back into, `prompt=create` included. Once the
// passkey is enrolled the same cookie is an ordinary session.
// ---------------------------------------------------------------------------
describe("GET /authorize with a sign-up's session before its passkey", () => {
  async function signedUpBeforePasskey(h: Harness, email: string, handle: string) {
    const res = await registeredResponse(h.app, h.recorded, email, handle);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { profileId: string; session: { access_token: string } };
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { profileId: body.profileId, accessToken: body.session.access_token, cookie };
  }

  it("treats the cookie exactly like no cookie, until the passkey is in", async () => {
    const h = setup();
    h.seedClient();
    const s = await signedUpBeforePasskey(h, "su-oidc@example.com", "su_oidc_user");

    const withSignUp = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie: s.cookie } }),
    );
    const withNothing = await h.app.handle(new Request(authorizeUrl(goodParams)));
    expect(new URL(withSignUp.headers.get("location")!).searchParams.get("reason")).toBe("login");
    expect(new URL(withNothing.headers.get("location")!).searchParams.get("reason")).toBe("login");

    // `prompt=create` is the relying party's way to send a new person to sign
    // up; it must not end in a code for a passkeyless account either.
    const created = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "create" }), {
        headers: { cookie: s.cookie },
      }),
    );
    expect(new URL(created.headers.get("location")!).searchParams.get("code")).toBeNull();

    // The control: the same cookie, once the first passkey is enrolled, gets
    // as far as consent, so `reason=login` above is the restriction talking.
    const headers = {
      Authorization: `Bearer ${s.accessToken}`,
      "Content-Type": "application/json",
      cookie: s.cookie,
    };
    const begun = await h.app.handle(
      new Request("http://localhost/passkey/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: s.profileId }),
      }),
    );
    expect(begun.status).toBe(200);
    const attestation = await noneAttestation(
      (await begun.json()) as CreationOptions,
      config.origin,
      config.rpId,
    );
    const completed = await h.app.handle(
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers,
        body: JSON.stringify({ profileId: s.profileId, attestation }),
      }),
    );
    expect(completed.status).toBe(200);
    const enrolled = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie: s.cookie } }),
    );
    expect(new URL(enrolled.headers.get("location")!).searchParams.get("reason")).toBe("consent");
  });

  it("prompt=none with the cookie answers login_required, never a code", async () => {
    const h = setup();
    h.seedClient();
    const s = await signedUpBeforePasskey(h, "su-oidc2@example.com", "su_oidc_user2");

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: s.cookie },
      }),
    );

    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("login_required");
    expect(loc.searchParams.get("code")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// An account whose deletion is pending signs in to no relying party. Its
// session is a real one, so it reaches the code-minting branches unless they
// refuse it; instead the request is parked for Musubi's `/authorize` page,
// which shows the deletion screen, and the relying party learns nothing until
// the person acts: a refusal identical to a Cancel, or a code after a keep.
// ---------------------------------------------------------------------------
describe("GET /authorize for an account whose deletion is pending", () => {
  /** What the soft delete leaves on the account: `deleted_at` set. */
  const tombstoneEveryAccount = (h: Harness) =>
    h.sqlite.run("UPDATE accounts SET deleted_at = ?", [Math.floor(Date.now() / 1000)]);

  const count = (h: Harness, table: "oauth_consents" | "oauth_authorization_codes") =>
    (h.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  /** The browser goes to Musubi's page with a parked request, never to the relying party. */
  const expectParked = (res: Response) => {
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/authorize");
    expect(loc.searchParams.get("request")).toMatch(/^oar_[a-f0-9]{12}$/);
    // The URL lands in the person's own history: it does not name the deletion.
    expect(loc.searchParams.get("reason")).toBe("consent");
    expect(loc.searchParams.get("code")).toBeNull();
    expect(loc.searchParams.get("error")).toBeNull();
    expect(res.headers.get("set-cookie")).toContain(`osn_${loc.searchParams.get("request")}=oab_`);
  };

  it("parks a first-party request on a first visit, writing no consent and no code", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-first@example.com", "pd_first");
    tombstoneEveryAccount(h);

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expectParked(res);
    expect(count(h, "oauth_consents")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

  it("parks the request where a consent is on record, writing no code", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-consent@example.com", "pd_consent");
    // Signed in to the app while the account was live: consent recorded.
    const live = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));
    expect(new URL(live.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);
    expect(count(h, "oauth_consents")).toBe(1);
    const codesBefore = count(h, "oauth_authorization_codes");
    tombstoneEveryAccount(h);

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expectParked(res);
    expect(count(h, "oauth_consents")).toBe(1);
    expect(count(h, "oauth_authorization_codes")).toBe(codesBefore);
  });

  it("answers prompt=none exactly as it answers a browser with no session", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-silent@example.com", "pd_silent");
    tombstoneEveryAccount(h);
    const silent = authorizeUrl({ ...goodParams, prompt: "none" });

    const pending = await h.app.handle(new Request(silent, { headers: { cookie } }));
    const signedOut = await h.app.handle(new Request(silent));

    expect(pending.status).toBe(302);
    // Byte for byte: a silent probe cannot tell this account from no session.
    expect(pending.headers.get("location")).toBe(signedOut.headers.get("location"));
    expect(new URL(pending.headers.get("location")!).searchParams.get("error")).toBe(
      "login_required",
    );
    expect(pending.headers.get("set-cookie")).toBeNull();
    expect(count(h, "oauth_consents")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

  // `max_age` answers a live session "older than the requested max_age", so a
  // silent probe with `max_age=0` would tell a session from none, and a second
  // without it would then single out the pending account. Silent, the account
  // is read first, and a pending one answers as no session whatever `max_age`.
  it("answers prompt=none with max_age=0 exactly as it answers a browser with no session", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-maxage@example.com", "pd_maxage");
    ageSessions(h, 60);
    tombstoneEveryAccount(h);
    const silent = authorizeUrl({ ...goodParams, prompt: "none", max_age: "0" });

    const pending = await h.app.handle(new Request(silent, { headers: { cookie } }));
    const signedOut = await h.app.handle(new Request(silent));

    expect(pending.status).toBe(302);
    expect(pending.headers.get("location")).toBe(signedOut.headers.get("location"));
    expect(new URL(pending.headers.get("location")!).searchParams.get("error_description")).toBe(
      "No session",
    );
  });

  it("refuses the account's approval without spending the request, writing no consent and no code", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const session = await signIn(h, "pd-approve@example.com", "pd_approve");
    tombstoneEveryAccount(h);
    const { requestId, binding } = await startAuthorize(h, session);
    const cookie = `${session}; ${binding}`;
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const ctx = (await ctxRes.json()) as {
      pendingDeletion: boolean;
      profiles: { id: string }[];
    };
    expect(ctx.pendingDeletion).toBe(true);

    const res = await h.app.handle(approvalRequest(requestId, ctx.profiles[0]!.id, cookie));

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("access_denied");
    expect(count(h, "oauth_consents")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
    // Not claimed: the person can still keep the account and continue, or go back.
    const again = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    expect(again.status).toBe(200);
  });

  it("sends the relying party, on the way back, exactly the refusal a Cancel sends", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const session = await signIn(h, "pd-back@example.com", "pd_back");
    tombstoneEveryAccount(h);
    const { requestId, binding } = await startAuthorize(h, session);

    const res = await h.app.handle(declineRequest(requestId, `${session}; ${binding}`));

    expect(res.status).toBe(200);
    expectRefusalRedirect(((await res.json()) as { redirectTo: string }).redirectTo);
    expect(count(h, "oauth_consents")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

  // A page that does not read `pendingDeletion` shows such an account consent
  // with its profiles, and its Cancel posts a refusal: that must still reach
  // the relying party, since only an approval waits for a keep.
  it("lets the account's Cancel through, as the refusal every Cancel sends", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const session = await signIn(h, "pd-cancel@example.com", "pd_cancel");
    tombstoneEveryAccount(h);
    const { requestId, binding } = await startAuthorize(h, session);
    const cookie = `${session}; ${binding}`;
    const profileId = await firstProfileId(h, requestId, cookie);

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: false }),
      }),
    );

    expect(res.status).toBe(200);
    expectRefusalRedirect(((await res.json()) as { redirectTo: string }).redirectTo);
    expect(count(h, "oauth_consents")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
    const after = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    expect(after.status).toBe(404);
  });

  it("still renders an unregistered redirect_uri before anything else, setting no cookie", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-uri@example.com", "pd_uri");
    tombstoneEveryAccount(h);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, redirect_uri: "https://attacker.example/steal" }), {
        headers: { cookie },
      }),
    );

    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  it("still renders an unknown client before anything else, setting no cookie", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-client@example.com", "pd_client");
    tombstoneEveryAccount(h);

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, client_id: "cid_nope" }), { headers: { cookie } }),
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");
  });
});
