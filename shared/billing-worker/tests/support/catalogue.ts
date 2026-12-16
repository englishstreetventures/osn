import { defineFeature, definePlan, defineProduct } from "@shared/billing";

import type { BillingCatalogue } from "../../src/catalogue";

/** The feature every test plan grants. */
export const FEATURE_VENDOR_PRO = defineFeature({ id: "vendor_pro" });

/** The plans every test sells: a monthly and an annual plan, priced in AUD and INR. */
export const TEST_PLANS = [
  definePlan({
    id: "vendor_pro_monthly",
    name: "Vendor Pro, monthly",
    group: "vendor",
    lookupKey: "vendor_pro_monthly_v1",
    trialDays: 30,
    features: [FEATURE_VENDOR_PRO],
    price: {
      interval: "month",
      defaultCurrency: "AUD",
      amounts: { AUD: 4900, INR: 199900 },
      taxBehavior: "exclusive",
    },
  }),
  definePlan({
    id: "vendor_pro_annual",
    name: "Vendor Pro, annual",
    group: "vendor",
    lookupKey: "vendor_pro_annual_v1",
    trialDays: 30,
    features: [FEATURE_VENDOR_PRO],
    price: {
      interval: "year",
      defaultCurrency: "AUD",
      amounts: { AUD: 49000, INR: 1999000 },
      taxBehavior: "exclusive",
    },
  }),
] as const;

/** The catalogue every test's Worker sells. */
export const TEST_CATALOGUE: BillingCatalogue<typeof TEST_PLANS> = {
  serviceName: "billing-worker-test",
  plans: TEST_PLANS,
  currencies: ["AUD", "INR"],
  tax: { automatic: true, collectTaxIds: true, requireTaxId: false },
};

/** A plan priced in USD alone, in a group and with a feature of its own. */
export const USD_PLANS = [
  definePlan({
    id: "studio_monthly",
    name: "Studio, monthly",
    group: "studio",
    lookupKey: "studio_monthly_v1",
    features: [defineFeature({ id: "studio" })],
    price: {
      interval: "month",
      defaultCurrency: "USD",
      amounts: { USD: 1500 },
      taxBehavior: "inclusive",
    },
  }),
] as const;

/** The consumer every test product names. */
export const CONSUMER = "cire";

/** The one origin a test purchase may send a buyer back to. */
export const PURCHASE_ORIGIN = "https://host.cire.example.test";

/** Two one-off products for {@link CONSUMER}, priced in AUD, tax included, sending buyers back to `returnOrigins`. */
export const testProducts = (returnOrigins: readonly string[]) =>
  [
    defineProduct({
      kind: "one_time",
      id: "wedding_gold",
      name: "Gold",
      consumer: CONSUMER,
      lookupKey: "wedding_gold_v1",
      price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
      returnOrigins,
      tax: { automatic: true },
      paymentMethods: ["card"],
    }),
    defineProduct({
      kind: "one_time",
      id: "wedding_crimson",
      name: "Crimson",
      consumer: CONSUMER,
      lookupKey: "crimson_v1",
      price: { currency: "AUD", amount: 14_900, taxBehavior: "inclusive" },
      returnOrigins,
      tax: { automatic: true },
      paymentMethods: ["card"],
    }),
  ] as const;

export type TestProducts = ReturnType<typeof testProducts>;

/** The test plans, with {@link testProducts} for sale to {@link CONSUMER}. */
export const SELLING_CATALOGUE: BillingCatalogue<typeof TEST_PLANS, TestProducts> = {
  ...TEST_CATALOGUE,
  purchases: { consumer: CONSUMER, products: testProducts },
};

/** A one-off product, priced in USD, for the consumer `studio`. */
export const usdProduct = (returnOrigins: readonly string[]) =>
  defineProduct({
    kind: "one_time",
    id: "studio_print",
    name: "Studio print",
    consumer: "studio",
    lookupKey: "studio_print_v1",
    price: { currency: "USD", amount: 2500, taxBehavior: "inclusive" },
    returnOrigins,
    tax: { automatic: false },
    paymentMethods: ["card"],
  });

/**
 * A catalogue unlike Cire's in every input but products: its own service name
 * and plan, USD alone, and Stripe Tax off with a tax id required.
 */
export const USD_CATALOGUE: BillingCatalogue<typeof USD_PLANS> = {
  serviceName: "billing-worker-usd",
  plans: USD_PLANS,
  currencies: ["USD"],
  tax: { automatic: false, collectTaxIds: true, requireTaxId: true },
};
