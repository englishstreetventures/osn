import { describe, expect, it } from "bun:test";

import {
  COUNTRY_CODES,
  CURRENCY_CODES,
  currencyOf,
  isCountryCode,
  isCurrencyCode,
} from "../src/index";
import { ISO_4217_BY_COUNTRY, ISO_4217_NOT_SPENT } from "./iso-4217";

const NOBODY_LIVES_THERE = new Set(["AQ", "BV", "GS", "HM", "IO", "TF", "UM"]);
const NOT_IN_THE_STANDARD: Readonly<Record<string, string>> = { PS: "ILS", XK: "EUR" };

describe("the countries", () => {
  it("are every settled one of ISO 3166, and Kosovo", () => {
    const settled = [...ISO_4217_BY_COUNTRY.keys()].filter((code) => !NOBODY_LIVES_THERE.has(code));
    expect([...COUNTRY_CODES].toSorted()).toEqual([...settled, "XK"].toSorted());
  });

  it("each appear once", () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(0);
    expect(COUNTRY_CODES.filter((code, at) => COUNTRY_CODES.indexOf(code) !== at)).toEqual([]);
  });

  it("each use one currency, and it is one ISO 4217 gives that country", () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(0);
    const wrong = COUNTRY_CODES.filter((country) => {
      const allowed = ISO_4217_BY_COUNTRY.get(country) ?? [];
      const codes = allowed.length > 0 ? allowed : [NOT_IN_THE_STANDARD[country]];
      return !codes.includes(currencyOf(country) ?? "none");
    });
    expect(wrong).toEqual([]);
  });

  it.each([
    ["BT", "BTN"],
    ["HT", "HTG"],
    ["LS", "LSL"],
    ["NA", "NAD"],
    ["PA", "PAB"],
    ["SV", "USD"],
    ["VE", "VES"],
  ])("with two currencies in the standard use one: %s uses %s", (country, currency) => {
    expect(currencyOf(country)).toBe(currency);
  });

  it("each use a currency on the currency list", () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(0);
    expect(COUNTRY_CODES.filter((country) => !isCurrencyCode(currencyOf(country) ?? ""))).toEqual(
      [],
    );
  });
});

describe("the currencies", () => {
  it("are every code ISO 4217 gives a country, funds left out, each once", () => {
    const spent = new Set([...ISO_4217_BY_COUNTRY.values()].flat());
    expect([...CURRENCY_CODES].toSorted()).toEqual([...spent].toSorted());
  });

  it.each(Object.entries(ISO_4217_NOT_SPENT))("hold no %s", (_kind, codes) => {
    expect(isCurrencyCode("AUD")).toBe(true);
    expect(codes.filter(isCurrencyCode)).toEqual([]);
  });
});

describe("a code that is on neither list", () => {
  it.each(["", "au", "UK", "AUS", "ZZ", "AQ", "constructor"])("is no country: %j", (code) => {
    expect(isCountryCode("AU")).toBe(true);
    expect(isCountryCode(code)).toBe(false);
    expect(currencyOf(code)).toBeNull();
  });

  it.each(["", "aud", "ZZZ", "HRK", "BGN", "AUDX", "constructor"])("is no currency: %j", (code) => {
    expect(isCurrencyCode("AUD")).toBe(true);
    expect(isCurrencyCode(code)).toBe(false);
  });
});
