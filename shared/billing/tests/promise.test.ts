import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import type { PurchaseChange } from "../src";
import { createBilling } from "../src/promise";
import { createStripeProvider } from "../src/stripe";
import { APP_ORIGIN, HOST_ORIGIN, PLANS, PRODUCT_PRICES, PRODUCTS, T0 } from "./support/billing";
import { createTestStorage } from "./support/db";
import { createFakeStripe, productPriceJson } from "./support/fake-stripe";

describe("the Promise facade", () => {
  it("rejects with the tagged error, and runs a Promise hook", async () => {
    const { storage } = await createTestStorage();
    const stripe = createFakeStripe();
    const seen: boolean[] = [];
    const billing = createBilling({
      plans: PLANS,
      storage,
      provider: createStripeProvider({
        secretKey: "sk",
        webhookSecret: null,
        fetchImpl: stripe.fetchImpl,
      }),
      returnOrigins: ["https://x.test"],
      run: Effect.runPromise,
      hooks: { onAccess: async (decision) => void seen.push(decision.features.workspace.allowed) },
    });
    await expect(
      billing.portal({ customerRef: "org_1", returnUrl: "https://x.test" }),
    ).rejects.toMatchObject({
      _tag: "NoBillingCustomer",
    });
    await billing.grant({
      customerRef: "org_1",
      featureId: "workspace",
      source: "comp",
      grantedBy: "ops",
      expiresAt: null,
    });
    expect(seen).toEqual([true]);
  });

  it("sells a product, rejects a purchase call with its tagged error, and runs a Promise purchase hook", async () => {
    const { storage } = await createTestStorage();
    const stripe = createFakeStripe();
    for (const product of PRODUCTS) {
      stripe.prices.push(
        productPriceJson({
          id: PRODUCT_PRICES[product.id],
          productId: product.id,
          lookupKey: product.lookupKey,
          unitAmount: product.price.amount,
        }),
      );
    }
    let clock = T0;
    const told: PurchaseChange[] = [];
    const billing = createBilling({
      plans: PLANS,
      products: PRODUCTS,
      storage,
      provider: createStripeProvider({
        secretKey: "sk",
        webhookSecret: null,
        fetchImpl: stripe.fetchImpl,
      }),
      returnOrigins: [APP_ORIGIN],
      now: () => clock,
      run: Effect.runPromise,
      hooks: { onPurchaseChanges: async (changes) => void told.push(...changes) },
    });
    const cire = billing.forConsumer("cire");
    const upgrade = { reference: "upg_1" };
    await expect(cire.purchaseStatus(upgrade)).rejects.toMatchObject({
      _tag: "PurchaseNotFound",
    });
    expect((await cire.products()).map((product) => product.unitAmount)).toEqual([7900, 14_900]);
    const started = await cire.purchase({
      ...upgrade,
      productId: "wedding_gold",
      successUrl: `${HOST_ORIGIN}/done`,
      cancelUrl: `${HOST_ORIGIN}/back`,
    });
    for (const session of stripe.sessions.values()) session.status = "expired";
    clock = started.expiresAt;
    const report = await billing.reconcilePurchases({ checkLimit: 5, resendLimit: 5 });
    expect([report.expired, told]).toEqual([
      1,
      [{ consumer: "cire", ...upgrade, status: "expired" }],
    ]);
    expect((await cire.purchaseStatus(upgrade)).status).toBe("expired");
    expect(await cire.forgetPurchase(upgrade)).toBe(true);
    await expect(cire.purchaseStatus(upgrade)).rejects.toMatchObject({ _tag: "PurchaseNotFound" });
  });
});
