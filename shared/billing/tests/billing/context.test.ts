import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import { createBilling, defineProduct, type AnyProduct, type BillingOptions } from "../../src";
import { createStripeProvider } from "../../src/stripe";
import { APP_ORIGIN, createHarness, crimson, gold, PLANS } from "../support/billing";
import { createStorageWithoutPurchases, createTestStorage } from "../support/db";
import { createFakeStripe } from "../support/fake-stripe";

async function build(over: Partial<BillingOptions<typeof PLANS, readonly AnyProduct[]>>) {
  const { storage } = await createTestStorage();
  return createBilling({
    plans: PLANS,
    storage,
    provider: createStripeProvider({
      secretKey: "sk_test_1",
      webhookSecret: null,
      fetchImpl: createFakeStripe().fetchImpl,
    }),
    returnOrigins: [APP_ORIGIN],
    ...over,
  });
}

describe("the clock an instance has by default", () => {
  it("reads the runtime's, cut to the millisecond storage keeps", async () => {
    const decided: Temporal.Instant[] = [];
    const billing = await build({
      hooks: {
        onAccess: (decision) => Effect.sync(() => void decided.push(decision.decidedAt)),
      },
    });
    const fine = Temporal.Instant.from("2030-06-01T00:00:00.123456789Z");
    const clock = vi.spyOn(Temporal.Now, "instant").mockReturnValue(fine);
    try {
      await Effect.runPromise(
        billing.grant({
          customerRef: "org_1",
          featureId: "workspace",
          source: "comp",
          grantedBy: "ops",
          expiresAt: null,
        }),
      );
    } finally {
      clock.mockRestore();
    }
    expect(decided).toEqual([Temporal.Instant.from("2030-06-01T00:00:00.123Z")]);
  });
});

describe("createBilling's configuration checks", () => {
  it.each([
    ["graceDays", Number.NaN],
    ["graceDays", -1],
    ["periodLeewayHours", Number.NaN],
    ["periodLeewayHours", Number.POSITIVE_INFINITY],
  ] as const)("refuses policy.%s = %s", async (key, value) => {
    await expect(createHarness({ policy: { [key]: value } })).rejects.toThrow(
      new RegExp(`policy.${key} must be a finite number`),
    );
  });

  it("keeps the default for a policy value passed as undefined", async () => {
    const h = await createHarness({ policy: { graceDays: undefined } });
    expect(h.billing).toBeDefined();
  });

  it.each([
    ["backoffMs", { backoffMs: 0 }],
    ["eventLeaseMs", { eventLeaseMs: Number.NaN }],
    ["leaseMs", { leaseMs: -1 }],
  ] as const)("refuses a tuning.%s that is not above zero", async (key, tuning) => {
    await expect(createHarness({ tuning })).rejects.toThrow(
      new RegExp(`tuning.${key} must be a finite number above 0`),
    );
  });

  it("refuses an access lease no longer than the hook timeout plus the budget", async () => {
    await expect(
      createHarness({ tuning: { leaseMs: 4_000, hookTimeoutMs: 3_000, accessBudgetMs: 1_000 } }),
    ).rejects.toThrow(/leaseMs must exceed/);
  });

  it("refuses an event lease that one delivery could outlast", async () => {
    await expect(
      createHarness({ tuning: { accessBudgetMs: 150, eventLeaseMs: 3_000 + 150 + 1_000 } }),
    ).rejects.toThrow(/eventLeaseMs must exceed/);
  });

  it("accepts an event lease 1 ms longer than one delivery", async () => {
    const h = await createHarness({
      tuning: { accessBudgetMs: 150, eventLeaseMs: 3_000 + 150 + 1_000 + 1 },
    });
    expect(h.billing).toBeDefined();
  });

  it.each([
    [[]],
    [["https://app.example.test/billing"]],
    [["app.example.test"]],
    [["http://app.example.test"]],
  ])("refuses returnOrigins %j", async (returnOrigins) => {
    await expect(build({ returnOrigins })).rejects.toThrow(/returnOrigins/);
  });
});

describe("createBilling's checks on products", () => {
  const onPurchaseChanges = () => Effect.void;

  it.each([
    ["a plan's id", { id: "monthly" }],
    ["a plan's lookup key", { lookupKey: "workspace_monthly_v1" }],
    ["another product's id", { id: "wedding_crimson" }],
    ["another product's lookup key", { lookupKey: "crimson_v1" }],
  ])("refuses a product that takes %s", async (_, over) => {
    const clash = defineProduct({ ...gold, ...over });
    await expect(
      build({ products: [crimson, clash], hooks: { onPurchaseChanges } }),
    ).rejects.toThrow(/defined twice|used twice/);
  });

  it("refuses products with no onPurchaseChanges hook", async () => {
    await expect(build({ products: [gold] })).rejects.toThrow(/onPurchaseChanges/);
  });

  it("refuses products over a storage with no purchases table", async () => {
    const { storage } = await createStorageWithoutPurchases();
    await expect(
      build({ products: [gold], hooks: { onPurchaseChanges }, storage }),
    ).rejects.toThrow(/purchases table/);
  });

  it("builds with no products over the four tables a Worker without products migrates", async () => {
    const { storage } = await createStorageWithoutPurchases();
    expect(storage.purchases).toBeUndefined();
    expect(await build({ storage })).toBeDefined();
  });

  it.each([
    ["59 minutes", 59 * 60_000],
    ["23 h 50 min and 1 ms", (23 * 60 + 50) * 60_000 + 1],
  ])("refuses a purchase session of %s", async (_, purchaseSessionMs) => {
    await expect(build({ tuning: { purchaseSessionMs } })).rejects.toThrow(/purchaseSessionMs/);
  });

  it.each([
    ["60 minutes", 60 * 60_000],
    ["23 h 50 min", (23 * 60 + 50) * 60_000],
  ])("accepts a purchase session of %s", async (_, purchaseSessionMs) => {
    expect(await build({ tuning: { purchaseSessionMs } })).toBeDefined();
  });

  it("accepts the default tuning with products", async () => {
    expect(await build({ products: [gold], hooks: { onPurchaseChanges } })).toBeDefined();
  });

  it("refuses, with products, an event lease no longer than the webhook budget", async () => {
    await expect(
      build({
        products: [gold],
        hooks: { onPurchaseChanges },
        tuning: { eventLeaseMs: 18_000, webhookBudgetMs: 18_000 },
      }),
    ).rejects.toThrow(/eventLeaseMs must exceed webhookBudgetMs/);
  });

  it("refuses, with products, a webhook budget no longer than the purchase hook's timeout", async () => {
    await expect(
      build({
        products: [gold],
        hooks: { onPurchaseChanges },
        tuning: { webhookBudgetMs: 3_000, purchaseHookTimeoutMs: 3_000 },
      }),
    ).rejects.toThrow(/webhookBudgetMs must exceed purchaseHookTimeoutMs/);
  });

  it("leaves the webhook budget unchecked without products", async () => {
    expect(
      await build({ tuning: { eventLeaseMs: 18_000, webhookBudgetMs: 18_000 } }),
    ).toBeDefined();
  });
});
