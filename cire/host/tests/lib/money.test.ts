import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetMoneyFormatters,
  formatMinor,
  formatMinorPair,
  minorToInput,
  belowSmallestUnitError,
  parseMinor,
} from "../../src/lib/money";

function countConstructions() {
  const real = Intl.NumberFormat;
  return vi
    .spyOn(Intl, "NumberFormat")
    .mockImplementation(
      (...args: ConstructorParameters<typeof Intl.NumberFormat>) => new real(...args),
    );
}

describe("formatMinor", () => {
  afterEach(() => {
    __resetMoneyFormatters();
    vi.restoreAllMocks();
  });

  it("renders minor units as currency", () => {
    const out = formatMinor(123_456, "AUD");
    expect(out).toMatch(/1[,. ]?234[.,]56/);
    expect(out).toMatch(/\$|AUD/);
  });

  it("drops the cents on request", () => {
    const out = formatMinor(500_000, "AUD", { wholeUnits: true });
    expect(out).toMatch(/5[,. ]?000/);
    expect(out).not.toMatch(/[.,]\d\d\b/);
    expect(formatMinor(123_456, "AUD", { wholeUnits: true })).toMatch(/1[,. ]?235/);
  });

  it("builds one formatter per (currency, precision) however many times it is called", () => {
    const ctor = countConstructions();

    for (let i = 0; i < 25; i += 1) formatMinor(i * 100, "AUD");
    expect(ctor).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 25; i += 1) formatMinor(i * 100, "AUD", { wholeUnits: true });
    expect(ctor).toHaveBeenCalledTimes(2);

    formatMinor(100, "EUR");
    expect(ctor).toHaveBeenCalledTimes(3);
  });

  it("falls back to a plain number when the currency code is rejected", () => {
    expect(formatMinor(123_456, "not-a-currency")).toBe("1234.56");
    expect(formatMinor(123_456, "not-a-currency", { wholeUnits: true })).toBe("1235");
  });

  it("remembers a rejected currency instead of throwing once per row", () => {
    const ctor = countConstructions();
    for (let i = 0; i < 25; i += 1) formatMinor(100, "not-a-currency");
    expect(ctor).toHaveBeenCalledTimes(1);
  });

  it("uses each currency's real minor-unit exponent, not a fixed /100", () => {
    const jpy = formatMinor(1000, "JPY");
    expect(jpy).toMatch(/1[,. ]?000/);
    expect(jpy).not.toMatch(/\b10\b/);

    expect(formatMinor(1000, "KWD")).toMatch(/\b1[.,]000\b/);

    expect(formatMinor(1000, "AUD")).toMatch(/\b10[.,]00\b/);
  });
});

describe("parseMinor", () => {
  afterEach(() => {
    __resetMoneyFormatters();
    vi.restoreAllMocks();
  });

  it("round-trips a typed major-unit amount into minor units", () => {
    expect(parseMinor("12.50", "AUD")).toBe(1250);
    expect(parseMinor(" 12 ", "AUD")).toBe(1200);
  });

  it("uses the currency's exponent rather than a hardcoded 100", () => {
    expect(parseMinor("1000", "JPY")).toBe(1000);
    expect(parseMinor("1", "KWD")).toBe(1000);
  });

  it("returns null for empty, non-numeric or negative input", () => {
    expect(parseMinor("", "AUD")).toBeNull();
    expect(parseMinor("   ", "AUD")).toBeNull();
    expect(parseMinor("free", "AUD")).toBeNull();
    expect(parseMinor("-5", "AUD")).toBeNull();
  });

  it("rounds half-way amounts up by decimal rules, not by the binary product", () => {
    expect(parseMinor("1.005", "AUD")).toBe(101);
    expect(parseMinor("1.015", "AUD")).toBe(102);
    expect(parseMinor("12.345", "AUD")).toBe(1235);
    expect(parseMinor("1.5", "JPY")).toBe(2);
    expect(parseMinor("1.2345", "KWD")).toBe(1235);
    expect(parseMinor("1.0049", "AUD")).toBe(100);
  });

  it("refuses a positive amount that rounds to zero minor units", () => {
    expect(parseMinor("0.4", "JPY")).toBeNull();
    expect(parseMinor("0.0004", "KWD")).toBeNull();
    expect(parseMinor("0.004", "AUD")).toBeNull();
    expect(parseMinor("1e-9", "AUD")).toBeNull();
  });

  it("keeps a huge amount in exponent notation whole", () => {
    expect(parseMinor("1e21", "JPY")).toBe(1e21);
  });

  it("keeps a typed zero, and a fraction that rounds up to one minor unit", () => {
    expect(parseMinor("0", "AUD")).toBe(0);
    expect(parseMinor("0.00", "JPY")).toBe(0);
    expect(parseMinor("0.5", "JPY")).toBe(1);
    expect(parseMinor("0.005", "AUD")).toBe(1);
  });
});

describe("belowSmallestUnitError", () => {
  afterEach(() => {
    __resetMoneyFormatters();
    vi.restoreAllMocks();
  });

  it("names the currency's smallest unit for an amount that rounds to zero", () => {
    expect(belowSmallestUnitError("0.4", "JPY")).toMatch(
      /^Amounts between 0 and .*1 are not allowed\.$/,
    );
    expect(belowSmallestUnitError("0.4", "JPY")).toMatch(/¥|JPY/);
    const kwd = belowSmallestUnitError("0.0004", "KWD");
    expect(kwd).toMatch(/0\.001/);
    expect(kwd).toMatch(/KWD/);
  });

  it("is null for anything parseMinor refuses for another reason, or accepts", () => {
    expect(belowSmallestUnitError("", "JPY")).toBeNull();
    expect(belowSmallestUnitError("0", "JPY")).toBeNull();
    expect(belowSmallestUnitError("-0.4", "JPY")).toBeNull();
    expect(belowSmallestUnitError("free", "JPY")).toBeNull();
    expect(belowSmallestUnitError("0.5", "JPY")).toBeNull();
  });
});

describe("in a browser that gives every currency no decimals", () => {
  const Real = Intl.NumberFormat;
  beforeEach(() => {
    __resetMoneyFormatters();
    Intl.NumberFormat = class extends Real {
      constructor(_locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 0, ...options });
      }
    } as typeof Intl.NumberFormat;
  });
  afterEach(() => {
    Intl.NumberFormat = Real;
    __resetMoneyFormatters();
  });

  it.each([
    ["HUF", "5000", 500_000, "HUF 5,000.00", "HUF 0.01"],
    ["IDR", "12500.5", 1_250_050, "IDR 12,500.50", "IDR 0.01"],
    ["COP", "50000", 5_000_000, "COP 50,000.00", "COP 0.01"],
    ["KWD", "1.25", 1250, "KWD 1.250", "KWD 0.001"],
    ["JPY", "5000", 5000, "JPY 5,000", "JPY 1"],
  ])("%s keeps its own", (currency, typed, minor, printed, smallest) => {
    const plain = (text: string | null) => text?.replaceAll("\u00a0", " ");
    expect(parseMinor(typed, currency)).toBe(minor);
    expect(plain(formatMinor(minor, currency))).toBe(printed);
    expect(plain(belowSmallestUnitError("0.0001", currency))).toBe(
      `Amounts between 0 and ${smallest} are not allowed.`,
    );
    expect(parseMinor(minorToInput(minor, currency), currency)).toBe(minor);
  });
});

describe("minorToInput", () => {
  afterEach(() => {
    __resetMoneyFormatters();
    vi.restoreAllMocks();
  });

  it("renders a bare number a number input will accept", () => {
    expect(minorToInput(1_234_56, "AUD")).toBe("1234.56");
    expect(minorToInput(1000, "JPY")).toBe("1000");
  });

  it("round-trips with parseMinor", () => {
    for (const [minor, currency] of [
      [1250, "AUD"],
      [1000, "JPY"],
      [1000, "KWD"],
    ] as const) {
      expect(parseMinor(minorToInput(minor, currency), currency)).toBe(minor);
    }
  });
});

describe("formatMinorPair", () => {
  afterEach(() => {
    __resetMoneyFormatters();
    vi.restoreAllMocks();
  });

  it("returns one line when the gift is already in the primary currency", () => {
    const pair = formatMinorPair({ minor: 10_000, currency: "AUD" }, null);
    expect(pair.given).toMatch(/100/);
    expect(pair.primary).toBeNull();
  });

  it("returns both lines when the gift arrived in another currency", () => {
    const pair = formatMinorPair(
      { minor: 5_000, currency: "GBP" },
      { minor: 9_700, currency: "AUD" },
    );
    expect(pair.given).toMatch(/£|GBP/);
    expect(pair.given).toMatch(/\b50[.,]00\b/);
    expect(pair.primary).toMatch(/\b97[.,]00\b/);
  });

  it("suppresses a redundant second line when the snapshot matches the given currency", () => {
    const pair = formatMinorPair(
      { minor: 5_000, currency: "AUD" },
      { minor: 5_000, currency: "AUD" },
    );
    expect(pair.primary).toBeNull();
  });

  it("never re-derives a rate — it formats exactly the two amounts it is given", () => {
    const pair = formatMinorPair(
      { minor: 100, currency: "GBP" },
      { minor: 999_900, currency: "AUD" },
    );
    expect(pair.given).toMatch(/\b1[.,]00\b/);
    expect(pair.primary).toMatch(/9[,. ]?999/);
  });
});
