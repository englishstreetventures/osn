import { describe, expect, it } from "vitest";

import { formatMinor } from "../../src/lib/money";

const digits = (minor: number, currency: string) =>
  formatMinor(minor, currency, { wholeUnits: "exact" }).replace(/[^\d.]/g, "");

describe("whole units only where nothing is lost", () => {
  it.each([
    [120_000, "AUD", "1200"],
    [120_050, "AUD", "1200.50"],
    [-120_050, "AUD", "1200.50"],
    [0, "AUD", "0"],
    [1_200, "JPY", "1200"],
    [1_200_000, "KWD", "1200"],
    [1_200_005, "KWD", "1200.005"],
  ])("%i in %s reads %s", (minor, currency, shown) => {
    expect(digits(minor, currency)).toBe(shown);
  });
});
