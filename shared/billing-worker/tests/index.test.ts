import { loadConfig } from "@shared/observability/config";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createBillingWorker, type Env } from "../src/index";
import { customerRef } from "../src/refs";
import { checkout } from "../src/service";
import { TEST_CATALOGUE, USD_CATALOGUE, USD_PRODUCT } from "./support/catalogue";

vi.mock("@shared/observability/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/config")>();
  return { ...actual, loadConfig: vi.fn(actual.loadConfig) };
});

const { handler: worker, serviceDepsFor } = createBillingWorker(TEST_CATALOGUE);

const unusedDb = {} as D1Database;

const complete: Env = {
  DB: unusedDb,
  BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
  BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
  BILLING_CHECKOUT_ENABLED: "false",
};

const ctx = {};

describe("a Worker missing its configuration", () => {
  it.each([
    ["DB", { ...complete, DB: undefined }],
    ["BILLING_STRIPE_SECRET_KEY", { ...complete, BILLING_STRIPE_SECRET_KEY: "" }],
    ["STRIPE_BILLING_WEBHOOK_SECRET", { ...complete, STRIPE_BILLING_WEBHOOK_SECRET: undefined }],
    ["BILLING_RETURN_ORIGINS", { ...complete, BILLING_RETURN_ORIGINS: "" }],
    [
      "a return origin that is not an origin",
      { ...complete, BILLING_RETURN_ORIGINS: "https://a.example.test/path" },
    ],
  ])("without %s answers 503 to Stripe and serves no call over the binding", async (_name, env) => {
    const response = await worker.fetch(
      new Request("https://billing.example.test/webhook", { method: "POST", body: "{}" }),
      env,
      ctx,
    );
    expect(response.status).toBe(503);
    expect(serviceDepsFor(env)).toBeNull();
  });
});

describe("a configured Worker", () => {
  it("answers the dev smoke check's unsigned POST /webhook with 400 invalid_signature", async () => {
    const response = await worker.fetch(
      new Request("https://billing.example.test/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      complete,
      ctx,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});

describe("BILLING_CHECKOUT_ENABLED", () => {
  it.each([
    ["false", false],
    ["", false],
    ["TRUE", false],
    ["1", false],
    [undefined, false],
    ["true", true],
  ])("%s turns checkout on: %s", (value, enabled) => {
    expect(serviceDepsFor({ ...complete, BILLING_CHECKOUT_ENABLED: value })?.checkoutEnabled).toBe(
      enabled,
    );
  });
});

describe("checkout on production without a live-mode key", () => {
  it.each([
    ["sk_test_billing_api", "production", false],
    ["rk_test_billing_api", "production", false],
    [" sk_live_billing_api", "production", false],
    ["﻿sk_live_billing_api", "production", false],
    ["xk_live_billing_api", "production", false],
    ["sk_live", "production", false],
    ["sk_live_billing_api", "production", true],
    ["rk_live_billing_api", "production", true],
    ["sk_test_billing_api", "dev", true],
    ["sk_test_billing_api", undefined, true],
  ])(
    "C1: key %j on OSN_ENV %s with BILLING_CHECKOUT_ENABLED true turns checkout on: %s",
    (key, osnEnv, enabled) => {
      const env: Env = {
        ...complete,
        BILLING_STRIPE_SECRET_KEY: key,
        BILLING_CHECKOUT_ENABLED: "true",
        OSN_ENV: osnEnv,
      };
      expect(serviceDepsFor(env)?.checkoutEnabled).toBe(enabled);
    },
  );
});

describe("a Worker built from a catalogue unlike Cire's", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const usd = createBillingWorker(USD_CATALOGUE);
  const open: Env = { ...complete, BILLING_CHECKOUT_ENABLED: "true" };

  it("refuses a checkout in a currency only Cire's catalogue lists, before Stripe is called", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const deps = usd.serviceDepsFor(open);
    if (deps === null) throw new Error("the USD catalogue's Worker served nothing");
    expect(
      await checkout(deps, {
        ref: customerRef("https://id.musubi.example.test", "org_studio"),
        plan: "studio_monthly",
        currency: "AUD",
        successUrl: "https://vendor.cire.example.test/billing/done",
        cancelUrl: "https://vendor.cire.example.test/billing",
      }),
    ).toEqual({ ok: false, error: "currency_refused" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("names its own service in the observability config its logs are built from", async () => {
    const deps = createBillingWorker(USD_CATALOGUE).serviceDepsFor(complete);
    if (deps === null) throw new Error("the USD catalogue's Worker served nothing");
    await deps.run(Effect.void);
    expect(loadConfig).toHaveBeenCalledWith({ serviceName: "billing-worker-usd" });
  });

  it("hands its products to billing, which refuses them while the Worker passes no purchase hook", () => {
    expect(usd.serviceDepsFor({ ...complete })).not.toBeNull();
    const selling = createBillingWorker({ ...USD_CATALOGUE, products: [USD_PRODUCT] });
    expect(selling.serviceDepsFor({ ...complete })).toBeNull();
  });
});
