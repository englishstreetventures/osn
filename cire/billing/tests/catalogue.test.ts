import { describe, expect, it } from "vitest";

import { CIRE_BILLING } from "../src/catalogue";
import { CURRENCIES, plans } from "../src/plans";

describe("Cire's billing catalogue", () => {
  it("sells the vendor plans in the currencies they are priced in", () => {
    expect(CIRE_BILLING.plans).toBe(plans);
    expect(CIRE_BILLING.currencies).toEqual([...CURRENCIES]);
  });

  it("has Stripe Tax add tax at checkout and offer a tax-id field without requiring one", () => {
    expect(CIRE_BILLING.tax).toEqual({ automatic: true, collectTaxIds: true, requireTaxId: false });
  });

  it("names its logs, spans and metrics billing-api-cire", () => {
    expect(CIRE_BILLING.serviceName).toBe("billing-api-cire");
  });
});
