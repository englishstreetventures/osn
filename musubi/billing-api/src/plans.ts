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
