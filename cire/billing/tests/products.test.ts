import { describe, expect, it } from "vitest";

import { plans, products } from "../src/plans";
import { PRODUCTION_PURCHASE_ORIGINS, weddingProducts } from "../src/products";

const HOST = "https://host.cire.example.test";

describe("the wedding products", () => {
  it("sell Gold, Crimson and the step from Gold to Crimson, in AUD minor units, tax included", () => {
    expect(
      weddingProducts([HOST]).map((product) => ({
        id: product.id,
        lookupKey: product.lookupKey,
        currency: product.price.currency,
        amount: product.price.amount,
        taxBehavior: product.price.taxBehavior,
      })),
    ).toEqual([
      {
        id: "wedding_gold",
        lookupKey: "gold_v1",
        currency: "AUD",
        amount: 7900,
        taxBehavior: "inclusive",
      },
      {
        id: "wedding_crimson",
        lookupKey: "crimson_v1",
        currency: "AUD",
        amount: 14_900,
        taxBehavior: "inclusive",
      },
      {
        id: "wedding_crimson_from_gold",
        lookupKey: "crimson_from_gold_v1",
        currency: "AUD",
        amount: 7000,
        taxBehavior: "inclusive",
      },
    ]);
  });

  it("are each bought by cire, by card, with Stripe Tax on under the personal-use software tax code", () => {
    for (const product of weddingProducts([HOST])) {
      expect({
        kind: product.kind,
        consumer: product.consumer,
        paymentMethods: product.paymentMethods,
        tax: product.tax,
        taxCode: product.taxCode,
      }).toEqual({
        kind: "one_time",
        consumer: "cire",
        paymentMethods: ["card"],
        tax: { automatic: true },
        taxCode: "txcd_10103000",
      });
    }
  });

  it("send the buyer back to the origins they are built with", () => {
    for (const product of weddingProducts([HOST, "https://host.cire.other.test"])) {
      expect(product.returnOrigins).toEqual([HOST, "https://host.cire.other.test"]);
    }
  });

  it("refuse an origin that is not https", () => {
    expect(() => weddingProducts(["http://host.cire.example.test"])).toThrow(/https origin/);
  });

  it("use lookup keys no vendor plan uses, so sync-plans never moves one onto the other", () => {
    const keys = [
      ...plans.map((plan) => plan.lookupKey),
      ...weddingProducts([HOST]).map((product) => product.lookupKey),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("are exported for sync-plans as production sells them, sending buyers back to Cire's host site", () => {
    expect(PRODUCTION_PURCHASE_ORIGINS).toEqual(["https://host.cireweddings.com"]);
    expect(products).toEqual(weddingProducts(PRODUCTION_PURCHASE_ORIGINS));
  });
});
