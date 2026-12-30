import { describe, expect, it } from "bun:test";

import { decimalsOf } from "../src/amount";
import { fromStripeAmount, giftAmounts, readGift, toStripeAmount } from "../src/gift-amount";
import { CURRENCY_CODES } from "../src/index";
import { AUD_RATES, NO_RATE } from "./aud-rates";
import {
  LEAST_CHARGE,
  MOST_DIGITS,
  NOT_CHARGED,
  SENT_WITH_TWO,
  ZERO_DECIMAL,
} from "./stripe-currencies";

const whole = (minor: number, currency: string) => minor / 10 ** decimalsOf(currency);

describe("the amounts a gift can be", () => {
  it.each([
    ["AUD", [50, 100, 200], 5, 10_000],
    ["USD", [50, 100, 200], 5, 10_000],
    ["EUR", [50, 100, 200], 5, 10_000],
    ["GBP", [50, 100, 200], 5, 10_000],
    ["JPY", [5000, 10_000, 20_000], 500, 1_000_000],
    ["NOK", [500, 1000, 2000], 50, 100_000],
    ["HUF", [5000, 10_000, 20_000], 500, 1_000_000],
    ["ISK", [5000, 10_000, 20_000], 500, 1_000_000],
    ["COP", [50_000, 100_000, 200_000], 5000, 10_000_000],
    ["IDR", [500_000, 1_000_000, 2_000_000], 50_000, 100_000_000],
    ["KWD", [5, 10, 20], 0.5, 1000],
    ["ZZZ", [50, 100, 200], 5, 10_000],
  ])("are near A$50, A$100 and A$200 in %s", (currency, offered, least, most) => {
    const amounts = giftAmounts(currency);
    expect(amounts.offered.map((minor) => whole(minor, currency))).toEqual(offered);
    expect(whole(amounts.least, currency)).toBe(least);
    expect(whole(amounts.most, currency)).toBe(most);
  });

  it("bring the first offer nearest to A$50, in every currency with a rate", () => {
    const rated = CURRENCY_CODES.filter((currency) => !NO_RATE.includes(currency));
    const wrong = rated.filter(
      (currency) =>
        whole(giftAmounts(currency).offered[0], currency) !==
        50 * 10 ** Math.round(Math.log10(AUD_RATES[currency] ?? Number.NaN)),
    );
    expect(rated.length).toBeGreaterThan(150);
    expect(wrong).toEqual([]);
  });

  it("are whole minor units Stripe can charge, in every currency", () => {
    const wrong = CURRENCY_CODES.filter((currency) => {
      const { offered, least, most } = giftAmounts(currency);
      return [...offered, least, most].some(
        (minor) =>
          !Number.isSafeInteger(minor) ||
          fromStripeAmount(toStripeAmount(minor, currency), currency) !== minor,
      );
    });
    expect(CURRENCY_CODES.length).toBeGreaterThan(150);
    expect(wrong).toEqual([]);
  });

  it("start above the least Stripe charges and end within its digits", () => {
    const low = Object.entries(LEAST_CHARGE).filter(
      ([currency, least]) => whole(giftAmounts(currency).least, currency) < least,
    );
    const long = CURRENCY_CODES.filter(
      (currency) =>
        !NOT_CHARGED.includes(currency) &&
        String(toStripeAmount(giftAmounts(currency).most, currency)).length > MOST_DIGITS,
    );
    expect(low).toEqual([]);
    expect(long).toEqual([]);
  });
});

describe("Stripe's figure for an amount", () => {
  it("has the decimals Stripe's page gives every currency", () => {
    const stripeDecimals = (currency: string) => {
      if (SENT_WITH_TWO.includes(currency)) return 2;
      return ZERO_DECIMAL.includes(currency) ? 0 : decimalsOf(currency);
    };
    const wrong = CURRENCY_CODES.filter(
      (currency) =>
        toStripeAmount(7 * 10 ** decimalsOf(currency), currency) !==
        7 * 10 ** stripeDecimals(currency),
    );
    expect(wrong).toEqual([]);
  });

  it.each([
    ["ISK", 500_000, 5000],
    ["UGX", 500_000, 5000],
    ["MGA", 5000, 500_000],
    ["isk", 500_000, 5000],
    ["AUD", 5000, 5000],
    ["JPY", 5000, 5000],
    ["KWD", 5000, 5000],
  ])("turns back to the amount: %s", (currency, figure, minor) => {
    expect(fromStripeAmount(figure, currency)).toBe(minor);
  });

  it("is refused where it is no whole number of the currency's unit", () => {
    expect(fromStripeAmount(12_345, "ISK")).toBeNull();
    expect(fromStripeAmount(500_001, "UGX")).toBeNull();
  });
});

describe("reading a gift as typed", () => {
  it.each([
    ["5000", "HUF", 500_000],
    ["5000", "ISK", 5000],
    ["5000", "JPY", 5000],
    ["50", "AUD", 5000],
    [" 50.5 ", "AUD", 5050],
    ["50.", "AUD", 5000],
    ["50.125", "KWD", 50_125],
  ])("takes %s %s as exactly that", (text, currency, minor) => {
    expect(readGift(text, currency)).toEqual({ ok: true, minor });
  });

  it.each([
    ["5.000", "EUR", 500],
    ["12.345", "AUD", 1235],
    ["1200.5", "JPY", 1201],
    ["50000.5", "MGA", 5_000_100],
    ["12000.49", "UGX", 12_000],
  ])("rounds %s %s half up", (text, currency, minor) => {
    const read = readGift(text, currency);
    expect(read.ok ? read.minor : null).toBe(minor);
  });

  it.each([
    ["AUD", "4.99", "4.994", "4.995", "10000", "10000.004", "10000.005"],
    ["HUF", "499.99", "499.994", "500", "1000000", "1000000.004", "1000000.01"],
    ["JPY", "499", "499.4", "499.5", "1000000", "1000000.4", "1000000.5"],
    ["KWD", "0.499", "0.4994", "0.4995", "1000", "1000.0004", "1000.0005"],
  ])("holds %s to its limits, once rounded", (currency, low, lower, least, most, still, high) => {
    const refusal = (text: string) => {
      const read = readGift(text, currency);
      return read.ok ? "taken" : read.refused;
    };
    expect([low, lower, least, most, still, high].map(refusal)).toEqual([
      "too_low",
      "too_low",
      "taken",
      "taken",
      "taken",
      "too_high",
    ]);
  });

  it.each(["", "   ", "\n"])("asks for an amount where there is none: %j", (text) => {
    expect(readGift(text, "AUD")).toEqual({ ok: false, refused: "missing" });
  });

  it.each([
    "1,000",
    "50,00",
    "1e3",
    "0x64",
    "+50",
    "-50",
    "$50",
    "50 AUD",
    "5 0",
    "5.0.0",
    ".",
    "Infinity",
    "NaN",
    "٥٠",
    "５０",
  ])("refuses what is no plain number: %s", (text) => {
    expect(readGift(text, "AUD")).toEqual({ ok: false, refused: "not_plain" });
  });
});
