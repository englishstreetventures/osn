import { describe, expect, it } from "vitest";

import { billingEntrypoints } from "../src/entrypoints";
import { createBillingWorker, type Env } from "../src/index";
import { TEST_CATALOGUE } from "./support/catalogue";

const { BillingErasure, BillingService } = billingEntrypoints(createBillingWorker(TEST_CATALOGUE));

const methodsOf = (entrypoint: { prototype: object }) =>
  Object.getOwnPropertyNames(entrypoint.prototype)
    .filter((name) => name !== "constructor")
    .toSorted();

describe("BillingErasure", () => {
  it("serves forget alone", () => {
    expect(methodsOf(BillingErasure)).toEqual(["forget"]);
    expect(methodsOf(BillingService)).toEqual(
      ["catalogue", "check", "checkout", "forget", "portal", "status"].toSorted(),
    );
  });

  it("hands a configured Worker's forget to the billing service", async () => {
    const complete: Env = {
      DB: {} as D1Database,
      BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
      STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
      BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
      BILLING_CHECKOUT_ENABLED: "false",
    };
    const erasure = new BillingErasure({} as ExecutionContext, complete);
    expect(await erasure.forget("not a ref")).toEqual({ ok: false, error: "invalid_ref" });
  });

  it("answers unavailable on a Worker missing its configuration", async () => {
    const unconfigured: Env = {};
    const erasure = new BillingErasure({} as ExecutionContext, unconfigured);
    expect(await erasure.forget("https://id.musubi.social:org_123")).toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});
