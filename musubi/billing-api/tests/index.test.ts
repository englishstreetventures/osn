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
