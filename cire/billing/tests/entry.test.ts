import { createDrizzleClient, type Db } from "@shared/db-utils";
import { WorkerEntrypoint } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import worker, { BillingErasure, BillingService } from "../src/entry";
import { plans } from "../src/plans";
import { weddingProducts } from "../src/products";
import { migrationStatements } from "./support/migrations";

const database = vi.hoisted(() => ({ current: undefined as Db | undefined }));
const loadConfig = vi.hoisted(() => vi.fn());

vi.mock("@shared/db-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/db-utils")>();
  return {
    ...actual,
    createD1Db: (d1: D1Database) => database.current ?? actual.createD1Db(d1),
  };
});

vi.mock("@shared/observability/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/config")>();
  loadConfig.mockImplementation(actual.loadConfig);
  return { ...actual, loadConfig };
});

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
  OSN_ENV: "dev",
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

const HOST_ORIGIN = "https://host.cire.example.test";

const productPriceOf = (product: ReturnType<typeof weddingProducts>[number]) => ({
  id: `price_${product.id}`,
  object: "price",
  active: true,
  currency: product.price.currency.toLowerCase(),
  unit_amount: product.price.amount,
  tax_behavior: product.price.taxBehavior,
  lookup_key: product.lookupKey,
  product: `billing_${product.id}`,
  metadata: { product_id: product.id },
  recurring: null,
  currency_options: {
    [product.price.currency.toLowerCase()]: {
      unit_amount: product.price.amount,
      tax_behavior: product.price.taxBehavior,
    },
  },
});

const PRICES = [...plans.map(priceOf), ...weddingProducts([HOST_ORIGIN]).map(productPriceOf)];

const sent: unknown[] = [];

const sellingEnv = (purchase: "true" | "false") => ({
  ...env("false"),
  BILLING_PURCHASE_ENABLED: purchase,
  BILLING_PURCHASE_RETURN_ORIGINS: HOST_ORIGIN,
  BILLING_EVENTS: {
    send: async (body: unknown) => {
      sent.push(body);
    },
    sendBatch: async (messages: Iterable<{ readonly body: unknown }>) => {
      for (const message of messages) sent.push(message.body);
    },
  } as unknown as Queue<never>,
  BILLING_TICK: { send: async () => {} } as unknown as Queue<never>,
});

const TAX_FIELD = /^(?:automatic_tax|tax_id_collection|customer_update)\[/;

function scriptedStripe() {
  const sessions: Record<string, string>[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const form = Object.fromEntries(
      new URLSearchParams(typeof init?.body === "string" ? init.body : ""),
    );
    if (pathname === "/v1/prices") {
      return Response.json({ object: "list", data: PRICES, has_more: false });
    }
    if (pathname === "/v1/customers") return Response.json({ id: "cus_cire", object: "customer" });
    if (pathname === "/v1/checkout/sessions") {
      sessions.push(form);
      return Response.json({
        id: "cs_cire",
        object: "checkout.session",
        status: "open",
        url: "https://checkout.stripe.test/cs_cire",
        mode: form.mode,
        customer: form.customer,
        subscription: null,
      });
    }
    return Response.json({ error: { code: "unscripted_route" } }, { status: 404 });
  });
  return { fetch, sessions };
}

afterEach(() => {
  vi.unstubAllGlobals();
  database.current = undefined;
  sent.length = 0;
});

describe("the Cire billing Worker's entry", () => {
  it("exports BillingService with every call and BillingErasure with forget alone", () => {
    expect(methodsOf(BillingService)).toEqual(
      [
        "acknowledgePurchase",
        "catalogue",
        "check",
        "checkout",
        "completePurchase",
        "forget",
        "portal",
        "products",
        "purchase",
        "purchaseStatus",
        "refundPurchase",
        "status",
      ].toSorted(),
    );
    expect(methodsOf(BillingErasure)).toEqual(["forget"]);
  });

  it("opens a payment-mode Checkout for Gold, with Stripe Tax and card alone, for cire", async () => {
    const db = await createDrizzleClient(":memory:");
    for (const statement of migrationStatements()) db.run(statement);
    database.current = db;
    const stripe = scriptedStripe();
    vi.stubGlobal("fetch", stripe.fetch);
    const service = new BillingService(ctx, sellingEnv("true"));
    expect(
      await service.purchase({
        reference: "upg_1",
        product: "wedding_gold",
        successUrl: `${HOST_ORIGIN}/upgrade/done`,
        cancelUrl: `${HOST_ORIGIN}/upgrade`,
      }),
    ).toMatchObject({ ok: true, url: "https://checkout.stripe.test/cs_cire", reused: false });
    const [form = {}] = stripe.sessions;
    expect(form).toMatchObject({
      mode: "payment",
      currency: "aud",
      "line_items[0][price]": "price_wedding_gold",
      "automatic_tax[enabled]": "true",
      "payment_method_types[0]": "card",
    });
    expect(await service.purchaseStatus({ reference: "upg_1" })).toMatchObject({
      ok: true,
      productId: "wedding_gold",
      status: "open",
      currency: "AUD",
    });
  });

  it("leaves purchase off until BILLING_PURCHASE_ENABLED is true", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const service = new BillingService(ctx, sellingEnv("false"));
    expect(
      await service.purchase({
        reference: "upg_1",
        product: "wedding_crimson",
        successUrl: `${HOST_ORIGIN}/upgrade/done`,
        cancelUrl: `${HOST_ORIGIN}/upgrade`,
      }),
    ).toEqual({ ok: false, error: "purchase_disabled" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sells nothing with no events queue bound, as production runs today", async () => {
    const service = new BillingService(ctx, {
      ...env("true"),
      BILLING_PURCHASE_ENABLED: "true",
      BILLING_PURCHASE_RETURN_ORIGINS: HOST_ORIGIN,
    });
    expect(await service.purchaseStatus({ reference: "upg_1" })).toEqual({
      ok: false,
      error: "purchases_off",
    });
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

  it("opens Checkout with Stripe Tax on and a tax id field it does not require", async () => {
    const db = await createDrizzleClient(":memory:");
    for (const statement of migrationStatements()) db.run(statement);
    database.current = db;
    const stripe = scriptedStripe();
    vi.stubGlobal("fetch", stripe.fetch);
    const service = new BillingService(ctx, env("true"));
    expect(
      await service.checkout({
        ref: REF,
        plan: "vendor_pro_monthly",
        currency: "AUD",
        successUrl: `${RETURN_ORIGIN}/billing/done`,
        cancelUrl: `${RETURN_ORIGIN}/billing`,
      }),
    ).toMatchObject({ ok: true, url: "https://checkout.stripe.test/cs_cire" });
    const [form = {}] = stripe.sessions;
    expect(form.currency).toBe("aud");
    expect(Object.fromEntries(Object.entries(form).filter(([key]) => TAX_FIELD.test(key)))).toEqual(
      {
        "automatic_tax[enabled]": "true",
        "tax_id_collection[enabled]": "true",
        "customer_update[address]": "auto",
        "customer_update[name]": "auto",
      },
    );
  });

  it("builds its logger from an observability config named billing-api-cire", async () => {
    vi.resetModules();
    const fresh = await import("../src/entry");
    expect(await new fresh.BillingErasure(ctx, env("false")).forget("not a ref")).toEqual({
      ok: false,
      error: "invalid_ref",
    });
    expect(loadConfig).toHaveBeenCalledWith({ serviceName: "billing-api-cire" });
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
