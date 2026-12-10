import { describe, expect, it, spyOn } from "bun:test";

import { createBillingWorker } from "../../src/index";
import { customerRef } from "../../src/refs";
import { checkout } from "../../src/service";
import { USD_CATALOGUE, USD_PLANS } from "../support/catalogue";
import { d1Database } from "../support/d1";
import { scriptedStripe } from "../support/stripe";

const RETURN_ORIGIN = "https://vendor.cire.example.test";
const TAX_FIELD = /^(?:automatic_tax|tax_id_collection|customer_update)\[/;

const { boot } = d1Database();

describe("a Worker built from a catalogue unlike Cire's, on D1", () => {
  it("opens Checkout in the catalogue's currency, with its tax settings: no Stripe Tax, a tax id required", async () => {
    const stripe = scriptedStripe(USD_PLANS);
    const fetch = spyOn(globalThis, "fetch").mockImplementation(
      stripe.fetchImpl as typeof globalThis.fetch,
    );
    try {
      const deps = createBillingWorker(USD_CATALOGUE).serviceDepsFor({
        DB: await boot(),
        BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
        STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
        BILLING_RETURN_ORIGINS: RETURN_ORIGIN,
        BILLING_CHECKOUT_ENABLED: "true",
        OSN_ENV: "dev",
      });
      if (deps === null) throw new Error("the USD catalogue's Worker served nothing");

      const answer = await checkout(deps, {
        ref: customerRef("https://id.musubi.example.test", "org_studio"),
        plan: "studio_monthly",
        currency: "usd",
        successUrl: `${RETURN_ORIGIN}/billing/done`,
        cancelUrl: `${RETURN_ORIGIN}/billing`,
      });

      expect(answer).toMatchObject({ ok: true, reused: false });
      const [session] = stripe.callsTo("POST", "/v1/checkout/sessions");
      const form = session?.form ?? {};
      expect(form.currency).toBe("usd");
      expect(
        Object.fromEntries(Object.entries(form).filter(([key]) => TAX_FIELD.test(key))),
      ).toEqual({
        "tax_id_collection[enabled]": "true",
        "tax_id_collection[required]": "if_supported",
        "customer_update[name]": "auto",
      });
    } finally {
      fetch.mockRestore();
    }
  });
});
