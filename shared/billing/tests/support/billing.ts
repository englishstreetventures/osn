import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import {
  createBilling,
  defineFeature,
  definePlan,
  defineProduct,
  type AccessDecision,
  type AnyProduct,
  type BillingOptions,
  type BillingStorage,
  type PurchaseChange,
} from "../../src";
import { createStripeProvider } from "../../src/stripe";
import { createTestStorage } from "./db";
import { createFakeStripe, priceJson, productPriceJson, WEBHOOK_SECRET } from "./fake-stripe";

export const workspace = defineFeature({ id: "workspace" });
export const reports = defineFeature({ id: "reports" });

export const monthly = definePlan({
  id: "monthly",
  name: "Monthly",
  group: "workspace",
  lookupKey: "workspace_monthly_v1",
  trialDays: 30,
  features: [workspace],
  price: {
    interval: "month",
    defaultCurrency: "AUD",
    amounts: { AUD: 4900, USD: 3500, NZD: 5200 },
    taxBehavior: "exclusive",
  },
});

export const annual = definePlan({
  id: "annual",
  name: "Annual",
  group: "workspace",
  lookupKey: "workspace_annual_v1",
  features: [workspace, reports],
  price: {
    interval: "year",
    defaultCurrency: "AUD",
    amounts: { AUD: 49_000 },
    taxBehavior: "exclusive",
  },
});

export const PLANS = [monthly, annual] as const;

/** The one origin the harness's return URLs may point at. */
export const APP_ORIGIN = "https://app.example.test";

/** The origin wedding products send a buyer back to; not one of the instance's `returnOrigins`. */
export const HOST_ORIGIN = "https://host.example.test";

export const gold = defineProduct({
  kind: "one_time",
  id: "wedding_gold",
  name: "Gold",
  consumer: "cire",
  lookupKey: "wedding_gold_v1",
  price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
  returnOrigins: [HOST_ORIGIN],
  tax: { automatic: true },
  paymentMethods: ["card"],
});

export const crimson = defineProduct({
  kind: "one_time",
  id: "wedding_crimson",
  name: "Crimson",
  consumer: "cire",
  lookupKey: "crimson_v1",
  price: { currency: "AUD", amount: 14_900, taxBehavior: "inclusive" },
  returnOrigins: [HOST_ORIGIN],
  tax: { automatic: true },
  paymentMethods: ["card"],
});

export const badge = defineProduct({
  kind: "one_time",
  id: "badge",
  name: "Badge",
  consumer: "other",
  lookupKey: "badge_v1",
  price: { currency: "AUD", amount: 500, taxBehavior: "inclusive" },
  returnOrigins: [APP_ORIGIN],
  tax: { automatic: false },
  paymentMethods: ["card"],
});

export const PRODUCTS = [gold, crimson, badge] as const;
export const T0 = Temporal.Instant.from("2030-06-01T00:00:00.000Z");
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const unix = (at: Temporal.Instant) => Math.floor(at.epochMilliseconds / 1000);

/** The one-time prices `syncPlans` would create for {@link PRODUCTS}. */
export const PRODUCT_PRICES = {
  wedding_gold: "price_gold",
  wedding_crimson: "price_crimson",
  badge: "price_badge",
} as const;

type HarnessOptions = Partial<
  Pick<BillingOptions<typeof PLANS>, "tax" | "policy" | "tuning" | "hooks">
> & {
  /** Stands in front of the billing instance's storage, to count or race its calls. */
  readonly wrap?: (storage: BillingStorage) => BillingStorage;
  /** Sells {@link PRODUCTS}, with their prices at the fake Stripe; changes go to `changes`. */
  readonly purchases?: boolean;
};

export async function createHarness(options: HarnessOptions = {}) {
  const { storage, db, schema } = await createTestStorage();
  const stripe = createFakeStripe();
  if (options.purchases) {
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
  }
  const changes: PurchaseChange[] = [];
  stripe.prices.push(
    priceJson({
      id: "price_monthly",
      lookupKey: "workspace_monthly_v1",
      product: "billing_monthly",
      planId: "monthly",
      currencyOptions: { USD: 3500, NZD: 5200 },
    }),
    priceJson({
      id: "price_annual",
      lookupKey: "workspace_annual_v1",
      product: "billing_annual",
      planId: "annual",
      unitAmount: 49_000,
      interval: "year",
    }),
  );
  let clock = T0;
  const decisions: AccessDecision<"workspace" | "reports">[] = [];
  const provider = createStripeProvider({
    secretKey: "sk_test_harness",
    webhookSecret: WEBHOOK_SECRET,
    fetchImpl: stripe.fetchImpl,
    timeoutMs: 1_000,
  });
  const hooks: BillingOptions<typeof PLANS>["hooks"] = {
    onAccess: (decision) => Effect.sync(() => void decisions.push(decision)),
    ...(options.purchases
      ? { onPurchaseChanges: (batch) => Effect.sync(() => void changes.push(...batch)) }
      : {}),
    ...options.hooks,
  };
  const build = (products: readonly AnyProduct[] = options.purchases ? PRODUCTS : []) =>
    createBilling<typeof PLANS, typeof PRODUCTS>({
      plans: PLANS,
      products: products as typeof PRODUCTS,
      storage: options.wrap ? options.wrap(storage) : storage,
      provider,
      now: () => clock,
      returnOrigins: [APP_ORIGIN],
      hooks,
      tuning: {
        backoffMs: 2,
        accessBudgetMs: 2_000,
        checkoutPollMs: 2,
        checkoutWaitMs: 2_000,
        customerRetryMs: 2,
        ...options.tuning,
      },
      ...(options.tax ? { tax: options.tax } : {}),
      ...(options.policy ? { policy: options.policy } : {}),
    });
  const billing = build();
  return {
    billing,
    cire: billing.forConsumer("cire"),
    other: billing.forConsumer("other"),
    rebuild: build,
    changes,
    purchases: storage.purchases!,
    stripe,
    storage,
    db,
    schema,
    decisions,
    now: () => clock,
    setNow: (at: Temporal.Instant) => {
      clock = at;
    },
    advance: (ms: number) => {
      clock = clock.add({ milliseconds: ms });
    },
  };
}

export const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
export const flip = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect));

/** Wraps a storage so each method's calls are counted by name. */
export function counting(calls: Map<string, number>) {
  return (storage: BillingStorage): BillingStorage =>
    new Proxy(storage, {
      get(target, key, receiver) {
        if (typeof key === "string") calls.set(key, (calls.get(key) ?? 0) + 1);
        return Reflect.get(target, key, receiver);
      },
    });
}
