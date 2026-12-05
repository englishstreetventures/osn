import { describe, expect, it } from "vitest";

import { CURRENCIES, FEATURE_VENDOR_PRO, plans } from "../src/plans";

/**
 * `syncPlans` writes these figures to Stripe, and a price's tax behaviour is
 * fixed there once set, so a wrong value here bills vendors the wrong amount.
 */
describe("the vendor plans", () => {
  it("price monthly and annual in AUD and INR minor units, tax-exclusive", () => {
    expect(
      plans.map((plan) => ({
        id: plan.id,
        interval: plan.price.interval,
        amounts: plan.price.amounts,
        taxBehavior: plan.price.taxBehavior,
      })),
    ).toEqual([
      {
        id: "vendor_pro_monthly",
        interval: "month",
        amounts: { AUD: 4900, INR: 199900 },
        taxBehavior: "exclusive",
      },
      {
        id: "vendor_pro_annual",
        interval: "year",
        amounts: { AUD: 49000, INR: 1999000 },
        taxBehavior: "exclusive",
      },
    ]);
  });

  it("default to AUD", () => {
    expect(plans.map((plan) => plan.price.defaultCurrency)).toEqual(["AUD", "AUD"]);
  });

  it("each grant vendor_pro, in one group, after a 30-day trial", () => {
    expect(FEATURE_VENDOR_PRO.id).toBe("vendor_pro");
    for (const plan of plans) {
      expect({
        id: plan.id,
        group: plan.group,
        trialDays: plan.trialDays,
        features: plan.features.map((feature) => feature.id),
      }).toEqual({ id: plan.id, group: "vendor", trialDays: 30, features: ["vendor_pro"] });
    }
  });

  it("are priced in exactly the currencies checkout accepts", () => {
    expect([...CURRENCIES]).toEqual(["AUD", "INR"]);
    for (const plan of plans) {
      expect(Object.keys(plan.price.amounts).toSorted()).toEqual([...CURRENCIES].toSorted());
    }
  });
});
