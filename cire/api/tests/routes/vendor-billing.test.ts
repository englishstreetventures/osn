import { beforeAll, describe, expect, it } from "bun:test";

import { createRateLimiter } from "@shared/rate-limit";

import { type AppOptions, createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { BillingBinding } from "../../src/services/billing";
import type { OsnOrgMembershipResolver } from "../../src/services/osn-bridge";
import { appRequest } from "../test-helpers";
import { type BillingBindingCall, fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth, OSN_TEST_ISSUER } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

/**
 * The vendor billing routes: an organisation's billing state, a Checkout
 * session and a customer-portal session, each over the billing Worker. Every
 * case is one way a request can be refused or answered, listed before the
 * routes were written.
 */

const ORG = "org_bloom";
const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const STRANGER = "usr_stranger";
const PORTAL = "https://vendor.cire.test";
const REF = `${OSN_TEST_ISSUER}:${ORG}`;

const membership: OsnOrgMembershipResolver = async (orgId, profileId) => {
  if (orgId !== ORG) return null;
  if (profileId === ADMIN) return "admin";
  if (profileId === MEMBER) return "member";
  return null;
};

const at = (iso: string) => new Date(iso);

/** What the Worker holds for ORG: one subscription and one comp grant. */
const statusAnswer: BillingBinding["status"] = async (ref) => ({
  ok: true,
  customerRef: ref,
  subscriptions: [
    {
      subscriptionId: "sub_secret_1",
      planId: "vendor_pro_monthly",
      group: "vendor",
      status: "active",
      interval: "month",
      currency: "AUD",
      currentPeriod: { start: at("2026-12-01T00:00:00Z"), end: at("2027-01-01T00:00:00Z") },
      trialEnd: null,
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      paidPeriod: {
        id: "sub_secret_1:1764547200",
        start: at("2026-12-01T00:00:00Z"),
        end: at("2027-01-01T00:00:00Z"),
      },
      currentPeriodPaid: true,
    },
  ],
  grants: [
    { featureId: "vendor_pro", source: "comp", grantedBy: "operator@ops.test", expiresAt: null },
  ],
  features: {
    vendor_pro: {
      allowed: true,
      reason: "subscription",
      status: "active",
      until: at("2027-01-01T00:00:00Z"),
    },
  },
});

const catalogueAnswer: BillingBinding["catalogue"] = async () => ({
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
    {
      planId: "vendor_pro_annual",
      name: "Vendor Pro, annual",
      group: "vendor",
      lookupKey: "vendor_pro_annual_v1",
      available: true,
      priceId: "price_a",
      interval: "year",
      taxBehavior: "exclusive",
      defaultCurrency: "AUD",
      prices: [
        { currency: "AUD", unitAmount: 49000 },
        { currency: "INR", unitAmount: 1999000 },
      ],
    },
  ],
});

/** A Worker that answers every call. */
const answering = (over: Partial<BillingBinding> = {}) =>
  fakeBillingBinding({
    status: statusAnswer,
    catalogue: catalogueAnswer,
    checkout: async () => ({ ok: true, url: "https://checkout.stripe.test/c", reused: false }),
    portal: async () => ({ ok: true, url: "https://billing.stripe.test/p" }),
    ...over,
  });

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type App = ReturnType<typeof createApp>;

/** The app over a fresh database, with the database too, for a case that seeds a session. */
function buildWithDb(options: Partial<AppOptions> = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: membership,
    vendorPortalOrigin: PORTAL,
    vendorBillingCheckoutEnabled: true,
    vendorBillingLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    ...options,
  });
  return { app, db };
}

function build(options: Partial<AppOptions> = {}): App {
  return buildWithDb(options).app;
}

async function req(
  app: App,
  method: "GET" | "POST",
  path: string,
  profileId?: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const BILLING = `/api/vendor/orgs/${ORG}/billing`;
const CHECKOUT = `${BILLING}/checkout`;
const PORTAL_SESSION = `${BILLING}/portal`;

/** The three routes, each with a body a valid admin request would send. */
const ALL = [
  ["GET", BILLING, undefined],
  ["POST", CHECKOUT, { plan: "vendor_pro_monthly", currency: "AUD" }],
  ["POST", PORTAL_SESSION, {}],
] as const;

const methodsOf = (calls: readonly BillingBindingCall[]) => calls.map((call) => call.method);

describe("vendor billing routes: when they exist", () => {
  it("do not exist while VENDOR_BILLING_CHECKOUT_ENABLED is off or unset", async () => {
    const { binding, calls } = answering();
    for (const flag of [false, undefined]) {
      const app = build({ billingBinding: binding, vendorBillingCheckoutEnabled: flag });
      for (const [method, path, body] of ALL) {
        expect((await req(app, method, path, ADMIN, body)).status).toBe(404);
      }
    }
    expect(calls).toEqual([]);
  });

  it("do not exist with the flag on and no binding bound", async () => {
    const app = build({ billingBinding: undefined });
    for (const [method, path, body] of ALL) {
      expect((await req(app, method, path, ADMIN, body)).status).toBe(404);
    }
  });
});

describe("vendor billing routes: who may call them", () => {
  /** A portal-session POST carrying exactly `headers`, as a browser would send it. */
  const portalWith = (app: App, headers: Record<string, string>) =>
    appRequest(app, PORTAL_SESSION, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({}),
    });

  it("lets an admin signed in by the portal's session cookie open the billing portal", async () => {
    const { binding, calls } = answering();
    const { app, db } = buildWithDb({ billingBinding: binding });
    const session = await seedOrganiserSession(db, ADMIN);
    const res = await portalWith(app, { cookie: `cire_org_session=${session}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://billing.stripe.test/p" });
    expect(methodsOf(calls)).toEqual(["portal"]);
  });

  it("refuses a session cookie that names no live session, 401, before any Worker call", async () => {
    const { binding, calls } = answering();
    const res = await portalWith(build({ billingBinding: binding }), {
      cookie: "cire_org_session=no-such-session",
    });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("refuses a bearer it cannot trust, 401, before any Worker call: another key, another issuer, expired", async () => {
    const stranger = await makeOsnTestAuth();
    const tokens = [
      await stranger.sign(ADMIN),
      await auth.sign(ADMIN, { issuer: "https://id.elsewhere.test" }),
      await auth.sign(ADMIN, { expiresIn: "-120s" }),
    ];
    const { binding, calls } = answering();
    const app = build({ billingBinding: binding });
    for (const token of tokens) {
      expect((await portalWith(app, { Authorization: `Bearer ${token}` })).status).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("refuses a caller with no session, 401, before any Worker call", async () => {
    const { binding, calls } = answering();
    const app = build({ billingBinding: binding });
    for (const [method, path, body] of ALL) {
      expect((await req(app, method, path, undefined, body)).status).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("refuses a profile outside the organisation, 403 not_org_member, before any Worker call", async () => {
    const { binding, calls } = answering();
    const app = build({ billingBinding: binding });
    for (const [method, path, body] of ALL) {
      const res = await req(app, method, path, STRANGER, body);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "not_org_member" });
    }
    expect(calls).toEqual([]);
  });

  it("lets a member read the billing state, canManage false, and refuses both sessions 403 forbidden", async () => {
    const { binding, calls } = answering();
    const app = build({ billingBinding: binding });

    const read = await req(app, "GET", BILLING, MEMBER);
    expect(read.status).toBe(200);
    expect(((await read.json()) as { canManage: boolean }).canManage).toBe(false);

    for (const [, path, body] of ALL.slice(1)) {
      const res = await req(app, "POST", path, MEMBER, body);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
    }
    expect(methodsOf(calls)).not.toContain("checkout");
    expect(methodsOf(calls)).not.toContain("portal");
  });

  it("limits each caller across all three routes", async () => {
    const { binding, calls } = answering();
    const app = build({
      billingBinding: binding,
      vendorBillingLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await req(app, "GET", BILLING, ADMIN)).status).toBe(200);
    const limited = await req(app, "POST", CHECKOUT, ADMIN, {
      plan: "vendor_pro_monthly",
      currency: "AUD",
    });
    expect(limited.status).toBe(429);
    expect((await req(app, "POST", PORTAL_SESSION, ADMIN, {})).status).toBe(429);
    expect(methodsOf(calls)).not.toContain("checkout");
    expect(methodsOf(calls)).not.toContain("portal");
    // Another caller has their own budget.
    expect((await req(app, "GET", BILLING, MEMBER)).status).toBe(200);
  });

  it("limits each caller to ten requests a minute unless told otherwise", async () => {
    const { binding } = answering();
    const app = build({ billingBinding: binding, vendorBillingLimiter: undefined });
    // A profile no other case uses: the default limiter lives as long as the module.
    const caller = "usr_default_limit";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await req(app, "GET", BILLING, caller)).status);
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 403), 429]);
  });
});

describe("GET /api/vendor/orgs/:orgId/billing", () => {
  it("answers the organisation's subscriptions, grants and features without the Worker's ids", async () => {
    const { binding, calls } = answering();
    const res = await req(build({ billingBinding: binding }), "GET", BILLING, ADMIN);
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.canManage).toBe(true);
    expect(body.status).toEqual({
      subscriptions: [
        {
          planId: "vendor_pro_monthly",
          status: "active",
          interval: "month",
          currency: "AUD",
          currentPeriodEnd: "2027-01-01T00:00:00.000Z",
          trialEnd: null,
          cancelAtPeriodEnd: false,
          pastDueSince: null,
          currentPeriodPaid: true,
        },
      ],
      grants: [{ featureId: "vendor_pro", expiresAt: null }],
      features: {
        vendor_pro: {
          allowed: true,
          reason: "subscription",
          status: "active",
          until: "2027-01-01T00:00:00.000Z",
        },
      },
    });
    for (const hidden of ["sub_secret_1", "operator@ops.test", REF, "price_m", "lookupKey"]) {
      expect(text).not.toContain(hidden);
    }
    expect(calls).toContainEqual({ method: "status", input: { ref: REF } });
  });

  it("leaves INR out of the plans while VENDOR_BILLING_INR_ENABLED is off or unset, and shows it when on", async () => {
    const currencies = async (inr: boolean | undefined) => {
      const { binding } = answering();
      const res = await req(
        build({ billingBinding: binding, vendorBillingInrEnabled: inr }),
        "GET",
        BILLING,
        MEMBER,
      );
      const body = (await res.json()) as {
        plans: Array<{ planId: string; prices: Array<{ currency: string }> }>;
      };
      return body.plans.map((plan) => [plan.planId, plan.prices.map((p) => p.currency)]);
    };
    for (const off of [false, undefined]) {
      expect(await currencies(off)).toEqual([
        ["vendor_pro_monthly", ["AUD"]],
        ["vendor_pro_annual", ["AUD"]],
      ]);
    }
    expect(await currencies(true)).toEqual([
      ["vendor_pro_monthly", ["AUD", "INR"]],
      ["vendor_pro_annual", ["AUD", "INR"]],
    ]);
  });

  it("answers a subscription with no current period with currentPeriodEnd null", async () => {
    const { binding } = answering({
      status: async (ref) => {
        const answer = await statusAnswer(ref);
        return answer.ok
          ? {
              ...answer,
              subscriptions: answer.subscriptions.map((sub) => ({ ...sub, currentPeriod: null })),
            }
          : answer;
      },
    });
    const res = await req(build({ billingBinding: binding }), "GET", BILLING, ADMIN);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: { subscriptions: Array<{ planId: string; currentPeriodEnd: string | null }> };
    };
    expect(body.status.subscriptions).toMatchObject([
      { planId: "vendor_pro_monthly", currentPeriodEnd: null },
    ]);
  });

  it("answers whether the enquiry gate is enforced, from VENDOR_BILLING_ENFORCED", async () => {
    const enforced = async (flag: boolean | undefined) => {
      const { binding } = answering();
      const res = await req(
        build({ billingBinding: binding, vendorBillingEnforced: flag }),
        "GET",
        BILLING,
        MEMBER,
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { enforced: unknown }).enforced;
    };
    expect(await enforced(true)).toBe(true);
    expect(await enforced(false)).toBe(false);
    expect(await enforced(undefined)).toBe(false);
  });

  // The vendor portal decodes this file (`cire/vendor/tests/fixtures/billing-read.json`)
  // in its store's tests, so a change to the read's shape fails here first.
  it("answers exactly the read the vendor portal's fixture holds", async () => {
    const trialStart = at("2026-12-01T00:00:00Z");
    const trialEnd = at("2026-12-15T00:00:00Z");
    const { binding } = answering({
      status: async (ref) => ({
        ok: true,
        customerRef: ref,
        subscriptions: [
          {
            subscriptionId: "sub_secret_2",
            planId: "vendor_pro_monthly",
            group: "vendor",
            status: "trialing",
            interval: "month",
            currency: "AUD",
            currentPeriod: { start: trialStart, end: trialEnd },
            trialEnd,
            cancelAtPeriodEnd: false,
            pastDueSince: null,
            paidPeriod: null,
            currentPeriodPaid: false,
          },
        ],
        grants: [],
        features: {
          vendor_pro: {
            allowed: true,
            reason: "trial",
            status: "trialing",
            until: at("2026-12-17T00:00:00Z"),
          },
        },
      }),
    });
    const res = await req(
      build({
        billingBinding: binding,
        vendorBillingInrEnabled: true,
        vendorBillingEnforced: false,
      }),
      "GET",
      BILLING,
      ADMIN,
    );
    expect(res.status).toBe(200);
    const fixture: unknown = JSON.parse(
      await Bun.file(
        new URL("../../../vendor/tests/fixtures/billing-read.json", import.meta.url),
      ).text(),
    );
    expect(await res.json()).toEqual(fixture);
  });

  it("answers 503 billing_unavailable when the Worker cannot say", async () => {
    const { binding } = answering({ status: async () => ({ ok: false, error: "unavailable" }) });
    const res = await req(build({ billingBinding: binding }), "GET", BILLING, ADMIN);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "billing_unavailable" });
  });
});

describe("POST /api/vendor/orgs/:orgId/billing/checkout", () => {
  it("answers the Worker's Checkout URL for AUD and for INR", async () => {
    for (const currency of ["AUD", "INR"]) {
      const { binding, calls } = answering();
      const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, {
        plan: "vendor_pro_annual",
        currency,
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: "https://checkout.stripe.test/c" });
      expect(calls).toEqual([
        {
          method: "checkout",
          input: {
            ref: REF,
            plan: "vendor_pro_annual",
            currency,
            successUrl: `${PORTAL}/?org=${ORG}&billing=done`,
            cancelUrl: `${PORTAL}/?org=${ORG}&billing=cancelled`,
          },
        },
      ]);
    }
  });

  it.each([
    ["a currency it does not sell", "usd"],
    ["lower case", "aud"],
    ["padding", "AUD "],
    ["nothing", ""],
    ["a number", 36],
    ["no currency at all", undefined],
  ])("refuses %s, 400 currency_refused, before any Worker call", async (_label, currency) => {
    const { binding, calls } = answering();
    const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, {
      plan: "vendor_pro_monthly",
      currency,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "currency_refused" });
    expect(calls).toEqual([]);
  });

  it("refuses a plan that is not a string, 400 unknown_plan, before any Worker call", async () => {
    const { binding, calls } = answering();
    for (const body of [
      { currency: "AUD" },
      { plan: 3, currency: "AUD" },
      { plan: "", currency: "AUD" },
    ]) {
      const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "unknown_plan" });
    }
    expect(calls).toEqual([]);
  });

  it("refuses a body that is not an object, 400 currency_refused, before any Worker call", async () => {
    const { binding, calls } = answering();
    const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, "not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "currency_refused" });
    expect(calls).toEqual([]);
  });

  it("forwards a plan id of 64 characters and refuses one of 65, 400 unknown_plan, before any Worker call", async () => {
    const { binding, calls } = answering({
      checkout: async () => ({ ok: false, error: "unknown_plan" }),
    });
    const app = build({ billingBinding: binding });
    const longest = await req(app, "POST", CHECKOUT, ADMIN, {
      plan: "p".repeat(64),
      currency: "AUD",
    });
    expect(longest.status).toBe(400);
    expect(methodsOf(calls)).toEqual(["checkout"]);
    expect(calls[0]).toMatchObject({ input: { plan: "p".repeat(64) } });

    const tooLong = await req(app, "POST", CHECKOUT, ADMIN, {
      plan: "p".repeat(65),
      currency: "AUD",
    });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({ error: "unknown_plan" });
    expect(methodsOf(calls)).toEqual(["checkout"]);
  });

  it("forwards a plan id it does not know, and answers the Worker's unknown_plan as 400", async () => {
    const { binding, calls } = answering({
      checkout: async () => ({ ok: false, error: "unknown_plan" }),
    });
    const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, {
      plan: "vendor_pro_weekly",
      currency: "AUD",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_plan" });
    expect(methodsOf(calls)).toEqual(["checkout"]);
  });

  it("builds the return URLs from the vendor portal's origin and ignores any the body names", async () => {
    const { binding, calls } = answering();
    await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, {
      plan: "vendor_pro_monthly",
      currency: "AUD",
      successUrl: "https://evil.example/done",
      cancelUrl: "https://evil.example/cancelled",
      returnUrl: "https://evil.example",
    });
    await req(build({ billingBinding: binding }), "POST", PORTAL_SESSION, ADMIN, {
      returnUrl: "https://evil.example",
    });
    expect(JSON.stringify(calls)).not.toContain("evil.example");
    expect(calls.map((call) => call.input)).toEqual([
      {
        ref: REF,
        plan: "vendor_pro_monthly",
        currency: "AUD",
        successUrl: `${PORTAL}/?org=${ORG}&billing=done`,
        cancelUrl: `${PORTAL}/?org=${ORG}&billing=cancelled`,
      },
      { ref: REF, returnUrl: `${PORTAL}/?org=${ORG}&billing=return` },
    ]);
  });

  it("names an organisation whose id holds &, # and = in the return URLs without adding or replacing a parameter", async () => {
    const id = "org_x&billing=evil#billing=done=";
    const { binding, calls } = answering();
    const app = build({
      billingBinding: binding,
      orgMembership: async (_orgId, profileId) => (profileId === ADMIN ? "admin" : null),
    });
    const base = `/api/vendor/orgs/${encodeURIComponent(id)}/billing`;
    expect(
      (
        await req(app, "POST", `${base}/checkout`, ADMIN, {
          plan: "vendor_pro_monthly",
          currency: "AUD",
        })
      ).status,
    ).toBe(200);
    expect((await req(app, "POST", `${base}/portal`, ADMIN, {})).status).toBe(200);

    const urls = calls.flatMap((call) => {
      if (call.method === "checkout") return [call.input.successUrl, call.input.cancelUrl];
      if (call.method === "portal") return [call.input.returnUrl];
      return [];
    });
    expect(urls).toHaveLength(3);
    const read = urls.map((href) => {
      const url = new URL(href);
      return {
        origin: url.origin,
        path: url.pathname,
        hash: url.hash,
        org: url.searchParams.getAll("org"),
        billing: url.searchParams.getAll("billing"),
        keys: [...url.searchParams.keys()],
      };
    });
    expect(read).toEqual(
      ["done", "cancelled", "return"].map((billing) => ({
        origin: PORTAL,
        path: "/",
        hash: "",
        org: [id],
        billing: [billing],
        keys: ["org", "billing"],
      })),
    );
  });
});

describe("POST /api/vendor/orgs/:orgId/billing/portal", () => {
  it("answers the Worker's portal URL", async () => {
    const { binding } = answering();
    const res = await req(build({ billingBinding: binding }), "POST", PORTAL_SESSION, ADMIN, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://billing.stripe.test/p" });
  });
});

describe("vendor billing routes: the Worker's refusals", () => {
  // [Worker reason, status, code, logged as a misconfiguration]
  const table = [
    ["already_subscribed", 409, "already_subscribed", false],
    ["checkout_in_flight", 409, "checkout_in_flight", false],
    ["no_billing_customer", 409, "no_billing_customer", false],
    ["currency_refused", 400, "currency_refused", false],
    ["unknown_plan", 400, "unknown_plan", false],
    ["checkout_disabled", 503, "checkout_disabled", true],
    ["return_url_refused", 503, "return_url_refused", true],
    ["plan_unavailable", 503, "plan_unavailable", true],
    ["invalid_ref", 503, "invalid_ref", true],
    ["unknown_feature", 503, "billing_unavailable", false],
    ["unavailable", 503, "billing_unavailable", false],
  ] as const;

  it.each(table)(
    "answers the Worker's %s as %i %s",
    async (reason, status, code, misconfigured) => {
      const refuse = async () => ({ ok: false as const, error: reason });
      const { binding } = answering({ checkout: refuse, portal: refuse });
      const app = build({ billingBinding: binding });
      const logs = await captureLogs(async () => {
        const checkout = await req(app, "POST", CHECKOUT, ADMIN, {
          plan: "vendor_pro_monthly",
          currency: "AUD",
        });
        expect(checkout.status).toBe(status);
        expect(await checkout.json()).toEqual({ error: code });
        const portal = await req(app, "POST", PORTAL_SESSION, ADMIN, {});
        expect(portal.status).toBe(status);
        expect(await portal.json()).toEqual({ error: code });
      });
      expect(logs.includes(reason)).toBe(misconfigured);
      expect(logs).not.toContain(REF);
    },
  );

  it("answers a call that throws as 503 billing_unavailable", async () => {
    const { binding } = answering({ checkout: () => Promise.reject(new Error(REF)) });
    const res = await req(build({ billingBinding: binding }), "POST", CHECKOUT, ADMIN, {
      plan: "vendor_pro_monthly",
      currency: "AUD",
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "billing_unavailable" });
  });
});
