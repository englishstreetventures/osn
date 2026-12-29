import { createHash } from "node:crypto";

import type { Db } from "@osn/db/service";
import { makeLogEmailLive, type RecordedEmail } from "@shared/email";
import { Effect, Layer } from "effect";
import { describe, it, expect, beforeAll, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps } from "../../src/build-deps";
import type { CeremonyStore } from "../../src/lib/ceremony-store";
import { now, toEpochSeconds } from "../../src/lib/clock";
import { createDurableCeremonyStore } from "../../src/lib/coordination/durable";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import * as metrics from "../../src/metrics";
import { osnLoggerLayer } from "../../src/observability";
import { createDefaultAuthRateLimiters } from "../../src/routes/auth/limiters";
import { AUTHORIZE_ERROR_HEADERS, renderAuthorizeErrorPage } from "../../src/routes/auth/oidc";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import { createTestLayerWithSqlite } from "../helpers/db";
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

interface HandlesRequests {
  handle: (request: Request) => Promise<Response>;
}

interface Harness {
  app: ReturnType<typeof createAuthRoutes>;
  recorded: () => readonly RecordedEmail[];
  seedClient: (overrides?: Partial<SeedClient>) => void;
  sqlite: ReturnType<typeof createTestLayerWithSqlite>["sqlite"];
  layer: ReturnType<typeof createTestLayerWithSqlite>["layer"];
}

interface SeedClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  clientSecretHash: string | null;
  firstParty: boolean;
  app: string | null;
}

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
    app: null,
    ...overrides,
  };
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at, app)
     VALUES (?, ?, ?, NULL, ?, ?, ?, 'openid profile email', ?, ?, NULL, ?)`,
    [
      `oc_${c.clientId}`,
      c.clientId,
      c.name,
      JSON.stringify(c.redirectUris),
      c.clientSecretHash,
      new URL(c.redirectUris[0]).host,
      c.firstParty ? 1 : 0,
      toEpochSeconds(now()),
      c.app,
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

async function signIn(h: Harness, email: string, handle: string): Promise<string> {
  return (await register(h, email, handle)).cookie;
}

const onlyProfileId = (h: Harness): string => {
  const rows = h.sqlite.query<{ id: string }, []>("SELECT id FROM users").all();
  expect(rows).toHaveLength(1);
  return rows[0]!.id;
};

const revokeUrl = (profileId: string): string =>
  `http://localhost/oidc/connections/cid_rp?profileId=${profileId}`;

function addProfile(h: Harness, id: string): void {
  h.sqlite.run(
    `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
     SELECT ?, account_id, ?, 0, created_at + 60, updated_at FROM users WHERE is_default = 1`,
    [id, id.slice(4)],
  );
}

function turnOn(h: Harness, profileId: string, app: string): void {
  h.sqlite.run(
    `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at)
     VALUES (?, ?, ?, 'openid profile', 1)`,
    [`pap_${app}_${profileId}`, profileId, app],
  );
}

function ageSessions(h: Harness, seconds: number): void {
  h.sqlite.run(
    `UPDATE sessions SET created_at = created_at - ${seconds}, authenticated_at = COALESCE(authenticated_at, created_at) - ${seconds}`,
  );
}

function authorizeUrl(params: Record<string, string>): string {
  const url = new URL("http://localhost/authorize");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

const goodParams = {
  client_id: "cid_rp",
  redirect_uri: REDIRECT_URI,
  response_type: "code",
  scope: "openid profile",
  state: "st_123",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
};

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
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("This sign-in link is malformed or has expired");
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

  it("sends account_selection_required back, and counts it, for prompt=none with no one profile to pick", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "choose@example.com", "choose_user");
    addProfile(h, "usr_choose_second");
    const counted = vi.spyOn(metrics, "metricOidcAuthorize");

    const res = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), { headers: { cookie } }),
    );

    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT_URI);
    expect(loc.searchParams.get("error")).toBe("account_selection_required");
    expect(loc.searchParams.get("state")).toBe("st_123");
    expect(counted.mock.calls).toEqual([
      [{ result: "account_selection_required", clientKind: "first_party" }],
    ]);
    counted.mockRestore();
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
    const first = await h.app.handle(
      new Request(authorizeUrl(goodParams), { headers: { cookie } }),
    );
    expect(new URL(first.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);
    expect(
      h.sqlite.query("SELECT COUNT(*) AS n FROM profile_apps WHERE app = 'cid_rp'").get(),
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
  it("renders each known code's own copy, and never the code", () => {
    const invalidClient = renderAuthorizeErrorPage("invalid_client", "Musubi");
    expect(invalidClient).toContain("We don't recognise the app that sent you here");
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
      linkedProfileIds: string[];
    };
    expect(body.client.clientId).toBe("cid_rp");
    expect(body.client.firstParty).toBe(false);
    expect(body.client.redirectDomain).toBe("rp.example.com");
    expect(body.scopes).toEqual(["openid", "profile"]);
    expect(body.signedIn).toBe(true);
    expect(body.profiles).toHaveLength(1);
    expect(body.linkedProfileIds).toEqual([]);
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

  async function readContext(
    h: Harness,
    requestId: string,
    cookie: string,
  ): Promise<{
    status: number;
    body: { signedIn: boolean; profiles: { id: string }[]; linkedProfileIds: string[] };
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
        linkedProfileIds: string[];
      },
    };
  }

  it("lists the account's main profile first, then the others oldest first", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "mainctx@example.com", "mainctx_user");
    const main = h.sqlite.query("SELECT id FROM users").get() as { id: string };
    for (const [id, after] of [
      ["usr_000000000002", 60],
      ["usr_000000000001", 60],
      ["usr_000000000003", 0],
    ] as const) {
      h.sqlite.run(
        `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
         SELECT ?, account_id, ?, 0, created_at + ?, updated_at FROM users WHERE id = ?`,
        [id, id.slice(4), after, main.id],
      );
    }

    const { requestId, binding } = await startAuthorize(h, sessionCookie);
    const { body } = await readContext(h, requestId, `${sessionCookie}; ${binding}`);

    expect(body.profiles.map((p) => p.id)).toEqual([
      main.id,
      "usr_000000000003",
      "usr_000000000001",
      "usr_000000000002",
    ]);
  });

  it("names the profile the app is on for, and only for that client", async () => {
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

    const again = await startAuthorize(h, sessionCookie, { ...goodParams, prompt: "consent" });
    const linked = await readContext(h, again.requestId, `${sessionCookie}; ${again.binding}`);
    expect(linked.status).toBe(200);
    expect(linked.body.profiles).toHaveLength(1);
    expect(linked.body.linkedProfileIds).toEqual([linked.body.profiles[0]!.id]);
    expect(linked.body.linkedProfileIds).toEqual([first.profileId]);

    const other = await startAuthorize(h, sessionCookie, {
      ...goodParams,
      client_id: "cid_other",
    });
    const unlinked = await readContext(h, other.requestId, `${sessionCookie}; ${other.binding}`);
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.profiles).toHaveLength(1);
    expect(unlinked.body.linkedProfileIds).toEqual([]);
  });

  it.each([
    ["one profile, names that one", ["usr_arrival_second"]],
    ["two, names both, the main one first", ["main", "usr_arrival_second"]],
  ] as const)("for a person who signs in on the way with the app on for %s", async (_, on) => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);
    const sessionCookie = await signIn(h, "arrival@example.com", "arrival_user");
    const main = onlyProfileId(h);
    addProfile(h, "usr_arrival_second");
    const linked = on.map((id) => (id === "main" ? main : id));
    for (const id of linked) turnOn(h, id, "cid_rp");
    addProfile(h, "usr_arrival_third");
    turnOn(h, "usr_arrival_third", "cid_rp");
    h.sqlite.run("UPDATE profile_apps SET disabled_at = 2 WHERE profile_id = ?", [
      "usr_arrival_third",
    ]);

    const ctx = await readContext(h, requestId, `${sessionCookie}; ${binding}`);

    expect(ctx.body.signedIn).toBe(true);
    expect(ctx.body.profiles.map((p) => p.id)).toEqual([
      main,
      "usr_arrival_second",
      "usr_arrival_third",
    ]);
    expect(ctx.body.linkedProfileIds).toEqual(linked);
  });

  it.each([
    ["its app", { app: "cire" }, {}],
    ["the configured client id", { app: null }, { cireOidcClientId: "cid_rp" }],
  ] as const)(
    "lists the main profile alone for cire, known by %s, pending deletion too",
    async (_, client, override) => {
      const h = setup(override);
      h.seedClient({ firstParty: true, ...client });
      const sessionCookie = await signIn(h, "cirectx@example.com", "cirectx_user");
      const main = onlyProfileId(h);
      addProfile(h, "usr_cirectx_second");
      addProfile(h, "usr_cirectx_third");
      const { requestId, binding } = await startAuthorize(h, sessionCookie, {
        ...goodParams,
        prompt: "select_account",
      });
      const cookie = `${sessionCookie}; ${binding}`;

      const live = await readContext(h, requestId, cookie);
      h.sqlite.run("UPDATE accounts SET deleted_at = 1");
      const pending = await readContext(h, requestId, cookie);

      expect(live.body.profiles.map((p) => p.id)).toEqual([main]);
      expect(live.body.linkedProfileIds).toEqual([]);
      expect(pending.body.profiles.map((p) => p.id)).toEqual([main]);
    },
  );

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
    expect(ctx.body.linkedProfileIds).toEqual([]);
  });

  it("reads a session cookie that names no session as signed out", async () => {
    const h = setup();
    h.seedClient();
    const { requestId, binding } = await startAuthorize(h, null);

    const ctx = await readContext(h, requestId, `osn_session=garbage; ${binding}`);
    expect(ctx.status).toBe(200);
    expect(ctx.body.signedIn).toBe(false);
    expect(ctx.body.profiles).toEqual([]);
    expect(ctx.body.linkedProfileIds).toEqual([]);
  });
});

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
    expect(res.headers.get("location")).toBeNull();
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
    expect(res.headers.get("set-cookie")).toContain(`osn_${requestId}=;`);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("sends a refusal to the app and spends the request when no consent screen was shown", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "unseen@example.com", "unseen_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    const decide = () =>
      h.app.handle(
        new Request("http://localhost/authorize/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ requestId, profileId, approved: false, consentShown: false }),
        }),
      );

    const res = await decide();
    expect(res.status).toBe(200);
    const { redirectTo } = (await res.json()) as { redirectTo: string };
    expect(new URL(redirectTo).searchParams.get("error")).toBe("access_denied");
    const again = await decide();
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("answers invalid_client when the app is disabled before an answer with no consent screen", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "gone@example.com", "gone_user");
    const { requestId, profileId, cookie } = await parkRequest(h, sessionCookie);
    h.sqlite.run("UPDATE oauth_clients SET disabled_at = 1 WHERE client_id = 'cid_rp'");

    const res = await h.app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ requestId, profileId, approved: true, consentShown: false }),
      }),
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_client");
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

const DECLINE_URL = "http://localhost/authorize/decline";
const UNKNOWN_REQUEST_ID = "oar_ffffffffffff";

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

async function firstProfileId(h: Harness, requestId: string, cookie: string): Promise<string> {
  const res = await h.app.handle(
    new Request(`http://localhost/authorize/context?request=${requestId}`, { headers: { cookie } }),
  );
  const { profiles } = (await res.json()) as { profiles: { id: string }[] };
  return profiles[0]!.id;
}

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
    expect(res.headers.get("location")).toBeNull();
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

    for (const cookie of [null, b.binding, `osn_${a.requestId}=${secretOf(b.binding)}`]) {
      const res = await h.app.handle(declineRequest(a.requestId, cookie));
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(unknownBody);
      expect(res.headers.get("set-cookie")).toBeNull();
    }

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

    vi.setSystemTime(now().epochMilliseconds + 601_000);
    const res = await (async () => {
      try {
        return await h.app.handle(declineRequest(requestId, binding));
      } finally {
        vi.useRealTimers();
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
    expect(h.sqlite.query("SELECT 1 FROM profile_apps").all()).toEqual([]);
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
    const hourAgo = toEpochSeconds(now()) - 3600;
    h.sqlite.run("UPDATE sessions SET last_used_at = ?", [hourAgo]);
    const lastUsed = () => h.sqlite.query("SELECT last_used_at FROM sessions").all();

    const res = await h.app.handle(declineRequest(requestId, `${session}; ${binding}`));

    expect(res.status).toBe(200);
    expect(lastUsed()).toEqual([{ last_used_at: hourAgo }]);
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

    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("temporarily_unavailable");
    expect(res.headers.get("set-cookie")).toBeNull();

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

const FULL_APP_IP = { "x-forwarded-for": "203.0.113.7" };
const ALLOWED_ORIGIN = "http://localhost:1422";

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
    expect((await send(ALLOWED_ORIGIN)).status).toBe(400);
  });

  it("drops approved and profileId from the body on the Workers handler, declines, and mints nothing", async () => {
    const { app, sqlite } = await buildFullApp();
    const { requestId, binding } = await startAuthorize({ app }, null, goodParams, FULL_APP_IP);
    const response = await app.handle(
      declineRequest(requestId, binding, {
        headers: { ...FULL_APP_IP, origin: ALLOWED_ORIGIN },
        extra: { approved: true, profileId: "usr_x" },
      }),
    );
    expect(response.status).toBe(200);
    const url = new URL(((await response.json()) as { redirectTo: string }).redirectTo);
    expect(url.origin + url.pathname).toBe(REDIRECT_URI);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("code")).toBeNull();
    expect(sqlite.query("SELECT 1 FROM oauth_authorization_codes").all()).toEqual([]);
  });
});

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

  it("says the address it sends is proven, which the relying parties ask for before they keep it", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "proven@example.com", "proven_user");
    const authRes = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, scope: "openid profile email" }), {
        headers: { cookie },
      }),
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
    const { id_token } = (await res.json()) as { id_token: string };
    const claims = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString("utf8"));
    expect(claims).toMatchObject({ email: "proven@example.com", email_verified: true });
  });

  it("carries the real profile id to a first-party client alongside the pairwise sub", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "fp@example.com", "fp_user");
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
    expect(claims.auth_time).toBeLessThanOrEqual(toEpochSeconds(now()) - 7000);
  });

  it("prompt=login parked signed-out still demands a fresh session at decision", async () => {
    const h = setup();
    h.seedClient();
    const sessionCookie = await signIn(h, "strip@example.com", "strip_user");
    ageSessions(h, 60);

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
      new Request(revokeUrl(onlyProfileId(h)), {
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

    const again = await h.app.handle(
      new Request(revokeUrl(onlyProfileId(h)), {
        method: "DELETE",
        headers: authed,
      }),
    );
    expect(again.status).toBe(404);
  });

  it.each([
    ["no profileId", "http://localhost/oidc/connections/cid_rp"],
    ["a profileId over 64 characters", revokeUrl(`usr_${"a".repeat(61)}`)],
  ])("refuses a revoke with %s, and changes nothing", async (_, url) => {
    const h = setup();
    h.seedClient();
    const accessToken = await linkAccount(h, "bare@example.com", "bare_user");

    const res = await h.app.handle(
      new Request(url, {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );

    expect(res.status).toBe(422);
    expect(h.sqlite.query("SELECT disabled_at FROM profile_apps").all()).toEqual([
      { disabled_at: null },
    ]);
    expect(h.sqlite.query("SELECT 1 FROM oauth_authorization_codes").all()).toHaveLength(1);
  });

  it("answers 404 to a revoke that names another account's profile, and changes nothing", async () => {
    const h = setup();
    h.seedClient();
    await linkAccount(h, "holder@example.com", "holder_user");
    const holder = onlyProfileId(h);
    const { accessToken } = await register(h, "nosy@example.com", "nosy_user");

    const res = await h.app.handle(
      new Request(revokeUrl(holder), {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );

    expect(res.status).toBe(404);
    expect(h.sqlite.query("SELECT profile_id, disabled_at FROM profile_apps").all()).toEqual([
      { profile_id: holder, disabled_at: null },
    ]);
  });

  it("revokes for the profile the request names, not the one the caller is signed in as", async () => {
    const h = setup();
    h.seedClient();
    const { accessToken } = await register(h, "names@example.com", "names_user");
    const main = onlyProfileId(h);
    addProfile(h, "usr_names_second");
    turnOn(h, main, "cid_rp");
    turnOn(h, "usr_names_second", "cid_rp");

    const res = await h.app.handle(
      new Request(revokeUrl("usr_names_second"), {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    );

    expect(res.status).toBe(200);
    expect(
      h.sqlite.query("SELECT profile_id FROM profile_apps WHERE disabled_at IS NULL").all(),
    ).toEqual([{ profile_id: main }]);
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

    const before = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "none" }), {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(new URL(before.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);

    const revoked = await h.app.handle(
      new Request(revokeUrl(onlyProfileId(h)), {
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
      new Request(revokeUrl(onlyProfileId(h)), {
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

    h.sqlite.run("UPDATE profile_apps SET disabled_at = 1 WHERE app = 'cid_rp'");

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

describe("approving an app that has a record already", () => {
  async function approve(
    h: Harness,
    sessionCookie: string,
    params: Record<string, string>,
    profileId?: string,
    consentShown?: boolean,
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
        body: JSON.stringify({
          requestId,
          profileId: profileId ?? profiles[0]!.id,
          approved: true,
          ...(consentShown !== undefined && { consentShown }),
        }),
      }),
    );
  }

  it("counts an approval that turns the app on for a profile, and no repeat of one", async () => {
    const h = setup();
    h.seedClient();
    const { cookie } = await register(h, "tally@example.com", "tally_user");
    const main = onlyProfileId(h);
    addProfile(h, "usr_tally_second");
    const params = { ...goodParams, prompt: "select_account" };
    const counted = vi.spyOn(metrics, "metricOidcConsentGranted");

    for (const profileId of [main, main, "usr_tally_second"]) {
      // eslint-disable-next-line no-await-in-loop -- one approval after the other
      expect((await approve(h, cookie, params, profileId)).status).toBe(200);
    }

    expect((await approve(h, cookie, params, main, false)).status).toBe(200);

    expect(counted.mock.calls).toEqual([["third_party"], ["third_party"]]);
    counted.mockRestore();
  });

  it("widens the stored scope to the union on a second approval", async () => {
    const h = setup();
    h.seedClient();
    const { cookie: sessionCookie, accessToken } = await register(
      h,
      "widen@example.com",
      "widen_user",
    );

    expect((await approve(h, sessionCookie, { ...goodParams, scope: "openid" })).status).toBe(200);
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

  it("turns the app on again after a revoke, and silent requests succeed", async () => {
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
          new Request(revokeUrl(onlyProfileId(h)), {
            method: "DELETE",
            headers: authed,
          }),
        )
      ).status,
    ).toBe(200);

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

  it("an approval after a revoke grants only what was just approved", async () => {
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

    await approveScope(goodParams);
    await h.app.handle(
      new Request(revokeUrl(onlyProfileId(h)), {
        method: "DELETE",
        headers: authed,
      }),
    );
    await approveScope({ ...goodParams, scope: "openid" });

    const listRes = await h.app.handle(
      new Request("http://localhost/oidc/connections", { headers: authed }),
    );
    const { connections } = (await listRes.json()) as { connections: { scope: string }[] };
    expect(connections[0]!.scope).toBe("openid");
  });
});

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

    expect(new URL(withRecovery.headers.get("location")!).searchParams.get("reason")).toBe("login");
    expect(new URL(withNothing.headers.get("location")!).searchParams.get("reason")).toBe("login");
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

    const created = await h.app.handle(
      new Request(authorizeUrl({ ...goodParams, prompt: "create" }), {
        headers: { cookie: s.cookie },
      }),
    );
    expect(new URL(created.headers.get("location")!).searchParams.get("code")).toBeNull();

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

describe("GET /authorize for an account whose deletion is pending", () => {
  const tombstoneEveryAccount = (h: Harness) =>
    h.sqlite.run("UPDATE accounts SET deleted_at = ?", [toEpochSeconds(now())]);

  const count = (h: Harness, table: "profile_apps" | "oauth_authorization_codes") =>
    (h.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  const expectParked = (res: Response) => {
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/authorize");
    expect(loc.searchParams.get("request")).toMatch(/^oar_[a-f0-9]{12}$/);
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
    expect(count(h, "profile_apps")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

  it("parks the request where a consent is on record, writing no code", async () => {
    const h = setup();
    h.seedClient({ firstParty: true });
    const cookie = await signIn(h, "pd-consent@example.com", "pd_consent");
    const live = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));
    expect(new URL(live.headers.get("location")!).searchParams.get("code")).toMatch(/^cod_/);
    expect(count(h, "profile_apps")).toBe(1);
    const codesBefore = count(h, "oauth_authorization_codes");
    tombstoneEveryAccount(h);

    const res = await h.app.handle(new Request(authorizeUrl(goodParams), { headers: { cookie } }));

    expectParked(res);
    expect(count(h, "profile_apps")).toBe(1);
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
    expect(pending.headers.get("location")).toBe(signedOut.headers.get("location"));
    expect(new URL(pending.headers.get("location")!).searchParams.get("error")).toBe(
      "login_required",
    );
    expect(pending.headers.get("set-cookie")).toBeNull();
    expect(count(h, "profile_apps")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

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
    turnOn(h, onlyProfileId(h), "cid_rp");
    const ctxRes = await h.app.handle(
      new Request(`http://localhost/authorize/context?request=${requestId}`, {
        headers: { cookie },
      }),
    );
    const ctx = (await ctxRes.json()) as {
      pendingDeletion: boolean;
      profiles: { id: string }[];
      linkedProfileIds: string[];
    };
    expect(ctx.pendingDeletion).toBe(true);
    expect(ctx.linkedProfileIds).toEqual([]);
    h.sqlite.run("DELETE FROM profile_apps");

    const res = await h.app.handle(approvalRequest(requestId, ctx.profiles[0]!.id, cookie));

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("access_denied");
    expect(count(h, "profile_apps")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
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
    expect(count(h, "profile_apps")).toBe(0);
    expect(count(h, "oauth_authorization_codes")).toBe(0);
  });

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
    expect(count(h, "profile_apps")).toBe(0);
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
