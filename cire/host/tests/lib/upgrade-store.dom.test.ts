import { createRoot } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import type { PaidTier, Tier } from "../../src/lib/tiers";
import type { Catalogue } from "../../src/lib/upgrade-api";
import {
  __resetUpgradeStore,
  catalogueAccessor,
  hasCachedCatalogue,
  invalidateCatalogue,
  setCatalogue,
} from "../../src/lib/upgrade-store";

const offer = (tier: PaidTier, from: Tier = "ivory"): Catalogue => ({
  tier: from,
  upgrades: [{ tier, fromTier: from, title: tier, blurb: "…", amountMinor: 2900, currency: "AUD" }],
});

afterEach(() => __resetUpgradeStore());

describe("catalogueAccessor", () => {
  it("starts null and returns what was set", () => {
    const acc = catalogueAccessor("wed_1");
    expect(acc()).toBeNull();
    setCatalogue("wed_1", offer("gold"));
    expect(acc()).toEqual(offer("gold"));
  });

  it("keeps weddings apart", () => {
    setCatalogue("wed_1", offer("gold"));
    expect(catalogueAccessor("wed_2")()).toBeNull();
  });

  it("notifies a tracked read that began on a cold cache", () => {
    let runs = 0;
    let seen: Catalogue | null = null;
    const dispose = createRoot((d) => {
      const acc = catalogueAccessor("wed_cold");
      const track = () => {
        runs += 1;
        seen = acc();
      };
      track();
      return d;
    });
    setCatalogue("wed_cold", offer("crimson", "gold"));
    expect(catalogueAccessor("wed_cold")()).toEqual(offer("crimson", "gold"));
    expect(runs).toBe(1);
    expect(seen).toBeNull();
    dispose();
  });
});

describe("hasCachedCatalogue", () => {
  it("is false before anything is cached and true after", () => {
    expect(hasCachedCatalogue("wed_1")).toBe(false);
    setCatalogue("wed_1", offer("gold"));
    expect(hasCachedCatalogue("wed_1")).toBe(true);
  });

  it("does not mint an entry, unlike the accessor", () => {
    expect(hasCachedCatalogue("wed_absent")).toBe(false);
    expect(hasCachedCatalogue("wed_absent")).toBe(false);
    invalidateCatalogue("wed_absent");
    expect(hasCachedCatalogue("wed_absent")).toBe(false);
  });
});

describe("invalidateCatalogue", () => {
  it("drops prices so a settled purchase cannot keep being offered", () => {
    setCatalogue("wed_1", offer("gold"));
    invalidateCatalogue("wed_1");
    expect(catalogueAccessor("wed_1")()).toBeNull();
    expect(hasCachedCatalogue("wed_1")).toBe(false);
  });

  it("is a no-op for a wedding that was never cached", () => {
    expect(() => invalidateCatalogue("wed_never")).not.toThrow();
  });

  it("leaves other weddings alone", () => {
    setCatalogue("wed_1", offer("gold"));
    setCatalogue("wed_2", offer("crimson", "gold"));
    invalidateCatalogue("wed_1");
    expect(catalogueAccessor("wed_2")()).toEqual(offer("crimson", "gold"));
  });
});
