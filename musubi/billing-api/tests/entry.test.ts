import { describe, expect, it } from "vitest";

import { BillingErasure, BillingService } from "../src/entry";
import type { Env } from "../src/index";

// The entrypoint osn-api binds serves `forget` and nothing else, so the
// identity API can erase a deleted organisation's billing and can read, sell
// or change nothing. A Worker missing its configuration answers it
// `unavailable`, which osn-api keeps queued and sends again.

/** The methods an entrypoint class serves over RPC: its own, not the constructor. */
const methodsOf = (entrypoint: { prototype: object }) =>
  Object.getOwnPropertyNames(entrypoint.prototype)
    .filter((name) => name !== "constructor")
    .toSorted();

describe("BillingErasure", () => {
  it("serves forget alone", () => {
    expect(methodsOf(BillingErasure)).toEqual(["forget"]);
    // The entrypoint products bind serves every call.
    expect(methodsOf(BillingService)).toEqual(
      ["catalogue", "check", "checkout", "forget", "portal", "status"].toSorted(),
    );
  });

  it("hands a configured Worker's forget to the billing service", async () => {
    // A D1 binding nothing reads: the service refuses a malformed reference
    // before any query or Stripe call, with a refusal only it makes.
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
