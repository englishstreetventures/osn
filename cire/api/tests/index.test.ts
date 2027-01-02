import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  families,
  guestMailWaiting,
  guests,
  vendorEnquiries,
  vendors,
  weddingHosts,
  weddings,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT } from "@cire/guest-email";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailService, type SendEmailInput } from "@shared/email";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Effect, type Layer } from "effect";
import { Compiled, Elysia } from "elysia";

import { probeRequests, type ProbeRequest } from "../scripts/d1-latency-probe";
import * as appModule from "../src/app";
import { D1_SESSION_CONSTRAINT } from "../src/db/d1-session";
import { createD1Db } from "../src/db/index";
import { DDL } from "../src/db/setup";
import handler from "../src/index";
import { DAILY_CRON, HAND_BACK_CRON, HOURLY_CRON } from "../src/lib/crons";
import { CIRE_METRICS } from "../src/metrics";
import { assetReconcileService } from "../src/services/asset-reconcile";
import type { BillingBinding } from "../src/services/billing";
import { claimReviewService } from "../src/services/claim-review";
import { hashGuestEmail } from "../src/services/email-suppression";
import { maintenanceSweeps } from "../src/services/maintenance-sweeps";
import { organiserSessionService } from "../src/services/organiser-session";
import * as osnBridge from "../src/services/osn-bridge";
import { RECONCILE_STOP_KEY } from "../src/services/r2-reconcile";
import { refundRecordSweep } from "../src/services/refund-record-sweep";
import { type GiftSummaryNotice, retentionService } from "../src/services/retention";
import { rsvpChangeService } from "../src/services/rsvp-changes";
import { rsvpDigestService } from "../src/services/rsvp-digest";
import { sessionService } from "../src/services/session";
import { sheetReconcileService } from "../src/services/sheet-reconcile";
import { jsonBody } from "./test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "./test-helpers/billing-binding";
import { captureLogs } from "./test-helpers/capture-logs";
import { ddlStatements } from "./test-helpers/ddl-statements";
import { fullWeddingKeys, fullWeddingStatements } from "./test-helpers/full-wedding";
import { r2Uploaded } from "./test-helpers/library-dates";
import { counterValue } from "./test-helpers/metrics-harness";
import { Miniflare } from "./test-helpers/miniflare";
import { seedOrganiserSession } from "./test-helpers/organiser-session";
import { KID_SECRET, osnArc as osnArcStandIn } from "./test-helpers/osn-arc";
import { fakeForgetWorker, fakeSupportWorker } from "./test-helpers/support-worker";
import { ownerSeat } from "./test-helpers/wedding";

let mf: Miniflare;
let DB: D1Database;
let DB_REALTIME: D1Database;
let savedOsnEnv: string | undefined;

const MF_HOOK_TIMEOUT_MS = 30_000;
setDefaultTimeout(120_000);

const UNNAMED_TIER = "OSN_ENV is absent or names no tier";

const fakeRateLimiter = { limit: async () => ({ success: true }) };

const BASE_ENV = {
  OSN_ENV: "production",
  WEB_ORIGIN: "https://app.example.com",
  OSN_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
  OSN_ISSUER_URL: "https://id.example.com",
  OSN_AUDIENCE: "osn-access",
  CLAIM_RATE_LIMITER: fakeRateLimiter,
};

const ALL_EMAIL = { RESEND_API_KEY: "re_test", CIRE_OTHER_EMAIL_ENABLED: "true" };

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
  exports: {},
  abort: () => {},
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
    getActiveSpan: () => undefined,
    withActiveSpan: () => {
      throw new Error("tracing not available in this test context");
    },
    Span: StubSpan,
  },
};

beforeAll(async () => {
  savedOsnEnv = process.env.OSN_ENV;
  delete process.env.OSN_ENV;
  delete process.env.BOOTSTRAP_OWNER_PROFILE_ID;

  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "cire-test-index", DB_REALTIME: "cire-test-index-realtime" },
  });
  DB = await mf.getD1Database("DB");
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

describe("CLAIM_RATE_LIMITER fail-closed guard", () => {
  const runFetch = (env: Record<string, unknown>) =>
    handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings"),
      { DB, ...env } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1],
      ctx,
    );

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
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("also fail-closes 503 in the `dev` deployed tier when the binding is absent", async () => {
    const res = await runFetch(withoutBindingAt("dev"));
    expect(res.status).toBe(503);
  });

  it("boots (in-memory fallback) in the `local` tier when the binding is absent", async () => {
    const res = await runFetch(withoutBindingAt("local"));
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
    expect(res.status).not.toBe(503);
    expect(res.status).toBe(401);
  });
});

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
    await DB.prepare(`DELETE FROM weddings WHERE id = '${LISTED}'`).run();
  });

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
  const KEY = "stripe-key-under-test-7f3a";
  const WEBHOOK_SECRET = "connect-webhook-secret-under-test-9c1d";
  const WARNING = "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET";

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
        body: JSON.stringify({ amount: "50", currency: "AUD" }),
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
  const SECRET = "operator-erasure-".repeat(3);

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

  it("links a kept item to the hosts' privacy notice on MARKETING_ORIGIN", async () => {
    await DB.batch([
      DB.prepare(
        "INSERT INTO weddings (id, slug, display_name, created_at, updated_at, deleted_at, deleted_by_osn_profile_id) VALUES ('w_kept_link', 'kept-link', 'Kept Link', 0, 0, 1, 'usr_kept_link')",
      ),
      DB.prepare(
        "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_kept_link', 'w_kept_link', 'CODE-KEPT-LINK', 'Family', 0, 0)",
      ),
      DB.prepare(
        "INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES ('rcon_kept_link', 'w_kept_link', 'fam_kept_link', 'disputed', 5000, 'AUD', 0, 0)",
      ),
    ]);
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = {
      ...BASE_ENV,
      DB: freshBinding,
      DELETION_RECORDS: memoryDeletionRecordBucket(),
      MARKETING_ORIGIN: "https://cireweddings.com",
      CIRE_OPERATOR_ERASURE_SECRET: SECRET,
      OSN_API_URL: "https://osn.example.test",
      CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
      CIRE_API_ARC_KEY_ID: "kid_test",
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const request = new Request("https://api.example.com/internal/erase-cire-data", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${SECRET}`,
        "cf-connecting-ip": "203.0.113.65",
      },
      body: JSON.stringify({ profileIds: ["usr_kept_link"] }),
    }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const spy = spyOn(globalThis, "fetch").mockImplementation((() =>
      Promise.resolve(Response.json({ accountId: "acc_kept_link" }))) as unknown as typeof fetch);
    try {
      const res = await handler.fetch!(request, env, ctx);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        status: "done",
        kept: [{ requestUrl: "https://cireweddings.com/privacy/hosts/" }],
      });
    } finally {
      spy.mockRestore();
      await DB.batch([
        DB.prepare("DELETE FROM registry_contributions WHERE wedding_id = 'w_kept_link'"),
        DB.prepare("DELETE FROM families WHERE wedding_id = 'w_kept_link'"),
        DB.prepare("DELETE FROM weddings WHERE id = 'w_kept_link'"),
      ]);
    }
  });
});

describe("connecting an existing Stripe account needs the client id on the Worker", () => {
  const KEY = "stripe-key-under-test-oauth-7c1d";
  const WARNING = "stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id";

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

describe("where the Worker mounts the upgrade routes", () => {
  const KEY = "stripe-key-under-test-4b8e";
  const CONNECT_SECRET = "connect-webhook-secret-under-test-7f3c";
  const PLATFORM_SECRET = "platform-webhook-secret-under-test-2d6a";

  async function throughWorker(
    extra: Record<string, unknown>,
  ): Promise<{ catalogue: number[]; webhook: number[]; logs: string }> {
    const freshBinding = {
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    };
    const env = {
      ...BASE_ENV,
      ...extra,
      DB: freshBinding,
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const headers = { origin: BASE_ENV.WEB_ORIGIN, "cf-connecting-ip": "203.0.113.65" };
    const catalogue = () =>
      new Request("https://api.example.com/api/organiser/weddings/wed_none/upgrade/catalogue", {
        headers,
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const webhook = () =>
      new Request("https://api.example.com/api/stripe/platform-webhook", {
        method: "POST",
        headers,
        body: "{}",
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
    const statuses = { catalogue: [] as number[], webhook: [] as number[] };
    const logs = await captureLogs(async () => {
      for (let i = 0; i < 2; i++) {
        statuses.catalogue.push((await handler.fetch!(catalogue(), env, ctx)).status);
        statuses.webhook.push((await handler.fetch!(webhook(), env, ctx)).status);
      }
    });
    return { ...statuses, logs };
  }

  const STRIPE_HELD = {
    STRIPE_SECRET_KEY: KEY,
    STRIPE_WEBHOOK_SECRET: CONNECT_SECRET,
    STRIPE_PLATFORM_WEBHOOK_SECRET: PLATFORM_SECRET,
  };

  it("mounts the upgrade routes on BILLING and no platform webhook, whatever Stripe holds", async () => {
    const { catalogue, webhook, logs } = await throughWorker({
      ...STRIPE_HELD,
      BILLING: fakeBillingBinding().binding,
    });
    expect(catalogue).toEqual([401, 401]);
    expect(webhook).toEqual([404, 404]);
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain(CONNECT_SECRET);
    expect(logs).not.toContain(PLATFORM_SECRET);
  });

  it("has no upgrade routes without BILLING, whatever Stripe holds", async () => {
    const { catalogue, webhook } = await throughWorker(STRIPE_HELD);
    expect(catalogue).toEqual([404, 404]);
    expect(webhook).toEqual([404, 404]);
  });
});

describe("D1 session routing at the entry points", () => {
  function probeD1(refuse?: RegExp) {
    const constraints: string[] = [];
    const sessionQueries: string[][] = [];
    const bindingQueries: string[] = [];

    const binding = {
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
            if (refuse?.test(query) === true) throw new Error("D1_ERROR: storage reset");
            queries.push(query);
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

  const inviteRequest = (slug = "no-such-slug"): Parameters<NonNullable<typeof handler.fetch>>[0] =>
    new Request(`https://api.example.com/api/invite/${slug}`) as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[0];

  it("gives each request its own session", async () => {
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

  it("costs the latency probe's control no query and its query arm exactly one", async () => {
    const send = async (request: ProbeRequest) => {
      const probe = probeD1();
      const env = { ...BASE_ENV, DB: probe.binding } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1];
      const res = await handler.fetch!(
        new Request(request.url, {
          headers: { ...request.headers, "cf-connecting-ip": "203.0.113.7" },
        }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
      return { res, probe };
    };
    const statements = (queries: string[] | undefined) =>
      (queries ?? []).filter((entry) => !entry.startsWith("bind:"));
    const { control, query } = probeRequests("https://api.example.com", "no-such-session");

    const withoutCookie = await send(control);
    const withCookie = await send(query);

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

  describe("a refused guest request never reaches the session lookup", () => {
    const refusingLimiter = { limit: async () => ({ success: false }) };
    const GUEST_COOKIE = "__Host-cire_session=no-such-session";
    const ORGANISER_COOKIE = "__Host-cire_org_session=no-such-organiser-session";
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
      const { res, statements } = await send("DELETE", "/api/account/link/gst_probe", {});

      expect(res.status).toBe(401);
      expect(statements).toHaveLength(1);
      expect(statements[0]).toMatch(
        /^select .* from "sessions" .*where .*"sessions"."token" = \?/i,
      );
    });

    it("the organiser cookie on a route that checks it first does cost the lookup", async () => {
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
          cookie: "__Host-cire_org_session=no-such-session",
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

  const runCron = async (
    extraEnv: Record<string, unknown> = {},
    onWaitUntil?: () => void,
    cron: string = DAILY_CRON,
    refuse?: RegExp,
    at = "2026-12-15T04:30:00Z",
  ) => {
    const probe = probeD1(refuse);
    const env = {
      ...BASE_ENV,
      DELETION_RECORDS: memoryDeletionRecordBucket(),
      ...extraEnv,
      DB: probe.binding,
    } as unknown as Parameters<NonNullable<typeof handler.scheduled>>[1];

    const pending: Promise<unknown>[] = [];
    const opened: string[] = [];
    const cronCtx = {
      ...ctx,
      tracing: {
        ...ctx.tracing,
        startSpan: (name: string) => {
          opened.push(name);
          return new StubSpan();
        },
      },
      waitUntil: (promise: Promise<unknown>) => {
        onWaitUntil?.();
        pending.push(promise);
      },
    } as unknown as ExecutionContext;

    await handler.scheduled!(
      {
        cron,
        scheduledTime: Temporal.Instant.from(at).epochMilliseconds,
        noRetry: () => {},
      } as ScheduledController,
      env,
      cronCtx,
    );
    await Promise.allSettled(pending);
    return { pending, probe, opened };
  };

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
    const env = {
      ...BASE_ENV,
      DELETION_RECORDS: memoryDeletionRecordBucket(),
      DB: probe.binding,
    } as unknown as Parameters<NonNullable<typeof handler.scheduled>>[1];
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
        {
          cron: "0 4 * * *",
          scheduledTime: Temporal.Now.instant().epochMilliseconds,
          noRetry: () => {},
        } as ScheduledController,
        env,
        cronCtx,
      );
      await Promise.allSettled(pending);
    } finally {
      installWorkersTracing(undefined);
    }

    expect([...new Set(opened)].toSorted()).toEqual(
      [
        "cire.assets.reconcileOrphans",
        "cire.claimReview.sweep",
        "cire.maintenance.purgeDeletedWeddings",
        "cire.maintenance.sweepDeclinedDietary",
        "cire.maintenance.sweepExpiredVendorClaims",
        "cire.maintenance.sweepStalePreviews",
        "cire.maintenance.sweepVendorInviteCounts",
        "cire.organiserSession.sweepExpired",
        "cire.realtime.sweepSubscribeBudget",
        "cire.retention.sweepExpiredGuestData",
        "cire.rsvp_changes.sweepExpired",
        "cire.session.sweepExpired",
        "cire.sheets.reconcileOrphans",
        "cire.upgrade.sweepExpiredRefundRecords",
        "cire.upgrade.reportRefundsWaiting",
        "cire.upgrade.reportTiersStillHeld",
      ].toSorted(),
    );
  }, 30_000);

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
    const { pending, probe } = await runCron();
    expect(pending).toHaveLength(16);
    expect(probe.constraints).toEqual(Array.from({ length: 16 }, () => D1_SESSION_CONSTRAINT));
    expect(probe.bindingQueries).toEqual([]);
  }, 30_000);

  it("runs no upgrade reconciliation, with or without Cire's Stripe key", async () => {
    const reads = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
      probe.sessionQueries.filter((queries) =>
        queries.some(
          (q) =>
            q.includes('from "wedding_upgrade_purchases"') &&
            q.includes('order by "wedding_upgrade_purchases"."updated_at"'),
        ),
      );

    for (const env of [{ STRIPE_SECRET_KEY: "sk_test_cron" }, {}]) {
      const { pending, probe } = await runCron(env);
      expect(pending).toHaveLength(16);
      expect(reads(probe)).toHaveLength(0);
    }
  }, 60_000);

  it("counts the refunds waiting for a person every day, with no Stripe key of Cire's own", async () => {
    const at = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    await DB.prepare(
      `INSERT INTO platform_refunds
         (id, purchase_id, entitlement, reason, status, created_at, updated_at, billing_shape)
       VALUES ('rfd_cron_waiting', 'upg_cron_waiting', 'gold', 'already_held', 'refund_failed', ?, ?, 'billing_worker')`,
    )
      .bind(at, at)
      .run();
    try {
      const logs = await captureLogs(() => runCron({ STRIPE_SECRET_KEY: undefined }));
      expect(logs).toContain("upgrade refunds waiting for a person");
    } finally {
      await DB.prepare("DELETE FROM platform_refunds WHERE id = 'rfd_cron_waiting'").run();
    }
  });

  it("deletes a refund record seven years old", async () => {
    await DB.prepare(
      `INSERT INTO platform_refunds
         (id, purchase_id, entitlement, reason, status, created_at, updated_at, billing_shape)
       VALUES ('rfd_cron_aged', 'upg_cron_aged', 'gold', 'already_held', 'refunded', 1, 1,
         'billing_worker')`,
    ).run();
    try {
      await runCron({ STRIPE_SECRET_KEY: undefined });
      expect(
        await DB.prepare("SELECT id FROM platform_refunds WHERE id = 'rfd_cron_aged'").first(),
      ).toBeNull();
    } finally {
      await DB.prepare("DELETE FROM platform_refunds WHERE id = 'rfd_cron_aged'").run();
    }
  });

  it("counts the refunded upgrades that still hold their tier every day, with no Stripe key either", async () => {
    await DB.exec(
      "INSERT INTO weddings (id, slug, display_name, tier, tier_source, created_at, updated_at) VALUES ('wed_cron_held', 'cron-held', 'Held', 'gold', 'purchase', 1, 1)",
    );
    await DB.exec(
      "INSERT INTO wedding_upgrade_purchases (id, wedding_id, entitlement, status, created_by_osn_profile_id, created_at, updated_at) VALUES ('upg_cron_held', 'wed_cron_held', 'gold', 'refunded', 'usr_cron', 1, 1)",
    );
    await DB.exec(
      "INSERT INTO platform_sales VALUES ('sal_cron_held', 'upg_cron_held', 'gold', 7900, 'AUD', 1)",
    );
    try {
      const logs = await captureLogs(() => runCron({ STRIPE_SECRET_KEY: undefined }));
      expect(logs).toContain("refunded upgrades still hold their tier");
    } finally {
      await DB.exec("DELETE FROM platform_sales WHERE id = 'sal_cron_held'");
      await DB.exec("DELETE FROM wedding_upgrade_purchases WHERE id = 'upg_cron_held'");
      await DB.exec("DELETE FROM weddings WHERE id = 'wed_cron_held'");
    }
  });

  it.each([
    ["count of waiting refunds", /^select count\(\*\).* from "platform_refunds"/],
    ["count of refunded upgrades that hold their tier", /^select count\(\*\).*"tier_source"/],
    ["refund record sweep", /^delete from "platform_refunds"/],
  ])("logs a %s that failed, at error", async (count, read) => {
    const logs = await captureLogs(() => runCron({}, undefined, DAILY_CRON, read));
    expect(logs).toContain("ERROR");
    expect(logs).toContain(`scheduled ${count} failed`);
  });

  const failedSweeps = (logs: string) =>
    [...logs.matchAll(/ERROR[^\n]*scheduled ([^\n]*) failed(?:\n(\{[^\n]*))?/g)].map(
      ([, name, fields]) => [name, (JSON.parse(fields ?? "{}") as { reason?: string }).reason],
    );

  it("names a sweep whose read dies in one line at error, fails that sweep's promise, and runs every other sweep", async () => {
    const cohortRead = /^select .* from "weddings" left join "events"/;
    let ran: Awaited<ReturnType<typeof runCron>> | undefined;
    const logs = await captureLogs(async () => {
      ran = await runCron({}, undefined, DAILY_CRON, cohortRead);
    });
    expect(failedSweeps(logs)).toEqual([
      ["guest-data retention sweep", expect.stringContaining("Failed query: select")],
    ]);
    const settled = await Promise.allSettled(ran!.pending);
    expect(settled.filter((sweep) => sweep.status === "fulfilled")).toHaveLength(15);
    expect(settled.filter((sweep) => sweep.status === "rejected")).toHaveLength(1);
    expect(logs).toContain("wedding purge sweep complete");
  });

  it("names a sweep that throws before it starts, with the reason, fails its promise, and runs every other sweep", async () => {
    const sweep = spyOn(sessionService, "sweepExpired").mockImplementation(() => {
      throw new Error("broken before the first query");
    });
    try {
      let ran: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        ran = await runCron();
      });
      expect(failedSweeps(logs)).toEqual([
        ["session sweep", "Error: broken before the first query"],
      ]);
      const settled = await Promise.allSettled(ran!.pending);
      expect(settled.filter((job) => job.status === "fulfilled")).toHaveLength(15);
      expect(settled.filter((job) => job.status === "rejected").map((job) => job.reason)).toEqual([
        new Error("broken before the first query"),
      ]);
    } finally {
      sweep.mockRestore();
    }
  });

  it("gives each job's failure line that job's name", async () => {
    const refuse = (name: string) => (): never => {
      throw new Error(name);
    };
    const jobs = [
      spyOn(sessionService, "sweepExpired").mockImplementation(refuse("session sweep")),
      spyOn(organiserSessionService, "sweepExpired").mockImplementation(
        refuse("organiser session sweep"),
      ),
      spyOn(retentionService, "sweepExpiredGuestData").mockImplementation(
        refuse("guest-data retention sweep"),
      ),
      spyOn(maintenanceSweeps, "sweepExpiredVendorClaims").mockImplementation(
        refuse("vendor-claim sweep"),
      ),
      spyOn(claimReviewService, "sweep").mockImplementation(refuse("vendor claim review sweep")),
      spyOn(maintenanceSweeps, "sweepStalePreviews").mockImplementation(
        refuse("stale-preview sweep"),
      ),
      spyOn(maintenanceSweeps, "purgeDeletedWeddings").mockImplementation(refuse("wedding purge")),
      spyOn(rsvpChangeService, "sweepExpired").mockImplementation(refuse("rsvp change sweep")),
      spyOn(maintenanceSweeps, "sweepDeclinedDietary").mockImplementation(
        refuse("declined dietary sweep"),
      ),
      spyOn(refundRecordSweep, "sweepExpiredRefundRecords").mockImplementation(
        refuse("refund record sweep"),
      ),
      spyOn(maintenanceSweeps, "sweepVendorInviteCounts").mockImplementation(
        refuse("vendor invite count sweep"),
      ),
      spyOn(rsvpDigestService, "sendDailyDigests").mockImplementation(refuse("rsvp digest")),
      spyOn(assetReconcileService, "reconcileOrphans").mockImplementation(
        refuse("cire-assets reconciliation"),
      ),
      spyOn(sheetReconcileService, "reconcileOrphans").mockImplementation(
        refuse("cire-sheets reconciliation"),
      ),
      spyOn(maintenanceSweeps, "handBackRetiredAccounts").mockImplementation(
        refuse("retired account hand-back"),
      ),
    ];
    try {
      const mail = { ...ALL_EMAIL, ...(await osnArc()) };
      const logs = await captureLogs(async () => {
        await runCron(mail);
        await runCron(HAND_BACK_ENV, undefined, HAND_BACK_CRON);
      });
      const named = failedSweeps(logs);
      expect(named).toHaveLength(jobs.length);
      expect(named).toEqual(named.map(([name]) => [name, `Error: ${name}`]));
    } finally {
      for (const job of jobs) job.mockRestore();
    }
  });

  it.each([
    ["production", 0],
    ["dev", 1],
    ["staging", 1],
    [undefined, 1],
    ["produktion", 1],
  ])(
    "gives each chunked sweep the cap of its tier: 1,501 rows due in each table leave %p with %i",
    async (tier, left) => {
      const seeds = [
        `INSERT INTO sessions (id, family_id, token, expires_at, created_at) SELECT 'cap_' || i, 'fam_cap', 'cap_' || i, 1, 1 FROM n`,
        `INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, expires_at, created_at) SELECT 'cap_' || i, 'cap_' || i, 'usr_cap', 'sub', 1, 1 FROM n`,
        `INSERT INTO vendor_claims (id, directory_vendor_id, token_hash, email, created_at, expires_at) SELECT 'cap_' || i, 'dv_cap', 'cap_' || i, 'v@example.test', 1, 1 FROM n`,
        `INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) SELECT 'cap_' || i, 'wed_cap', 1, 'csv', 'e_' || i, 'g_' || i, '{}', 'preview' FROM n`,
        `INSERT INTO rsvp_changes (wedding_id, family_id, guest_id, kind, created_at) SELECT 'wed_cap', 'fam_cap', 'cap_' || i, 'reply_new', 1 FROM n`,
        `INSERT INTO realtime_subscribe_budget (osn_profile_id, day, subscribes) SELECT 'cap_' || i, '2026-01-01', 1 FROM n`,
      ];
      const leftBehind = [
        "sessions WHERE id LIKE 'cap_%'",
        "organiser_sessions WHERE id LIKE 'cap_%'",
        "vendor_claims WHERE id LIKE 'cap_%'",
        "imports WHERE id LIKE 'cap_%'",
        "rsvp_changes WHERE guest_id LIKE 'cap_%'",
        "realtime_subscribe_budget WHERE osn_profile_id LIKE 'cap_%'",
      ];
      await DB.batch([
        DB.prepare(
          "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_cap', 'cap', 'Cap', unixepoch(), unixepoch())",
        ),
        DB.prepare(
          "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_cap', 'wed_cap', 'CAP-0001', 'Cap', 1, 1)",
        ),
        DB.prepare(
          "INSERT INTO directory_vendors (id, name, listed, created_at, updated_at) VALUES ('dv_cap', 'Vendor', 'draft', 1, 1)",
        ),
        ...seeds.map((seed) =>
          DB.prepare(
            `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1501) ${seed}`,
          ),
        ),
      ]);
      try {
        let ran: Awaited<ReturnType<typeof runCron>> | undefined;
        await captureLogs(async () => {
          ran = await runCron({ OSN_ENV: tier });
        });
        expect(ran!.probe.bindingQueries).toEqual([]);
        const counts = await DB.batch<{ n: number }>(
          leftBehind.map((rows) => DB.prepare(`SELECT count(*) AS n FROM ${rows}`)),
        );
        expect(counts.map((count) => count.results[0]?.n)).toEqual(leftBehind.map(() => left));
      } finally {
        await DB.batch([
          DB.prepare("DELETE FROM weddings WHERE id = 'wed_cap'"),
          DB.prepare("DELETE FROM directory_vendors WHERE id = 'dv_cap'"),
          DB.prepare("DELETE FROM organiser_sessions WHERE id LIKE 'cap_%'"),
          DB.prepare("DELETE FROM realtime_subscribe_budget WHERE osn_profile_id LIKE 'cap_%'"),
        ]);
      }
    },
  );

  it("hands the stale-preview sweep the sheets bucket, so a preview's sheets go with its row", async () => {
    const keys = ["imports/cron_stale/events.csv", "imports/cron_stale/guests.csv"];
    const stored = new Set(keys);
    const uploaded = r2Uploaded(Temporal.Now.instant());
    const sheets = {
      list: () =>
        Promise.resolve({
          objects: [...stored].map((key) => ({ key, uploaded })),
          truncated: false,
        }),
      delete: async (gone: string | string[]) => {
        for (const key of [gone].flat()) stored.delete(key);
      },
      head: (key: string) => Promise.resolve(stored.has(key) ? { key, uploaded } : null),
      get: () => Promise.resolve(null),
      put: () => Promise.resolve(),
    };
    await DB.batch([
      DB.prepare(
        "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_cron_stale', 'cron-stale', 'Stale', unixepoch(), unixepoch())",
      ),
      DB.prepare(
        "INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) VALUES ('cron_stale', 'wed_cron_stale', 1, 'csv', ?, ?, '{}', 'preview')",
      ).bind(...keys),
    ]);
    try {
      await runCron({ SHEETS: sheets });
      expect(await DB.prepare("SELECT id FROM imports WHERE id = 'cron_stale'").first()).toBeNull();
      expect([...stored]).toEqual([]);
    } finally {
      await DB.prepare("DELETE FROM weddings WHERE id = 'wed_cron_stale'").run();
    }
  });

  const HAND_BACK_ENV = {
    STRIPE_SECRET_KEY: "sk_test_cron",
    STRIPE_CONNECT_CLIENT_ID: "ca_testcron",
    CIRE_API_ORIGIN: "https://api.example.test",
  };
  const triesWaitingEmails = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
    probe.sessionQueries.filter((queries) =>
      queries.some((q) => /delete from "guest_mail_waiting"/i.test(q)),
    );
  const readsRetiredAccounts = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
    probe.sessionQueries.filter((queries) =>
      queries.some((q) => /from "registry_retired_accounts"/i.test(q)),
    );

  it.each([HAND_BACK_CRON, HOURLY_CRON])(
    "runs the hand-back alone at 04:30 on %s, where Stripe OAuth is set up",
    async (cron) => {
      const { pending, probe } = await runCron(HAND_BACK_ENV, undefined, cron);
      expect(pending).toHaveLength(1);
      expect(readsRetiredAccounts(probe)).toHaveLength(1);
      expect(triesWaitingEmails(probe)).toEqual([]);
    },
    30_000,
  );

  it.each(["2026-12-15T03:30:00Z", "2026-12-15T05:30:00Z"])(
    "tries the waiting guest emails alone on the hourly trigger at another hour, %s",
    async (at) => {
      const { pending, probe, opened } = await runCron(
        HAND_BACK_ENV,
        undefined,
        HOURLY_CRON,
        undefined,
        at,
      );
      expect(pending).toHaveLength(1);
      expect(triesWaitingEmails(probe)).toHaveLength(1);
      expect(readsRetiredAccounts(probe)).toEqual([]);
      expect(opened).not.toContain("cire.maintenance.purgeDeletedWeddings");
    },
  );

  const AT_FIVE = "2026-12-15T05:30:00Z";
  const readsUnsentAlerts = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
    probe.sessionQueries.flat().filter((q) => /^update "owner_notice_budget"/i.test(q));

  it.each([
    ["is not set up", ""],
    ["is not https", "http://app.example.com"],
  ])(
    "leaves the waiting guest emails alone and says why where the pages' origin %s",
    async (_, WEB_ORIGIN) => {
      let ran: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        ran = await runCron({ WEB_ORIGIN }, undefined, HOURLY_CRON, undefined, AT_FIVE);
      });
      expect(ran!.probe.sessionQueries.flat()).toEqual([]);
      expect(logs).toContain("scheduled guest email run skipped");
      expect(logs).toContain("ERROR");
    },
  );

  it("holds the waiting guest emails back on a deployed tier whose restore stop it cannot read", async () => {
    let ran: Awaited<ReturnType<typeof runCron>> | undefined;
    const logs = await captureLogs(async () => {
      ran = await runCron(
        { DELETION_RECORDS: undefined },
        undefined,
        HOURLY_CRON,
        undefined,
        AT_FIVE,
      );
    });
    expect(ran!.probe.sessionQueries.flat()).toEqual([]);
    expect(logs).toContain("waiting guest emails paused by the restore stop");
  });

  it("looks for an alert to send again only where the operator's alert is set up", async () => {
    const alert = {
      OPS_EMAIL: { send: () => Promise.resolve({ messageId: "sent" }) },
      CIRE_OPS_EMAIL: "ops@example.test",
      CIRE_OPS_EMAIL_FROM: "hello@example.test",
    };
    const reads = async (env: Record<string, unknown>) =>
      readsUnsentAlerts((await runCron(env, undefined, HOURLY_CRON, undefined, AT_FIVE)).probe);
    expect(await reads(alert)).toHaveLength(1);
    expect(await reads({ ...alert, OPS_EMAIL: undefined })).toEqual([]);
    expect(await reads({ ...alert, OSN_ENV: "local" })).toEqual([]);
  });

  it("runs nothing on a trigger this version does not know, and says so at error", async () => {
    let ran: Awaited<ReturnType<typeof runCron>> | undefined;
    const logs = await captureLogs(async () => {
      ran = await runCron(HAND_BACK_ENV, undefined, "15 * * * *");
    });
    expect(ran!.probe.sessionQueries.flat()).toEqual([]);
    expect(logs).toContain("ERROR");
    expect(logs).toContain("a trigger this version does not know");
  });

  it("starts nothing on the hand-back trigger without Stripe OAuth", async () => {
    const { pending } = await runCron(
      { STRIPE_SECRET_KEY: "sk_test_cron" },
      undefined,
      HAND_BACK_CRON,
    );
    expect(pending).toEqual([]);
  }, 30_000);

  describe("the support Worker's forgets on the hand-back trigger", () => {
    const EXPECTED = { SUPPORT_EXPECTED: "true" };

    const waiting = async () =>
      (
        await DB.prepare(
          "SELECT id, answered_at IS NOT NULL AS answered FROM support_forgets ORDER BY id",
        ).all<{ id: string; answered: number }>()
      ).results.map(({ id, answered }) => [id, answered]);

    beforeEach(async () => {
      await DB.exec(
        "INSERT INTO support_forgets (kind, id, asked_at) VALUES ('person', 'usr_cron_gone', 1), ('wedding', 'wed_cron_gone', 1)",
      );
    });
    afterEach(async () => {
      await DB.exec("DELETE FROM support_forgets");
    });

    it.each([
      ["on its own trigger", HAND_BACK_CRON],
      ["at 04:30 on the hourly trigger", HOURLY_CRON],
    ])("asks for them %s, on the mirrored runtime", async (_label, cron) => {
      const support = fakeForgetWorker();
      const { pending, opened } = await runCron({ SUPPORT: support.binding }, undefined, cron);
      expect(pending).toHaveLength(1);
      expect(opened).toContain("cire.support.forgets.drain");
      expect(support.calls.toSorted((a, b) => a.method.localeCompare(b.method))).toEqual([
        { method: "forgetPeople", input: { people: [{ profile: "usr_cron_gone", before: 1 }] } },
        { method: "forgetSubjects", input: { ids: ["wed_cron_gone"] } },
      ]);
      expect(await waiting()).toEqual([
        ["usr_cron_gone", 1],
        ["wed_cron_gone", 1],
      ]);
    });

    it("keeps them, and logs one error with no id, where the Worker is expected and not bound", async () => {
      const logs = await captureLogs(() => runCron(EXPECTED, undefined, HAND_BACK_CRON));
      expect(logs.match(/ERROR/g)).toHaveLength(1);
      expect(logs).toContain("Musubi support forgets waiting");
      expect(logs).toContain('"reason":"not_bound"');
      expect(logs).not.toContain("cron_gone");
      expect(await waiting()).toEqual([
        ["usr_cron_gone", 0],
        ["wed_cron_gone", 0],
      ]);
    });

    it("neither calls nor reads the queue where the Worker is not expected, nor on the daily trigger or the hourly one at another hour", async () => {
      const support = fakeForgetWorker();
      const off = await runCron({}, undefined, HAND_BACK_CRON);
      const daily = await runCron({ SUPPORT: support.binding });
      const hourly = await runCron(
        { SUPPORT: support.binding },
        undefined,
        HOURLY_CRON,
        undefined,
        "2026-12-15T05:30:00Z",
      );
      expect(off.pending).toEqual([]);
      expect(off.probe.sessionQueries).toEqual([]);
      for (const { opened } of [daily, hourly])
        expect(opened).not.toContain("cire.support.forgets.drain");
      expect(support.calls).toEqual([]);
    });

    it("waits while sweep/stop stands, or a deployed tier binds no bucket", async () => {
      const support = fakeForgetWorker();
      const stopped = memoryDeletionRecordBucket();
      await stopped.put(SWEEP_STOP_KEY, "restore");
      await captureLogs(async () => {
        for (const DELETION_RECORDS of [stopped, undefined]) {
          // oxlint-disable-next-line no-await-in-loop -- one run at a time
          await runCron({ SUPPORT: support.binding, DELETION_RECORDS }, undefined, HAND_BACK_CRON);
        }
      });
      expect(support.calls).toEqual([]);
    });

    it.each([
      ["bound", true, "wed_cron_support_on", ["wed_cron_support_on"]],
      ["not expected", false, "wed_cron_support_off", []],
    ])(
      "the daily purge with the Worker %s: a purged wedding is queued and asked for only where it is",
      async (_, on, id, gone) => {
        for (const statement of fullWeddingStatements(id, {
          deletedAt: Temporal.Now.instant().subtract({ hours: 9 * 24 }),
        })) {
          // oxlint-disable-next-line no-await-in-loop -- in order
          await drizzle(DB).run(statement);
        }
        const support = fakeForgetWorker();
        await runCron(on ? { SUPPORT: support.binding } : {});
        expect(
          await DB.prepare("SELECT id FROM weddings WHERE id = ?").bind(id).first(),
        ).toBeNull();
        expect(support.calls).toEqual(
          gone.length > 0 ? [{ method: "forgetSubjects", input: { ids: gone } }] : [],
        );
        expect((await waiting()).map(([name]) => name)).toEqual(
          ["usr_cron_gone", "wed_cron_gone", ...gone].toSorted(),
        );
      },
    );
  });

  describe("the Musubi AI endings on the hand-back trigger", () => {
    const EXPECTED = { AI_EXPECTED: "true" };
    const HAND_BACK = {
      STRIPE_SECRET_KEY: "sk_test_cron",
      STRIPE_CONNECT_CLIENT_ID: "ca_testcron",
      CIRE_API_ORIGIN: "https://api.example.test",
    };

    function aiWorker() {
      const groups: string[] = [];
      const binding = {
        endAccess: async (asked: { loans: readonly unknown[]; groups: readonly string[] }) => {
          groups.push(...asked.groups);
          return asked.loans.length > 0 ? { ok: false, error: "bad_request" } : { ok: true };
        },
      };
      return { binding, groups };
    }

    const waiting = async () =>
      (
        await DB.prepare("SELECT wedding_id FROM ai_endings").all<{ wedding_id: string }>()
      ).results.map((row) => row.wedding_id);

    beforeEach(async () => {
      await DB.exec(
        "INSERT INTO ai_endings (wedding_id, profile_id, queued_at) VALUES ('wed_cron_gone', '', 1)",
      );
    });
    afterEach(async () => {
      await DB.exec("DELETE FROM ai_endings");
    });

    it.each([
      ["without Stripe OAuth", {}, 1, HAND_BACK_CRON],
      ["beside the hand-back, where Stripe OAuth is set up", HAND_BACK, 2, HAND_BACK_CRON],
      ["at 04:30 on the hourly trigger", HAND_BACK, 2, HOURLY_CRON],
    ])("drains them %s, on the mirrored runtime", async (_label, stripe, jobs, cron) => {
      const ai = aiWorker();
      const { pending, opened } = await runCron(
        { ...EXPECTED, ...stripe, AI: ai.binding },
        undefined,
        cron,
      );
      expect(pending).toHaveLength(jobs);
      expect(opened).toContain("cire.ai.endings.drain");
      expect(ai.groups).toEqual(["wed_cron_gone"]);
      expect(await waiting()).toEqual([]);
    });

    it("keeps them, and logs an error, where the Worker is expected and not bound", async () => {
      const logs = await captureLogs(() => runCron(EXPECTED, undefined, HAND_BACK_CRON));
      expect(logs).toContain("Musubi AI ending failed");
      expect(logs).toContain('"reason":"not_bound"');
      expect(await waiting()).toEqual(["wed_cron_gone"]);
    });

    it("neither calls nor reads the queue where the Worker is not expected, nor on the daily trigger or the hourly one at another hour", async () => {
      const ai = aiWorker();
      const off = await runCron(HAND_BACK, undefined, HAND_BACK_CRON);
      const daily = await runCron({ ...EXPECTED, AI: ai.binding });
      const hourly = await runCron(
        { ...EXPECTED, AI: ai.binding },
        undefined,
        HOURLY_CRON,
        undefined,
        "2026-12-15T05:30:00Z",
      );
      expect(off.probe.sessionQueries.flat().filter((q) => q.includes("ai_endings"))).toEqual([]);
      expect(daily.opened).not.toContain("cire.ai.endings.drain");
      expect(hourly.opened).not.toContain("cire.ai.endings.drain");
      expect(hourly.pending).toHaveLength(1);
      expect(ai.groups).toEqual([]);
      expect(await waiting()).toEqual(["wed_cron_gone"]);
    });

    it("waits while sweep/stop stands, or a deployed tier binds no bucket", async () => {
      const ai = aiWorker();
      const bucket = memoryDeletionRecordBucket();
      await bucket.put(SWEEP_STOP_KEY, "restore");
      const logs = await captureLogs(async () => {
        await runCron(
          { ...EXPECTED, AI: ai.binding, DELETION_RECORDS: bucket },
          undefined,
          HAND_BACK_CRON,
        );
        await runCron(
          { ...EXPECTED, AI: ai.binding, DELETION_RECORDS: undefined },
          undefined,
          HAND_BACK_CRON,
        );
      });
      expect(logs).toContain("deletion sweeps stopped");
      expect(logs).toContain("deletion sweep stop unreadable; the sweep waits");
      expect(ai.groups).toEqual([]);
      expect(await waiting()).toEqual(["wed_cron_gone"]);
    });

    it("sends no second pass once sweep/stop is put during the first", async () => {
      await DB.exec(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) INSERT INTO ai_endings (wedding_id, profile_id, queued_at) SELECT 'wed_cron_more_' || i, '', 2 FROM n",
      );
      const bucket = memoryDeletionRecordBucket();
      const calls: number[] = [];
      const ai = {
        endAccess: async ({ groups }: { groups: readonly string[] }) => {
          calls.push(groups.length);
          await bucket.put(SWEEP_STOP_KEY, "restore");
          return { ok: true };
        },
      };
      const logs = await captureLogs(() =>
        runCron({ ...EXPECTED, AI: ai, DELETION_RECORDS: bucket }, undefined, HAND_BACK_CRON),
      );
      expect(calls).toEqual([200]);
      expect(await waiting()).toHaveLength(1);
      expect(logs).toContain("deletion sweeps stopped");
    });

    describe.each([
      ["expected", EXPECTED, "wed_cron_ai_on", ["wed_cron_ai_on", "wed_cron_gone"]],
      ["not expected", {}, "wed_cron_ai_off", ["wed_cron_gone"]],
    ])("the daily purge with the Worker %s", (_label, env, id, queued) => {
      beforeEach(async () => {
        for (const statement of fullWeddingStatements(id, {
          deletedAt: Temporal.Now.instant().subtract({ hours: 9 * 24 }),
        })) {
          // oxlint-disable-next-line no-await-in-loop -- in order
          await drizzle(DB).run(statement);
        }
      }, MF_HOOK_TIMEOUT_MS);

      it("hands the purge whether the Worker is expected, so the purged wedding queues its row there alone", async () => {
        await runCron(env);
        expect(
          await DB.prepare("SELECT id FROM weddings WHERE id = ?").bind(id).first(),
        ).toBeNull();
        expect((await waiting()).toSorted()).toEqual(queued);
      });
    });
  });

  it("gives the realtime budget sweep a session of its own", async () => {
    const { probe } = await runCron();
    const sweep = probe.sessionQueries.filter((queries) =>
      queries.some((q) => q.startsWith('delete from "realtime_subscribe_budget"')),
    );
    expect(sweep).toHaveLength(1);
  }, 30_000);

  it("gives the wedding purge a session of its own, and skips it, but no other sweep, while sweep/stop stands or a deployed tier binds no bucket", async () => {
    const purgeQueries = (probe: Awaited<ReturnType<typeof runCron>>["probe"]) =>
      probe.sessionQueries.filter((queries) => queries.some((q) => /deleted_at" <= \?/.test(q)));
    const { probe, opened } = await runCron();
    expect(opened).toContain("cire.maintenance.purgeDeletedWeddings");
    const purge = purgeQueries(probe);
    expect(purge).toHaveLength(1);
    expect(purge[0]!.filter((q) => q.startsWith("batch:"))).toEqual(["batch:2"]);
    const statements = purge[0]!.filter((q) => !q.startsWith("bind:") && !q.startsWith("batch:"));
    expect(statements).toHaveLength(2);
    expect(statements.every((q) => q.includes('"weddings"'))).toBe(true);

    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    let stopped: Awaited<ReturnType<typeof runCron>> | undefined;
    const logs = await captureLogs(async () => {
      stopped = await runCron({ DELETION_RECORDS: bucket });
    });
    expect(stopped!.pending).toHaveLength(16);
    expect(stopped!.opened).not.toContain("cire.maintenance.purgeDeletedWeddings");
    expect(stopped!.opened).toContain("cire.retention.sweepExpiredGuestData");
    expect(purgeQueries(stopped!.probe)).toHaveLength(0);
    expect(logs).toMatch(/WARN[^\n]*deletion sweeps stopped\n\{"age_days":0\}/);

    let unbound: Awaited<ReturnType<typeof runCron>> | undefined;
    const unboundLogs = await captureLogs(async () => {
      unbound = await runCron({ DELETION_RECORDS: undefined });
    });
    expect(unbound!.opened).not.toContain("cire.maintenance.purgeDeletedWeddings");
    expect(unbound!.opened).toContain("cire.retention.sweepExpiredGuestData");
    expect(purgeQueries(unbound!.probe)).toHaveLength(0);
    expect(unboundLogs).toMatch(/ERROR[^\n]*deletion sweep stop unreadable; the sweep waits/);
  }, 30_000);

  it("hands the purge both R2 buckets, so a purged wedding's sheets and assets are deleted", async () => {
    const id = "wed_cron_purged";
    const d1 = drizzle(DB);
    for (const statement of fullWeddingStatements(id, {
      deletedAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 9 * 24 * 60 * 60 * 1000,
      ),
    })) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await d1.run(statement);
    }
    const recording = () => {
      const deleted: string[] = [];
      return {
        deleted,
        bucket: {
          list: () => Promise.resolve({ objects: [], truncated: false }),
          delete: (keys: string | string[]) => {
            deleted.push(...(Array.isArray(keys) ? keys : [keys]));
            return Promise.resolve();
          },
          head: () => Promise.resolve(null),
          get: () => Promise.resolve(null),
          put: () => Promise.resolve(),
        },
      };
    };
    const sheets = recording();
    const assets = recording();
    try {
      const { opened } = await runCron({ SHEETS: sheets.bucket, ASSETS: assets.bucket });
      expect(opened).toContain("cire.maintenance.purgeDeletedWeddings");
      const left = await DB.prepare("SELECT count(*) AS n FROM weddings WHERE id = ?")
        .bind(id)
        .first<{ n: number }>();
      expect(left?.n).toBe(0);
      const keys = fullWeddingKeys(id);
      expect(sheets.deleted.toSorted()).toEqual(keys.sheets.toSorted());
      expect(assets.deleted.toSorted()).toEqual(keys.assets.toSorted());
    } finally {
      await DB.batch([
        DB.prepare("DELETE FROM weddings WHERE id = ?").bind(id),
        DB.prepare("DELETE FROM platform_sales WHERE id = ?").bind(`sale_${id}`),
        DB.prepare("DELETE FROM unlock_codes WHERE id = ?").bind(`ulc_${id}`),
        DB.prepare("DELETE FROM directory_vendors WHERE id = ?").bind(`dv_${id}`),
      ]);
    }
  });

  it("gives the cire-sheets reconciliation a session of its own: a live sample read first, then one lookup", async () => {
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
      const uploaded = Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 30 * 24 * 60 * 60 * 1000,
      );
      const sheets = {
        list: () =>
          Promise.resolve({
            objects: [{ key: "imports/imp_cron/events.csv", uploaded: r2Uploaded(uploaded) }],
            truncated: false,
          }),
        delete: () => Promise.resolve(),
        head: (key: string) =>
          Promise.resolve(
            key === RECONCILE_STOP_KEY ? null : { key, uploaded: r2Uploaded(uploaded) },
          ),
        get: () => Promise.resolve(null),
        put: () => Promise.resolve(),
      };
      const { pending, probe } = await runCron({ SHEETS: sheets });
      expect(pending).toHaveLength(16);
      const reconcile = probe.sessionQueries.filter((queries) =>
        queries.some((q) => q.startsWith("WITH listed(r2_key)")),
      );
      expect(reconcile).toHaveLength(1);
      const statements = reconcile[0]!.filter(
        (q) => !q.startsWith("bind:") && !q.startsWith("batch:"),
      );
      expect(statements).toHaveLength(2);
      expect(statements[0]).toMatch(
        /^select "events_r2_key" from "imports" where "imports"\."status" <> \? order by rowid limit \?$/,
      );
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

  it.each<[string, Record<string, unknown>, [number, number], number]>([
    ["its defaults with neither set", {}, [10, 5], 0],
    [
      "what production sets",
      { ENQUIRY_HANDOFFS_PER_RUN: "20", ENQUIRY_OWED_EMAILS_PER_RUN: "10" },
      [20, 10],
      0,
    ],
    [
      "its defaults, with a warning each, for figures it cannot use",
      { ENQUIRY_HANDOFFS_PER_RUN: "many", ENQUIRY_OWED_EMAILS_PER_RUN: "0" },
      [10, 5],
      2,
    ],
  ])(
    "caps the daily run's hand-offs and owed emails at %s, five emails a second",
    async (_, vars, caps, warnings) => {
      const swept = spyOn(claimReviewService, "sweep");
      try {
        const logs = await captureLogs(async () => {
          await runCron(vars);
        });
        const options = swept.mock.calls[0]?.[1];
        expect([options?.limit, options?.owedEmailLimit]).toEqual(caps);
        expect(options?.emailPauseMs).toBe(200);
        expect(
          logs.split("\n").filter((line) => /WARN.*_PER_RUN|_PER_RUN.*WARN/.test(line)),
        ).toHaveLength(warnings);
      } finally {
        swept.mockRestore();
      }
    },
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
    expect(off?.pending).toHaveLength(14);
    expect(off?.probe.constraints).toEqual(Array.from({ length: 14 }, () => D1_SESSION_CONSTRAINT));
    expect(listed).toBe(0);
    expect(logs).toContain("r2 reconcile disabled by CIRE_R2_RECONCILE_DISABLED");

    const on = await runCron({
      SHEETS: bucket,
      ASSETS: bucket,
      CIRE_R2_RECONCILE_DISABLED: "false",
    });
    expect(on.pending).toHaveLength(16);
    expect(listed).toBe(2);
  }, 30_000);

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
  const opsMail = { CIRE_OPS_EMAIL: "ops@example.test", ...ALL_EMAIL };

  it("emails the operator once a run while CIRE_R2_RECONCILE_DISABLED is set, after every sweep is handed off", async () => {
    const events: string[] = [];
    const resend = stubResend(events);
    try {
      const { pending } = await runCron({ CIRE_R2_RECONCILE_DISABLED: "true", ...opsMail }, () =>
        events.push("handoff"),
      );
      expect(pending).toHaveLength(14);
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

  it("sends a waiting guest email in the hourly run, with links to the pages and the API it is set up with", async () => {
    const db = createD1Db(DB);
    const at = "2026-12-15T05:30:00Z";
    const savedAt = Temporal.Instant.from("2026-12-15T04:00:00Z");
    const stamps = { createdAt: savedAt, updatedAt: savedAt };
    const weddingId = "wed_hourly";
    await db
      .insert(weddings)
      .values({ id: weddingId, slug: "hourly-run-4f8a1c", displayName: "Hourly Run", ...stamps });
    await db.insert(families).values({
      id: "fam_hourly",
      weddingId,
      publicId: "PUB-HOURLY",
      familyName: "Hourly",
      ...stamps,
    });
    await db.insert(guests).values({
      id: "gst_hourly",
      familyId: "fam_hourly",
      firstName: "Hourly",
      sortOrder: 0,
      email: "hourly@example.test",
      emailHash: await hashGuestEmail(weddingId, "hourly@example.test"),
      emailSource: "guest",
      emailConsentAt: savedAt,
      ...stamps,
    });
    await db.insert(guestMailWaiting).values({
      guestId: "gst_hourly",
      kind: "address_saved",
      savedAt,
      sendId: "hourly-run",
      attempts: 0,
      nextAt: savedAt.add({ hours: 1 }),
      createdAt: savedAt,
    });
    const bodies: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation(((_: unknown, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return Promise.resolve(Response.json({ data: [{ id: "email_test" }] }));
    }) as typeof fetch);
    const sent = () => counterValue(CIRE_METRICS.guestMailWaiting, { outcome: "sent" });
    const before = await sent();
    try {
      const env = {
        RESEND_API_KEY: "re_test",
        CIRE_GUEST_LINK_SECRET: "guest-link-secret-for-tests-0123456789",
        CIRE_API_ORIGIN: "https://api.example.test//",
      };
      await runCron(env, undefined, HOURLY_CRON, undefined, at);
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain('"hourly@example.test"');
      expect(bodies[0]).toContain("https://app.example.com/cire/invite?slug=hourly-run-4f8a1c");
      expect(bodies[0]).toContain("https://app.example.com/privacy");
      expect(bodies[0]).toMatch(/https:\/\/api\.example\.test\/[a-z]/);
      expect(await db.select().from(guestMailWaiting)).toEqual([]);
      expect((await sent()) - before).toBe(1);
    } finally {
      spy.mockRestore();
      await db.delete(weddings).where(eq(weddings.id, weddingId));
    }
  });

  it("emails the operator for each bucket whose reconcile/stop is in place", async () => {
    const stoppedAt = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 3 * 24 * 60 * 60 * 1000 - 60_000,
    );
    const bucket = {
      list: () => Promise.reject(new Error("a stopped reconciler lists nothing")),
      delete: () => Promise.reject(new Error("a stopped reconciler deletes nothing")),
      head: (key: string) =>
        Promise.resolve(
          key === RECONCILE_STOP_KEY ? { key, uploaded: r2Uploaded(stoppedAt) } : null,
        ),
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

  async function sweepGatedEnquiryThroughCron(
    id: string,
    env: Record<string, unknown>,
    resendRefusesWith?: number,
  ) {
    const db = createD1Db(DB);
    const now = Temporal.Now.instant();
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
      if (url === "https://osn.example.test/graph/internal/profile-displays") {
        return Promise.resolve(Response.json({ profiles: [{ id: couple, handle: "couple" }] }));
      }
      if (url === "https://zap.example.test/internal/chats") {
        return Promise.resolve(Response.json({ chatId: `chat_${id}` }, { status: 201 }));
      }
      if (url === `https://zap.example.test/internal/chats/chat_${id}/messages`) {
        return Promise.resolve(
          Response.json({ messageId: `msg_${id}`, createdAt: now.toString() }, { status: 201 }),
        );
      }
      if (url.startsWith("https://api.resend.com/")) {
        const body = JSON.parse(String(init?.body)) as unknown;
        for (const one of Array.isArray(body) ? body : [body]) {
          mail.push(one as { to: string[]; subject: string; reply_to?: string; text?: string });
        }
        return Promise.resolve(
          resendRefusesWith
            ? Response.json({ message: "down" }, { status: resendRefusesWith })
            : Response.json({ id: "email_test", data: [{ id: "email_test" }] }),
        );
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    }) as typeof fetch);
    try {
      await captureLogs(() => runCron({ BILLING: billing.binding, ...ALL_EMAIL, ...env }));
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
    const sent = await DB.prepare("SELECT email_at FROM vendor_enquiry_sends WHERE wedding_id = ?")
      .bind(weddingId)
      .first<{ email_at: number | null }>();
    const toVendor = mail.filter((m) => m.to.includes(`${id}@vendor.example.test`));
    const reminders = mail.filter((m) => m.subject.includes("waiting for review"));
    const checks = billing.calls.filter(
      (c) => c.method === "check" && c.input.ref.endsWith(`:org_${id}`),
    );
    const coupleLookedUp = lookedUp.some((body) => body.includes(couple));
    return { checks, toVendor, reminders, row, sent, coupleLookedUp };
  }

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
    expect(swept.toVendor[0]?.reply_to).toBeUndefined();
    expect(JSON.stringify(swept.toVendor)).not.toContain("gate_cron@couple.example.test");
    expect(swept.coupleLookedUp).toBe(false);
    expect(swept.row).toEqual({
      routing: "email",
      email_due_at: null,
      zap_chat_id: null,
      pending_body: "Are you free in March?",
    });
    expect(swept.reminders).toHaveLength(1);
  });

  it.each([
    { id: "gate_cron_down", status: 500, holds: true },
    { id: "gate_cron_refused", status: 422, holds: false },
  ])(
    "keeps the email owed when Resend answers $status in the daily run, with its time kept: $holds",
    async ({ id, status, holds }) => {
      const swept = await sweepGatedEnquiryThroughCron(
        id,
        { VENDOR_BILLING_ENFORCED: "true", ...(await osnArc()) },
        status,
      );
      expect(swept.toVendor).toHaveLength(1);
      expect(swept.row).toMatchObject({ routing: "email", pending_body: "Are you free in March?" });
      expect(swept.row?.email_due_at).not.toBeNull();
      expect(swept.sent).toEqual({ email_at: holds ? expect.any(Number) : null });
    },
  );

  it("leaves a free vendor's enquiry buffered with a Resend key alone, and mails the operator nothing", async () => {
    const swept = await sweepGatedEnquiryThroughCron("gate_cron_guest_only", {
      VENDOR_BILLING_ENFORCED: "true",
      CIRE_OPS_EMAIL: "ops@example.test",
      CIRE_OTHER_EMAIL_ENABLED: undefined,
      ...(await osnArc()),
    });
    expect([swept.toVendor, swept.reminders]).toEqual([[], []]);
    expect(swept.row).toMatchObject({ routing: "thread", email_due_at: null });
  });

  it.each(["dev", "production"])(
    "mails nobody from the daily run with a Resend key alone, on %s",
    async (OSN_ENV) => {
      const resend = stubResend([]);
      const env = { OSN_ENV, RESEND_API_KEY: "re_test", ...(await osnArc()) };
      try {
        await captureLogs(async () => {
          const { pending } = await runCron({
            ...env,
            CIRE_OPS_EMAIL: "ops@example.test",
            CIRE_R2_RECONCILE_DISABLED: "true",
          });
          expect(pending).toHaveLength(14);
        });
        expect(await cronNotifier(env)).toBeUndefined();
        expect(resend.sent).toEqual([]);
      } finally {
        resend.restore();
      }
    },
  );

  it("asks billing nothing in the daily run while VENDOR_BILLING_ENFORCED is unset", async () => {
    const swept = await sweepGatedEnquiryThroughCron("gate_cron_off", {
      VENDOR_BILLING_CHECKOUT_ENABLED: "true",
      VENDOR_BILLING_INR_ENABLED: "true",
      ...(await osnArc()),
    });
    expect(swept.checks).toEqual([]);
    expect(swept.toVendor).toEqual([]);
    expect(swept.row).toMatchObject({ routing: "thread", email_due_at: null });
  });

  it("delivers a waiting enquiry in the daily run and emails its vendor, once osn-api says its sender has a profile", async () => {
    const swept = await sweepGatedEnquiryThroughCron("cron_thread", {
      ZAP_API_URL: "https://zap.example.test",
      WEB_ORIGIN: "https://app.example.com,https://host.example.com,https://vendor.example.com",
      ...(await osnArc()),
    });
    expect(swept.row).toMatchObject({
      routing: "thread",
      zap_chat_id: "chat_cron_thread",
      pending_body: null,
    });
    expect(swept.toVendor).toHaveLength(1);
    expect(swept.toVendor[0]?.text?.split("\n")).toContain(
      "https://vendor.example.com/#/enquiries",
    );
    expect(swept.coupleLookedUp).toBe(false);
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
    const mail = { ...ALL_EMAIL, OSN_API_URL: "https://osn.example.test" };
    const arc = { CIRE_API_ARC_PRIVATE_KEY: jwk, CIRE_API_ARC_KEY_ID: "kid_test" };

    const full = await runCron({ ...mail, ...arc });
    expect(full.pending).toHaveLength(17);
    expect(full.probe.constraints).toEqual(Array.from({ length: 17 }, () => D1_SESSION_CONSTRAINT));
    expect(full.probe.bindingQueries).toEqual([]);

    expect((await runCron(mail)).pending).toHaveLength(16);
    expect((await runCron({ ...arc, OSN_API_URL: mail.OSN_API_URL })).pending).toHaveLength(16);
  }, 30_000);

  const osnArc = async () => ({
    OSN_API_URL: "https://osn.example.test",
    CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
    CIRE_API_ARC_KEY_ID: "kid_test",
  });
  const cronNotifier = async (extraEnv: Record<string, unknown>) => {
    const sweep = spyOn(retentionService, "sweepExpiredGuestData");
    try {
      await captureLogs(() => runCron(extraEnv));
      expect(sweep).toHaveBeenCalledTimes(1);
      return sweep.mock.calls[0]?.[2];
    } finally {
      sweep.mockRestore();
    }
  };

  it("gives the retention sweep a gift-summary notifier that mails through Resend, with a Resend key and osn-api's ARC settings", async () => {
    const notify = await cronNotifier({ ...ALL_EMAIL, ...(await osnArc()) });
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

    expect(sent).toEqual([["owner@example.test"]]);
  }, 30_000);

  it("sends no RSVP digest while sweep/stop stands or a deployed tier binds no bucket, and sends it once the stop is gone", async () => {
    const id = "wed_cron_digest";
    const d1 = drizzle(DB);
    for (const statement of fullWeddingStatements(id, { owner: "usr_cron_digest" })) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await d1.run(statement);
    }
    const mailed: unknown[] = [];
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(((
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === "https://osn.example.test/internal/accounts/emails") {
        return Promise.resolve(
          Response.json({
            emails: [{ profile_id: "usr_cron_digest", email: "digest@example.test" }],
          }),
        );
      }
      if (url.startsWith("https://api.resend.com/")) {
        const body = JSON.parse(String(init?.body)) as unknown;
        for (const email of [body].flat() as { to: unknown }[]) mailed.push(email.to);
        return Promise.resolve(Response.json({ data: [{ id: "email_test" }] }));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }) as typeof fetch);
    const mail = { ...ALL_EMAIL, ...(await osnArc()) };
    const stopped = memoryDeletionRecordBucket();
    await stopped.put(SWEEP_STOP_KEY, "restore");
    try {
      for (const bucket of [stopped, undefined]) {
        // oxlint-disable-next-line no-await-in-loop -- one run at a time
        const logs = await captureLogs(() => runCron({ ...mail, DELETION_RECORDS: bucket }));
        expect(logs).toContain("rsvp digest paused by the restore stop");
        expect(mailed).toEqual([]);
      }
      await captureLogs(() => runCron(mail));
      expect(mailed).toEqual([["digest@example.test"]]);
    } finally {
      fetchSpy.mockRestore();
      await DB.batch([
        DB.prepare("DELETE FROM weddings WHERE id = ?").bind(id),
        DB.prepare("DELETE FROM platform_sales WHERE id = ?").bind(`sale_${id}`),
        DB.prepare("DELETE FROM unlock_codes WHERE id = ?").bind(`ulc_${id}`),
        DB.prepare("DELETE FROM directory_vendors WHERE id = ?").bind(`dv_${id}`),
      ]);
    }
  });

  it.each([
    ["osn-api's ARC settings but no Resend key", {}, true],
    ["a Resend key but no osn-api ARC settings", { ...ALL_EMAIL }, false],
    [
      "osn-api's ARC settings and a Resend key whose RESEND_API_URL the deployed tier refuses",
      { ...ALL_EMAIL, RESEND_API_URL: "http://localhost:4008" },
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

  it.each(["production", undefined])(
    "skips the RSVP digest when WEB_ORIGIN fails the boot check, with OSN_ENV %p",
    async (tier) => {
      const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
      let result: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        result = await runCron({
          OSN_ENV: tier,
          ...ALL_EMAIL,
          OSN_API_URL: "https://osn.example.test",
          CIRE_API_ARC_PRIVATE_KEY: jwk,
          CIRE_API_ARC_KEY_ID: "kid_test",
          WEB_ORIGIN: "http://localhost:4321",
        });
      });
      expect(result?.pending).toHaveLength(16);
      expect(logs).toContain("scheduled rsvp digest skipped: WEB_ORIGIN misconfigured");
    },
    30_000,
  );

  it.each(["production", undefined])(
    "sends no cron mail, and logs why after every sweep is handed off, when a deployed tier (OSN_ENV %p) carries RESEND_API_URL",
    async (tier) => {
      const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
      const handedOff = "<sweep handed to waitUntil>";
      const sink = (globalThis as typeof globalThis & { console: Console }).console;
      let result: Awaited<ReturnType<typeof runCron>> | undefined;
      const logs = await captureLogs(async () => {
        result = await runCron(
          {
            OSN_ENV: tier,
            ...ALL_EMAIL,
            RESEND_API_URL: "http://localhost:4008",
            OSN_API_URL: "https://osn.example.test",
            CIRE_API_ARC_PRIVATE_KEY: jwk,
            CIRE_API_ARC_KEY_ID: "kid_test",
          },
          () => sink.log(handedOff),
        );
      });
      expect(result?.pending).toHaveLength(16);
      expect(logs.split(handedOff).length - 1).toBe(16);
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
    const jwk = await exportKeyToJwk((await generateArcKeyPair()).privateKey);
    const withMail = {
      ...BASE_ENV,
      ...ALL_EMAIL,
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
      await captureLogs(() => fetchWith({ ...withMail, CIRE_OTHER_EMAIL_ENABLED: undefined }));
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it.each(["production", undefined])(
    "still serves, and logs why mail is off, when a deployed tier (OSN_ENV %p) carries RESEND_API_URL",
    async (tier) => {
      const probe = probeD1();
      const env = {
        ...BASE_ENV,
        OSN_ENV: tier,
        ...ALL_EMAIL,
        RESEND_API_URL: "http://localhost:4008",
        DB: probe.binding,
      } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
      const statuses: number[] = [];
      const logs = await captureLogs(async () => {
        statuses.push((await handler.fetch!(inviteRequest(), env, ctx)).status);
        statuses.push((await handler.fetch!(inviteRequest(), env, ctx)).status);
      });
      expect(statuses).toEqual([404, 404]);
      expect(logs.split("email disabled: Resend misconfigured").length - 1).toBe(1);
      expect(logs).not.toContain("localhost:4008");
    },
  );

  describe("an address a guest saves, through the Worker", () => {
    const API = "https://api.example.test";
    const LINK_SECRET = "guest-link-secret-for-tests-0123456789";

    async function saveThrough(weddingId: string, answer: () => Response) {
      const db = createD1Db(DB);
      const now = Temporal.Now.instant();
      const stamps = { createdAt: now, updatedAt: now };
      const guestId = `gst_${weddingId}`;
      const publicId = `PUB-${weddingId}`.toUpperCase();
      await db.insert(weddings).values({
        id: weddingId,
        slug: `${weddingId}-4f8a1c`,
        displayName: "Ama & Jonah",
        ...stamps,
      });
      await db
        .insert(families)
        .values({ id: `fam_${weddingId}`, weddingId, publicId, familyName: "Ada", ...stamps });
      await db.insert(guests).values({
        id: guestId,
        familyId: `fam_${weddingId}`,
        firstName: "Ada",
        sortOrder: 0,
        ...stamps,
      });
      const alerts: { to: string }[] = [];
      const env = {
        ...BASE_ENV,
        OSN_ENV: "dev",
        RESEND_API_KEY: "re_test",
        CIRE_GUEST_LINK_SECRET: LINK_SECRET,
        CIRE_API_ORIGIN: API,
        CIRE_OPS_EMAIL: "ops@example.test",
        CIRE_OPS_EMAIL_FROM: "hello@example.test",
        OPS_EMAIL: {
          send: (alert: { to: string }) => {
            alerts.push(alert);
            return Promise.resolve({ messageId: "sent" });
          },
        },
        DELETION_RECORDS: memoryDeletionRecordBucket(),
        DB: probeD1().binding,
      } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
      const pending: Promise<unknown>[] = [];
      const waiting = { ...ctx, waitUntil: (work: Promise<unknown>) => void pending.push(work) };
      const sent: string[] = [];
      const spy = spyOn(globalThis, "fetch").mockImplementation(((
        input: string | URL | Request,
        init?: RequestInit,
      ) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.startsWith("https://api.resend.com/")) {
          return Promise.reject(new Error(`unexpected fetch ${url}`));
        }
        sent.push(String(init?.body));
        return Promise.resolve(answer());
      }) as typeof fetch);
      const call = (method: string, path: string, cookie: string, body: unknown) =>
        handler.fetch!(
          new Request(`${API}${path}`, {
            method,
            headers: {
              "cf-connecting-ip": "203.0.113.9",
              Origin: BASE_ENV.WEB_ORIGIN,
              Cookie: cookie,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0],
          env,
          waiting,
        );
      try {
        let body: unknown;
        await captureLogs(async () => {
          const claimed = await call("POST", "/api/claim", "", { publicId });
          const cookie = claimed.headers.get("Set-Cookie")!.split(";")[0]!;
          await call("POST", "/api/claim/member", cookie, { guestId });
          const saved = await call("PUT", "/api/claim/member/email", cookie, {
            memberGuestId: guestId,
            email: "ada@example.test",
            consentVersion: GUEST_EMAIL_CONSENT.version,
          });
          body = await saved.json();
          await Promise.allSettled(pending);
        });
        return { body, sent, alerts };
      } finally {
        spy.mockRestore();
        await db.delete(weddings).where(eq(weddings.id, weddingId));
      }
    }

    const accepts = () => Response.json({ data: [{ id: "email_test" }] });
    const email = { address: "ada@example.test", source: "guest" };

    it("is answered with the promise of an email, which goes with a stop link on the API", async () => {
      const { body, sent, alerts } = await saveThrough("wed_saved", accepts);
      expect(body).toEqual({ email, emailComing: true });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("dev@cireweddings.com");
      expect(sent[0]).toContain(`${API}/`);
      expect(alerts).toEqual([]);
    });

    it("gets no email on the sample wedding, and is promised none", async () => {
      const { body, sent } = await saveThrough(BOOTSTRAP_WEDDING_ID, accepts);
      expect(body).toEqual({ email });
      expect(sent).toEqual([]);
    });

    it("tells the operator, through Cloudflare, once Resend's quota is spent", async () => {
      const { alerts } = await saveThrough("wed_quota", () =>
        Response.json({ name: "daily_quota_exceeded", message: "spent" }, { status: 429 }),
      );
      expect(alerts.map((alert) => alert.to)).toEqual(["ops@example.test"]);
    });

    it("is the one kind of email a deployed tier sends with a Resend key alone", async () => {
      const built = spyOn(appModule, "createApp");
      const resend = spyOn(globalThis, "fetch").mockImplementation((() =>
        Promise.resolve(accepts())) as unknown as typeof fetch);
      const goes = async (layer: Layer.Layer<EmailService>) => {
        resend.mockClear();
        const message = {
          template: "vendor-claim-invite",
          to: "vendor@example.test",
          data: {
            claimUrl: "https://vendor.example.test/claim",
            noticeUrl: "https://example.test/privacy/vendors/",
            contactEmail: "privacy@example.test",
          },
        } satisfies SendEmailInput;
        await Effect.runPromise(
          EmailService.pipe(
            Effect.flatMap((service) => service.send(message)),
            Effect.exit,
            Effect.provide(layer),
          ),
        );
        return resend.mock.calls.length;
      };
      try {
        const layersWith = async (env: Record<string, unknown>) => {
          built.mockClear();
          await captureLogs(() =>
            Promise.resolve(
              handler.fetch!(
                inviteRequest(),
                {
                  ...BASE_ENV,
                  RESEND_API_KEY: "re_test",
                  ...env,
                  DB: probeD1().binding,
                } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1],
                ctx,
              ),
            ),
          );
          const { emailLayer, enquiryEmailLayer, guestEmailLayer } = built.mock.calls[0]![1]!;
          return [
            await goes(emailLayer!),
            await goes(enquiryEmailLayer!),
            await goes(guestEmailLayer!),
          ];
        };
        expect(await layersWith({})).toEqual([0, 0, 1]);
        expect(await layersWith(ALL_EMAIL)).toEqual([1, 1, 1]);
      } finally {
        built.mockRestore();
        resend.mockRestore();
      }
    });
  });

  describe("the purchase-change queue", () => {
    type QueueHandler = NonNullable<typeof handler.queue>;

    const purchases = (
      statusOf: (reference: string) => string,
      productId = "wedding_gold",
    ): Partial<BillingBinding> => ({
      purchaseStatus: async ({ reference }) =>
        ({
          ok: true,
          reference,
          productId,
          status: statusOf(reference),
          acknowledgedStatus: null,
          currency: "AUD",
          amountTotal: 7900,
          amountTax: null,
          amountRefundedByPerson: 0,
          expiresAt: 0,
        }) as unknown as Awaited<ReturnType<BillingBinding["purchaseStatus"]>>,
      completePurchase: async () => ({ ok: true, status: "completed" }),
      refundPurchase: async () => ({ ok: true, status: "refunding" }),
      acknowledgePurchase: async ({ status }) => ({ ok: true, status, acknowledged: true }),
    });

    async function runQueue(
      bodies: readonly unknown[],
      env: Record<string, unknown>,
      tracing: object = {},
    ) {
      const probe = probeD1();
      const outcomes = bodies.map(() => "left");
      let retriedAll = false;
      const batch = {
        queue: "billing-events-cire-dev",
        messages: bodies.map((body, index) => ({
          id: `msg_${index}`,
          body,
          attempts: 1,
          // oxlint-disable-next-line house/no-date -- workerd hands a Date
          timestamp: new Date(),
          ack: () => {
            outcomes[index] = "acked";
          },
          retry: () => {
            outcomes[index] = "retried";
          },
        })),
        ackAll: () => {
          throw new Error("each message is acked on its own");
        },
        retryAll: () => {
          retriedAll = true;
        },
      } as unknown as Parameters<QueueHandler>[0];
      const logs = await captureLogs(() =>
        Promise.resolve(
          handler.queue!(
            batch,
            { ...BASE_ENV, DB: probe.binding, ...env } as unknown as Parameters<QueueHandler>[1],
            { ...ctx, tracing: { ...ctx.tracing, ...tracing } } as unknown as ExecutionContext,
          ),
        ),
      );
      const statements = probe.sessionQueries
        .flat()
        .filter((entry) => !entry.startsWith("bind:") && !entry.startsWith("batch:"));
      return { probe, outcomes, logs, statements, retriedAll: () => retriedAll };
    }

    const queued = (outcome: string) =>
      counterValue(CIRE_METRICS.upgradeQueueMessages, { outcome });

    async function seedUpgrade(
      id: string,
      given: {
        readonly tier?: "ivory" | "gold";
        readonly deleted?: boolean;
        readonly status?: string;
        readonly refund?: string;
      } = {},
    ) {
      const now = Temporal.Now.instant();
      const db = createD1Db(DB);
      await db.insert(weddings).values({
        id: `wed_${id}`,
        slug: id.replaceAll("_", "-"),
        displayName: "Queue",
        tier: given.tier ?? "ivory",
        createdAt: now,
        updatedAt: now,
        deletedAt: given.deleted === true ? now : null,
      });
      await db
        .insert(weddingHosts)
        .values([ownerSeat(`wed_${id}`, `usr_${id}_a`), ownerSeat(`wed_${id}`, `usr_${id}_b`)]);
      await DB.prepare(
        `INSERT INTO wedding_upgrade_purchases
           (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
            created_by_osn_profile_id, created_at, updated_at, billing_shape)
         VALUES (?, ?, 'gold', 'ivory', ?, ?, 'usr_queue', 1, 1, 'billing_worker')`,
      )
        .bind(`upg_${id}`, `wed_${id}`, given.status ?? "pending", `cs_${id}`)
        .run();
      if (given.refund !== undefined) {
        await DB.prepare(
          `INSERT INTO platform_refunds
             (id, purchase_id, entitlement, amount_minor, currency, reason, status, created_at,
              updated_at, billing_shape)
           VALUES (?, ?, 'gold', 7900, 'AUD', 'already_held', ?, 1, 1, 'billing_worker')`,
        )
          .bind(`rfd_${id}`, `upg_${id}`, given.refund)
          .run();
      }
      return { reference: `upg_${id}`, status: "paid" };
    }

    const rowStatus = async (id: string) =>
      (
        await DB.prepare("SELECT status FROM wedding_upgrade_purchases WHERE id = ?")
          .bind(`upg_${id}`)
          .first<{ status: string }>()
      )?.status;

    const isRecordsRead = (query: string | undefined) =>
      query?.startsWith("select") === true && query.includes("from (select 1)");

    it("settles each message, and acks it", async () => {
      const { binding } = fakeBillingBinding(purchases(() => "paid"));
      const before = await queued("settled");
      const run = await runQueue([await seedUpgrade("q_one"), await seedUpgrade("q_two")], {
        BILLING: binding,
      });
      expect(run.outcomes).toEqual(["acked", "acked"]);
      expect(await rowStatus("q_one")).toBe("succeeded");
      expect(await rowStatus("q_two")).toBe("succeeded");
      expect(run.probe.bindingQueries).toEqual([]);
      expect(await queued("settled")).toBe(before + 2);
    });

    it("reads Cire's records from the primary every round, so each look sees every commit before it", async () => {
      const { binding } = fakeBillingBinding(purchases(() => "refunded"));
      const bodies = [await seedUpgrade("q_look_1"), await seedUpgrade("q_look_2")];
      const run = await runQueue(bodies, { BILLING: binding });
      expect(run.logs).toContain("upgrade settle found records it cannot place");
      const looks = run.probe.sessionQueries.filter((queries) => queries.some(isRecordsRead));
      expect(looks).toHaveLength(4);
      expect(looks.every(([first]) => isRecordsRead(first))).toBe(true);
      expect(looks.flat().filter(isRecordsRead)).toHaveLength(4);
      expect(new Set(run.probe.constraints)).toEqual(new Set([D1_SESSION_CONSTRAINT]));
    });

    it("opens a span for each settle and for each call to the Worker, in the run's trace", async () => {
      const { binding } = fakeBillingBinding(purchases(() => "paid"));
      const opened: string[] = [];
      await runQueue(
        [await seedUpgrade("q_traced")],
        { BILLING: binding },
        {
          startSpan: (name: string) => {
            opened.push(name);
            return new StubSpan();
          },
        },
      );
      expect(opened).toContain("cire.upgrade.queue.settle");
      expect(opened).toContain("cire.billing.purchaseStatus");
      expect(opened).toContain("cire.billing.completePurchase");
    });

    it("acks a message it cannot read, asking nobody about it", async () => {
      const { binding, calls } = fakeBillingBinding();
      const bodies = [
        null,
        "upg_q",
        {},
        { reference: 7 },
        { reference: "" },
        { reference: "a b" },
        { reference: "a".repeat(129) },
      ];
      const before = await queued("malformed");
      const run = await runQueue(bodies, { BILLING: binding });
      expect(run.outcomes).toEqual(bodies.map(() => "acked"));
      expect(calls).toEqual([]);
      expect(run.statements).toEqual([]);
      expect(run.logs).toContain("ERROR");
      expect(run.logs).toContain("a purchase change could not be read");
      expect(await queued("malformed")).toBe(before + bodies.length);
    });

    it("retries a message whose settle failed, and still settles the one after it", async () => {
      const { binding } = fakeBillingBinding({
        ...purchases(() => "paid"),
        completePurchase: async ({ reference }) =>
          reference === "upg_q_down"
            ? { ok: false, error: "unavailable" }
            : { ok: true, status: "completed" },
      });
      const before = await queued("retried");
      const run = await runQueue([await seedUpgrade("q_down"), await seedUpgrade("q_up")], {
        BILLING: binding,
      });
      expect(run.outcomes).toEqual(["retried", "acked"]);
      expect(await rowStatus("q_up")).toBe("succeeded");
      expect(await queued("retried")).toBe(before + 1);
    });

    it.each(["DB", "BILLING"])("hands the whole batch back without %s, at error", async (name) => {
      const { binding, calls } = fakeBillingBinding(purchases(() => "paid"));
      const run = await runQueue([{ reference: "upg_q_unbound", status: "paid" }], {
        BILLING: binding,
        [name]: undefined,
      });
      expect(run.retriedAll()).toBe(true);
      expect(run.outcomes).toEqual(["left"]);
      expect(calls).toEqual([]);
      expect(run.logs).toContain("ERROR");
      expect(run.logs).toContain(name);
    });

    const stubMail = (refused?: number) => {
      const subjects: string[] = [];
      const spy = spyOn(globalThis, "fetch").mockImplementation(((
        input: string | URL | Request,
        init?: RequestInit,
      ) => {
        const url = input instanceof Request ? input.url : String(input);
        const body = JSON.parse(String(init?.body)) as { profileIds?: string[]; subject?: string };
        if (url === "https://osn.example.test/internal/accounts/emails") {
          const ids = (Object.values(body).find(Array.isArray) ?? []) as string[];
          return Promise.resolve(
            Response.json({
              emails: ids.map((id) => ({ profile_id: id, email: `${id}@example.test` })),
            }),
          );
        }
        if (url.startsWith("https://api.resend.com/")) {
          if (refused !== undefined)
            return Promise.resolve(new Response("{}", { status: refused }));
          for (const one of [body].flat()) subjects.push(String(one.subject));
          return Promise.resolve(Response.json({ id: "email_test", data: [{ id: "email_test" }] }));
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      }) as typeof fetch);
      return { subjects, restore: () => spy.mockRestore() };
    };

    const four = (path: string, given: Parameters<typeof seedUpgrade>[1]) =>
      Promise.all([1, 2, 3, 4].map((n) => seedUpgrade(`q_${path}_${n}`, given)));

    it("builds the owners' address lookup once a batch, and only for a refund", async () => {
      const lookup = spyOn(osnBridge, "createOrganiserEmailLookupFromEnv");
      const mail = stubMail();
      try {
        const env = { ...ALL_EMAIL, ...(await osnArc()) };
        const sold = fakeBillingBinding(purchases(() => "paid"));
        await runQueue(await four("lazy_sale", {}), { BILLING: sold.binding, ...env });
        expect(lookup).not.toHaveBeenCalled();

        const back = fakeBillingBinding(purchases(() => "refunded"));
        const refunding = { status: "refunding", refund: "refunding" };
        await runQueue(await four("lazy_back", refunding), { BILLING: back.binding, ...env });
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(mail.subjects).toHaveLength(8);
      } finally {
        mail.restore();
        lookup.mockRestore();
      }
    });

    it("tells no owner of a refund with a Resend key alone", async () => {
      const mail = stubMail();
      try {
        const { binding } = fakeBillingBinding(purchases(() => "refunded"));
        const refunding = { status: "refunding", refund: "refunding" };
        const run = await runQueue([await seedUpgrade("q_guest_only", refunding)], {
          BILLING: binding,
          RESEND_API_KEY: "re_test",
          ...(await osnArc()),
        });
        expect(run.outcomes).toEqual(["acked"]);
        expect(mail.subjects).toEqual([]);
      } finally {
        mail.restore();
      }
    });

    it("leaves the owners unmarked when it has no key to look them up with", async () => {
      const mail = stubMail();
      try {
        const { binding } = fakeBillingBinding(purchases(() => "refunded"));
        const refunding = { status: "refunding", refund: "refunding" };
        const run = await runQueue([await seedUpgrade("q_unmailed", refunding)], {
          BILLING: binding,
          ...ALL_EMAIL,
        });
        expect(run.outcomes).toEqual(["acked"]);
        expect(mail.subjects).toEqual([]);
        const record = DB.prepare(
          "SELECT status, owners_notified_at FROM platform_refunds WHERE purchase_id = 'upg_q_unmailed'",
        );
        expect(await record.first<Record<string, unknown>>()).toEqual({
          status: "auto_refunded",
          owners_notified_at: null,
        });
      } finally {
        mail.restore();
      }
    });

    it("lands the refund but looks nobody up and tells nobody without a Resend key", async () => {
      const lookup = spyOn(osnBridge, "createOrganiserEmailLookupFromEnv");
      const mail = stubMail();
      try {
        const { binding } = fakeBillingBinding(purchases(() => "refunded"));
        const refunding = { status: "refunding", refund: "refunding" };
        const run = await runQueue([await seedUpgrade("q_quiet", refunding)], {
          BILLING: binding,
          ...(await osnArc()),
        });
        expect(run.outcomes).toEqual(["acked"]);
        expect(lookup).not.toHaveBeenCalled();
        expect(mail.subjects).toEqual([]);
        const record = DB.prepare(
          "SELECT status, owners_notified_at FROM platform_refunds WHERE purchase_id = 'upg_q_quiet'",
        );
        expect(await record.first<Record<string, unknown>>()).toEqual({
          status: "auto_refunded",
          owners_notified_at: null,
        });
      } finally {
        mail.restore();
        lookup.mockRestore();
      }
    });

    const D1_QUERIES = 50;
    const WORKER_INVOCATIONS = 32;

    const cost = (
      run: Awaited<ReturnType<typeof runQueue>>,
      calls: ReturnType<typeof fakeBillingBinding>["calls"],
    ) => {
      const invocations = 1 + calls.length;
      expect(run.statements.length).toBeLessThanOrEqual(D1_QUERIES);
      expect(invocations).toBeLessThanOrEqual(WORKER_INVOCATIONS);
      return { statements: run.statements.length, invocations };
    };

    it.each([
      ["grant", "paid", {}, 16, 9],
      ["claim", "paid", { tier: "gold" }, 16, 13],
      ["refunded", "refunded", { status: "refunding", refund: "refunding" }, 28, 9],
      ["refund_failed", "refund_failed", { status: "refunding", refund: "refunding" }, 12, 9],
      ["by_person", "refunded_by_person", { status: "refunding", refund: "refunding" }, 16, 9],
      ["expired", "expired", {}, 8, 5],
    ] as const)("settles four messages that each %s inside both limits", async (...given) => {
      const [path, status, seeded, statements, invocations] = given;
      const mail = stubMail();
      try {
        const { binding, calls } = fakeBillingBinding(purchases(() => status));
        const run = await runQueue(await four(`n_${path}`, seeded), {
          BILLING: binding,
          ...ALL_EMAIL,
          ...(await osnArc()),
        });
        expect(run.outcomes).toEqual(["acked", "acked", "acked", "acked"]);
        expect(cost(run, calls)).toEqual({ statements, invocations });
      } finally {
        mail.restore();
      }
    });

    it.each([
      ["grant", "paid", {}],
      ["hand refund", "refunded_by_person", { status: "refunding", refund: "refunding" }],
    ] as const)(
      "stays inside both limits when no write of any %s lands in three rounds",
      async (path, status, seeded) => {
        const { binding, calls } = fakeBillingBinding(purchases(() => status));
        const bodies = await four(`n_stuck_${status}`, seeded);
        await DB.exec(
          "CREATE TRIGGER hold_rows BEFORE UPDATE ON wedding_upgrade_purchases BEGIN SELECT RAISE(IGNORE); END",
        );
        await DB.exec(
          "CREATE TRIGGER hold_refunds BEFORE UPDATE ON platform_refunds BEGIN SELECT RAISE(IGNORE); END",
        );
        try {
          const run = await runQueue(bodies, { BILLING: binding });
          expect(run.outcomes, path).toEqual(["retried", "retried", "retried", "retried"]);
          expect(cost(run, calls)).toEqual({ statements: 48, invocations: 13 });
        } finally {
          await DB.exec("DROP TRIGGER hold_rows");
          await DB.exec("DROP TRIGGER hold_refunds");
        }
      },
    );

    const flipping = (first: "refunded" | "refund_failed", acknowledgedAt: number) => {
      const reads = new Map<string, number>();
      const other = first === "refunded" ? "refund_failed" : "refunded";
      const reply = purchases((reference) => {
        const read = (reads.get(reference) ?? 0) + 1;
        reads.set(reference, read);
        return read % 2 === 1 ? first : other;
      });
      return fakeBillingBinding({
        ...reply,
        acknowledgePurchase: async ({ reference, status }) => ({
          ok: true,
          status,
          acknowledged: (reads.get(reference) ?? 0) >= acknowledgedAt,
        }),
      });
    };

    it.each([
      [
        "every acknowledgement is overtaken",
        "refused",
        "refunded",
        4,
        "retried",
        { statements: 36, invocations: 25 },
      ],
      [
        "the refund lands in the last round, and the mail is left",
        "last",
        "refunded",
        3,
        "retried",
        { statements: 36, invocations: 25 },
      ],
      [
        "the refund lands in the second round, and the mail is refused",
        "second",
        "refund_failed",
        2,
        "acked",
        { statements: 44, invocations: 17 },
      ],
    ] as const)("stays inside both limits when %s", async (...given) => {
      const [, path, first, acknowledgedAt, outcome, expected] = given;
      const mail = stubMail(422);
      try {
        const { binding, calls } = flipping(first, acknowledgedAt);
        const refunding = { status: "refunding", refund: "refunding" };
        const run = await runQueue(await four(`n_flip_${path}`, refunding), {
          BILLING: binding,
          ...ALL_EMAIL,
          ...(await osnArc()),
        });
        expect(run.outcomes).toEqual([outcome, outcome, outcome, outcome]);
        expect(cost(run, calls)).toEqual(expected);
      } finally {
        mail.restore();
      }
    });
  });
});

describe("CSP report site labels from WEB_ORIGIN", () => {
  it("labels a report from the vendor portal as vendor", async () => {
    const toml = await Bun.file(new URL("../wrangler.toml", import.meta.url)).text();
    const webOrigin = (
      Bun.TOML.parse(toml) as { env: { production: { vars: { WEB_ORIGIN: string } } } }
    ).env.production.vars.WEB_ORIGIN;
    const vendorOrigin = webOrigin.split(",").map((origin) => origin.trim())[2];
    expect(vendorOrigin).toBeDefined();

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
    const now = Temporal.Now.instant();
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
        headers: { "cf-connecting-ip": "203.0.113.20", cookie: `__Host-cire_org_session=${token}` },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      { ...BASE_ENV, DB: DB_REALTIME } as unknown as Parameters<
        NonNullable<typeof handler.fetch>
      >[1],
      ctx,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("cire-rsvps-csv.csv");
  });
});

describe("change limits at the Worker entry", () => {
  it("refuses the eleventh preview in a minute, though the E2E stack's switch is set", async () => {
    const db = createD1Db(DB_REALTIME);
    const now = Temporal.Now.instant();
    await db
      .insert(weddings)
      .values({
        id: "wed_changes",
        slug: "changes",
        displayName: "Changes",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(weddingHosts)
      .values(ownerSeat("wed_changes", "usr_changes_owner"))
      .onConflictDoNothing();
    const token = await seedOrganiserSession(db, "usr_changes_owner");
    const freshBinding = {
      prepare: (query: string) => DB_REALTIME.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB_REALTIME.batch(statements),
      withSession: (constraint: string) => DB_REALTIME.withSession(constraint),
    };
    const env = {
      ...BASE_ENV,
      DB: freshBinding,
      CIRE_E2E_UNMETERED_CHANGES: "1",
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await handler.fetch!(
        new Request("https://api.example.com/api/organiser/weddings/wed_changes/changes/preview", {
          method: "POST",
          headers: {
            origin: BASE_ENV.WEB_ORIGIN,
            cookie: `__Host-cire_org_session=${token}`,
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.40",
          },
          body: "{}",
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
      statuses.push(res.status);
    }
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 400), 429]);
  });
});

describe("realtime subscribe at the Worker entry", () => {
  const PORTAL = "https://host.example.com";
  const TOPIC_PATH = `/realtime/${encodeURIComponent("cire:wedding:wed_rt")}`;

  const freshBinding = (): D1Database =>
    new Proxy(DB_REALTIME, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  async function seedOwner(): Promise<string> {
    const db = createD1Db(DB_REALTIME);
    const now = Temporal.Now.instant();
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
          cookie: `__Host-cire_org_session=${token}`,
        },
      }) as Parameters<NonNullable<typeof handler.fetch>>[0],
      envWith(hubResponse),
      ctx,
    );
    expect(res).toBe(hubResponse);
  });

  it("refuses by itself, before Elysia: no 404, and no CORS headers even for the portal", async () => {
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
            cookie: `__Host-cire_org_session=${token}`,
          },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    });
    expect(realtime.status).toBe(503);
    expect(logs).toMatch(new RegExp(`ERROR \\(#\\d+\\): ${HUB_MISSING}`));
    const list = await handler.fetch!(
      new Request("https://api.example.com/api/organiser/weddings", {
        headers: { cookie: `__Host-cire_org_session=${token}` },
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
            cookie: `__Host-cire_org_session=${token}`,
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
        createdAt: Temporal.Now.instant(),
      })
      .onConflictDoNothing();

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
          headers: { origin: PORTAL, cookie: `__Host-cire_org_session=${token}` },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        recordingCtx,
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<"timed out">((resolve) => {
        timer = setTimeout(() => resolve("timed out"), 1800);
      });
      const first = await Promise.race([response, timedOut]);
      clearTimeout(timer);

      expect(first).not.toBe("timed out");
      expect((first as Response).status).toBe(200);
      expect(published).toEqual(["cire:wedding:wed_rt"]);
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
  const PROFILES: Record<string, string> = {
    blocker: "usr_add_blocker",
    friend: "usr_add_friend",
    friend_work: "usr_add_friend_work",
  };

  const freshBinding = (): D1Database =>
    new Proxy(DB_REALTIME, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  async function open(weddingId: string) {
    const db = createD1Db(DB_REALTIME);
    const now = Temporal.Now.instant();
    await db
      .insert(weddings)
      .values({
        id: weddingId,
        slug: weddingId,
        displayName: "Add",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat(weddingId, OWNER)).onConflictDoNothing();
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
          profileId
            ? Response.json({ profileId, handle, isMain: handle !== "friend_work" })
            : Response.json({}, { status: 404 }),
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
        new Request(`https://api.example.com/api/organiser/weddings/${weddingId}/hosts`, {
          method: "POST",
          headers: {
            origin: PORTAL,
            cookie: `__Host-cire_org_session=${token}`,
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.30",
          },
          body: JSON.stringify({ handle }),
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    const seated = async () =>
      (
        await db
          .select({ osnProfileId: weddingHosts.osnProfileId })
          .from(weddingHosts)
          .where(eq(weddingHosts.weddingId, weddingId))
      )
        .map((seat) => seat.osnProfileId)
        .toSorted();
    return { add, asked, seated, close: () => osnApi.mockRestore() };
  }

  it("builds the block check from env: a handle osn-api reports blocked is refused, another is seated", async () => {
    const { add, asked, seated, close } = await open("wed_add_block");
    try {
      const refused = await add("blocker");
      expect(refused.status).toBe(404);
      expect(await jsonBody(refused)).toEqual({ error: "No Musubi account with that handle" });

      expect((await add("friend")).status).toBe(201);
    } finally {
      close();
    }

    expect(asked).toEqual([`usr_add_blocker ${OWNER}`, `usr_add_friend ${OWNER}`]);
    expect(await seated()).toEqual(["usr_add_friend", OWNER]);
  });

  it("answers the handle of someone's other profile as one nobody holds, and seats nobody", async () => {
    const { add, asked, seated, close } = await open("wed_add_other");
    try {
      const unknown = await add("nobody");
      const other = await add("friend_work");
      expect(other.status).toBe(404);
      expect(other.status).toBe(unknown.status);
      expect(await other.text()).toBe(await unknown.text());
    } finally {
      close();
    }

    expect(asked).toEqual([]);
    expect(await seated()).toEqual([OWNER]);
  });
});

describe("co-host removal at the Worker entry", () => {
  const PORTAL = "https://host.example.com";
  const OWNER = "usr_remove_owner";

  const freshBinding = (): D1Database =>
    new Proxy(DB_REALTIME, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

  it("tells the Worker it is a deployed tier, so with no deletion-record bucket a removal ends no loans and keeps the row", async () => {
    const db = createD1Db(DB_REALTIME);
    const now = Temporal.Now.instant();
    await db
      .insert(weddings)
      .values({
        id: "wed_remove",
        slug: "remove",
        displayName: "Remove",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat("wed_remove", OWNER)).onConflictDoNothing();
    const token = await seedOrganiserSession(db, OWNER);

    const remove = async (profile: string, records: Record<string, unknown>) => {
      await db.insert(weddingHosts).values({ ...ownerSeat("wed_remove", profile), role: "editor" });
      const ended: string[] = [];
      const env = {
        ...BASE_ENV,
        OSN_ENV: "dev",
        DB: freshBinding(),
        WEB_ORIGIN: PORTAL,
        AI_EXPECTED: "true",
        AI: {
          endAccess: async ({ loans }: { loans: readonly { profile: string }[] }) => {
            ended.push(...loans.map(({ profile: lender }) => lender));
            return { ok: true };
          },
        },
        ...records,
      } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
      const later: Promise<unknown>[] = [];
      let status = 0;
      await captureLogs(async () => {
        const res = await handler.fetch!(
          new Request(
            `https://api.example.com/api/organiser/weddings/wed_remove/hosts/${profile}`,
            {
              method: "DELETE",
              headers: {
                origin: PORTAL,
                cookie: `__Host-cire_org_session=${token}`,
                "cf-connecting-ip": "203.0.113.31",
              },
            },
          ) as Parameters<NonNullable<typeof handler.fetch>>[0],
          env,
          { ...ctx, waitUntil: (promise) => void later.push(promise) },
        );
        status = res.status;
        await Promise.all(later);
      });
      const rows = await DB_REALTIME.prepare(
        "SELECT profile_id FROM ai_endings WHERE wedding_id = 'wed_remove' AND profile_id = ?",
      )
        .bind(profile)
        .all<{ profile_id: string }>();
      return { status, ended, waiting: rows.results.map((row) => row.profile_id) };
    };

    expect(
      await remove("usr_remove_bound", { DELETION_RECORDS: memoryDeletionRecordBucket() }),
    ).toEqual({ status: 200, ended: ["usr_remove_bound"], waiting: [] });
    expect(await remove("usr_remove_unbound", {})).toEqual({
      status: 200,
      ended: [],
      waiting: ["usr_remove_unbound"],
    });
  });
});

describe("support at the Worker entry", () => {
  const PORTAL = "https://host.example.com";
  const HOST = "usr_support_host";
  const WED = "wed_support";

  const at = async (support: Record<string, unknown>) => {
    const db = createD1Db(DB_REALTIME);
    const now = Temporal.Now.instant();
    await db
      .insert(weddings)
      .values({ id: WED, slug: "support", displayName: "Support", createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    await db.insert(weddingHosts).values(ownerSeat(WED, HOST)).onConflictDoNothing();
    const cookie = `__Host-cire_org_session=${await seedOrganiserSession(db, HOST)}`;
    const sessions: string[][] = [];
    const d1 = new Proxy(DB_REALTIME, {
      get(target, prop) {
        if (prop === "withSession") {
          return (constraint: string) => {
            const session = target.withSession(constraint);
            const queries = [constraint];
            sessions.push(queries);
            return {
              prepare: (query: string) => {
                queries.push(query);
                return session.prepare(query);
              },
              batch: (statements: D1PreparedStatement[]) => session.batch(statements),
            };
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const env = {
      ...BASE_ENV,
      OSN_ENV: "dev",
      DB: d1,
      WEB_ORIGIN: PORTAL,
      SUPPORT_RATE_LIMITER: fakeRateLimiter,
      ...support,
    } as unknown as Parameters<NonNullable<typeof handler.fetch>>[1];
    const send = (path: string, init: RequestInit = {}) =>
      handler.fetch!(
        new Request(`https://api.example.com${path}`, {
          ...init,
          headers: {
            origin: PORTAL,
            cookie,
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.41",
            ...init.headers,
          },
        }) as Parameters<NonNullable<typeof handler.fetch>>[0],
        env,
        ctx,
      );
    return { send, sessions };
  };

  const summaryAndList = async (support: Record<string, unknown>) => {
    const { send } = await at(support);
    let summary: unknown;
    let list = 0;
    const logs = await captureLogs(async () => {
      summary = await jsonBody(await send("/api/support?as=host"));
      list = (await send("/api/support/tickets?as=host")).status;
    });
    return { summary, list, logs };
  };

  it("opens support where SUPPORT_OPEN is true, and reads neither the binding nor SUPPORT_EXPECTED as that", async () => {
    const OFF = { on: false, unread: 0 };
    const worker = fakeSupportWorker();
    const bound = { SUPPORT: worker.binding };
    expect(await summaryAndList({ ...bound, SUPPORT_EXPECTED: "true" })).toMatchObject({
      summary: OFF,
      list: 404,
    });
    expect(worker.calls).toEqual([]);
    expect(await summaryAndList({ ...bound, SUPPORT_OPEN: "true" })).toMatchObject({
      summary: { on: true, unread: 0 },
      list: 200,
    });
    expect(await summaryAndList({ SUPPORT_OPEN: "true" })).toMatchObject({
      summary: OFF,
      list: 404,
    });
    const dropped = await summaryAndList({ SUPPORT_OPEN: "true", SUPPORT_EXPECTED: "true" });
    expect(dropped).toMatchObject({ summary: OFF, list: 503 });
    expect(dropped.logs).toContain("not_bound");
  });

  it("asks SUPPORT_RATE_LIMITER, and refuses where a deployed tier has none", async () => {
    const support = { SUPPORT: fakeSupportWorker().binding, SUPPORT_OPEN: "true" };
    const refusing = { limit: async () => ({ success: false }) };
    expect(await summaryAndList({ ...support, SUPPORT_RATE_LIMITER: refusing })).toMatchObject({
      list: 429,
    });
    expect(await summaryAndList({ ...support, SUPPORT_RATE_LIMITER: undefined })).toMatchObject({
      list: 503,
    });
  });

  describe("for someone with no session", () => {
    const LANDING = "https://marketing.example.com";
    const OPEN = "/api/support/open";
    const SEND = {
      method: "POST",
      body: JSON.stringify({
        from: "signed_out",
        sendKey: "00000000-0000-4000-8000-000000000002",
        text: "Help",
        page: "help",
        replyTo: "someone@example.test",
      }),
    };
    const FULLY = () => ({
      SUPPORT: fakeSupportWorker().binding,
      SUPPORT_OPEN: "true",
      SUPPORT_TURNSTILE_SECRET_KEY: "support-secret",
      SUPPORT_OPEN_RATE_LIMITER: fakeRateLimiter,
      MARKETING_ORIGIN: LANDING,
    });

    const openForm = async (support: Record<string, unknown>) => {
      const { send } = await at({ ...FULLY(), ...support });
      const read = await jsonBody(await send(OPEN));
      const sent = await send(OPEN, { ...SEND, headers: { origin: LANDING } });
      return { read, sent: { status: sent.status, body: await jsonBody(sent) } };
    };
    const SHUT = { read: { on: false }, sent: { status: 404, body: { error: "support_off" } } };
    const NO_TOKEN = {
      read: { on: true },
      sent: { status: 403, body: { error: "turnstile_failed" } },
    };

    it("needs SUPPORT_TURNSTILE_SECRET_KEY wherever OSN_ENV is not local, and the claims' secret is not it", async () => {
      for (const OSN_ENV of ["dev", "production", undefined, "Local"]) {
        expect([OSN_ENV, await openForm({ OSN_ENV })]).toEqual([OSN_ENV, NO_TOKEN]);
        const none = {
          OSN_ENV,
          SUPPORT_TURNSTILE_SECRET_KEY: undefined,
          TURNSTILE_SECRET_KEY: "claims-secret",
        };
        expect([OSN_ENV, await openForm(none)]).toEqual([OSN_ENV, SHUT]);
      }
      const local = { OSN_ENV: "local", SUPPORT_TURNSTILE_SECRET_KEY: undefined };
      expect(await openForm(local)).toEqual({
        read: { on: true },
        sent: { status: 201, body: { reference: "CS-222222" } },
      });
    });

    it("takes no answer Cloudflare gives a test secret wherever OSN_ENV is not local, and leaves the claims' check as it is", async () => {
      const answer = { success: true, metadata: { result_with_testing_key: true } };
      const cloudflare = spyOn(globalThis, "fetch").mockImplementation(
        Object.assign(async () => Response.json(answer), { preconnect: fetch.preconnect }),
      );
      try {
        const sendTo = async (env: Record<string, unknown>) => {
          const { send } = await at({ ...FULLY(), ...env });
          const body = JSON.stringify({ ...JSON.parse(SEND.body), turnstileToken: "made-up" });
          return (await send(OPEN, { ...SEND, body, headers: { origin: LANDING } })).status;
        };
        for (const OSN_ENV of ["dev", "production", undefined, "Local"]) {
          expect([OSN_ENV, await sendTo({ OSN_ENV })]).toEqual([OSN_ENV, 403]);
        }
        expect(await sendTo({ OSN_ENV: "local" })).toBe(201);
        const { send } = await at({ ...FULLY(), TURNSTILE_SECRET_KEY: "claims-secret" });
        const claim = await send("/api/claim", {
          method: "POST",
          body: JSON.stringify({ publicId: "NOBODY-2345", turnstileToken: "made-up" }),
        });
        expect(claim.status).toBe(401);
        expect(cloudflare).toHaveBeenCalledTimes(6);
      } finally {
        cloudflare.mockRestore();
      }
    });

    it("leaves the claims' own check off when support's secret alone is set", async () => {
      const { send } = await at(FULLY());
      const claim = await send("/api/claim", {
        method: "POST",
        body: JSON.stringify({ publicId: "NOBODY-2345" }),
      });
      expect(claim.status).toBe(401);
      expect(await jsonBody(claim)).toEqual({ error: "Invalid credentials" });
    });

    it("asks SUPPORT_OPEN_RATE_LIMITER, is 503 where a deployed tier has none, and 429 where it throws", async () => {
      const limiterThat = async (SUPPORT_OPEN_RATE_LIMITER: unknown) =>
        (await openForm({ SUPPORT_OPEN_RATE_LIMITER })).sent;
      const over = { status: 429, body: { error: "Too many requests" } };
      expect(await limiterThat({ limit: async () => ({ success: false }) })).toEqual(over);
      expect(
        await limiterThat({
          limit: async () => {
            throw new Error("the limiter is down");
          },
        }),
      ).toEqual(over);
      expect(await limiterThat(undefined)).toEqual({
        status: 503,
        body: { error: "rate_limiter_unavailable" },
      });
    });
  });

  it("checks who asks for a ticket in a D1 session of its own, so a replica that has not heard of a removal never answers", async () => {
    const worker = fakeSupportWorker();
    const { send, sessions } = await at({ SUPPORT: worker.binding, SUPPORT_OPEN: "true" });
    const res = await send("/api/support/tickets", {
      method: "POST",
      body: JSON.stringify({
        as: "host",
        sendKey: "key",
        text: "Help",
        page: "guests",
        weddingId: WED,
      }),
    });
    expect(res.status).toBe(201);
    expect(sessions.map(([constraint]) => constraint)).toEqual([
      D1_SESSION_CONSTRAINT,
      D1_SESSION_CONSTRAINT,
    ]);
    expect(sessions[1]).toHaveLength(2);
    expect(sessions[1]?.[1]).toContain('"organiser_sessions"');
    expect(sessions[1]?.[1]).toContain('"weddings"');
    expect(worker.calls).toEqual([
      {
        method: "open",
        input: expect.objectContaining({
          about: { page: "guests", subject: { id: WED, name: "Support" } },
        }),
      },
    ]);
  });
});

describe("osn-api's ARC key ids on the Worker", () => {
  const SHORT = "x".repeat(31);
  const WARNING =
    "osn-api's ARC key ids are not checked: OSN_ARC_KID_SECRET is shorter than 32 characters";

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
          headers: {
            "cf-connecting-ip": "203.0.113.30",
            cookie: `__Host-cire_org_session=${token}`,
          },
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

describe("one app per isolate, however requests arrive", () => {
  const KEPT_APP = "cire-api kept its app across a changed binding";
  const bindingOn = (): D1Database =>
    ({
      prepare: (query: string) => DB.prepare(query),
      batch: (statements: D1PreparedStatement[]) => DB.batch(statements),
      withSession: (constraint: string) => DB.withSession(constraint),
    }) as unknown as D1Database;
  const envOn = (db: D1Database, extra: Record<string, unknown> = {}) =>
    ({ ...BASE_ENV, OSN_ENV: "prodution", ...extra, DB: db }) as unknown as Parameters<
      NonNullable<typeof handler.fetch>
    >[1];
  const request = () =>
    new Request("https://api.example.com/api/organiser/weddings") as Parameters<
      NonNullable<typeof handler.fetch>
    >[0];

  it("builds once for twenty first requests at once", async () => {
    const env = envOn(bindingOn());
    let statuses: number[] = [];
    const logs = await captureLogs(async () => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => handler.fetch!(request(), env, ctx)),
      );
      statuses = responses.map((response) => response.status);
    });
    expect(statuses).toEqual(Array.from({ length: 20 }, () => 401));
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
  });

  it("serves a request on a new binding from the build already running, and says so once", async () => {
    let statuses: number[] = [];
    const logs = await captureLogs(async () => {
      const responses = await Promise.all(
        [bindingOn(), bindingOn(), bindingOn()].map((db) =>
          handler.fetch!(request(), envOn(db), ctx),
        ),
      );
      statuses = responses.map((response) => response.status);
    });
    expect(statuses).toEqual([401, 401, 401]);
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
    expect(logs.split(KEPT_APP).length - 1).toBe(1);
    expect(logs).toContain('{"binding":"DB"}');
  });

  it("builds again on the next request after a build fails", async () => {
    let reads = 0;
    const env = envOn(bindingOn());
    Object.defineProperty(env, "GROWTHBOOK_CLIENT_KEY", {
      get: () => {
        reads += 1;
        if (reads === 1) throw new Error("the first build fails");
        return undefined;
      },
    });
    let first: unknown;
    let second = 0;
    const logs = await captureLogs(async () => {
      first = await Promise.resolve(handler.fetch!(request(), env, ctx)).catch(
        (error: unknown) => error,
      );
      second = (await handler.fetch!(request(), env, ctx)).status;
    });
    expect(first).toBeInstanceOf(Error);
    expect(second).toBe(401);
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(2);
  });

  it("keeps an app that holds a precompiled program across a changed binding, building once and saying so once", async () => {
    const entry = (tag: string): Promise<{ default: typeof handler }> =>
      import(`../src/index.ts?${tag}`);
    const { default: fresh } = await entry("kept-app");
    const hasProgram = spyOn(Compiled, "hasProgram");
    const moved = envOn(bindingOn());
    let statuses: number[] = [];
    const logs = await captureLogs(async () => {
      const first = await fresh.fetch!(request(), envOn(bindingOn()), ctx);
      hasProgram.mockImplementation((id) => id instanceof Elysia);
      statuses = [
        first.status,
        (await fresh.fetch!(request(), moved, ctx)).status,
        (await fresh.fetch!(request(), moved, ctx)).status,
      ];
    }).finally(() => hasProgram.mockRestore());
    expect(statuses).toEqual([401, 401, 401]);
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
    expect(logs.split(KEPT_APP).length - 1).toBe(1);
    expect(logs).toContain('{"binding":"DB"}');
  });

  it("sees each per-run bearer put, changed and deleted while it keeps its app", async () => {
    const entry = (tag: string): Promise<{ default: typeof handler }> =>
      import(`../src/index.ts?${tag}`);
    const { default: fresh } = await entry("run-secrets");
    const hasProgram = spyOn(Compiled, "hasProgram");
    const FIRST = "first-run-bearer-".repeat(3);
    const SECOND = "second-run-bearer-".repeat(3);
    const now = Temporal.Now.instant().epochMilliseconds;
    const routes = {
      CIRE_DELETION_REPLAY_SECRET: {
        path: "/internal/deletion-records/replay",
        body: { since: now - 7_200_000, restoredAt: now - 60_000, run: now, dryRun: true },
      },
      CIRE_OPERATOR_ERASURE_SECRET: { path: "/internal/erase-cire-data", body: {} },
      CIRE_AI_PROBE_SECRET: { path: "/internal/ai/probe", body: {} },
    };
    let calls = 0;
    const call = async (
      name: keyof typeof routes,
      held: string | undefined,
      presented: string,
    ): Promise<string> => {
      calls += 1;
      const { path, body } = routes[name];
      const sent = new Request(`https://api.example.com${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${presented}`,
          "cf-connecting-ip": `203.0.113.${100 + calls}`,
        },
        body: JSON.stringify(body),
      }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
      const response = await fresh.fetch!(sent, envOn(bindingOn(), { [name]: held }), ctx);
      return `${response.status} ${((await response.json()) as { error: string }).error}`;
    };
    const run = async (name: keyof typeof routes) => [
      await call(name, undefined, FIRST),
      await call(name, FIRST, FIRST),
      await call(name, SECOND, FIRST),
      await call(name, SECOND, SECOND),
      await call(name, undefined, SECOND),
    ];
    const answers: Record<string, string[]> = {};
    const logs = await captureLogs(async () => {
      await fresh.fetch!(request(), envOn(bindingOn()), ctx);
      hasProgram.mockImplementation((id) => id instanceof Elysia);
      answers.replay = await run("CIRE_DELETION_REPLAY_SECRET");
      answers.erasure = await run("CIRE_OPERATOR_ERASURE_SECRET");
      answers.probe = await run("CIRE_AI_PROBE_SECRET");
    }).finally(() => hasProgram.mockRestore());
    expect(answers).toEqual({
      replay: [
        "501 The deletion replay is off on this instance",
        "501 no_bucket",
        "401 Unauthorized",
        "501 no_bucket",
        "501 The deletion replay is off on this instance",
      ],
      erasure: [
        "503 unavailable",
        "400 invalid_request",
        "401 unauthorised",
        "400 invalid_request",
        "503 unavailable",
      ],
      probe: Array.from({ length: 5 }, () => "404 not_found"),
    });
    expect(logs.split(UNNAMED_TIER).length - 1).toBe(1);
  });

  it("on dev, refuses the probe the moment its bearer is deleted, while it keeps its app", async () => {
    const entry = (tag: string): Promise<{ default: typeof handler }> =>
      import(`../src/index.ts?${tag}`);
    const { default: fresh } = await entry("probe-secret");
    const hasProgram = spyOn(Compiled, "hasProgram");
    const FIRST = "first-run-bearer-".repeat(3);
    const SECOND = "second-run-bearer-".repeat(3);
    const statuses: number[] = [];
    const held = [undefined, FIRST, SECOND, undefined];
    try {
      for (const [i, secret] of held.entries()) {
        const sent = new Request("https://api.example.com/internal/ai/probe", {
          method: "POST",
          headers: { authorization: `Bearer ${FIRST}`, "cf-connecting-ip": `203.0.113.${150 + i}` },
          body: "{}",
        }) as unknown as Parameters<NonNullable<typeof handler.fetch>>[0];
        const env = envOn(bindingOn(), { OSN_ENV: "dev", CIRE_AI_PROBE_SECRET: secret });
        // oxlint-disable-next-line no-await-in-loop -- one isolate, one request after another
        statuses.push((await fresh.fetch!(sent, env, ctx)).status);
        hasProgram.mockImplementation((id) => id instanceof Elysia);
      }
    } finally {
      hasProgram.mockRestore();
    }
    expect(statuses).toEqual([501, 400, 401, 501]);
  });
});
