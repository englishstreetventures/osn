import { describe, it, expect, spyOn } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { DEV_OWNER_PROFILE_ID } from "@cire/db/seed";
import { createRateLimiter } from "@shared/rate-limit";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp, organiserAuthOptions } from "../src/app";
import type { AppOptions } from "../src/app";
import { createDb, seedDb } from "../src/db/setup";
import type { StripeClient } from "../src/services/stripe";
import type { StripeConnectOAuth } from "../src/services/stripe-connect-oauth";
import { appRequest, jsonBody, recordStatements, TEST_CF_IP } from "./test-helpers";
import { captureLogs } from "./test-helpers/capture-logs";
import { seedOrganiserSession } from "./test-helpers/organiser-session";
import { makeOsnTestAuth } from "./test-helpers/osn-token";

const db = createDb(":memory:");
const app = createApp(db, {
  webOrigin: "http://localhost:4321",
  allowedOrigins: ["http://localhost:4321", "http://localhost:4322"],
  claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
});

describe("CORS", () => {
  it("echoes an allowlisted Origin verbatim with credentials", async () => {
    const res = await appRequest(app, "/api/claim", {
      method: "POST",
      headers: { Origin: "http://localhost:4322", "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:4322");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });

  it("answers preflight with the requesting origin, never *", async () => {
    const res = await appRequest(app, "/api/claim", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:4321",
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:4321");
  });

  it("omits Access-Control-Allow-Origin for a disallowed origin", async () => {
    const res = await appRequest(app, "/api/claim", {
      method: "POST",
      headers: { Origin: "http://evil.example", "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

const committedToml = await Bun.file(new URL("../wrangler.toml", import.meta.url)).text();
const production = Bun.TOML.parse(committedToml) as {
  env: { production: { vars: { WEB_ORIGIN: string } } };
};
const portalOrigins = production.env.production.vars.WEB_ORIGIN.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const unreached = () => Effect.die(new Error("a CORS preflight never calls Stripe"));
const unreachedStripe: StripeClient = {
  createAccount: unreached,
  createAccountLink: unreached,
  retrieveAccount: unreached,
  createCheckoutSession: unreached,
  retrieveCheckoutSession: unreached,
};

const unreachedOAuth: StripeConnectOAuth = {
  clientId: "ca_walk",
  redirectUri: "https://api.test/api/organiser/stripe/oauth/callback",
  authorizeUrl: () => "https://connect.stripe.com/oauth/authorize",
  exchangeCode: unreached,
  deauthorize: unreached,
};

const deployedApp = createApp(createDb(":memory:"), {
  webOrigin: portalOrigins[0],
  allowedOrigins: portalOrigins,
  stripe: unreachedStripe,
  stripeConnectOAuth: unreachedOAuth,
  stripeWebhookSecret: "whsec_test_connect",
});

const CHECKLIST_TASK = "/api/organiser/weddings/w1/tasks/t1";

function preflight(path: string, origin: string, method = "PATCH"): Promise<Response> {
  return appRequest(deployedApp, path, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": method,
      "Access-Control-Request-Headers": "content-type",
    },
  });
}

function allowedMethods(res: Response): string[] {
  return (res.headers.get("Access-Control-Allow-Methods") ?? "")
    .split(",")
    .map((method) => method.trim())
    .filter(Boolean);
}

const patchPaths = deployedApp.routes
  .filter((route) => route.method === "PATCH")
  .map((route) => route.path.replace(/:[^/]+/g, "x"));

describe("CORS preflight for the deployed portal origins", () => {
  it("reads the production allowlist", () => {
    expect(portalOrigins.length).toBeGreaterThan(0);
    expect(patchPaths.length).toBeGreaterThan(0);
  });

  it.each(portalOrigins)("allows a PATCH preflight from %s", async (origin) => {
    const res = await preflight(CHECKLIST_TASK, origin);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(allowedMethods(res)).toContain("PATCH");
  });

  it.each(portalOrigins)("allows PATCH on every PATCH route from %s", async (origin) => {
    for (const path of patchPaths) {
      const res = await preflight(path, origin);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(allowedMethods(res)).toContain("PATCH");
    }
  });

  it("gives an unlisted origin's PATCH preflight no Access-Control-Allow-Origin", async () => {
    const res = await preflight(CHECKLIST_TASK, "https://evil.example");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it.each([
    `x://${portalOrigins[0]}`,
    "constructor",
    "__proto__",
    "toString",
    portalOrigins[0].replace("https://", "http://"),
    `${portalOrigins[0]}/`,
    portalOrigins[0].toUpperCase(),
  ])("gives a near-miss Origin %s no Access-Control-Allow-Origin", async (origin) => {
    const res = await preflight(CHECKLIST_TASK, origin);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("allows exactly the methods mounted routes answer, never a wildcard", async () => {
    const res = await preflight(CHECKLIST_TASK, portalOrigins[0]);
    const mounted = new Set(deployedApp.routes.map((route) => route.method));
    expect(allowedMethods(res).toSorted()).toEqual([...mounted].toSorted());
  });
});

const BEFORE_GUARD = new Set([
  "POST /api/csp-report/",
  "POST /internal/revoke-organiser-sessions",
  "POST /internal/erase-cire-data",
  "POST /internal/delete-vendor-listing",
  "POST /internal/deletion-records/replay",
  "POST /internal/ai/probe",
  "POST /internal/account-deletion-preview",
  "POST /internal/account-deleted",
  "POST /internal/account-export",
  "POST /api/rsvp-digest/stop",
  "POST /api/guest-comms/unsubscribe",
  "POST /api/guest-comms/confirm",
  "POST /api/invite/resolve",
]);
const EXEMPT = new Set(["POST /api/stripe/webhook"]);

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const writeRoutes = deployedApp.routes
  .filter((route) => WRITE_METHODS.has(route.method))
  .map((route) => `${route.method} ${route.path}`);

describe("the CSRF origin guard, across every mounted write route", () => {
  it("has every exception mounted", () => {
    for (const key of [...BEFORE_GUARD, ...EXEMPT]) expect(writeRoutes).toContain(key);
  });

  it("refuses a foreign Origin on every other write route", async () => {
    const refusal = JSON.stringify({ error: "forbidden", message: "Origin not allowed" });
    const admitted: string[] = [];
    for (const key of writeRoutes) {
      if (BEFORE_GUARD.has(key) || EXEMPT.has(key)) continue;
      const [method, path] = key.split(" ");
      const res = await appRequest(deployedApp, path.replace(/:[^/]+/g, "x"), {
        method,
        headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
        body: "{}",
      });
      const body = await res.text();
      if (res.status !== 403 || body !== refusal) admitted.push(`${key}: ${res.status}`);
    }
    expect(writeRoutes.length).toBeGreaterThan(BEFORE_GUARD.size + EXEMPT.size);
    expect(admitted).toEqual([]);
  });
});

describe("not-found handler", () => {
  it("returns the JSON 404 contract for unknown paths", async () => {
    const res = await appRequest(app, "/nope");
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "Not found" });
  });

  it("does not serve a public primary-wedding lookup", async () => {
    const res = await appRequest(app, "/api/primary-wedding");
    expect(res.status).toBe(404);
  });
});

function brokenClaimApp(): ReturnType<typeof createApp> {
  const brokenDb = createDb(":memory:");
  brokenDb.run(sql`DROP TABLE guest_account_links`);
  brokenDb.run(sql`DROP TABLE rsvps`);
  brokenDb.run(sql`DROP TABLE guest_events`);
  brokenDb.run(sql`DROP TABLE guests`);
  brokenDb.run(sql`DROP TABLE sessions`);
  brokenDb.run(sql`DROP TABLE families`);
  return createApp(brokenDb, {
    claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
  });
}

describe("unhandled errors", () => {
  it("returns a generic 500 body, not the internal error message", async () => {
    const res = await appRequest(brokenClaimApp(), "/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
    });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("logs the error name/code, not the raw error message", async () => {
    const out = await captureLogs(() =>
      appRequest(brokenClaimApp(), "/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
      }),
    );

    expect(out).toContain("unhandled request error");
    expect(out).toContain("name");
    expect(out).toContain("DrizzleQueryError");
    expect(out).toContain('"code":"unknown"');
    expect(out).not.toContain("no such table");
  });
});

describe("X-Content-Type-Options on every response the app builds", () => {
  const generous = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const headerApp = (options: AppOptions = {}) =>
    createApp(createDb(":memory:"), {
      claimLimiter: generous(),
      oidcStartLimiter: generous(),
      oidcSessionLimiter: generous(),
      ...options,
    });
  const claimPost = (origin = "http://localhost:4321"): RequestInit => ({
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
  });

  it.each<[string, () => ReturnType<typeof createApp>, string, RequestInit, number]>([
    ["a handler's JSON", () => headerApp(), "/api/auth/session", {}, 200],
    ["a gate's refusal", () => headerApp(), "/api/organiser/weddings", {}, 401],
    ["the not-found answer", () => headerApp(), "/nope", {}, 404],
    ["an unhandled error", brokenClaimApp, "/api/claim", claimPost(), 500],
    [
      "the origin guard's refusal",
      () => headerApp(),
      "/api/claim",
      claimPost("https://evil.example"),
      403,
    ],
    [
      "a CORS preflight",
      () => headerApp(),
      "/api/claim",
      {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:4321", "Access-Control-Request-Method": "POST" },
      },
      204,
    ],
    [
      "a limiter's refusal",
      () => headerApp({ claimLimiter: { check: () => false } }),
      "/api/claim",
      claimPost(),
      429,
    ],
    ["a Response a handler builds", () => headerApp(), "/api/auth/oidc/start", {}, 302],
  ])("%s", async (_name, build, path, init, status) => {
    const res = await appRequest(build(), path, init);
    expect(res.status).toBe(status);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("a refused request does no credential work", () => {
  const refusing = { check: () => false };
  const allowing = { check: () => true };
  const W = BOOTSTRAP_WEDDING_ID;

  type LimiterOption =
    | "inviteLimiter"
    | "vendorPortalLimiter"
    | "handleSearchLimiter"
    | "weddingCreateLimiter"
    | "previewLimiter"
    | "remintLimiter";

  const routes: {
    name: string;
    method: string;
    path: string;
    limiter: LimiterOption;
    gated: boolean;
    body?: unknown;
  }[] = [
    {
      name: "GET …/invite",
      method: "GET",
      path: `/api/organiser/weddings/${W}/invite`,
      limiter: "inviteLimiter",
      gated: true,
    },
    {
      name: "PUT …/invite/text",
      method: "PUT",
      path: `/api/organiser/weddings/${W}/invite/text`,
      limiter: "inviteLimiter",
      gated: true,
      body: {},
    },
    {
      name: "POST …/invite/faqs",
      method: "POST",
      path: `/api/organiser/weddings/${W}/invite/faqs`,
      limiter: "inviteLimiter",
      gated: true,
      body: {},
    },
    {
      name: "GET /api/vendor/orgs",
      method: "GET",
      path: "/api/vendor/orgs",
      limiter: "vendorPortalLimiter",
      gated: false,
    },
    {
      name: "POST /api/vendor/claims/:token/consume",
      method: "POST",
      path: "/api/vendor/claims/no-such-claim/consume",
      limiter: "vendorPortalLimiter",
      gated: false,
      body: { orgId: "org_probe" },
    },
    {
      name: "GET /api/organiser/handle-search",
      method: "GET",
      path: "/api/organiser/handle-search?q=ab",
      limiter: "handleSearchLimiter",
      gated: false,
    },
    {
      name: "POST /api/organiser/weddings",
      method: "POST",
      path: "/api/organiser/weddings",
      limiter: "weddingCreateLimiter",
      gated: false,
      body: { displayName: "Probe" },
    },
    {
      name: "POST …/preview-code",
      method: "POST",
      path: `/api/organiser/weddings/${W}/preview-code`,
      limiter: "previewLimiter",
      gated: true,
    },
    {
      name: "POST …/remint",
      method: "POST",
      path: `/api/organiser/weddings/${W}/remint`,
      limiter: "remintLimiter",
      gated: true,
      body: {},
    },
    {
      name: "POST …/families/:familyId/mark-shared",
      method: "POST",
      path: `/api/organiser/weddings/${W}/families/fam_probe/mark-shared`,
      limiter: "remintLimiter",
      gated: true,
    },
  ];

  async function organiserApp(limiter: LimiterOption, allowed: boolean, jwksUrl: string) {
    const seeded = createDb(":memory:");
    seedDb(seeded);
    const session = await seedOrganiserSession(seeded, DEV_OWNER_PROFILE_ID);
    const options: AppOptions = { osnJwksUrl: jwksUrl };
    options[limiter] = allowed ? allowing : refusing;
    return { routeApp: createApp(seeded, options), routeDb: seeded, session };
  }

  function send(
    routeApp: ReturnType<typeof createApp>,
    route: (typeof routes)[number],
    headers: Record<string, string>,
  ) {
    return appRequest(routeApp, route.path, {
      method: route.method,
      headers:
        route.body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
      body: route.body === undefined ? undefined : JSON.stringify(route.body),
    });
  }

  async function withFetchSpy(body: (fetches: ReturnType<typeof spyOn>) => Promise<void>) {
    const fetches = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "unavailable" }, { status: 503 }),
    );
    try {
      await body(fetches);
    } finally {
      fetches.mockRestore();
    }
  }

  const freshJwksUrl = () => `http://osn.test/${crypto.randomUUID()}/jwks.json`;

  for (const route of routes) {
    describe(route.name, () => {
      it("refuses an organiser session cookie before any query", async () => {
        const { routeApp, routeDb, session } = await organiserApp(
          route.limiter,
          false,
          freshJwksUrl(),
        );
        const statements = recordStatements(routeDb);
        const res = await send(routeApp, route, { cookie: `cire_org_session=${session}` });
        expect(res.status).toBe(429);
        expect(statements).toEqual([]);
      });

      it("control: let through, the cookie costs the session lookup and the gate", async () => {
        const { routeApp, routeDb, session } = await organiserApp(
          route.limiter,
          true,
          freshJwksUrl(),
        );
        const statements = recordStatements(routeDb);
        const res = await send(routeApp, route, { cookie: `cire_org_session=${session}` });
        expect(res.status).not.toBe(429);
        expect(statements[0]?.sql).toMatch(/from "organiser_sessions"/);
        if (route.gated) {
          expect(statements.slice(1).some((s) => /"wedding_hosts"/.test(s.sql))).toBe(true);
        }
      });

      it("refuses a bearer token before its keys are fetched", async () => {
        const auth = await makeOsnTestAuth();
        await withFetchSpy(async (fetches) => {
          const { routeApp, routeDb } = await organiserApp(route.limiter, false, freshJwksUrl());
          const statements = recordStatements(routeDb);
          const res = await send(routeApp, route, {
            Authorization: `Bearer ${await auth.sign(DEV_OWNER_PROFILE_ID)}`,
          });
          expect(res.status).toBe(429);
          expect(fetches).not.toHaveBeenCalled();
          expect(statements).toEqual([]);
        });
      });

      it("control: let through, the bearer token costs one fetch of its keys", async () => {
        const auth = await makeOsnTestAuth();
        await withFetchSpy(async (fetches) => {
          const jwksUrl = freshJwksUrl();
          const { routeApp } = await organiserApp(route.limiter, true, jwksUrl);
          const res = await send(routeApp, route, {
            Authorization: `Bearer ${await auth.sign(DEV_OWNER_PROFILE_ID)}`,
          });
          expect(res.status).toBe(401);
          expect(fetches).toHaveBeenCalledTimes(1);
          expect(String(fetches.mock.calls[0]?.[0])).toBe(jwksUrl);
        });
      });
    });
  }

  type GuestLimiterOption = "rsvpLimiter" | "claimSessionLimiter" | "plusOneLimiter";

  const guestRoutes: {
    name: string;
    method: string;
    path: string;
    limiter: GuestLimiterOption;
    body?: unknown;
  }[] = [
    { name: "POST /api/rsvp", method: "POST", path: "/api/rsvp", limiter: "rsvpLimiter", body: {} },
    {
      name: "POST /api/claim/member",
      method: "POST",
      path: "/api/claim/member",
      limiter: "claimSessionLimiter",
      body: { guestId: "gst_probe" },
    },
    {
      name: "DELETE /api/claim/member",
      method: "DELETE",
      path: "/api/claim/member",
      limiter: "claimSessionLimiter",
    },
    {
      name: "PUT /api/claim/member/email",
      method: "PUT",
      path: "/api/claim/member/email",
      limiter: "claimSessionLimiter",
      body: { memberGuestId: "gst_probe", email: "probe@example.test", consentVersion: "x" },
    },
    {
      name: "DELETE /api/claim/member/email",
      method: "DELETE",
      path: "/api/claim/member/email",
      limiter: "claimSessionLimiter",
      body: { memberGuestId: "gst_probe" },
    },
    {
      name: "PUT /api/plus-one/:guestId",
      method: "PUT",
      path: "/api/plus-one/gst_probe",
      limiter: "plusOneLimiter",
      body: {},
    },
    {
      name: "DELETE /api/plus-one/:guestId",
      method: "DELETE",
      path: "/api/plus-one/gst_probe",
      limiter: "plusOneLimiter",
    },
  ];

  async function claimedGuestApp(limiters: Partial<AppOptions>) {
    const guestDb = createDb(":memory:");
    seedDb(guestDb);
    const guestApp = createApp(guestDb, {
      stripe: unreachedStripe,
      stripeWebhookSecret: "whsec_test_connect",
      claimLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
      ...limiters,
    });
    const claim = await appRequest(guestApp, "/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
    });
    const token = /cire_session=([^;]+)/.exec(claim.headers.get("set-cookie") ?? "")?.[1];
    expect(token).toBeTruthy();
    return { guestApp, guestDb, cookie: `cire_session=${token}` };
  }

  async function guestRequest(route: (typeof guestRoutes)[number], allowed: boolean) {
    const { guestApp, guestDb, cookie } = await claimedGuestApp({
      [route.limiter]: allowed ? allowing : refusing,
    });
    const statements = recordStatements(guestDb);
    const res = await appRequest(guestApp, route.path, {
      method: route.method,
      headers:
        route.body === undefined ? { cookie } : { cookie, "Content-Type": "application/json" },
      body: route.body === undefined ? undefined : JSON.stringify(route.body),
    });
    return { res, statements };
  }

  for (const route of guestRoutes) {
    describe(route.name, () => {
      it("refuses a claimed guest's session cookie before any query", async () => {
        const { res, statements } = await guestRequest(route, false);
        expect(res.status).toBe(429);
        expect(statements).toEqual([]);
      });

      it("control: let through, the cookie costs the session lookup", async () => {
        const { res, statements } = await guestRequest(route, true);
        expect(res.status).not.toBe(429);
        expect(statements[0]?.sql).toMatch(/from "sessions"/);
      });
    });
  }

  describe("POST /api/invite/:slug/registry/contribute checks the session before its limiter", () => {
    const CONTRIBUTE = "/api/invite/cire-wedding/registry/contribute";

    async function contributeApp() {
      const asked: string[] = [];
      const registryContributeLimiter = {
        check: (key: string) => {
          asked.push(key);
          return false;
        },
      };
      return { asked, ...(await claimedGuestApp({ registryContributeLimiter })) };
    }

    const contribute = (guestApp: ReturnType<typeof createApp>, headers: Record<string, string>) =>
      appRequest(guestApp, CONTRIBUTE, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ amount: "50", currency: "AUD" }),
      });

    it("answers a caller with no cookie 401 without asking the limiter", async () => {
      const { guestApp, guestDb, asked } = await contributeApp();
      const statements = recordStatements(guestDb);
      const res = await contribute(guestApp, {});
      expect(res.status).toBe(401);
      expect(await jsonBody(res)).toEqual({ error: "Unauthorized" });
      expect(asked).toEqual([]);
      expect(statements).toEqual([]);
    });

    it("answers a cookie that names no session 401 after its lookup, without asking the limiter", async () => {
      const { guestApp, guestDb, asked } = await contributeApp();
      const statements = recordStatements(guestDb);
      const res = await contribute(guestApp, { cookie: "cire_session=no-such-session" });
      expect(res.status).toBe(401);
      expect(await jsonBody(res)).toEqual({ error: "Unauthorized" });
      expect(asked).toEqual([]);
      expect(statements).toHaveLength(1);
      expect(statements[0]?.sql).toMatch(/from "sessions"/);
    });

    it("refuses a claimed guest 429 after the session lookup, with nothing read after it", async () => {
      const { guestApp, guestDb, cookie, asked } = await contributeApp();
      const statements = recordStatements(guestDb);
      const res = await contribute(guestApp, { cookie });
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(asked).toEqual([TEST_CF_IP]);
      expect(statements).toHaveLength(1);
      expect(statements[0]?.sql).toMatch(/from "sessions"/);
    });

    it("lets the guest site read how long a refused guest must wait", async () => {
      const { guestApp, cookie } = await contributeApp();
      const Origin = "http://localhost:4321";
      const res = await contribute(guestApp, { cookie, Origin });
      expect(res.status).toBe(429);
      expect(res.headers.get("access-control-allow-origin")).toBe(Origin);
      const exposed = res.headers.get("access-control-expose-headers") ?? "";
      expect(exposed.toLowerCase().split(/,\s*/)).toContain("retry-after");
    });

    it("refuses a claimed guest with no resolvable address 429, without asking the limiter", async () => {
      const { guestApp, cookie, asked } = await contributeApp();
      const res = await contribute(guestApp, { cookie, "cf-connecting-ip": "not-an-ip" });
      expect(res.status).toBe(429);
      expect(asked).toEqual([]);
    });
  });
});

describe("organiserAuthOptions", () => {
  it("sets secureCookies strictly from https webOrigin", () => {
    expect(organiserAuthOptions(db, {}).secureCookies).toBe(false);
    expect(organiserAuthOptions(db, { webOrigin: "http://localhost:4321" }).secureCookies).toBe(
      false,
    );
    expect(organiserAuthOptions(db, { webOrigin: "https://invite.cire.test" }).secureCookies).toBe(
      true,
    );
  });
});
