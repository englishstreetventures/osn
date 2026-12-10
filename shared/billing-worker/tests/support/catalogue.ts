import { defineFeature, definePlan } from "@shared/billing";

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
