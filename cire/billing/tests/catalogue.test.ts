import { describe, expect, it } from "vitest";

import { CIRE_BILLING } from "../src/catalogue";
import { CURRENCIES, plans } from "../src/plans";
import { weddingProducts } from "../src/products";

describe("Cire's billing catalogue", () => {
  it("sells the vendor plans in the currencies they are priced in", () => {
    expect(CIRE_BILLING.plans).toBe(plans);
    expect(CIRE_BILLING.currencies).toEqual([...CURRENCIES]);
  });

  it("sells the wedding products to cire alone", () => {
    expect(CIRE_BILLING.purchases?.consumer).toBe("cire");
    expect(CIRE_BILLING.purchases?.products).toBe(weddingProducts);
  });
});
