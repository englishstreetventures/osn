/**
 * The vendor subscription: two plans, one feature, priced in AUD and INR.
 *
 * `price.amounts` and `price.taxBehavior` are read only by `syncPlans`
 * (`bun run --cwd shared/billing sync-plans -- --plans ../../musubi/billing-api/src/plans.ts`),
 * which writes them to Stripe. At run time Stripe is the source of truth for
 * amounts, and checkout names a price by its lookup key. A changed amount
 * takes a new versioned lookup key. A plan id names the Stripe product
 * `billing_<id>`, so neither id ever changes once synced.
 *
 * No `taxCode`: Stripe Tax uses the account's preset until
 * englishstreetventures/osn#1177 settles the code.
 */

import { defineFeature, definePlan } from "@shared/billing";

/** What a vendor subscription grants, in every product that gates on it. */
export const FEATURE_VENDOR_PRO = defineFeature({ id: "vendor_pro" });

/** The currencies checkout accepts; any other is refused before Stripe is called. */
export const CURRENCIES = ["AUD", "INR"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const isCurrency = (value: string): value is Currency =>
  (CURRENCIES as readonly string[]).includes(value);

export const plans = [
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

export type VendorPlanId = (typeof plans)[number]["id"];
export type VendorFeatureId = typeof FEATURE_VENDOR_PRO.id;
