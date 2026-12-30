import { afterEach, describe, expect, it } from "bun:test";

import { decimalsOf, roundedMinor } from "../src/amount";
import { CURRENCY_CODES } from "../src/index";
import { ISO_4217_NOT_ON_TWO } from "./iso-4217-minor-units";

const Real = Intl.NumberFormat;
afterEach(() => {
  Intl.NumberFormat = Real;
});

describe("a currency's decimals", () => {
  it("are ISO 4217's for every currency, whatever the browser says", () => {
    Intl.NumberFormat = class extends Real {
      constructor(locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super(locale, { ...options, minimumFractionDigits: 0, maximumFractionDigits: 0 });
      }
    } as typeof Intl.NumberFormat;
    const wrong = CURRENCY_CODES.filter(
      (code) => decimalsOf(code) !== (ISO_4217_NOT_ON_TWO[code] ?? 2),
    );
    expect(CURRENCY_CODES.length).toBeGreaterThan(150);
    expect(wrong).toEqual([]);
  });

  it("are the same for a code in lower case", () => {
    expect(["jpy", "kwd", "aud"].map(decimalsOf)).toEqual([0, 3, 2]);
  });

  it("are two for a code on no list", () => {
    expect(["BGN", "ZZZ", "", "constructor"].map(decimalsOf)).toEqual([2, 2, 2, 2]);
  });
});

describe("rounding a typed amount to minor units", () => {
  it.each([
    ["1.005", 2, 101],
    ["4.35", 2, 435],
    ["1.15", 2, 115],
    ["1.004", 2, 100],
    ["2.675", 2, 268],
    ["1.0049999999999999999999", 2, 100],
  ])("reads the digits, not the nearest float: %s at %i decimals", (text, decimals, minor) => {
    expect(roundedMinor(text, decimals)).toBe(minor);
  });

  it.each([
    ["0.995", 2, 100],
    ["99.995", 2, 10_000],
    ["9.5", 0, 10],
    ["0.9995", 3, 1000],
  ])("carries past the point: %s at %i decimals", (text, decimals, minor) => {
    expect(roundedMinor(text, decimals)).toBe(minor);
  });

  it.each([
    ["5000", 2, 500_000],
    ["5000", 0, 5000],
    ["5.", 2, 500],
    [".5", 2, 50],
    ["007.1", 3, 7100],
  ])("fills in the decimals left out: %s at %i decimals", (text, decimals, minor) => {
    expect(roundedMinor(text, decimals)).toBe(minor);
  });
});
