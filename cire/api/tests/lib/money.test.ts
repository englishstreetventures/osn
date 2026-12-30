import { afterEach, describe, it, expect, beforeEach } from "bun:test";

import { formatMinor, minorToDecimal, resetMoneyCache } from "../../src/lib/money";

const intl = (major: number, currency: string): string =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(major);

beforeEach(() => {
  resetMoneyCache();
});

describe("minorToDecimal", () => {
  it("renders a two-exponent currency with its cents", () => {
    expect(minorToDecimal(12_500, "AUD")).toBe("125.00");
    expect(minorToDecimal(0, "USD")).toBe("0.00");
  });

  it("renders a zero-exponent currency as a whole number", () => {
    expect(minorToDecimal(20_000, "JPY")).toBe("20000");
  });

  it("renders a three-exponent currency with its thousandths", () => {
    expect(minorToDecimal(1250, "KWD")).toBe("1.250");
  });

  it("falls back to two decimals for a currency Intl rejects", () => {
    expect(minorToDecimal(12_500, "XX")).toBe("125.00");
  });

  it("returns the same answer on the memoised second call", () => {
    expect(minorToDecimal(20_000, "JPY")).toBe("20000");
    expect(minorToDecimal(1500, "JPY")).toBe("1500");
  });

  it("answers the same after formatMinor has cached the currency", () => {
    formatMinor(1250, "KWD");
    expect(minorToDecimal(1250, "KWD")).toBe("1.250");
    formatMinor(12_500, "XX");
    expect(minorToDecimal(12_500, "XX")).toBe("125.00");
  });
});

describe("formatMinor", () => {
  it("formats a two-exponent currency from its cents", () => {
    expect(formatMinor(45_000, "AUD")).toBe(intl(450, "AUD"));
    expect(formatMinor(1999, "EUR")).toBe(intl(19.99, "EUR"));
  });

  it("formats a zero-exponent currency without dividing it", () => {
    expect(formatMinor(1000, "JPY")).toBe(intl(1000, "JPY"));
    expect(formatMinor(1000, "JPY")).not.toBe(intl(10, "JPY"));
  });

  it("formats a three-exponent currency to the thousandth", () => {
    expect(formatMinor(1500, "KWD")).toBe(intl(1.5, "KWD"));
    expect(formatMinor(1500, "KWD")).toContain("1.500");
  });

  it("prints the amount and the code for a currency Intl rejects", () => {
    expect(formatMinor(12_500, "XX")).toBe("125.00 XX");
  });

  it("returns the same answer on the memoised second call", () => {
    const first = formatMinor(1000, "JPY");
    expect(first).toBe(intl(1000, "JPY"));
    expect(formatMinor(1000, "JPY")).toBe(first);
    formatMinor(12_500, "XX");
    expect(formatMinor(12_500, "XX")).toBe("125.00 XX");
  });
});

describe("with an Intl that gives every currency no decimals", () => {
  const Real = Intl.NumberFormat;
  beforeEach(() => {
    Intl.NumberFormat = class extends Real {
      constructor(_locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 0, ...options });
      }
    } as typeof Intl.NumberFormat;
  });
  afterEach(() => {
    Intl.NumberFormat = Real;
    resetMoneyCache();
  });

  it.each([
    ["HUF", 500_000, "5000.00", "HUF 5,000.00"],
    ["IDR", 1_250_050, "12500.50", "IDR 12,500.50"],
    ["COP", 5_000_000, "50000.00", "COP 50,000.00"],
    ["KWD", 1250, "1.250", "KWD 1.250"],
    ["JPY", 5000, "5000", "JPY 5,000"],
  ])("%s keeps its own", (currency, minor, decimal, printed) => {
    expect(minorToDecimal(minor, currency)).toBe(decimal);
    expect(formatMinor(minor, currency).replaceAll("\u00a0", " ")).toBe(printed);
  });
});
