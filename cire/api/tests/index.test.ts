import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";

import { directoryVendors, vendorEnquiries, vendors, weddingHosts, weddings } from "@cire/db";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { installWorkersTracing } from "@shared/observability/tracing";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Miniflare } from "miniflare";

import { probeRequests, type ProbeRequest } from "../scripts/d1-latency-probe";
import { D1_SESSION_CONSTRAINT } from "../src/db/d1-session";
import { createD1Db } from "../src/db/index";
import { DDL } from "../src/db/setup";
import handler from "../src/index";
import { DAILY_CRON, HAND_BACK_CRON } from "../src/lib/crons";
import { CIRE_METRICS } from "../src/metrics";
import type { BillingBinding } from "../src/services/billing";
import * as osnBridge from "../src/services/osn-bridge";
import { RECONCILE_STOP_KEY } from "../src/services/r2-reconcile";
import { type GiftSummaryNotice, retentionService } from "../src/services/retention";
import { jsonBody } from "./test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "./test-helpers/billing-binding";
import { captureLogs } from "./test-helpers/capture-logs";
import { ddlStatements } from "./test-helpers/ddl-statements";
import { counterValue } from "./test-helpers/metrics-harness";
import { seedOrganiserSession } from "./test-helpers/organiser-session";
import { KID_SECRET, osnArc as osnArcStandIn } from "./test-helpers/osn-arc";
import { ownerSeat } from "./test-helpers/wedding";

// Boot-time behaviour of the Worker entry point. The organiser dashboard must
// serve ANY authenticated OSN user with NO special bootstrap config — there is
// no global boot gate, and no deployed env needs `BOOTSTRAP_OWNER_PROFILE_ID`
// to name a real `usr_*`. These tests boot the real `handler.fetch` against a
// workerd-backed D1 (Miniflare) in a deployed-tier env (`OSN_ENV=production`)
// with NO bootstrap owner set and assert the app boots + routes — i.e. it
// never fail-closes at the edge with a 503 for the missing var.
//
// The tier travels on the `env` BINDING, not `process.env` — on workerd
// `process.env` is unpopulated during module evaluation and only fills lazily,
// so `index.ts` reads `env.OSN_ENV`. These tests therefore set the tier in the
// env object passed to `handler.fetch`, and clear `process.env.OSN_ENV` in
// `beforeAll`, so each case's tier comes from its binding alone, as on workerd.

let mf: Miniflare;
let DB: D1Database;
let DB_REALTIME: D1Database;
let savedOsnEnv: string | undefined;

const MF_HOOK_TIMEOUT_MS = 30_000;

// The start of the line a Worker logs when its OSN_ENV names no tier.
const UNNAMED_TIER = "OSN_ENV is absent or names no tier";

// A stand-in for the native Workers rate-limit binding — matches
// `WorkersRateLimitBinding` (`{ limit({ key }): Promise<{ success }> }`).
// `success: true` = never limited, which is all these boot tests need.
const fakeRateLimiter = { limit: async () => ({ success: true }) };

const BASE_ENV = {
  // Deployed tier, carried on the binding exactly as wrangler's [env.*.vars]
  // deliver it. `isDeployedTier()` reads only `local` as local; absent or any
  // other value is deployed.
  OSN_ENV: "production",
  WEB_ORIGIN: "https://app.example.com",
  OSN_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
  OSN_ISSUER_URL: "https://id.example.com",
  OSN_AUDIENCE: "osn-access",
  // Deployed-tier boots now REQUIRE the claim rate-limit binding (fail-closed);
  // supply it so these tests exercise the happy boot path, not the guard.
  CLAIM_RATE_LIMITER: fakeRateLimiter,
};

// Minimal concrete stand-in for the ambient `Span` abstract class. The handler
// installs `ctx.tracing` as the Workers trace mirror, so every Effect span a
// boot runs opens one of these; `isTraced` false makes the mirror end it at
// once, so the stand-in records nothing.
class StubSpan {
  get isTraced(): boolean {
    return false;
  }
  setAttribute(_key: string, _value: boolean | number | string): this {
    return this;
  }
  setAttributes(_attributes: Record<string, boolean | number | string | undefined>): this {
    return this;
  }
  // The members below are typed off `Span` rather than restated, so a daily
  // types release that changes a signature fails here instead of drifting.
  // Nothing in the boot path reads a span's context, renames it, sets its
  // status, links it or records an exception, so each does nothing; the
  // context is the all-zero one W3C trace context defines as invalid.
  spanContext(): ReturnType<Span["spanContext"]> {
    return { traceId: "0".repeat(32), spanId: "0".repeat(16), traceFlags: 0 };
  }
  updateName(_name: string): this {
    return this;
  }
  setStatus(_status: Parameters<Span["setStatus"]>[0]): this {
    return this;
  }
  addLink(_link: Parameters<Span["addLink"]>[0]): this {
    return this;
  }
  addLinks(_links: Parameters<Span["addLinks"]>[0]): this {
    return this;
  }
  recordException(_exception: Parameters<Span["recordException"]>[0]): void {}
  end(): void {}
}

const ctx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: undefined,
  // `exports` and `abort` became required members of `ExecutionContext` in
  // @cloudflare/workers-types 5. Neither is reachable from a boot test: the
  // handler never looks up a sibling entrypoint, and nothing aborts the
  // invocation.
  exports: {},
  abort: () => {},
  // The handler never routes a request to a virtual host.
  mapVirtualHost: () => {
    throw new Error("virtual hosts not available in this test context");
  },
  tracing: {
    enterSpan: () => {
      throw new Error("tracing not available in this test context");
    },
    startActiveSpan: () => {
      throw new Error("tracing not available in this test context");
    },
    startSpan: () => new StubSpan(),
    // No span is ever active in a boot test, and nothing in `src` reads or
    // sets the active span.
    getActiveSpan: () => undefined,
    withActiveSpan: () => {
      throw new Error("tracing not available in this test context");
    },
    Span: StubSpan,
  },
};

beforeAll(async () => {
  // Clear the ambient tier so every case is driven purely by its `env` binding,
  // and the logger, which reads `process.env`, keeps one format for the file.
  savedOsnEnv = process.env.OSN_ENV;
  delete process.env.OSN_ENV;
  delete process.env.BOOTSTRAP_OWNER_PROFILE_ID;

  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "cire-test-index", DB_REALTIME: "cire-test-index-realtime" },
  });
  DB = await mf.getD1Database("DB");
  // Apply the schema the migrations would produce — crucially with NO seeded
  // bootstrap wedding row, mirroring a deployed D1 after migration 0015. D1's
  // exec runs newline-separated statements in one round-trip; collapse internal
  // whitespace so each statement is on a single line as exec expects.
  const ddl = ddlStatements(DDL)
    .map((s) => s.replace(/\s+/g, " "))
    .join(";\n");
  await DB.exec(ddl);
  DB_REALTIME = await mf.getD1Database("DB_REALTIME");
  await DB_REALTIME.exec(ddl);
}, MF_HOOK_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
  if (savedOsnEnv === undefined) delete process.env.OSN_ENV;
  else process.env.OSN_ENV = savedOsnEnv;
});

describe("Worker boot (no bootstrap-owner config)", () => {
  it("still fail-closes 503 when a genuinely required binding/var is missing", async () => {
    // WEB_ORIGIN omitted — the real misconfiguration guard must still fire.
    const env = {
      DB,
      OSN_ENV: BASE_ENV.OSN_ENV,
      OSN_JWKS_URL: BASE_ENV.OSN_JWKS_URL,
      OSN_ISSUER_URL: BASE_ENV.OSN_ISSUER_URL,
      OSN_AUDIENCE: BASE_ENV.OSN_AUDIENCE,
      CLAIM_RATE_LIMITER: fakeRateLimiter,
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const res = await handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings"),
      env,
      ctx,
    );
    expect(res.status).toBe(503);
  });
});

describe("WEB_ORIGIN boot check", () => {
  const fetchWith = (env: Record<string, unknown>) =>
    handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings"),
      { ...BASE_ENV, DB, ...env } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1],
      ctx,
    );

  it("refuses a host that only starts with localhost", async () => {
    const res = await fetchWith({ WEB_ORIGIN: "http://localhost.attacker.example" });
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({
      error:
        "Worker misconfigured: WEB_ORIGIN entry 1 must be https:// (http://localhost only outside a deployed tier)",
    });
  });

  it("refuses an entry with a trailing slash, and never echoes userinfo", async () => {
    const slash = await fetchWith({ WEB_ORIGIN: "https://app.example.com/" });
    expect(slash.status).toBe(503);
    const withUser = await fetchWith({
      WEB_ORIGIN: "https://app.example.com,https://user:secret@app.example.com",
    });
    expect(withUser.status).toBe(503);
    const body = JSON.stringify(await jsonBody(withUser));
    expect(body).toContain("WEB_ORIGIN entry 2");
    expect(body).not.toContain("secret");
  });

  it("refuses http://localhost in a deployed tier", async () => {
    const res = await fetchWith({ WEB_ORIGIN: "http://localhost:4321" });
    expect(res.status).toBe(503);
  });

  it("serves with http://localhost in the local tier", async () => {
    const res = await fetchWith({ WEB_ORIGIN: "http://localhost:4321", OSN_ENV: "local" });
    expect(res.status).toBe(401);
  });

  it("refuses http://localhost when OSN_ENV is absent", async () => {
    const res = await fetchWith({ WEB_ORIGIN: "http://localhost:4321", OSN_ENV: undefined });
    expect(res.status).toBe(503);
  });
});

// Fail-closed guard: the native claim rate-limit binding is MANDATORY unless
// the Worker is a local run. Absent, createApp would fall back to a per-isolate
// in-memory limiter, which is no cross-request brute-force defence on the guest
// claim endpoint, so the guard answers 503 at the edge instead. Only an explicit
// `OSN_ENV="local"` keeps the in-memory fallback; an absent, empty or
// unrecognised value is a deployed tier. The tier is read from the `OSN_ENV`
// BINDING, so each case drives it by setting OSN_ENV in the env object — not
// `process.env`, which is empty on workerd at the moment this decision is made.
describe("CLAIM_RATE_LIMITER fail-closed guard", () => {
  const runFetch = (env: Record<string, unknown>) =>
    handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings"),
      { DB, ...env } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1],
      ctx,
    );

  // BASE_ENV minus the native limiter binding, at the requested tier.
  const withoutBindingAt = (tier: string) => {
    const { CLAIM_RATE_LIMITER: _omit, ...rest } = BASE_ENV;
    void _omit;
    return { ...rest, OSN_ENV: tier };
  };

  it("fail-closes 503 in a deployed tier when the binding is absent", async () => {
    const res = await runFetch(withoutBindingAt("production"));
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({
      error: "Worker misconfigured: missing CLAIM_RATE_LIMITER binding",
    });
    // The Worker builds this answer itself, outside the app's header.
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("also fail-closes 503 in the `dev` deployed tier when the binding is absent", async () => {
    const res = await runFetch(withoutBindingAt("dev"));
    expect(res.status).toBe(503);
  });

  it("boots (in-memory fallback) in the `local` tier when the binding is absent", async () => {
    const res = await runFetch(withoutBindingAt("local"));
    // Not the guard's 503 — the app boots and the route's own auth gate answers
    // 401 (no token), proving the in-memory fallback path was taken locally.
    expect(res.status).not.toBe(503);
    expect(res.status).toBe(401);
  });

  it("fail-closes 503 when the OSN_ENV binding is absent", async () => {
    const { OSN_ENV: _omit, ...withoutTier } = withoutBindingAt("local");
    void _omit;
    const res = await runFetch(withoutTier);
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({
      error: "Worker misconfigured: missing CLAIM_RATE_LIMITER binding",
    });
  });

  it.each(["", "Local", "prodution", "prod-eu"])(
    "fail-closes 503 when OSN_ENV is %p, a value that names no tier",
    async (tier) => {
      const res = await runFetch(withoutBindingAt(tier));
      expect(res.status).toBe(503);
      expect(await jsonBody(res)).toEqual({
        error: "Worker misconfigured: missing CLAIM_RATE_LIMITER binding",
      });
    },
  );

  it("boots (native binding) in a deployed tier when the binding is present", async () => {
    const res = await runFetch(BASE_ENV);
    // Binding present ⇒ no guard 503; app boots and the route answers 401.
    expect(res.status).not.toBe(503);
    expect(res.status).toBe(401);
  });
});

// A Worker whose OSN_ENV names no tier serves as a deployed one, and says so
// once when it builds the app (once per isolate). The app is cached per D1
// binding, so each case hands the Worker a binding it has not seen.
describe("an OSN_ENV that names no tier, on the Worker", () => {
  async function buildAndRead(tier: Record<string, unknown>) {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...tier, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    const statuses: number[] = [];
    const logs = await captureLogs(async () => {
      for (let i = 0; i < 2; i++) {
        const res = await handler.fetch!(
          new Request("https://api.example.com/api/organiser/weddings"),
          env,
          ctx,
        );
        statuses.push(res.status);
      }
    });
    return { statuses, logs };
  }

  // Serving as deployed is what the 503 cases above prove; these prove it says so.
  it.each([undefined, "prodution"])(
    "logs once, over two requests, that OSN_ENV %p names no tier",
    async (tier) => {
      const { statuses, logs } = await buildAndRead({ OSN_ENV: tier });
      expect(statuses).toEqual([401, 401]);
      expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
    },
  );

  it("logs nothing about the tier when it is named", async () => {
    const { statuses, logs } = await buildAndRead({});
    expect(statuses).toEqual([401, 401]);
    expect(logs).not.toContain(UNNAMED_TIER);
    const local = await buildAndRead({ OSN_ENV: "local", WEB_ORIGIN: "http://localhost:4321" });
    expect(local.statuses).toEqual([401, 401]);
    expect(local.logs).not.toContain(UNNAMED_TIER);
  });
});

describe("CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS", () => {
  // Wedding ids in the shape `weddingsService` mints.
  const LISTED = "wed_0123456789abcdef0123456789abcdef";
  const OTHER = "wed_fedcba9876543210fedcba9876543210";
  const SEED = [
    `INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('${LISTED}', 'member-step', 'Member Step', 0, 0)`,
    `INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_member_step', '${LISTED}', 'MEMBERS-TEP-0001', 'Step', 0, 0)`,
    "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('g_member_step_1', 'fam_member_step', 'Ann', 0, 0), ('g_member_step_2', 'fam_member_step', 'Ben', 0, 0)",
  ];

  beforeAll(async () => {
    for (const statement of SEED) await DB.prepare(statement).run();
  });

  afterAll(async () => {
    // The household's sessions and its two guests go with it.
    await DB.prepare(`DELETE FROM weddings WHERE id = '${LISTED}'`).run();
  });

  /**
   * The claim payload and the log lines of a Worker built for `extra`, on a
   * binding it has not seen (the app is cached per D1 binding).
   */
  async function claimThroughWorker(
    extra: Record<string, unknown>,
  ): Promise<{ body: unknown; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await handler.fetch!(
        new Request("https://api.example.com/api/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: BASE_ENV.WEB_ORIGIN,
            "cf-connecting-ip": "203.0.113.62",
          },
          body: JSON.stringify({ publicId: "MEMBERS-TEP-0001" }),
        }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    });
    expect(res?.status).toBe(200);
    return { body: await jsonBody(res!), logs };
  }

  it("keeps the member step off for a listed wedding, and logs the list as counts only", async () => {
    const { body, logs } = await claimThroughWorker({
      CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: ` ${OTHER} , ,${LISTED},`,
    });
    expect(body).not.toHaveProperty("member");
    expect(logs).toContain("member step exclusion loaded");
    expect(logs).toMatch(/"listed":2\b/);
    expect(logs).toMatch(/"malformed":0\b/);
    expect(logs).not.toContain(LISTED);
    expect(logs).not.toContain(OTHER);
  });

  it("gives every other wedding the step, and warns of an entry no wedding id looks like", async () => {
    const { body, logs } = await claimThroughWorker({
      // A name, and two ids with a character too many at either end.
      CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: `${OTHER}, not-a-wedding, x${LISTED}, ${LISTED}0`,
    });
    expect(body).toHaveProperty("member", null);
    expect(logs).toContain("member step exclusion has malformed entries");
    expect(logs).toMatch(/"listed":4\b/);
    expect(logs).toMatch(/"malformed":3\b/);
    expect(logs).not.toContain("not-a-wedding");
  });

  it("reads a value that is not text as no wedding, and still serves", async () => {
    const { body, logs } = await claimThroughWorker({ CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: 42 });
    expect(body).toHaveProperty("member", null);
    expect(logs).toMatch(/"malformed":1\b/);
  });

  it("gives every wedding the step, and logs nothing about it, while unset or empty", async () => {
    for (const extra of [{}, { CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: " , " }]) {
      const { body, logs } = await claimThroughWorker(extra);
      expect(body).toHaveProperty("member", null);
      expect(logs).not.toContain("member step exclusion");
    }
  });
});

describe("organiser sign-in config on the Worker", () => {
  const OIDC = {
    CIRE_API_ORIGIN: "https://api.example.com",
    CIRE_OIDC_CLIENT_ID: "cid_cire",
    CIRE_OIDC_CLIENT_SECRET: "not-a-real-secret",
  };

  /**
   * The OIDC start leg's answer and the log lines of a Worker built for
   * `extra`, on a binding it has not seen (the app is cached per D1 binding).
   */
  async function startSignIn(
    extra: Record<string, unknown>,
    returnTo: string,
  ): Promise<{ res: Response; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await handler.fetch!(
        new Request(
          `https://api.example.com/api/auth/oidc/start?return_to=${encodeURIComponent(returnTo)}`,
          { headers: { "cf-connecting-ip": "203.0.113.63" } },
        ) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    });
    return { res: res!, logs };
  }

  it("refuses to start a sign-in, and says why, while a deployed tier lacks a sign-in value", async () => {
    // The issuer and its JWKS URL are required by the boot guard above every
    // route; the three sign-in values are not, and each one missing leaves the
    // rest of the Worker serving.
    for (const missing of Object.keys(OIDC)) {
      const { res, logs } = await startSignIn(
        { ...OIDC, [missing]: undefined },
        "https://app.example.com/",
      );
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get("location") ?? "");
      expect(location.pathname).toBe("/login/");
      expect(location.searchParams.get("auth_error")).toBe("sign_in_unavailable");
      expect(logs).toContain("OIDC client config incomplete");
      expect(logs).toContain("OSN_JWKS_URL");
    }
  });

  it("sends the organiser to the issuer with the tier's own callback, and only back to its own origins", async () => {
    const { res, logs } = await startSignIn(OIDC, "https://app.example.com/");
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe("https://id.example.com/authorize");
    expect(location.searchParams.get("client_id")).toBe("cid_cire");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://api.example.com/api/auth/oidc/callback",
    );
    expect(logs).not.toContain("OIDC client config incomplete");

    const elsewhere = await startSignIn(OIDC, "https://attacker.example/");
    expect(elsewhere.res.status).toBe(400);
    expect(await jsonBody(elsewhere.res)).toEqual({ error: "invalid_return_to" });
  });
});

describe("money gifts need both Stripe values on the Worker", () => {
  // Distinctive values, so a log line that carried either would be found.
  const KEY = "stripe-key-under-test-7f3a";
  const WEBHOOK_SECRET = "connect-webhook-secret-under-test-9c1d";
  const WARNING = "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET";

  /**
   * Two guest "give money" requests, with no household cookie, to a Worker
   * built for `extra` on a binding it has not seen (the app is cached per D1
   * binding, and the warning is logged when it is built). A mounted route
   * answers 401 for the missing cookie; an unmounted one answers 404.
   */
  async function giveThroughWorker(
    extra: Record<string, unknown>,
  ): Promise<{ statuses: number[]; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    const give = () =>
      new Request("https://api.example.com/api/invite/no-such-slug/registry/contribute", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE_ENV.WEB_ORIGIN,
          "cf-connecting-ip": "203.0.113.64",
        },
        body: JSON.stringify({ amountMinor: 5000 }),
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const statuses: number[] = [];
    const logs = await captureLogs(async () => {
      statuses.push((await handler.fetch!(give(), env, ctx)).status);
      statuses.push((await handler.fetch!(give(), env, ctx)).status);
    });
    return { statuses, logs };
  }

  it("offers no money gift with a key and no webhook secret, and says why once, never with the key", async () => {
    const { statuses, logs } = await giveThroughWorker({ STRIPE_SECRET_KEY: KEY });
    expect(statuses).toEqual([404, 404]);
    expect(logs.split(WARNING).length - 1).toBe(1);
    // What the operator does about it: a warm isolate keeps the app it built.
    expect(logs).toContain("the Connect webhook secret is set and the Worker redeployed");
    expect(logs).not.toContain(KEY);
  });

  it("reads a blank webhook secret as none", async () => {
    const { statuses, logs } = await giveThroughWorker({
      STRIPE_SECRET_KEY: KEY,
      STRIPE_WEBHOOK_SECRET: "   ",
    });
    expect(statuses).toEqual([404, 404]);
    expect(logs.split(WARNING).length - 1).toBe(1);
  });

  it("mounts the route, and says nothing, with both values set", async () => {
    const { statuses, logs } = await giveThroughWorker({
      STRIPE_SECRET_KEY: KEY,
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });
    expect(statuses).toEqual([401, 401]);
    expect(logs).not.toContain(WARNING);
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain(WEBHOOK_SECRET);
  });

  it("says nothing without a key, where there is no payment surface to explain", async () => {
    for (const extra of [{}, { STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET }]) {
      const { statuses, logs } = await giveThroughWorker(extra);
      expect(statuses).toEqual([404, 404]);
      expect(logs).not.toContain(WARNING);
    }
  });
});

describe("the operator's erasure on the Worker", () => {
  // Long and repeated, so it turns the route on and no scanner reads it as a key.
  const SECRET = "operator-erasure-".repeat(3);

  /** A call with a wrong bearer to a Worker built for `extra`, on a binding it has not seen. */
  async function callThroughWorker(extra: Record<string, unknown>): Promise<number> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    const request = new Request("https://api.example.com/internal/erase-cire-data", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer not-the-operator-secret",
        "cf-connecting-ip": "203.0.113.65",
      },
      body: JSON.stringify({ profileIds: ["usr_x"] }),
    }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    return (await handler.fetch!(request, env, ctx)).status;
  }

  it("answers 503 until a run puts its secret, then checks the bearer", async () => {
    expect(await callThroughWorker({})).toBe(503);
    expect(await callThroughWorker({ CIRE_OPERATOR_ERASURE_SECRET: SECRET })).toBe(401);
  });
});

describe("connecting an existing Stripe account needs the client id on the Worker", () => {
  // Distinctive values, so a log line that carried either would be found.
  const KEY = "stripe-key-under-test-oauth-7c1d";
  const WARNING = "stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id";

  /**
   * Stripe's redirect back, with a state no start minted, to a Worker built for
   * `extra` on a binding it has not seen. A mounted callback answers a 302 to
   * the portal (`expired`); an unmounted one answers 404.
   */
  async function returnThroughWorker(
    extra: Record<string, unknown>,
  ): Promise<{ statuses: number[]; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
    const back = () =>
      new Request("https://api.example.com/api/organiser/stripe/oauth/callback?state=x&code=y", {
        headers: { "cf-connecting-ip": "203.0.113.65" },
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const statuses: number[] = [];
    const logs = await captureLogs(async () => {
      statuses.push((await handler.fetch!(back(), env, ctx)).status);
      statuses.push((await handler.fetch!(back(), env, ctx)).status);
    });
    return { statuses, logs };
  }

  const ON = {
    STRIPE_SECRET_KEY: KEY,
    STRIPE_CONNECT_CLIENT_ID: "ca_workerUnderTest",
    CIRE_API_ORIGIN: "https://api.example.com",
  };

  it("mounts the callback with the key, a ca_ id and the API origin, and says nothing", async () => {
    const { statuses, logs } = await returnThroughWorker(ON);
    expect(statuses).toEqual([302, 302]);
    expect(logs).not.toContain(WARNING);
    expect(logs).not.toContain(KEY);
  });

  it("mounts nothing for a client id that is not a ca_ id, and says so once", async () => {
    const { statuses, logs } = await returnThroughWorker({
      ...ON,
      STRIPE_CONNECT_CLIENT_ID: "sk_test_pasted_into_the_wrong_box",
    });
    expect(statuses).toEqual([404, 404]);
    expect(logs.split(WARNING).length - 1).toBe(1);
    expect(logs).not.toContain("sk_test_pasted_into_the_wrong_box");
  });

  it("mounts nothing, and says nothing, without the client id or the API origin", async () => {
    for (const extra of [
      { STRIPE_SECRET_KEY: KEY, CIRE_API_ORIGIN: ON.CIRE_API_ORIGIN },
      { STRIPE_SECRET_KEY: KEY, STRIPE_CONNECT_CLIENT_ID: ON.STRIPE_CONNECT_CLIENT_ID },
    ]) {
      const { statuses, logs } = await returnThroughWorker(extra);
      expect(statuses).toEqual([404, 404]);
      expect(logs).not.toContain(WARNING);
    }
  });
});

describe("upgrades need the platform webhook secret on the Worker", () => {
  // Distinctive values, so a log line that carried either would be found.
  const KEY = "stripe-key-under-test-4b8e";
  const PLATFORM_SECRET = "platform-webhook-secret-under-test-2d6a";
  const WARNING =
    "upgrades disabled: STRIPE_SECRET_KEY is set without STRIPE_PLATFORM_WEBHOOK_SECRET";

  /**
   * Two catalogue reads, with no session, to a Worker built for `extra` on a
   * binding it has not seen (the app is cached per D1 binding, and the warning
   * is logged when it is built). A mounted route answers 401 for the missing
   * session, before any Stripe call; an unmounted one answers 404.
   */
  async function catalogueThroughWorker(
    extra: Record<string, unknown>,
  ): Promise<{ statuses: number[]; bodies: unknown[]; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = {
      ...BASE_ENV,
      STRIPE_SECRET_KEY: KEY,
      STRIPE_UPGRADE_PRICE_GOLD: "price_gold_under_test",
      ...extra,
      DB: freshBinding,
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const read = () =>
      new Request("https://api.example.com/api/organiser/weddings/wed_none/upgrade/catalogue", {
        headers: { origin: BASE_ENV.WEB_ORIGIN, "cf-connecting-ip": "203.0.113.65" },
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const statuses: number[] = [];
    const bodies: unknown[] = [];
    const logs = await captureLogs(async () => {
      for (let i = 0; i < 2; i++) {
        const res = await handler.fetch!(read(), env, ctx);
        statuses.push(res.status);
        bodies.push(await jsonBody(res));
      }
    });
    return { statuses, bodies, logs };
  }

  it("sells no tier with a key and a Price but no platform secret, and says why once, never with the key", async () => {
    const { statuses, bodies, logs } = await catalogueThroughWorker({});
    expect(statuses).toEqual([404, 404]);
    expect(bodies).toEqual([{ error: "Not found" }, { error: "Not found" }]);
    expect(logs.split(WARNING).length - 1).toBe(1);
    // What the operator does about it: a warm isolate keeps the app it built.
    expect(logs).toContain("the platform webhook secret is set and the Worker redeployed");
    expect(logs).not.toContain(KEY);
  });

  it("mounts the routes, and says nothing, with the platform secret set", async () => {
    const { statuses, logs } = await catalogueThroughWorker({
      STRIPE_PLATFORM_WEBHOOK_SECRET: PLATFORM_SECRET,
    });
    expect(statuses).toEqual([401, 401]);
    expect(logs).not.toContain(WARNING);
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain(PLATFORM_SECRET);
  });

  const SHARED =
    "upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET";
  const oneValueForBoth = {
    STRIPE_WEBHOOK_SECRET: PLATFORM_SECRET,
    STRIPE_PLATFORM_WEBHOOK_SECRET: PLATFORM_SECRET,
  };

  it("sells no tier on a deployed tier whose two webhook secrets are one value, and says so once", async () => {
    const { statuses, bodies, logs } = await catalogueThroughWorker(oneValueForBoth);
    expect(statuses).toEqual([404, 404]);
    expect(bodies).toEqual([{ error: "Not found" }, { error: "Not found" }]);
    expect(logs.split(SHARED).length - 1).toBe(1);
    expect(logs).not.toContain(PLATFORM_SECRET);
    expect(logs).not.toContain(KEY);
  });

  it("mounts the routes on the local tier, where one stripe listen signs for both", async () => {
    const { statuses, logs } = await catalogueThroughWorker({
      ...oneValueForBoth,
      OSN_ENV: "local",
    });
    expect(statuses).toEqual([401, 401]);
    expect(logs).not.toContain(SHARED);
  });
});

// D1 Sessions API wiring, asserted at the edge rather than in isolation. The
// unit tests in `db/d1-session.test.ts` prove the shim routes to whatever
// session is on the async context; these prove the Worker actually PUTS one
// there, on both entry points, and that no query escapes to the raw binding.
// That is the failure that would be invisible otherwise: everything keeps
// working, replication is simply never used.
describe("D1 session routing at the entry points", () => {
  /**
   * A D1 binding that records what it was asked for, delegating to the real
   * Miniflare database so the request under test still gets real answers.
   * Every probe is a fresh object, which also forces `index.ts` to rebuild its
   * isolate-cached app (the cache is keyed on binding identity).
   */
  function probeD1() {
    const constraints: string[] = [];
    const sessionQueries: string[][] = [];
    const bindingQueries: string[] = [];

    const binding = {
      // Reaching these two means a query bypassed the session entirely.
      prepare: (query: string) => {
        bindingQueries.push(query);
        return DB.prepare(query);
      },
      batch: (statements: D1PreparedStatement[]) => {
        bindingQueries.push(`batch:${statements.length}`);
        return DB.batch(statements);
      },
      withSession: (constraint: string) => {
        constraints.push(constraint);
        const queries: string[] = [];
        sessionQueries.push(queries);
        const session = DB.withSession(constraint);
        return {
          prepare: (query: string) => {
            queries.push(query);
            // Drizzle parameterises every value, so the SQL text alone cannot
            // say WHICH request a query belonged to. Record the bound
            // parameters too — that is what the concurrency test reads.
            const statement = session.prepare(query);
            return new Proxy(statement as object, {
              get(target, prop, receiver) {
                if (prop === "bind") {
                  return (...args: unknown[]) => {
                    queries.push(`bind:${args.join(",")}`);
                    return (target as D1PreparedStatement).bind(...args);
                  };
                }
                const value = Reflect.get(target, prop, receiver) as unknown;
                return typeof value === "function" ? value.bind(target) : value;
              },
            }) as D1PreparedStatement;
          },
          batch: (statements: D1PreparedStatement[]) => {
            queries.push(`batch:${statements.length}`);
            return session.batch(statements);
          },
          getBookmark: () => session.getBookmark(),
        };
      },
    } as unknown as D1Database;

    return { binding, constraints, sessionQueries, bindingQueries };
  }

  // Unauthenticated, and it reads D1 — an unknown slug still costs the lookup
  // that answers 404, which is all this needs. The organiser routes the rest of
  // this file uses would 401 before touching the database.
  const inviteRequest = (slug = "no-such-slug"): Parameters<NonNullable<typeof handler.fetch>>[0] =>
    new Request(`https://api.example.com/api/invite/${slug}`) as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[0];

  it("gives each request its own session", async () => {
    // Two requests through the SAME isolate-cached app — the app graph and its
    // Drizzle handle are shared, so the session is the only per-request thing.
    const probe = probeD1();
    const env = { ...BASE_ENV, DB: probe.binding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];

    await handler.fetch!(inviteRequest(), env, ctx);
    await handler.fetch!(inviteRequest(), env, ctx);

    expect(probe.constraints).toEqual([D1_SESSION_CONSTRAINT, D1_SESSION_CONSTRAINT]);
    expect(probe.sessionQueries).toHaveLength(2);
    expect(probe.sessionQueries[0]?.length ?? 0).toBeGreaterThan(0);
    expect(probe.sessionQueries[1]?.length ?? 0).toBeGreaterThan(0);
    expect(probe.bindingQueries).toEqual([]);
  });

  it("keeps two concurrent requests on their own sessions", async () => {
    // The hazard the whole design turns on, asserted against the real thing:
    // the shared `ManagedRuntime` behind `runCire`, the shared app graph, the
    // shared Drizzle handle, two requests in flight at once. If the async
    // context could cross, one request's read could be served by a replica
    // pinned to the other's older bookmark — a stale answer, with nothing
    // failing. Each session must see its own slug and only its own.
    const probe = probeD1();
    const env = { ...BASE_ENV, DB: probe.binding } as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];

    await Promise.all([
      handler.fetch!(inviteRequest("slug-alpha"), env, ctx),
      handler.fetch!(inviteRequest("slug-beta"), env, ctx),
    ]);

    expect(probe.constraints).toHaveLength(2);
    const bound = probe.sessionQueries.map((queries) =>
      queries.filter((entry) => entry.startsWith("bind:")).join("|"),
    );
    expect(bound.filter((entry) => entry.includes("slug-alpha"))).toHaveLength(1);
    expect(bound.filter((entry) => entry.includes("slug-beta"))).toHaveLength(1);
    expect(bound.some((entry) => entry.includes("slug-alpha") && entry.includes("slug-beta"))).toBe(
      false,
    );
    expect(probe.bindingQueries).toEqual([]);
  });

  // `scripts/d1-latency-probe.ts` times these two requests against the dev tier
  // and reports the difference as the cost of one D1 query. That only holds if
  // they differ by exactly one query, so this drives the probe's own requests
  // through the Worker and counts. A renamed cookie or a reshaped auth plugin
  // fails here rather than turning the query arm into a second control.
  it("costs the latency probe's control no query and its query arm exactly one", async () => {
    const send = async (request: ProbeRequest) => {
      const probe = probeD1();
      const env = { ...BASE_ENV, DB: probe.binding } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1];
      const res = await handler.fetch!(
        new Request(request.url, {
          // Cloudflare adds this to every deployed request, and the limiter in
          // front of the route refuses a request without one.
          headers: { ...request.headers, "cf-connecting-ip": "203.0.113.7" },
        }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
      return { res, probe };
    };
    // Drizzle records the bound values beside each statement; count statements.
    const statements = (queries: string[] | undefined) =>
      (queries ?? []).filter((entry) => !entry.startsWith("bind:"));
    const { control, query } = probeRequests("https://api.example.com", "no-such-session");

    const withoutCookie = await send(control);
    const withCookie = await send(query);

    // Same status and body from both, so nothing but the query tells them apart.
    expect(withoutCookie.res.status).toBe(401);
    expect(withCookie.res.status).toBe(401);
    expect(await jsonBody(withoutCookie.res)).toEqual({ error: "Unauthorized" });
    expect(await jsonBody(withCookie.res)).toEqual({ error: "Unauthorized" });

    expect(withoutCookie.probe.constraints).toEqual([D1_SESSION_CONSTRAINT]);
    expect(statements(withoutCookie.probe.sessionQueries[0])).toEqual([]);

    expect(withCookie.probe.constraints).toEqual([D1_SESSION_CONSTRAINT]);
    const [only, ...rest] = statements(withCookie.probe.sessionQueries[0]);
    expect(rest).toEqual([]);
    expect(only).toMatch(/^select .* from "sessions" .*where .*"sessions"."token" = \?/i);

    expect(withoutCookie.probe.bindingQueries).toEqual([]);
    expect(withCookie.probe.bindingQueries).toEqual([]);
  });

  // The per-IP limiter on each route below must answer before `sessionAuth`
  // looks the cookie up: a refused request costs no D1 query. (The registry
  // contribute route checks the session first; `tests/app.test.ts` pins that.)
  // Each case mounts a refusing binding for the limiter that route reads, and
  // sends an unknown `cire_session` cookie that would otherwise cost one
  // `sessions` lookup. The account-link POST also checks an OSN credential, so
  // it is sent once more with an unknown `cire_org_session` cookie, which would
  // otherwise cost one `organiser_sessions` lookup. The invite builder's
  // organiser routes read the same binding, so they are sent the organiser
  // cookie alone. An unknown cookie names no profile, so these cases pin
  // `osnAuth`'s place behind the limiter, not the role gates';
  // `tests/app.test.ts` covers those with a live session.
  describe("a refused guest request never reaches the session lookup", () => {
    const refusingLimiter = { limit: async () => ({ success: false }) };
    const GUEST_COOKIE = "cire_session=no-such-session";
    const ORGANISER_COOKIE = "cire_org_session=no-such-organiser-session";
    const cases: {
      name: string;
      method: string;
      path: string;
      binding: string;
      cookie?: string;
    }[] = [
      {
        name: "GET /api/claim/session",
        method: "GET",
        path: "/api/claim/session",
        binding: "CLAIM_SESSION_RATE_LIMITER",
      },
      {
        name: "DELETE /api/account/link/:guestId",
        method: "DELETE",
        path: "/api/account/link/gst_probe",
        binding: "CLAIM_RATE_LIMITER",
      },
      {
        name: "POST /api/account/link",
        method: "POST",
        path: "/api/account/link",
        binding: "CLAIM_RATE_LIMITER",
      },
      {
        name: "POST /api/account/link with an organiser session cookie",
        method: "POST",
        path: "/api/account/link",
        binding: "CLAIM_RATE_LIMITER",
        cookie: `${GUEST_COOKIE}; ${ORGANISER_COOKIE}`,
      },
      {
        name: "POST /api/invite/:slug/registry/items/:itemId/claim",
        method: "POST",
        path: "/api/invite/no-such-slug/registry/items/itm_probe/claim",
        binding: "REGISTRY_GUEST_RATE_LIMITER",
      },
      {
        name: "DELETE /api/invite/:slug/registry/items/:itemId/claim",
        method: "DELETE",
        path: "/api/invite/no-such-slug/registry/items/itm_probe/claim",
        binding: "REGISTRY_GUEST_RATE_LIMITER",
      },
      {
        name: "GET /api/organiser/weddings/:weddingId/invite",
        method: "GET",
        path: "/api/organiser/weddings/wed_probe/invite",
        binding: "CLAIM_RATE_LIMITER",
        cookie: ORGANISER_COOKIE,
      },
      {
        name: "PUT /api/organiser/weddings/:weddingId/invite/text",
        method: "PUT",
        path: "/api/organiser/weddings/wed_probe/invite/text",
        binding: "CLAIM_RATE_LIMITER",
        cookie: ORGANISER_COOKIE,
      },
      {
        name: "POST /api/organiser/weddings/:weddingId/invite/faqs",
        method: "POST",
        path: "/api/organiser/weddings/wed_probe/invite/faqs",
        binding: "CLAIM_RATE_LIMITER",
        cookie: ORGANISER_COOKIE,
      },
    ];

    const send = async (
      method: string,
      path: string,
      limiters: Record<string, unknown>,
      cookie = GUEST_COOKIE,
    ) => {
      const probe = probeD1();
      const env = { ...BASE_ENV, ...limiters, DB: probe.binding } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1];
      const res = await handler.fetch!(
        new Request(`https://api.example.com${path}`, {
          method,
          headers: {
            "cf-connecting-ip": "203.0.113.7",
            // The CSRF guard refuses a write without an allowed Origin.
            origin: BASE_ENV.WEB_ORIGIN,
            cookie,
            ...(method === "GET" ? {} : { "content-type": "application/json" }),
          },
          ...(method === "GET" ? {} : { body: "{}" }),
        }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
      const statements = probe.sessionQueries.flat().filter((entry) => !entry.startsWith("bind:"));
      return { res, statements, probe };
    };

    for (const { name, method, path, binding, cookie } of cases) {
      it(`${name}: 429 with no query`, async () => {
        const { res, statements, probe } = await send(
          method,
          path,
          { [binding]: refusingLimiter },
          cookie,
        );

        expect(res.status).toBe(429);
        expect(statements).toEqual([]);
        expect(probe.bindingQueries).toEqual([]);
      });
    }

    it("the same cookie on an allowed request does cost the lookup", async () => {
      // Control: without it, a cookie the Worker never parsed would pass the
      // cases above too.
      const { res, statements } = await send("DELETE", "/api/account/link/gst_probe", {});

      expect(res.status).toBe(401);
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatch(
        /^select .* from "sessions" .*where .*"sessions"."token" = \?/i,
      );
    });

    it("the organiser cookie on a route that checks it first does cost the lookup", async () => {
      // Control for the organiser cookie: an organiser route with no limiter
      // in front looks it up, so the case above is not passing on a cookie the
      // Worker never read.
      const { res, statements } = await send(
        "GET",
        "/api/organiser/weddings",
        {},
        ORGANISER_COOKIE,
      );

      expect(res.status).toBe(401);
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatch(/^select .* from "organiser_sessions" .*"token" = \?/i);
    });
  });

  it("answers a realtime upgrade inside the request's session", async () => {
    // `/realtime/*` runs before the Elysia app, so it is the one entry point
    // this describe's other cases cannot reach. An unknown session cookie
    // still costs the session lookup that answers 401.
    const portal = "https://host.example.com";
    const probe = probeD1();
    const env = {
      ...BASE_ENV,
      DB: probe.binding,
      WEB_ORIGIN: `https://invite.example.com,${portal}`,
      REALTIME_HUB: {
        getByName: () => ({
          fetch: async () => new Response(null, { status: 101 }),
          publish: async () => 0,
        }),
      },
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];

    const res = await handler.fetch!(
      new Request(`https://api.example.com/realtime/${encodeURIComponent("cire:wedding:wed_rt")}`, {
        headers: {
          "cf-connecting-ip": "203.0.113.9",
          upgrade: "websocket",
          origin: portal,
          cookie: "cire_org_session=no-such-session",
        },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      env,
      ctx,
    );

    expect(res.status).toBe(401);
    expect(probe.constraints).toEqual([D1_SESSION_CONSTRAINT]);
    const statements = (probe.sessionQueries[0] ?? []).filter(
      (entry) => !entry.startsWith("bind:"),
    );
    expect(
      statements.filter((sql) => /^select .* from "organiser_sessions"/i.test(sql)),
    ).toHaveLength(1);
    expect(probe.bindingQueries).toEqual([]);
  });

  // `onWaitUntil` runs as each sweep is handed to `waitUntil`, so a test can
  // place that hand-off in the same log stream as the handler's own lines.
  const runCron = async (
    extraEnv: Record<string, unknown> = {},
    onWaitUntil?: () => void,
    cron: string = DAILY_CRON,
  ) => {
    const probe = probeD1();
    const env = { ...BASE_ENV, ...extraEnv, DB: probe.binding } as unknown as Parameters<
      NonNullable<typeof handler.scheduled>
    >[1];

    const pending: Promise<unknown>[] = [];
    const cronCtx = {
      ...ctx,
      waitUntil: (promise: Promise<unknown>) => {
        onWaitUntil?.();
        pending.push(promise);
      },
    } as unknown as ExecutionContext;

    await handler.scheduled!(
      { cron, scheduledTime: Date.now(), noRetry: () => {} } as ScheduledController,
      env,
      cronCtx,
    );
    // `allSettled`: a sweep failing on this bare schema is not what is under
    // test — that its queries rode a session of its own is.
    await Promise.allSettled(pending);
    return { pending, probe };
  };

  // A cron run takes every scheduled sweep through Miniflare's D1 proxy, where
  // each prepare and bind is a blocking round trip to workerd. That is seconds,
  // not milliseconds, on a CI runner busy with the rest of the suite, so every
  // test below that calls `runCron` carries a 30 s budget rather than bun's 5 s
  // default. A timeout here is worse than a failure: bun kills workerd, and the
  // next blocking call waits on it forever, so `bun test` never exits.

  it("runs every sweep on the mirrored runtime, so each opens its span in the cron's trace", async () => {
    const opened: string[] = [];
    const tracing = {
      ...ctx.tracing,
      startSpan: (name: string) => {
        opened.push(name);
        return { isTraced: true, setAttribute: () => undefined, end: () => undefined };
      },
    };
    const probe = probeD1();
    const env = { ...BASE_ENV, DB: probe.binding } as unknown as Parameters<
      NonNullable<typeof handler.scheduled>
    >[1];
    const pending: Promise<unknown>[] = [];
    const cronCtx = {
      ...ctx,
      tracing,
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    } as unknown as ExecutionContext;
    try {
      await handler.scheduled!(
        { cron: "0 4 * * *", scheduledTime: Date.now(), noRetry: () => {} } as ScheduledController,
        env,
        cronCtx,
      );
      await Promise.allSettled(pending);
    } finally {
      installWorkersTracing(undefined);
    }

    // One per sweep; with no mail transport the digest does not run.
    expect([...new Set(opened)].toSorted()).toEqual(
      [
        "cire.assets.reconcileOrphans",
        "cire.claimReview.sweep",
        "cire.maintenance.purgeDeletedWeddings",
        "cire.maintenance.sweepExpiredVendorClaims",
        "cire.maintenance.sweepStalePreviews",
        "cire.organiserSession.sweepExpired",
        "cire.realtime.sweepSubscribeBudget",
        "cire.retention.sweepExpiredGuestData",
        "cire.rsvp_changes.sweepExpired",
        "cire.session.sweepExpired",
        "cire.sheets.reconcileOrphans",
      ].toSorted(),
    );
  }, 30_000);

  // A named tier saying nothing is checked in the `production` case of the
  // RESEND_API_URL cron test below, which captures a whole cron run's logs.
  it("says once per cron run, after every sweep is handed off, that an absent OSN_ENV names no tier", async () => {
    const handedOff = "<sweep handed to waitUntil>";
    const sink = (globalThis as typeof globalThis & { console: Console }).console;
    const logs = await captureLogs(() =>
      runCron({ OSN_ENV: undefined }, () => sink.log(handedOff)),
    );
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
    expect(logs.indexOf(UNNAMED_TIER)).toBeGreaterThan(logs.lastIndexOf(handedOff));
  }, 30_000);

  it("gives each scheduled sweep its own session", async () => {
    // One session per sweep — deliberately NOT one shared by all of them.
    // Sharing would couple unrelated delete-heavy sweeps to a single bookmark
    // each of them keeps advancing, so every read would be forwarded to the
    // primary regardless. With no mail transport the digest does not run, so
    // eleven sweeps.
    const { pending, probe } = await runCron();
    expect(pending).toHaveLength(11);
    expect(probe.constraints).toEqual(Array.from({ length: 11 }, () => D1_SESSION_CONSTRAINT));
    expect(probe.bindingQueries).toEqual([]);
  }, 30_000);

  /**
   * The daily pass that finishes upgrade payments a webhook could not. It
   * needs only a Stripe key — a refund cire owes is asked for even where no
   * tier is sold any more — and with none there is nothing it could do.
   */
  it("runs the upgrade reconciliation where there is a Stripe key, on a session of its own", async () => {
    const reads = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
      probe.sessionQueries.filter((queries) =>
        queries.some(
          (q) =>
            q.includes('from "wedding_upgrade_purchases"') &&
            q.includes('order by "wedding_upgrade_purchases"."updated_at"'),
        ),
      );

    const withKey = await runCron({ STRIPE_SECRET_KEY: "sk_test_cron" });
    expect(withKey.pending).toHaveLength(12);
    expect(reads(withKey.probe)).toHaveLength(1);

    const without = await runCron();
    expect(without.pending).toHaveLength(11);
    expect(reads(without.probe)).toHaveLength(0);
  }, 60_000);

  /**
   * The 04:30 trigger runs the retired Standard account hand-back alone, on
   * an invocation of its own; with no Stripe OAuth there is nothing it could
   * hand back, and it starts nothing.
   */
  it("runs the hand-back alone on its own trigger, where Stripe OAuth is set up", async () => {
    const { pending, probe } = await runCron(
      {
        STRIPE_SECRET_KEY: "sk_test_cron",
        STRIPE_CONNECT_CLIENT_ID: "ca_testcron",
        CIRE_API_ORIGIN: "https://api.example.test",
      },
      undefined,
      HAND_BACK_CRON,
    );
    expect(pending).toHaveLength(1);
    expect(
      probe.sessionQueries.filter((queries) =>
        queries.some((q) => /from "registry_retired_accounts"/i.test(q)),
      ),
    ).toHaveLength(1);
  }, 30_000);

  it("starts nothing on the hand-back trigger without Stripe OAuth", async () => {
    const { pending } = await runCron(
      { STRIPE_SECRET_KEY: "sk_test_cron" },
      undefined,
      HAND_BACK_CRON,
    );
    expect(pending).toEqual([]);
  }, 30_000);

  it("gives the realtime budget sweep a session of its own", async () => {
    const { probe } = await runCron();
    const sweep = probe.sessionQueries.filter((queries) =>
      queries.some((q) => q.startsWith('delete from "realtime_subscribe_budget"')),
    );
    expect(sweep).toHaveLength(1);
  }, 30_000);

  it("gives the wedding purge a session of its own", async () => {
    // The purge's candidate reads are the only cron queries that compare
    // `deleted_at` with a cutoff; every statement in that session is the
    // purge's own, on `weddings`, and the two reads go in one batch.
    const { probe } = await runCron();
    const purge = probe.sessionQueries.filter((queries) =>
      queries.some((q) => /deleted_at" <= \?/.test(q)),
    );
    expect(purge).toHaveLength(1);
    expect(purge[0]!.filter((q) => q.startsWith("batch:"))).toEqual(["batch:2"]);
    const statements = purge[0]!.filter((q) => !q.startsWith("bind:") && !q.startsWith("batch:"));
    expect(statements).toHaveLength(2);
    expect(statements.every((q) => q.includes('"weddings"'))).toBe(true);
  }, 30_000);

  it("gives the cire-sheets reconciliation a session of its own: a live sample read first, then one lookup", async () => {
    // The reconciler's reads must open a session of their own, so the first of
    // them reaches the primary: a stale replica could make a live sheet look
    // like an orphan. One live row and one old object in the bucket give it
    // something to judge, so both of its reads run.
    await DB.batch([
      DB.prepare(
        "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?, ?, ?, 0, 0)",
      ).bind("wed_sheets_cron", "sheets-cron", "Sheets Cron"),
      DB.prepare(
        "INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) VALUES (?, ?, 0, 'csv', ?, ?, '{}', 'applied')",
      ).bind(
        "imp_cron",
        "wed_sheets_cron",
        "imports/imp_cron/events.csv",
        "imports/imp_cron/guests.csv",
      ),
    ]);
    try {
      const uploaded = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const sheets = {
        list: () =>
          Promise.resolve({
            objects: [{ key: "imports/imp_cron/events.csv", uploaded }],
            truncated: false,
          }),
        delete: () => Promise.resolve(),
        // Every object but the operator's stop is there.
        head: (key: string) =>
          Promise.resolve(key === RECONCILE_STOP_KEY ? null : { key, uploaded }),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
      };
      const { pending, probe } = await runCron({ SHEETS: sheets });
      expect(pending).toHaveLength(11);
      const reconcile = probe.sessionQueries.filter((queries) =>
        queries.some((q) => q.startsWith("WITH listed(r2_key)")),
      );
      expect(reconcile).toHaveLength(1);
      const statements = reconcile[0]!.filter(
        (q) => !q.startsWith("bind:") && !q.startsWith("batch:"),
      );
      expect(statements).toHaveLength(2);
      expect(statements[0]).toMatch(/^select "events_r2_key" from "imports" limit \?$/);
      expect(statements[1]).toStartWith("WITH listed(r2_key)");
    } finally {
      await DB.prepare("DELETE FROM weddings WHERE id = ?").bind("wed_sheets_cron").run();
    }
  }, 30_000);

  it.each([
    ["a list call fails", { list: () => Promise.reject(new Error("r2 down")) }, "list failed"],
    [
      "its position cannot be read",
      { get: () => Promise.reject(new Error("r2 down")) },
      "position read failed",
    ],
  ])(
    "logs a failed cire-sheets reconciliation and settles the job when %s",
    async (_, broken, reason) => {
      const sheets = {
        list: () => Promise.resolve({ objects: [], truncated: false }),
        delete: () => Promise.resolve(),
        head: () => Promise.resolve(null),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
        ...broken,
      };
      let settled: PromiseSettledResult<unknown>[] = [];
      const logs = await captureLogs(async () => {
        const { pending } = await runCron({ SHEETS: sheets });
        settled = await Promise.allSettled(pending);
      });
      expect(settled.every((r) => r.status === "fulfilled")).toBe(true);
      expect(logs).toContain("scheduled cire-sheets reconciliation failed");
      expect(logs).toContain(reason);
    },
    30_000,
  );

  it("hands neither R2 reconciler to the cron while CIRE_R2_RECONCILE_DISABLED is set, and says so", async () => {
    let listed = 0;
    const bucket = {
      list: () => {
        listed += 1;
        return Promise.resolve({ objects: [], truncated: false });
      },
      delete: () => Promise.resolve(),
      head: () => Promise.resolve(null),
      get: () => Promise.resolve(null),
      put: () => Promise.resolve(),
    };
    let off: Awaited<ReturnType<typeof runCron>> | undefined;
    const logs = await captureLogs(async () => {
      off = await runCron({ SHEETS: bucket, ASSETS: bucket, CIRE_R2_RECONCILE_DISABLED: "true" });
    });
    // Every other sweep still runs, each in a session of its own.
    expect(off?.pending).toHaveLength(9);
    expect(off?.probe.constraints).toEqual(Array.from({ length: 9 }, () => D1_SESSION_CONSTRAINT));
    expect(listed).toBe(0);
    expect(logs).toContain("r2 reconcile disabled by CIRE_R2_RECONCILE_DISABLED");

    const on = await runCron({
      SHEETS: bucket,
      ASSETS: bucket,
      CIRE_R2_RECONCILE_DISABLED: "false",
    });
    expect(on.pending).toHaveLength(11);
    expect(listed).toBe(2);
  }, 30_000);

  /** Stubs Resend's API, recording every email and the order of `events`. */
  const stubResend = (events: string[]) => {
    const sent: Array<{ subject: string; to: string[] }> = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("https://api.resend.com/")) {
        sent.push(JSON.parse(String(init?.body)) as { subject: string; to: string[] });
        events.push("mail");
        return Promise.resolve(Response.json({ id: "email_test" }));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }) as typeof fetch);
    return { sent, restore: () => spy.mockRestore() };
  };
  const opsMail = { CIRE_OPS_EMAIL: "ops@example.test", RESEND_API_KEY: "re_test" };

  it("emails the operator once a run while CIRE_R2_RECONCILE_DISABLED is set, after every sweep is handed off", async () => {
    const events: string[] = [];
    const resend = stubResend(events);
    try {
      const { pending } = await runCron({ CIRE_R2_RECONCILE_DISABLED: "true", ...opsMail }, () =>
        events.push("handoff"),
      );
      expect(pending).toHaveLength(9);
      expect(resend.sent).toEqual([
        expect.objectContaining({
          to: ["ops@example.test"],
          subject: "Cire: R2 orphan deletion disabled for this tier",
        }),
      ]);
      expect(events.indexOf("mail")).toBeGreaterThan(events.lastIndexOf("handoff"));
    } finally {
      resend.restore();
    }
  }, 30_000);

  it("emails the operator for each bucket whose reconcile/stop is in place", async () => {
    const stoppedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 60_000);
    const bucket = {
      list: () => Promise.reject(new Error("a stopped reconciler lists nothing")),
      delete: () => Promise.reject(new Error("a stopped reconciler deletes nothing")),
      head: (key: string) =>
        Promise.resolve(key === RECONCILE_STOP_KEY ? { key, uploaded: stoppedAt } : null),
      get: () => Promise.resolve(null),
      put: () => Promise.resolve(),
    };
    const resend = stubResend([]);
    try {
      await runCron({ SHEETS: bucket, ASSETS: bucket, ...opsMail });
      expect(resend.sent.map((m) => m.subject).toSorted()).toEqual([
        "Cire: cire-assets orphan deletion stopped for 3 days",
        "Cire: cire-sheets orphan deletion stopped for 3 days",
      ]);
    } finally {
      resend.restore();
    }
  }, 30_000);

  /**
   * Lands one refund Stripe refused a day ago through the Worker's `scheduled`
   * entry, with Stripe, osn-api and Resend stubbed at `fetch`, and reports
   * what reached each and the record left behind.
   */
  async function landRefundThroughCron(id: string, env: Record<string, unknown>) {
    const db = createD1Db(DB);
    const now = new Date();
    await db
      .insert(weddings)
      .values({
        id: `wed_${id}`,
        slug: id.replaceAll("_", "-"),
        displayName: "Cron Refund",
        createdAt: now,
        updatedAt: now,
        deletedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(weddingHosts)
      .values(ownerSeat(`wed_${id}`, "usr_cron_owner"))
      .onConflictDoNothing();
    // Decided a day ago and refused since: the oldest refund in the queue.
    const decided = Math.floor(now.getTime() / 1000) - 24 * 60 * 60;
    await DB.batch([
      DB.prepare(
        `INSERT INTO wedding_upgrade_purchases
           (id, wedding_id, entitlement, from_tier, status, checkout_session_id, payment_intent_id,
            amount_minor, currency, created_by_osn_profile_id, created_at, updated_at)
         VALUES (?, ?, 'gold', 'ivory', 'refunding', ?, ?, 4900, 'AUD', 'usr_cron_owner', ?, 1)`,
      ).bind(`upg_${id}`, `wed_${id}`, `cs_${id}`, `pi_${id}`, decided),
      DB.prepare(
        `INSERT INTO platform_refunds
           (id, purchase_id, entitlement, payment_intent_id, amount_minor, currency, reason,
            status, refund_id, owners_notified_at, created_at, updated_at)
         VALUES (?, ?, 'gold', ?, 4900, 'AUD', 'wedding_not_live', 'refunding', NULL, NULL, ?, 1)`,
      ).bind(`rfd_${id}`, `upg_${id}`, `pi_${id}`, decided),
    ]);

    const refunds: string[] = [];
    const lookups: string[] = [];
    const mail: { to: string[]; subject: string }[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://api.stripe.com/v1/refunds") {
        refunds.push(String(init?.body));
        return Promise.resolve(Response.json({ id: `re_${id}`, status: "succeeded" }));
      }
      if (url === "https://osn.example.test/internal/accounts/emails") {
        lookups.push(url);
        return Promise.resolve(
          Response.json({
            emails: [{ profile_id: "usr_cron_owner", email: "owner@example.test" }],
          }),
        );
      }
      if (url.startsWith("https://api.resend.com/")) {
        const body = JSON.parse(String(init?.body)) as unknown;
        for (const one of Array.isArray(body) ? body : [body]) {
          mail.push(one as { to: string[]; subject: string });
        }
        return Promise.resolve(Response.json({ id: "email_test", data: [{ id: "email_test" }] }));
      }
      // Any other sweep's call is not what is under test.
      return Promise.resolve(Response.json({}, { status: 404 }));
    }) as typeof fetch);
    try {
      await captureLogs(() =>
        runCron({
          STRIPE_SECRET_KEY: "sk_test_cron",
          WEB_ORIGIN: "https://invite.example.com,https://host.example.com",
          ...env,
        }),
      );
    } finally {
      spy.mockRestore();
    }
    const record = await DB.prepare(
      "SELECT status, refund_id, owners_notified_at FROM platform_refunds WHERE purchase_id = ?",
    )
      .bind(`upg_${id}`)
      .first<{ status: string; refund_id: string | null; owners_notified_at: number | null }>();
    const ours = refunds.filter((body) => body.includes(`payment_intent=pi_${id}`));
    const told = mail.filter((m) => m.subject === "Your Cire upgrade payment has been refunded");
    return { ours, lookups, told, record };
  }

  // The daily run is the second way a refund lands, and the cron builds its
  // own owner notices for it: a refund it completes mails the wedding's owner,
  // through Resend, at the address osn-api gives.
  it("mails the wedding's owner when the daily run lands a refund Stripe refused before", async () => {
    const landed = await landRefundThroughCron("cron", {
      RESEND_API_KEY: "re_test",
      ...(await osnArc()),
    });
    expect(landed.ours).toHaveLength(1);
    expect(landed.told).toEqual([expect.objectContaining({ to: ["owner@example.test"] })]);
    expect(landed.record).toMatchObject({ status: "auto_refunded", refund_id: "re_cron" });
    expect(landed.record?.owners_notified_at).not.toBeNull();
  }, 30_000);

  // Owner mail needs both the address lookup and a transport. With osn-api
  // but no Resend key the refund still lands, and nobody is looked up or told.
  it("lands the refund but tells nobody without a Resend key", async () => {
    const landed = await landRefundThroughCron("cron_quiet", await osnArc());
    expect(landed.ours).toHaveLength(1);
    expect(landed.lookups).toEqual([]);
    expect(landed.told).toEqual([]);
    expect(landed.record).toMatchObject({ status: "auto_refunded", refund_id: "re_cron_quiet" });
    expect(landed.record?.owners_notified_at).toBeNull();
  }, 30_000);

  /**
   * Runs the daily cron over one buffered enquiry to a claimed listing whose
   * organisation `BILLING` answers for, with osn-api and Resend stubbed at
   * `fetch` (Resend refusing every email when `resendRefuses`). Reports what
   * billing was asked, the mail Resend got, and the enquiry afterwards.
   */
  async function sweepGatedEnquiryThroughCron(
    id: string,
    env: Record<string, unknown>,
    resendRefuses = false,
  ) {
    const db = createD1Db(DB);
    const now = new Date();
    const weddingId = `wed_${id}`;
    const listingId = `dv_${id}`;
    const couple = `usr_${id}_couple`;
    await db
      .insert(weddings)
      .values({
        id: weddingId,
        slug: id.replaceAll("_", "-"),
        displayName: "Gate Cron",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat(weddingId, couple)).onConflictDoNothing();
    await db
      .insert(directoryVendors)
      .values({
        id: listingId,
        ownerOrgId: `org_${id}`,
        claimedByProfileId: `usr_${id}_vendor`,
        name: "Gate Florist",
        email: `${id}@vendor.example.test`,
        listed: "live",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    // A claim waiting for an operator, so the run has a reminder to send.
    await db
      .insert(directoryVendors)
      .values({
        id: `${listingId}_pending`,
        reviewOrgId: `org_${id}_pending`,
        reviewProfileId: `usr_${id}_pending`,
        name: "Pending Florist",
        listed: "draft",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(vendors)
      .values({
        id: `ven_${id}`,
        weddingId,
        directoryVendorId: listingId,
        name: "Gate Florist",
        category: "florist",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(vendorEnquiries)
      .values({
        id: `enq_${id}`,
        weddingId,
        directoryVendorId: listingId,
        vendorId: `ven_${id}`,
        pendingBody: "Are you free in March?",
        status: "open",
        createdBy: couple,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const billing = fakeBillingBinding(vendorProAnswer(false));
    const mail: { to: string[]; subject: string; reply_to?: string; text?: string }[] = [];
    const lookedUp: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://osn.example.test/internal/accounts/emails") {
        lookedUp.push(String(init?.body));
        return Promise.resolve(
          Response.json({ emails: [{ profile_id: couple, email: `${id}@couple.example.test` }] }),
        );
      }
      if (url.startsWith("https://api.resend.com/")) {
        const body = JSON.parse(String(init?.body)) as unknown;
        for (const one of Array.isArray(body) ? body : [body]) {
          mail.push(one as { to: string[]; subject: string; reply_to?: string; text?: string });
        }
        return Promise.resolve(
          resendRefuses
            ? Response.json({ message: "down" }, { status: 500 })
            : Response.json({ id: "email_test", data: [{ id: "email_test" }] }),
        );
      }
      // Any other sweep's call is not what is under test.
      return Promise.resolve(Response.json({}, { status: 404 }));
    }) as typeof fetch);
    try {
      await captureLogs(() =>
        runCron({ BILLING: billing.binding, RESEND_API_KEY: "re_test", ...env }),
      );
    } finally {
      spy.mockRestore();
    }
    const row = await DB.prepare(
      "SELECT routing, email_due_at, zap_chat_id, pending_body FROM vendor_enquiries WHERE id = ?",
    )
      .bind(`enq_${id}`)
      .first<{
        routing: string;
        email_due_at: number | null;
        zap_chat_id: string | null;
        pending_body: string | null;
      }>();
    const toVendor = mail.filter((m) => m.to.includes(`${id}@vendor.example.test`));
    const reminders = mail.filter((m) => m.subject.includes("waiting for review"));
    // Rows earlier cases left in the shared database are swept too; count only this one's.
    const checks = billing.calls.filter(
      (c) => c.method === "check" && c.input.ref.endsWith(`:org_${id}`),
    );
    const coupleLookedUp = lookedUp.some((body) => body.includes(couple));
    return { checks, toVendor, reminders, row, coupleLookedUp };
  }

  // The cron builds the vendor gate from BILLING and VENDOR_BILLING_ENFORCED,
  // and the email-only delivery from osn-api and Resend.
  it("sends a free vendor's buffered enquiry as an email from the daily run, without the couple's address", async () => {
    const swept = await sweepGatedEnquiryThroughCron("gate_cron", {
      VENDOR_BILLING_ENFORCED: "true",
      CIRE_OPS_EMAIL: "ops@example.test",
      ...(await osnArc()),
    });
    expect(swept.checks).toEqual([
      {
        method: "check",
        input: { ref: "https://id.example.com:org_gate_cron", feature: "vendor_pro" },
      },
    ]);
    expect(swept.toVendor).toEqual([
      expect.objectContaining({ to: ["gate_cron@vendor.example.test"] }),
    ]);
    // The couple sent it before anything could tell them a vendor would get
    // their address: no reply-to, no address in the body, no lookup.
    expect(swept.toVendor[0]?.reply_to).toBeUndefined();
    expect(JSON.stringify(swept.toVendor)).not.toContain("gate_cron@couple.example.test");
    expect(swept.coupleLookedUp).toBe(false);
    expect(swept.row).toEqual({
      routing: "email",
      email_due_at: null,
      zap_chat_id: null,
      pending_body: "Are you free in March?",
    });
    // The operator reminder rides the same run.
    expect(swept.reminders).toHaveLength(1);
  });

  it("keeps the email owed when Resend refuses it in the daily run", async () => {
    const swept = await sweepGatedEnquiryThroughCron(
      "gate_cron_refused",
      { VENDOR_BILLING_ENFORCED: "true", ...(await osnArc()) },
      true,
    );
    expect(swept.toVendor).toHaveLength(1);
    expect(swept.row).toMatchObject({ routing: "email", pending_body: "Are you free in March?" });
    expect(swept.row?.email_due_at).not.toBeNull();
  });

  it("asks billing nothing in the daily run while VENDOR_BILLING_ENFORCED is unset", async () => {
    const swept = await sweepGatedEnquiryThroughCron("gate_cron_off", {
      // The other two flags do not turn the gate on.
      VENDOR_BILLING_CHECKOUT_ENABLED: "true",
      VENDOR_BILLING_INR_ENABLED: "true",
      ...(await osnArc()),
    });
    expect(swept.checks).toEqual([]);
    expect(swept.toVendor).toEqual([]);
    expect(swept.row).toMatchObject({ routing: "thread", email_due_at: null });
  });

  it("leaves a free vendor's enquiry buffered without Resend, and still asks billing", async () => {
    const swept = await sweepGatedEnquiryThroughCron("gate_cron_no_mail", {
      VENDOR_BILLING_ENFORCED: "true",
      RESEND_API_KEY: undefined,
      ...(await osnArc()),
    });
    expect(swept.checks).toHaveLength(1);
    expect(swept.toVendor).toEqual([]);
    expect(swept.row).toMatchObject({ routing: "thread", zap_chat_id: null, email_due_at: null });
  });

  it("adds the RSVP digest, in a session of its own, only when it has a transport and osn-api", async () => {
    const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
    const mail = { RESEND_API_KEY: "re_test", OSN_API_URL: "https://osn.example.test" };
    const arc = { CIRE_API_ARC_PRIVATE_KEY: jwk, CIRE_API_ARC_KEY_ID: "kid_test" };

    const full = await runCron({ ...mail, ...arc });
    expect(full.pending).toHaveLength(12);
    expect(full.probe.constraints).toEqual(Array.from({ length: 12 }, () => D1_SESSION_CONSTRAINT));
    expect(full.probe.bindingQueries).toEqual([]);

    // Either half missing: no digest.
    expect((await runCron(mail)).pending).toHaveLength(11);
    expect((await runCron({ ...arc, OSN_API_URL: mail.OSN_API_URL })).pending).toHaveLength(11);
  }, 30_000);

  // The retention sweep mails its parting summaries only through a real
  // transport to an address osn-api gives. Without either, it gets no notifier
  // and sweeps silently; a log transport standing in would be mail nobody
  // reads, recorded as the couple having been told.
  const osnArc = async () => ({
    OSN_API_URL: "https://osn.example.test",
    CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
    CIRE_API_ARC_KEY_ID: "kid_test",
  });
  /** Runs the cron and returns the notifier the retention sweep was handed. */
  const cronNotifier = async (extraEnv: Record<string, unknown>) => {
    const sweep = spyOn(retentionService, "sweepExpiredGuestData");
    try {
      await captureLogs(() => runCron(extraEnv));
      // The sweep runs either way; only its third argument differs.
      expect(sweep).toHaveBeenCalledTimes(1);
      return sweep.mock.calls[0]?.[2];
    } finally {
      sweep.mockRestore();
    }
  };

  it("gives the retention sweep a gift-summary notifier that mails through Resend, with a Resend key and osn-api's ARC settings", async () => {
    const notify = await cronNotifier({ RESEND_API_KEY: "re_test", ...(await osnArc()) });
    if (notify === undefined) throw new Error("the retention sweep was given no notifier");

    const sent: unknown[] = [];
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://osn.example.test/internal/accounts/emails") {
        return Promise.resolve(
          Response.json({ emails: [{ profile_id: "usr_owner", email: "owner@example.test" }] }),
        );
      }
      if (url.startsWith("https://api.resend.com/")) {
        // The batch endpoint takes an array of emails, the single one an email.
        const body = JSON.parse(String(init?.body)) as { to: unknown } | { to: unknown }[];
        sent.push(...(Array.isArray(body) ? body : [body]).map((email) => email.to));
        return Promise.resolve(Response.json({ data: [{ id: "email_test" }] }));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }) as typeof fetch);
    const notice: GiftSummaryNotice = {
      weddingId: "wed_notified",
      weddingName: "Notified Wedding",
      ownerOsnProfileIds: ["usr_owner"],
      currency: "AUD",
      retainedFrom: { rule: "final-event", on: "2025-05-10" },
      summary: {
        sweptOn: "2026-06-17",
        firstGiftOn: "2025-05-11",
        lastGiftOn: "2025-05-11",
        claims: { reserved: 0, purchased: 0 },
        contributions: {
          count: 1,
          totals: [{ currency: "AUD", amountMinor: 5_000, count: 1 }],
          gifts: [{ on: "2025-05-11", amountMinor: 5_000, currency: "AUD" }],
        },
      },
    };
    try {
      await captureLogs(() => Effect.runPromise(notify([notice])));
    } finally {
      fetchSpy.mockRestore();
    }

    // Delivery is a real send: the address osn-api gave, through Resend.
    expect(sent).toEqual([["owner@example.test"]]);
  }, 30_000);

  it.each([
    ["osn-api's ARC settings but no Resend key", {}, true],
    ["a Resend key but no osn-api ARC settings", { RESEND_API_KEY: "re_test" }, false],
    [
      "osn-api's ARC settings and a Resend key whose RESEND_API_URL the deployed tier refuses",
      { RESEND_API_KEY: "re_test", RESEND_API_URL: "http://localhost:4008" },
      true,
    ],
  ])(
    "gives the retention sweep no gift-summary notifier with %s",
    async (_, mail, withArc) => {
      const notify = await cronNotifier({ ...mail, ...(withArc ? await osnArc() : {}) });
      expect(notify).toBeUndefined();
    },
    30_000,
  );

  // `undefined` is a Worker whose OSN_ENV is absent: a deployed tier too.
  it.each(["production", undefined])(
    "skips the RSVP digest when WEB_ORIGIN fails the boot check, with OSN_ENV %p",
    async (tier) => {
      // A cron-only isolate never runs the `fetch` check, and the digest builds
      // its portal links from WEB_ORIGIN.
      const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
      let result: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        result = await runCron({
          OSN_ENV: tier,
          RESEND_API_KEY: "re_test",
          OSN_API_URL: "https://osn.example.test",
          CIRE_API_ARC_PRIVATE_KEY: jwk,
          CIRE_API_ARC_KEY_ID: "kid_test",
          WEB_ORIGIN: "http://localhost:4321",
        });
      });
      expect(result?.pending).toHaveLength(11);
      expect(logs).toContain("scheduled rsvp digest skipped: WEB_ORIGIN misconfigured");
    },
    30_000,
  );

  it.each(["production", undefined])(
    "sends no cron mail, and logs why after every sweep is handed off, when a deployed tier (OSN_ENV %p) carries RESEND_API_URL",
    async (tier) => {
      // Everything the digest needs is present except a transport it may use:
      // the override is refused in a deployed tier, so no mail goes anywhere and
      // every sweep still runs. The reason is logged last, so no sweep waits on
      // the logger.
      const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
      const handedOff = "<sweep handed to waitUntil>";
      const sink = (globalThis as typeof globalThis & { console: Console }).console;
      let result: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        result = await runCron(
          {
            OSN_ENV: tier,
            RESEND_API_KEY: "re_test",
            RESEND_API_URL: "http://localhost:4008",
            OSN_API_URL: "https://osn.example.test",
            CIRE_API_ARC_PRIVATE_KEY: jwk,
            CIRE_API_ARC_KEY_ID: "kid_test",
          },
          () => sink.log(handedOff),
        );
      });
      expect(result?.pending).toHaveLength(11);
      expect(logs.split(handedOff).length - 1).toBe(11);
      expect(logs.indexOf("email disabled: Resend misconfigured")).toBeGreaterThan(
        logs.lastIndexOf(handedOff),
      );
      expect(logs).toContain("RESEND_API_URL");
      expect(logs).not.toContain("localhost:4008");
      expect(logs.split(UNNAMED_TIER).length - 1).toBe(tier === undefined ? 1 : 0);
    },
    30_000,
  );

  it("asks osn-api for owners' addresses only when there is a Resend transport to mail them", async () => {
    // Owner notices with no transport would be looked up and then dropped on
    // the log stand-in, so a refused override must also switch the lookup off.
    const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
    const withMail = {
      ...BASE_ENV,
      RESEND_API_KEY: "re_test",
      OSN_API_URL: "https://osn.example.test",
      CIRE_API_ARC_PRIVATE_KEY: jwk,
      CIRE_API_ARC_KEY_ID: "kid_test",
    };
    const fetchWith = (env: Record<string, unknown>) =>
      handler.fetch!(
        inviteRequest(),
        { ...env, DB: probeD1().binding } as unknown as Parameters<
          NonNullable<typeof handler.fetch>
        >[1],
        ctx,
      );
    const lookup = spyOn(osnBridge, "createOrganiserEmailLookupFromEnv");
    try {
      await captureLogs(() => fetchWith(withMail));
      expect(lookup).toHaveBeenCalledTimes(1);

      lookup.mockClear();
      await captureLogs(() => fetchWith({ ...withMail, RESEND_API_URL: "http://localhost:4008" }));
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it.each(["production", undefined])(
    "still serves, and logs why mail is off, when a deployed tier (OSN_ENV %p) carries RESEND_API_URL",
    async (tier) => {
      // A fresh binding forces a fresh app build, which is where the reason is
      // logged. cire's email is fail-soft: a refused override costs mail, never
      // the Worker.
      const probe = probeD1();
      const env = {
        ...BASE_ENV,
        OSN_ENV: tier,
        RESEND_API_KEY: "re_test",
        RESEND_API_URL: "http://localhost:4008",
        DB: probe.binding,
      } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
      const statuses: number[] = [];
      const logs = await captureLogs(async () => {
        // The second request reuses the isolate's cached app, so the reason is
        // logged once, at the build, not on every request.
        statuses.push((await handler.fetch!(inviteRequest(), env, ctx)).status);
        statuses.push((await handler.fetch!(inviteRequest(), env, ctx)).status);
      });
      expect(statuses).toEqual([404, 404]);
      expect(logs.split("email disabled: Resend misconfigured").length - 1).toBe(1);
      expect(logs).not.toContain("localhost:4008");
    },
  );
});

// The CSP collector labels a report by the site its document came from, using
// the origins the Worker reads out of `WEB_ORIGIN` (guest invite, organiser
// portal, vendor portal). Driven through the real entry point with the
// committed production list, so a change to that mapping in `src/index.ts` or
// to the list's order in `wrangler.toml` shows up here. The dev list's order is
// the cire stack's, which its K1 test (`cire/infra/tests/stack.test.ts`) holds.
describe("CSP report site labels from WEB_ORIGIN", () => {
  it("labels a report from the vendor portal as vendor", async () => {
    const toml = await Bun.file(new URL("../wrangler.toml", import.meta.url)).text();
    const webOrigin = (
      Bun.TOML.parse(toml) as { env: { production: { vars: { WEB_ORIGIN: string } } } }
    ).env.production.vars.WEB_ORIGIN;
    const vendorOrigin = webOrigin.split(",").map((origin) => origin.trim())[2];
    expect(vendorOrigin).toBeDefined();

    // The Worker caches its app per D1 binding, so a binding it has not seen
    // makes it build one from this env's WEB_ORIGIN.
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = {
      ...BASE_ENV,
      WEB_ORIGIN: webOrigin,
      DB: freshBinding,
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];

    const attrs = { effectiveDirective: "manifest-src", site: "vendor", disposition: "enforce" };
    const before = await counterValue(CIRE_METRICS.cspReport, attrs);
    const res = await handler.fetch!(
      new Request("https://api.example.com/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/csp-report", "cf-connecting-ip": "203.0.113.61" },
        body: JSON.stringify({
          "csp-report": {
            "document-uri": `${vendorOrigin}/claim?token=x`,
            "effective-directive": "manifest-src",
            "blocked-uri": "https://cdn.example/manifest.json",
            disposition: "enforce",
          },
        }),
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
      env,
      ctx,
    );

    expect(res.status).toBe(204);
    expect(await counterValue(CIRE_METRICS.cspReport, attrs)).toBe(before + 1);
  });
});

describe("RSVP CSV export at the Worker entry", () => {
  it("serves the export through the Effect handle", async () => {
    const db = createD1Db(DB_REALTIME);
    const now = new Date();
    await db
      .insert(weddings)
      .values({ id: "wed_csv", slug: "csv", displayName: "CSV", createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    await db
      .insert(weddingHosts)
      .values(ownerSeat("wed_csv", "usr_csv_owner"))
      .onConflictDoNothing();
    const token = await seedOrganiserSession(db, "usr_csv_owner");
    const res = await handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings/wed_csv/rsvps.csv", {
        headers: { "cf-connecting-ip": "203.0.113.20", cookie: `cire_org_session=${token}` },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      { ...BASE_ENV, DB: DB_REALTIME } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1],
      ctx,
    );
    // A 500 here means the wiring lost the Effect handle: the export dies without it.
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("cire-rsvps-csv.csv");
  });
});

describe("realtime subscribe at the Worker entry", () => {
  const PORTAL = "https://host.example.com";
  const TOPIC_PATH = `/realtime/${encodeURIComponent("cire:wedding:wed_rt")}`;

  /**
   * A new object over the same database. The Worker caches its app keyed on
   * the identity of `env.DB`, so a fresh binding makes it rebuild with this
   * test's env — the same trick as `probeD1` above. Methods are bound to the
   * real binding, as `probeD1` does, so nothing reaches Miniflare's internals
   * through the proxy.
   */
  const freshBinding = (): D1Database =>
    new Proxy(DB_REALTIME, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  async function seedOwner(): Promise<string> {
    const db = createD1Db(DB_REALTIME);
    const now = new Date();
    await db
      .insert(weddings)
      .values({ id: "wed_rt", slug: "rt", displayName: "RT", createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat("wed_rt", "usr_rt_owner")).onConflictDoNothing();
    return seedOrganiserSession(db, "usr_rt_owner");
  }

  function envWith(hubResponse?: Response) {
    const hub = hubResponse
      ? {
          getByName: () => ({
            fetch: async () => hubResponse,
            publish: async () => 0,
          }),
        }
      : undefined;
    return {
      ...BASE_ENV,
      DB: freshBinding(),
      WEB_ORIGIN: `https://invite.example.com,${PORTAL}`,
      ...(hub ? { REALTIME_HUB: hub } : {}),
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
  }

  it("hands an admitted upgrade the hub's own response, not one Elysia rebuilt", async () => {
    const token = await seedOwner();
    const hubResponse = new Response(null, { status: 101 });
    const res = await handler.fetch!(
      new Request(`https://api.example.com${TOPIC_PATH}`, {
        headers: {
          "cf-connecting-ip": "203.0.113.9",
          upgrade: "websocket",
          origin: PORTAL,
          cookie: `cire_org_session=${token}`,
        },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      envWith(hubResponse),
      ctx,
    );
    expect(res).toBe(hubResponse);
  });

  it("refuses by itself, before Elysia: no 404, and no CORS headers even for the portal", async () => {
    // The portal's own origin with no session: Elysia's CORS plugin would echo
    // this origin on any response it built, so a missing header proves the
    // refusal never went through the app.
    const res = await handler.fetch!(
      new Request(`https://api.example.com${TOPIC_PATH}`, {
        headers: {
          "cf-connecting-ip": "203.0.113.9",
          upgrade: "websocket",
          origin: PORTAL,
        },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      envWith(new Response(null, { status: 101 })),
      ctx,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.text()).toBe("");
  });

  const HUB_MISSING = "REALTIME_HUB binding missing in a deployed tier";

  it("serves a deployed tier without the hub binding, answering 503 for realtime only", async () => {
    const env = envWith();
    const token = await seedOwner();
    let realtime = new Response();
    const logs = await captureLogs(async () => {
      realtime = await handler.fetch!(
        new Request(`https://api.example.com${TOPIC_PATH}`, {
          headers: {
            "cf-connecting-ip": "203.0.113.9",
            upgrade: "websocket",
            origin: PORTAL,
            cookie: `cire_org_session=${token}`,
          },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    });
    expect(realtime.status).toBe(503);
    // Loud in a deployed tier: the missing binding is logged as an error.
    expect(logs).toMatch(new RegExp(`ERROR \\(#\\d+\\): ${HUB_MISSING}`));
    const list = await handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings", {
        headers: { cookie: `cire_org_session=${token}` },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      env,
      ctx,
    );
    expect(list.status).toBe(200);
  });

  it("says nothing about a missing hub in the local tier", async () => {
    const env = {
      ...(envWith() as unknown as Record<string, unknown>),
      OSN_ENV: "local",
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const token = await seedOwner();
    let realtime = new Response();
    const logs = await captureLogs(async () => {
      realtime = await handler.fetch!(
        new Request(`https://api.example.com${TOPIC_PATH}`, {
          headers: {
            "cf-connecting-ip": "203.0.113.9",
            upgrade: "websocket",
            origin: PORTAL,
            cookie: `cire_org_session=${token}`,
          },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    });
    expect(realtime.status).toBe(503);
    expect(logs).not.toContain(HUB_MISSING);
  });

  it("hands a co-host write's publish to ctx.waitUntil, so the response never waits on the hub", async () => {
    const token = await seedOwner();
    await createD1Db(DB_REALTIME)
      .insert(weddingHosts)
      .values({
        id: "whost_rt_cohost",
        weddingId: "wed_rt",
        osnProfileId: "usr_rt_cohost",
        addedByOsnProfileId: "usr_rt_owner",
        role: "editor",
        createdAt: new Date(),
      })
      .onConflictDoNothing();

    // A hub whose publish is held until the test lets it go. Run inline, it
    // would hold the response with it.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const published: string[] = [];
    const scheduled: Promise<unknown>[] = [];
    const env = {
      ...BASE_ENV,
      DB: freshBinding(),
      WEB_ORIGIN: `https://invite.example.com,${PORTAL}`,
      REALTIME_HUB: {
        getByName: (name: string) => ({
          fetch: async () => new Response(null, { status: 101 }),
          publish: async () => {
            published.push(name);
            await held;
            return 1;
          },
        }),
      },
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const recordingCtx = {
      ...ctx,
      waitUntil: (promise: Promise<unknown>) => {
        scheduled.push(promise);
      },
    } as ExecutionContext;

    try {
      const response = handler.fetch!(
        new Request("https://api.example.com/api/organiser/weddings/wed_rt/hosts/usr_rt_cohost", {
          method: "DELETE",
          headers: { origin: PORTAL, cookie: `cire_org_session=${token}` },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        recordingCtx,
      );
      // Under the publish timeout (2 s), which an inline publish would hold the
      // response for. The limit is 1.8 s, not tighter: this handler took 1,073 ms
      // on a loaded CI runner, and a publish held inline never returns at all, so
      // a generous limit still catches the regression.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<"timed out">((resolve) => {
        timer = setTimeout(() => resolve("timed out"), 1800);
      });
      const first = await Promise.race([response, timedOut]);
      clearTimeout(timer);

      expect(first).not.toBe("timed out");
      expect((first as Response).status).toBe(200);
      expect(published).toEqual(["cire:wedding:wed_rt"]);
      // The held publish is one of the promises the Worker handed to
      // `waitUntil`, still running after the response went out.
      const states = await Promise.all(
        scheduled.map((promise) =>
          Promise.race([
            promise.then(
              () => "settled",
              () => "settled",
            ),
            new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 0)),
          ]),
        ),
      );
      expect(states).toContain("pending");
    } finally {
      release();
      await Promise.allSettled(scheduled);
    }
  });
});

describe("co-host add at the Worker entry", () => {
  const PORTAL = "https://host.example.com";
  const OSN_API = "https://osn.example.test";
  const OWNER = "usr_add_owner";
  /** Handle → profile id, as osn-api's profile-by-handle answers it. */
  const PROFILES: Record<string, string> = { blocker: "usr_add_blocker", friend: "usr_add_friend" };

  /** A new object over the same database, so the Worker rebuilds its cached
   *  app with this test's env (the app is cached on `env.DB`'s identity). */
  const freshBinding = (): D1Database =>
    new Proxy(DB_REALTIME, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  it("builds the block check from env: a handle osn-api reports blocked is refused, another is seated", async () => {
    const db = createD1Db(DB_REALTIME);
    const now = new Date();
    await db
      .insert(weddings)
      .values({ id: "wed_add", slug: "add", displayName: "Add", createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat("wed_add", OWNER)).onConflictDoNothing();
    const token = await seedOrganiserSession(db, OWNER);

    const asked: string[] = [];
    const osnApi = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
    ) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== OSN_API) return Promise.reject(new Error(`unexpected fetch ${url.href}`));
      if (url.pathname === "/graph/internal/profile-by-handle") {
        const handle = url.searchParams.get("handle")!.replace(/^@/, "");
        const profileId = PROFILES[handle];
        return Promise.resolve(
          profileId ? Response.json({ profileId, handle }) : Response.json({}, { status: 404 }),
        );
      }
      if (url.pathname === "/graph/internal/either-blocked") {
        const pair = [url.searchParams.get("profileA"), url.searchParams.get("profileB")];
        asked.push(pair.join(" "));
        return Promise.resolve(Response.json({ blocked: pair.includes("usr_add_blocker") }));
      }
      return Promise.reject(new Error(`unexpected osn-api call ${url.pathname}`));
    }) as typeof fetch);

    const env = {
      ...BASE_ENV,
      DB: freshBinding(),
      WEB_ORIGIN: `https://invite.example.com,${PORTAL}`,
      OSN_API_URL: OSN_API,
      CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
      CIRE_API_ARC_KEY_ID: "kid_test",
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const add = (handle: string) =>
      handler.fetch!(
        new Request("https://api.example.com/api/organiser/weddings/wed_add/hosts", {
          method: "POST",
          headers: {
            origin: PORTAL,
            cookie: `cire_org_session=${token}`,
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.30",
          },
          body: JSON.stringify({ handle }),
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );

    try {
      const refused = await add("blocker");
      expect(refused.status).toBe(404);
      expect(await jsonBody(refused)).toEqual({ error: "No OSN account with that handle" });

      const seated = await add("friend");
      expect(seated.status).toBe(201);
    } finally {
      osnApi.mockRestore();
    }

    expect(asked).toEqual([`usr_add_blocker ${OWNER}`, `usr_add_friend ${OWNER}`]);
    const seats = await db
      .select({ osnProfileId: weddingHosts.osnProfileId })
      .from(weddingHosts)
      .where(eq(weddingHosts.weddingId, "wed_add"));
    expect(seats.map((s) => s.osnProfileId).toSorted()).toEqual(["usr_add_friend", OWNER]);
  });
});

describe("osn-api's ARC key ids on the Worker", () => {
  const SHORT = "x".repeat(31);
  const WARNING =
    "osn-api's ARC key ids are not checked: OSN_ARC_KID_SECRET is shorter than 32 characters";

  /**
   * One deletion preview from osn-api through the Worker, built for `extra`
   * on a binding it has not seen (the app is cached per D1 binding, and the
   * warning is logged when it is built): with a made-up kid, or with osn-api's
   * real key. The made-up kid is published too, so only the kid check can
   * refuse it. Counts the Worker's fetches of osn-api's key list.
   */
  async function previewThroughWorker(
    extra: Record<string, unknown>,
    kid: "made-up" | "real",
  ): Promise<{ status: number; fetches: number; logs: string }> {
    const arc = await osnArcStandIn(undefined, BASE_ENV.OSN_ISSUER_URL);
    try {
      const freshBinding = {
        prepare: (query: string) => DB.prepare(query),
        batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
        withSession: (constraint: string) => DB.withSession(constraint),
      };
      const env = { ...BASE_ENV, ...extra, DB: freshBinding } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1];
      const scope = "account:deletion-preview";
      const authorization =
        kid === "real"
          ? await arc.token(scope)
          : await arc.tokenUnderKid(
              scope,
              `${crypto.randomUUID()}.${arc.kid.split(".")[1]}.${"A".repeat(22)}`,
            );
      const request = new Request("https://api.example.com/internal/account-deletion-preview", {
        method: "POST",
        headers: { "content-type": "application/json", authorization },
        body: JSON.stringify({ profileIds: ["usr_nobody"], deletesAt: 1_900_000_000 }),
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
      let status = 0;
      const logs = await captureLogs(async () => {
        status = (await handler.fetch!(request, env, ctx)).status;
      });
      return { status, fetches: arc.fetches(), logs };
    } finally {
      arc.restore();
    }
  }

  it("with OSN_ARC_KID_SECRET, refuses a made-up kid before fetching osn-api's keys, and does not warn", async () => {
    const { status, fetches, logs } = await previewThroughWorker(
      { OSN_ARC_KID_SECRET: KID_SECRET },
      "made-up",
    );
    expect({ status, fetches }).toEqual({ status: 401, fetches: 0 });
    expect(logs).not.toContain(WARNING);
  });

  it("with OSN_ARC_KID_SECRET, admits osn-api's real key after one fetch", async () => {
    const { status, fetches, logs } = await previewThroughWorker(
      { OSN_ARC_KID_SECRET: KID_SECRET },
      "real",
    );
    expect({ status, fetches }).toEqual({ status: 200, fetches: 1 });
    expect(logs).not.toContain(WARNING);
  });

  it("with a value under 32 characters, checks no kid, and says so once, never with the value", async () => {
    const { status, fetches, logs } = await previewThroughWorker(
      { OSN_ARC_KID_SECRET: SHORT },
      "made-up",
    );
    expect({ status, fetches }).toEqual({ status: 200, fetches: 1 });
    expect(logs.split(WARNING).length - 1).toBe(1);
    expect(logs).not.toContain(SHORT);
  });

  it("without OSN_ARC_KID_SECRET, checks no kid and says nothing about it", async () => {
    const { status, fetches, logs } = await previewThroughWorker({}, "made-up");
    expect({ status, fetches }).toEqual({ status: 200, fetches: 1 });
    expect(logs).not.toContain(WARNING);
  });
});

describe("vendor billing on the Worker's fetch entry", () => {
  const ORG = "org_entry_billing";
  const ADMIN = "usr_entry_billing_admin";
  const status: BillingBinding["status"] = async (ref) => ({
    ok: true,
    customerRef: ref,
    subscriptions: [],
    grants: [],
    features: { vendor_pro: { allowed: false, reason: "none", status: null, until: null } },
  });
  const catalogue: BillingBinding["catalogue"] = async () => ({
    ok: true,
    plans: [
      {
        planId: "vendor_pro_monthly",
        name: "Vendor Pro, monthly",
        group: "vendor",
        lookupKey: "vendor_pro_monthly_v1",
        available: true,
        priceId: "price_m",
        interval: "month",
        taxBehavior: "exclusive",
        defaultCurrency: "AUD",
        prices: [
          { currency: "AUD", unitAmount: 4900 },
          { currency: "INR", unitAmount: 199900 },
        ],
      },
    ],
  });

  /**
   * One GET of the organisation's billing through `handler.fetch`, as its
   * admin, osn-api stubbed at `fetch`. Each call is on a binding the handler
   * has not seen, so it builds the app from `env` (the app is cached per D1
   * binding).
   */
  async function getBilling(env: Record<string, unknown>) {
    const token = await seedOrganiserSession(createD1Db(DB_REALTIME), ADMIN);
    const freshBinding = {
      prepare: (query: string) => DB_REALTIME.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB_REALTIME.batch(statements),
      withSession: (constraint: string) => DB_REALTIME.withSession(constraint),
    };
    const spy = spyOn(globalThis, "fetch").mockImplementation(((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("https://osn.example.test/organisations/internal/membership")) {
        return Promise.resolve(Response.json({ role: "admin" }));
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    }) as typeof fetch);
    try {
      return await handler.fetch!(
        new Request(`https://api.example.com/api/vendor/orgs/${ORG}/billing`, {
          headers: { "cf-connecting-ip": "203.0.113.30", cookie: `cire_org_session=${token}` },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        {
          ...BASE_ENV,
          DB: freshBinding,
          OSN_API_URL: "https://osn.example.test",
          CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
          CIRE_API_ARC_KEY_ID: "kid_test",
          ...env,
        } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1],
        ctx,
      );
    } finally {
      spy.mockRestore();
    }
  }

  it("answers the organisation's billing from BILLING with VENDOR_BILLING_CHECKOUT_ENABLED, INR only with its flag", async () => {
    const plain = fakeBillingBinding({ status, catalogue });
    const res = await getBilling({
      BILLING: plain.binding,
      VENDOR_BILLING_CHECKOUT_ENABLED: "true",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { plans: Array<{ prices: Array<{ currency: string }> }> };
    expect(body.plans.flatMap((plan) => plan.prices.map((p) => p.currency))).toEqual(["AUD"]);
    expect(plain.calls.map((c) => c.method).toSorted()).toEqual(["catalogue", "status"]);
    expect(plain.calls).toContainEqual({
      method: "status",
      input: { ref: `https://id.example.com:${ORG}` },
    });

    const inr = fakeBillingBinding({ status, catalogue });
    const withInr = await getBilling({
      BILLING: inr.binding,
      VENDOR_BILLING_CHECKOUT_ENABLED: "true",
      VENDOR_BILLING_INR_ENABLED: "true",
    });
    const inrBody = (await withInr.json()) as {
      plans: Array<{ prices: Array<{ currency: string }> }>;
    };
    expect(inrBody.plans.flatMap((plan) => plan.prices.map((p) => p.currency))).toEqual([
      "AUD",
      "INR",
    ]);
  });

  it("mounts no billing route without VENDOR_BILLING_CHECKOUT_ENABLED or without BILLING", async () => {
    const { binding, calls } = fakeBillingBinding({ status, catalogue });
    for (const env of [
      { BILLING: binding },
      { BILLING: binding, VENDOR_BILLING_ENFORCED: "true", VENDOR_BILLING_INR_ENABLED: "true" },
      { VENDOR_BILLING_CHECKOUT_ENABLED: "true" },
    ]) {
      expect((await getBilling(env)).status).toBe(404);
    }
    expect(calls).toEqual([]);
  });
});
