import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { belowSmallestUnitError, formatMinor, formatPrice, parseMinor } from "../../src/lib/money";

describe("parseMinor", () => {
  it("uses each currency's own minor unit", () => {
    expect(parseMinor("50000", "JPY")).toBe(50_000);
    expect(parseMinor("1.5", "KWD")).toBe(1500);
    expect(parseMinor(" 12.50 ", "AUD")).toBe(1250);
  });

  it("rounds half-way amounts up by decimal rules, not by the binary product", () => {
    expect(parseMinor("1.005", "AUD")).toBe(101);
    expect(parseMinor("1.0049", "AUD")).toBe(100);
    expect(parseMinor("1.5", "JPY")).toBe(2);
    expect(parseMinor("1.2345", "KWD")).toBe(1235);
  });

  it("refuses empty, non-numeric and negative text, and keeps a typed zero", () => {
    expect(["", "   ", "free", "-5"].map((text) => parseMinor(text, "AUD"))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(parseMinor("0", "AUD")).toBe(0);
  });

  it("refuses a positive amount that rounds to nothing", () => {
    expect(parseMinor("0.4", "JPY")).toBeNull();
    expect(parseMinor("0.0004", "KWD")).toBeNull();
    expect(parseMinor("0.5", "JPY")).toBe(1);
  });

  it("reads an amount written with an exponent", () => {
    expect(parseMinor("1e21", "JPY")).toBe(1e21);
    expect(parseMinor("1e21", "AUD")).toBe(1e23);
    expect(parseMinor("1e-9", "AUD")).toBeNull();
  });
});

describe("belowSmallestUnitError", () => {
  it("names the smallest unit for an amount that rounds to nothing", () => {
    expect(belowSmallestUnitError("0.4", "JPY")).toMatch(
      /^Amounts between 0 and (¥|JPY\s)1 are not allowed\.$/,
    );
    expect(belowSmallestUnitError("0.0004", "KWD")).toMatch(/KWD\s0\.001/);
  });

  it("is silent about text that is fine or refused for another reason", () => {
    expect(["", "0", "-1", "free", "1"].map((text) => belowSmallestUnitError(text, "JPY"))).toEqual(
      [null, null, null, null, null],
    );
  });
});

describe("formatMinor", () => {
  it("prints each currency with its own decimals", () => {
    expect(formatMinor(50_000, "JPY")).toMatch(/^(¥|JPY\s)50,000$/);
    expect(formatMinor(1500, "KWD")).toMatch(/^KWD\s1\.500$/);
    expect(formatMinor(1250, "AUD")).toMatch(/^A?\$12\.50$/);
  });
});

describe("formatPrice", () => {
  it("drops the decimals of a whole price and keeps them on a part one", () => {
    expect(formatPrice(4900, "AUD")).toBe("A$49");
    expect(formatPrice(4950, "AUD")).toBe("A$49.50");
    expect(formatPrice(5000, "JPY")).toBe("¥5,000");
    expect(formatPrice(1500, "KWD")).toMatch(/^KWD\s1\.500$/);
  });
});

describe("in a browser that gives every currency no decimals", () => {
  const Real = Intl.NumberFormat;
  beforeEach(() => {
    vi.resetModules();
    Intl.NumberFormat = class extends Real {
      constructor(_locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 0, ...options });
      }
    } as typeof Intl.NumberFormat;
  });
  afterEach(() => {
    Intl.NumberFormat = Real;
    vi.resetModules();
  });

  it.each([
    ["HUF", "5000", 500_000, "HUF 5,000.00", "HUF 0.01"],
    ["IDR", "12500.5", 1_250_050, "IDR 12,500.50", "IDR 0.01"],
    ["COP", "50000", 5_000_000, "COP 50,000.00", "COP 0.01"],
    ["KWD", "1.25", 1250, "KWD 1.250", "KWD 0.001"],
    ["JPY", "5000", 5000, "JPY 5,000", "JPY 1"],
  ])("%s keeps its own", async (currency, typed, minor, printed, smallest) => {
    const fresh = await import("../../src/lib/money");
    const plain = (text: string | null) => text?.replaceAll("\u00a0", " ");
    expect(fresh.parseMinor(typed, currency)).toBe(minor);
    expect(plain(fresh.formatMinor(minor, currency))).toBe(printed);
    expect(plain(fresh.belowSmallestUnitError("0.0001", currency))).toBe(
      `Amounts between 0 and ${smallest} are not allowed.`,
    );
    expect(plain(fresh.formatPrice(minor + 10, currency))).toBe(
      plain(fresh.formatMinor(minor + 10, currency)),
    );
  });
});
