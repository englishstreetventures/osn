import { describe, expect, it } from "vitest";

import worker, { serviceDepsFor, type Env } from "../src/index";

/** A D1 binding nothing reads: every case here is refused before a query. */
const unusedDb = {} as D1Database;

const complete: Env = {
  DB: unusedDb,
  BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
  BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
  BILLING_CHECKOUT_ENABLED: "false",
};

/** No `tracing`: spans fall back to Effect's in-process tracer. */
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
      new Request("https://billing.musubi.example.test/webhook", { method: "POST", body: "{}" }),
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
      new Request("https://billing.musubi.example.test/webhook", {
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

describe("checkout on production with a test-mode key", () => {
  it.each([
    ["sk_test_billing_api", "production", false],
    ["rk_test_billing_api", "production", false],
    ["sk_live_billing_api", "production", true],
    ["rk_live_billing_api", "production", true],
    ["sk_test_billing_api", "dev", true],
    ["sk_test_billing_api", undefined, true],
  ])(
    "C1: key %s on OSN_ENV %s with BILLING_CHECKOUT_ENABLED true turns checkout on: %s",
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

  it("C1: still answers the production smoke check's unsigned POST /webhook with 400 invalid_signature", async () => {
    const env: Env = { ...complete, OSN_ENV: "production", BILLING_CHECKOUT_ENABLED: "true" };
    const response = await worker.fetch(
      new Request("https://billing.musubi.example.test/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env,
      ctx,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});
