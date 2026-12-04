import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { billingCustomers, billingSubscriptions } from "../src/db/schema";
import { customerRef } from "../src/refs";
import { catalogue, check, checkout, forget, portal, status } from "../src/service";
import { harness, ISSUER, RETURN_ORIGIN } from "./support/harness";

const REF = customerRef(ISSUER, "org_vendor");
const DAY_MS = 24 * 60 * 60 * 1000;

const checkoutInput = (overrides: Partial<Parameters<typeof checkout>[1]> = {}) => ({
  ref: REF,
  plan: "vendor_pro_monthly" as const,
  currency: "AUD",
  successUrl: `${RETURN_ORIGIN}/billing/done`,
  cancelUrl: `${RETURN_ORIGIN}/billing`,
  ...overrides,
});

describe("check", () => {
  it("answers not allowed, without failing, for a reference with no billing row", async () => {
    const { deps } = await harness();
    expect(await check(deps, REF, "vendor_pro")).toEqual({
      ok: true,
      allowed: false,
      reason: "none",
      status: null,
      until: null,
    });
  });

  it("refuses a feature the plans do not declare", async () => {
    const { deps } = await harness();
    expect(await check(deps, REF, "vendor_free" as "vendor_pro")).toEqual({
      ok: false,
      error: "unknown_feature",
    });
  });

  it("answers unavailable, never a rejection, when the package dies mid-call", async () => {
    const { deps } = await harness();
    const dying = {
      ...deps,
      billing: { ...deps.billing, check: () => Effect.die(new Error("scripted defect")) },
    };
    await expect(check(dying, REF, "vendor_pro")).resolves.toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});

describe("status", () => {
  it("answers the organisation's subscriptions and what they open", async () => {
    const { db, deps } = await harness();
    const now = Date.now();
    await db.insert(billingCustomers).values({
      id: "bcus_status",
      customerRef: REF,
      providerCustomerId: "cus_status",
      createdAt: new Date(now - DAY_MS),
    });
    await db.insert(billingSubscriptions).values({
      providerSubscriptionId: "sub_status",
      customerRef: REF,
      planId: "vendor_pro_monthly",
      providerPriceId: "price_vendor_pro_monthly",
      interval: "month",
      status: "active",
      currency: "AUD",
      currentPeriodStart: new Date(now - DAY_MS),
      currentPeriodEnd: new Date(now + 29 * DAY_MS),
      fetchStartedAt: new Date(now - DAY_MS),
    });
    expect(await status(deps, REF)).toMatchObject({
      ok: true,
      customerRef: REF,
      subscriptions: [
        { subscriptionId: "sub_status", planId: "vendor_pro_monthly", status: "active" },
      ],
      grants: [],
      features: { vendor_pro: { allowed: true, reason: "subscription" } },
    });
  });
});

describe("portal", () => {
  it("refuses an organisation that has never been to Checkout", async () => {
    const { deps, stripe } = await harness();
    expect(await portal(deps, { ref: REF, returnUrl: `${RETURN_ORIGIN}/billing` })).toEqual({
      ok: false,
      error: "no_billing_customer",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("answers Stripe's portal URL once the organisation has a Stripe customer", async () => {
    const { deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    const answer = await portal(deps, { ref: REF, returnUrl: `${RETURN_ORIGIN}/billing` });
    expect(answer).toEqual({
      ok: true,
      url: expect.stringMatching(/^https:\/\/billing\.stripe\.test\//),
    });
    expect(stripe.callsTo("POST", "/v1/billing_portal/sessions")).toHaveLength(1);
  });
});

describe("catalogue", () => {
  it("answers both vendor plans with their AUD and INR amounts", async () => {
    const { deps } = await harness();
    const answer = await catalogue(deps);
    expect(answer).toMatchObject({
      ok: true,
      plans: [
        {
          planId: "vendor_pro_monthly",
          available: true,
          prices: expect.arrayContaining([
            { currency: "AUD", unitAmount: 4900 },
            { currency: "INR", unitAmount: 199900 },
          ]),
        },
        {
          planId: "vendor_pro_annual",
          available: true,
          prices: expect.arrayContaining([
            { currency: "AUD", unitAmount: 49000 },
            { currency: "INR", unitAmount: 1999000 },
          ]),
        },
      ],
    });
  });

  it("answers unavailable when Stripe is down", async () => {
    const { deps, stripe } = await harness();
    stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect(await catalogue(deps)).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("checkout", () => {
  it("refuses a currency other than AUD or INR before Stripe is called", async () => {
    const { deps, stripe } = await harness();
    expect(await checkout(deps, checkoutInput({ currency: "USD" }))).toEqual({
      ok: false,
      error: "currency_refused",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("refuses while BILLING_CHECKOUT_ENABLED is not true, before Stripe is called", async () => {
    const { deps, stripe } = await harness({ checkoutEnabled: false });
    expect(await checkout(deps, checkoutInput())).toEqual({
      ok: false,
      error: "checkout_disabled",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("refuses a return URL off the allowed origins before Stripe is called", async () => {
    const { deps, stripe } = await harness();
    expect(
      await checkout(deps, checkoutInput({ successUrl: "https://evil.example.test/done" })),
    ).toEqual({ ok: false, error: "return_url_refused" });
    expect(stripe.calls).toEqual([]);
  });

  it("answers unavailable when Stripe is down", async () => {
    const { deps, stripe } = await harness();
    stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect(await checkout(deps, checkoutInput())).toEqual({ ok: false, error: "unavailable" });
  });

  it("answers unavailable when Stripe does not answer within the call timeout", async () => {
    const { deps, stripe } = await harness({ stripeTimeoutMs: 50 });
    stripe.setIntercept(
      (call) =>
        new Promise<Response | undefined>((resolve) => {
          if (call.path !== "/v1/prices") resolve(undefined);
          // Never answers: only the timeout ends the call.
        }),
    );
    expect(await checkout(deps, checkoutInput())).toEqual({ ok: false, error: "unavailable" });
  });

  it("opens a subscription Checkout in AUD with Stripe Tax and tax id collection", async () => {
    const { deps, stripe } = await harness();
    const answer = await checkout(deps, checkoutInput());
    expect(answer).toMatchObject({ ok: true, reused: false });
    const [session] = stripe.callsTo("POST", "/v1/checkout/sessions");
    expect(session?.form).toMatchObject({
      mode: "subscription",
      currency: "aud",
      "automatic_tax[enabled]": "true",
      "tax_id_collection[enabled]": "true",
    });
  });

  it.each([
    ["inr", "inr"],
    ["INR", "inr"],
    ["aud", "aud"],
  ])("opens Checkout for the currency %s, in either case", async (currency, sent) => {
    const { deps, stripe } = await harness();
    expect(await checkout(deps, checkoutInput({ currency }))).toMatchObject({ ok: true });
    expect(stripe.callsTo("POST", "/v1/checkout/sessions")[0]?.form.currency).toBe(sent);
  });
});

describe("forget", () => {
  it("deletes the organisation's Stripe customer and its rows, and answers that it did", async () => {
    const { db, deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    const stripeId = stripe.callsTo("POST", "/v1/checkout/sessions")[0]?.form.customer ?? "";

    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: true });
    expect(stripe.callsTo("DELETE", `/v1/customers/${stripeId}`)).toHaveLength(1);
    expect(stripe.customers.has(stripeId)).toBe(false);
    expect(await db.select().from(billingCustomers)).toEqual([]);

    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: false });
  });

  it("answers unavailable and keeps the rows when Stripe fails the delete, so a retry finishes", async () => {
    const { db, deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    stripe.setIntercept((call) =>
      call.method === "DELETE" ? new Response("upstream down", { status: 503 }) : undefined,
    );
    expect(await forget(deps, REF)).toEqual({ ok: false, error: "unavailable" });
    expect(await db.select().from(billingCustomers)).toHaveLength(1);

    stripe.setIntercept(() => undefined);
    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: true });
    expect(stripe.customers.size).toBe(0);
    expect(await db.select().from(billingCustomers)).toEqual([]);
  });
});

describe("every call naming a customer", () => {
  it.each([
    ["check", (deps: ServiceDepsOf) => check(deps, "not-a-ref", "vendor_pro")],
    ["status", (deps: ServiceDepsOf) => status(deps, "not-a-ref")],
    ["checkout", (deps: ServiceDepsOf) => checkout(deps, checkoutInput({ ref: "not-a-ref" }))],
    [
      "portal",
      (deps: ServiceDepsOf) => portal(deps, { ref: "not-a-ref", returnUrl: RETURN_ORIGIN }),
    ],
    ["forget", (deps: ServiceDepsOf) => forget(deps, "not-a-ref")],
  ])("%s refuses a malformed reference before any read or call", async (_name, call) => {
    const { deps, stripe } = await harness();
    expect(await call(deps)).toEqual({ ok: false, error: "invalid_ref" });
    expect(stripe.calls).toEqual([]);
  });
});

type ServiceDepsOf = Awaited<ReturnType<typeof harness>>["deps"];
