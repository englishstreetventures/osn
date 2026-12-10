import { WorkerEntrypoint } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import worker, { BillingErasure, BillingService } from "../src/entry";
import { plans } from "../src/plans";

const methodsOf = (entrypoint: { prototype: object }): string[] => {
  const names = new Set<string>();
  for (
    let proto: object | null = entrypoint.prototype;
    proto !== null && proto !== WorkerEntrypoint.prototype;
    proto = Object.getPrototypeOf(proto) as object | null
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name !== "constructor") names.add(name);
    }
  }
  return [...names].toSorted();
};

const REF = "https://id.musubi.example.test:org_vendor";
const RETURN_ORIGIN = "https://vendor.cire.example.test";

const env = (checkout: "true" | "false") => ({
  DB: {} as D1Database,
  BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api_cire",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_cire_test",
  BILLING_RETURN_ORIGINS: RETURN_ORIGIN,
  BILLING_CHECKOUT_ENABLED: checkout,
});

const ctx = {} as ExecutionContext;

const priceOf = (plan: (typeof plans)[number]) => ({
  id: `price_${plan.id}`,
  object: "price",
  active: true,
  currency: plan.price.defaultCurrency.toLowerCase(),
  unit_amount: plan.price.amounts[plan.price.defaultCurrency],
  tax_behavior: plan.price.taxBehavior,
  lookup_key: plan.lookupKey,
  product: `billing_${plan.id}`,
  metadata: { plan_id: plan.id },
  recurring: { interval: plan.price.interval },
  currency_options: Object.fromEntries(
    Object.entries(plan.price.amounts).map(([currency, amount]) => [
      currency.toLowerCase(),
      { unit_amount: amount, tax_behavior: plan.price.taxBehavior },
    ]),
  ),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Cire billing Worker's entry", () => {
  it("exports BillingService with every call and BillingErasure with forget alone", () => {
    expect(methodsOf(BillingService)).toEqual(
      ["catalogue", "check", "checkout", "forget", "portal", "status"].toSorted(),
    );
    expect(methodsOf(BillingErasure)).toEqual(["forget"]);
  });

  it("refuses a checkout in a currency Cire's catalogue does not list, before Stripe is called", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const service = new BillingService(ctx, env("true"));
    expect(
      await service.checkout({
        ref: REF,
        plan: "vendor_pro_monthly",
        currency: "eur",
        successUrl: `${RETURN_ORIGIN}/billing/done`,
        cancelUrl: `${RETURN_ORIGIN}/billing`,
      }),
    ).toEqual({ ok: false, error: "currency_refused" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers the catalogue with Cire's two vendor plans", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ object: "list", data: plans.map(priceOf), has_more: false }),
      ),
    );
    const service = new BillingService(ctx, env("false"));
    expect(await service.catalogue()).toMatchObject({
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

  it("hands BillingErasure's forget to the billing service", async () => {
    const erasure = new BillingErasure(ctx, env("false"));
    expect(await erasure.forget("not a ref")).toEqual({ ok: false, error: "invalid_ref" });
    expect(await new BillingErasure(ctx, {}).forget(REF)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it("serves Stripe's webhook from its default export", async () => {
    const response = await worker.fetch(
      new Request("https://billing.cire.example.test/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env("false"),
      {},
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});
