import { afterEach, describe, expect, it } from "bun:test";

import { priceWords } from "../src/index";

const Real = Intl.NumberFormat;

function browserThatGives(decimals: number) {
  Intl.NumberFormat = class extends Real {
    constructor(locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      super(locale ?? "en-AU", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        ...options,
      });
    }
  } as typeof Intl.NumberFormat;
}

afterEach(() => {
  Intl.NumberFormat = Real;
});

const plain = (words: string) => words.replaceAll("\u00a0", " ");

describe("a package's price in words", () => {
  it.each([0, 2, 3])("is the same in a browser that gives every currency %i decimals", (gives) => {
    browserThatGives(gives);
    const words = (amountMinor: number, currency: string) =>
      plain(priceWords({ amountMinor, currency, kind: "fixed" }));
    expect(words(120_000, "HUF")).toBe("HUF 1,200.00");
    expect(words(1_200_500, "IQD")).toBe("IQD 1,200.500");
    expect(words(1200, "JPY")).toMatch(/^(JPY |¥)1,200$/);
    expect(words(120_050, "AUD")).toBe("$1,200.50");
  });

  it("says its kind, and nothing beside a fixed price", () => {
    browserThatGives(2);
    const words = (kind: "from" | "per_person" | "fixed") =>
      plain(priceWords({ amountMinor: 9500, currency: "AUD", kind }));
    expect([words("from"), words("per_person"), words("fixed")]).toEqual([
      "From $95.00",
      "$95.00 per person",
      "$95.00",
    ]);
  });

  it("has two decimals in a currency on no list", () => {
    browserThatGives(0);
    expect(plain(priceWords({ amountMinor: 120_050, currency: "ZZZ", kind: "fixed" }))).toBe(
      "ZZZ 1,200.50",
    );
  });
});
