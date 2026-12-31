import { describe, expect, it } from "vitest";

import { isPaidTier, isTier, TIERS, tierAtLeast, tierOf } from "../../src/lib/tiers";

describe("tierAtLeast", () => {
  it("holds for the same tier and every tier below it", () => {
    expect(tierAtLeast("ivory", "ivory")).toBe(true);
    expect(tierAtLeast("gold", "ivory")).toBe(true);
    expect(tierAtLeast("gold", "gold")).toBe(true);
    expect(tierAtLeast("crimson", "gold")).toBe(true);
    expect(tierAtLeast("crimson", "crimson")).toBe(true);
  });

  it("fails for every tier above", () => {
    expect(tierAtLeast("ivory", "gold")).toBe(false);
    expect(tierAtLeast("ivory", "crimson")).toBe(false);
    expect(tierAtLeast("gold", "crimson")).toBe(false);
  });
});

describe("isTier / isPaidTier", () => {
  it("accepts only the three tier names", () => {
    for (const tier of TIERS) expect(isTier(tier)).toBe(true);
    for (const value of ["", "Gold", "platinum", "constructor", null, undefined, 1]) {
      expect(isTier(value), `${String(value)}`).toBe(false);
    }
  });

  it("calls Gold and Crimson paid, and Ivory not", () => {
    expect(isPaidTier("gold")).toBe(true);
    expect(isPaidTier("crimson")).toBe(true);
    expect(isPaidTier("ivory")).toBe(false);
    expect(isPaidTier("platinum")).toBe(false);
  });
});

describe("tierOf", () => {
  it("reads the list's tier", () => {
    for (const tier of TIERS) expect(tierOf({ tier })).toBe(tier);
  });

  it("reads a missing or unknown tier as Ivory, whatever keys come with it", () => {
    const keys = ["vendors", "registry", "capacity_500", "capacity_1000", "premium_templates"];
    const weddings = [
      {},
      { entitlements: keys },
      { tier: "platinum", entitlements: keys },
      { tier: null, entitlements: keys },
    ];
    expect(weddings.map((wedding) => tierOf(wedding))).toEqual(weddings.map(() => "ivory"));
  });
});
