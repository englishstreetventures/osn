import { describe, expect, it } from "vitest";

import { defineProduct } from "../src/products";

const product = (over: Record<string, unknown> = {}) =>
  defineProduct({
    kind: "one_time",
    id: "wedding_gold",
    name: "Gold",
    consumer: "cire",
    lookupKey: "wedding_gold_v1",
    price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
    returnOrigins: ["https://host.example.test"],
    tax: { automatic: true },
    paymentMethods: ["card"],
    ...over,
  } as Parameters<typeof defineProduct>[0]);

describe("defineProduct", () => {
  it("returns a frozen product for a valid declaration", () => {
    const gold = product();
    expect([gold.id, gold.consumer, Object.isFrozen(gold)]).toEqual(["wedding_gold", "cire", true]);
  });

  it("refuses a bad id", () => {
    expect(() => product({ id: "Wedding-Gold" })).toThrow(/product id/);
  });

  it("refuses a bad consumer", () => {
    expect(() => product({ consumer: "Cire App" })).toThrow(/consumer/);
  });

  it("refuses a currency that is not upper-case ISO 4217", () => {
    expect(() =>
      product({ price: { currency: "aud", amount: 7900, taxBehavior: "inclusive" } }),
    ).toThrow(/currency/);
  });

  it.each([0, -100, 79.5])("refuses the amount %s", (amount) => {
    expect(() => product({ price: { currency: "AUD", amount, taxBehavior: "inclusive" } })).toThrow(
      /amount/,
    );
  });

  it("refuses an empty lookup key", () => {
    expect(() => product({ lookupKey: "  " })).toThrow(/lookup key/);
  });

  it("refuses an empty returnOrigins", () => {
    expect(() => product({ returnOrigins: [] })).toThrow(/returnOrigins/);
  });

  it("refuses a return origin with a path", () => {
    expect(() => product({ returnOrigins: ["https://host.example.test/upgrades"] })).toThrow(
      /returnOrigins/,
    );
  });

  it.each([
    "http://host.example.test",
    "blob:https://host.example.test",
    "ftp://host.example.test",
  ])("refuses the return origin %s, whose scheme is not https", (origin) => {
    expect(() => product({ returnOrigins: [origin] })).toThrow(/returnOrigins/);
  });

  it("accepts plain http on localhost and 127.0.0.1 only", () => {
    const local = product({ returnOrigins: ["http://localhost:4321", "http://127.0.0.1:4321"] });
    expect(local.returnOrigins).toHaveLength(2);
  });

  it("refuses payment methods other than card alone", () => {
    expect(() => product({ paymentMethods: ["card", "link"] })).toThrow(/paymentMethods/);
  });
});
