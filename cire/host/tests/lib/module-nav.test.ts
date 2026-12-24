import { describe, expect, it } from "vitest";

import { MODULES, type Module } from "../../src/lib/dashboard-route";
import {
  isModuleLocked,
  MODULE_NAV,
  MODULE_SECTIONS,
  moduleDef,
  VENDOR_LIST_LOCK,
  vendorListOpen,
  vendorsOpensOn,
} from "../../src/lib/module-nav";
import { TIERS } from "../../src/lib/tiers";

const PAID_TIERS = TIERS.filter((tier) => tier !== "ivory");

describe("MODULE_NAV", () => {
  it("has an entry for every module in the route grammar", () => {
    expect(MODULE_NAV.map((mod) => mod.id)).toEqual([...MODULES]);
  });

  it("runs in section order, every section holding one to four modules", () => {
    const at = MODULE_NAV.map((mod) => MODULE_SECTIONS.findIndex((s) => s.id === mod.section));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual([...at].toSorted((a, b) => a - b));
    for (const section of MODULE_SECTIONS) {
      const held = MODULE_NAV.filter((mod) => mod.section === section.id).length;
      expect(held, `${section.id} rows`).toBeGreaterThanOrEqual(1);
      expect(held, `${section.id} rows`).toBeLessThanOrEqual(4);
    }
  });

  it("gives every module its own icon", () => {
    const icons = MODULE_NAV.map((mod) => mod.icon);
    expect(icons.every((icon) => typeof icon === "function")).toBe(true);
    expect(new Set(icons).size).toBe(MODULE_NAV.length);
  });

  it("gates the Gold modules, and nothing else", () => {
    const gated = Object.fromEntries(
      MODULE_NAV.filter((mod) => mod.lock !== undefined).map((mod) => [mod.id, mod.lock!.tier]),
    );
    expect(gated).toEqual({
      checklist: "gold",
      "run-sheet": "gold",
      budget: "gold",
      registry: "gold",
      seating: "gold",
    });
  });

  it("never ends the nav on a locked module", () => {
    expect(MODULE_NAV.at(-1)?.lock).toBeUndefined();
  });

  it("names a paid tier on every lock, with copy to show", () => {
    for (const mod of MODULE_NAV) {
      if (!mod.lock) continue;
      expect(PAID_TIERS, `${mod.id} lock tier`).toContain(mod.lock.tier);
      expect(mod.lock.title.length, `${mod.id} lock title`).toBeGreaterThan(0);
      expect(mod.lock.blurb.length, `${mod.id} lock blurb`).toBeGreaterThan(0);
    }
  });
});

describe("isModuleLocked", () => {
  it("locks every gated module on Ivory", () => {
    for (const id of ["checklist", "run-sheet", "budget", "registry", "seating"] as const) {
      expect(isModuleLocked(id, "ivory"), `${id} on Ivory`).toBe(true);
    }
  });

  it("opens every module on Gold", () => {
    for (const mod of MODULE_NAV) {
      expect(isModuleLocked(mod.id, "gold"), `${mod.id} on Gold`).toBe(false);
    }
  });

  it.each(TIERS)("opens Vendors on %s: the list inside it is what a plan opens", (tier) => {
    expect(isModuleLocked("vendors", tier)).toBe(false);
  });

  it("opens everything on Crimson, because a higher tier includes the lower", () => {
    for (const mod of MODULE_NAV) {
      expect(isModuleLocked(mod.id, "crimson"), `${mod.id} on Crimson`).toBe(false);
    }
  });

  it("never locks an ungated module, whatever the tier", () => {
    for (const mod of MODULE_NAV) {
      if (mod.lock) continue;
      for (const tier of TIERS) {
        expect(isModuleLocked(mod.id, tier), `${mod.id} on ${tier}`).toBe(false);
      }
    }
  });

  it("treats an unknown module as unlocked, because `moduleDef` falls back to Overview", () => {
    const unknown = "gifts-received" as Module;
    expect(moduleDef(unknown)).toBe(MODULE_NAV[0]);
    expect(isModuleLocked(unknown, "ivory")).toBe(false);
  });
});

describe("the vendor list", () => {
  it("opens on Crimson alone", () => {
    expect(TIERS.filter((tier) => vendorListOpen(tier))).toEqual(["crimson"]);
    expect(VENDOR_LIST_LOCK.tier).toBe("crimson");
  });

  it("says what the plan adds, in the words of the locked card", () => {
    expect(VENDOR_LIST_LOCK.title).toBe("My vendors");
    expect(VENDOR_LIST_LOCK.blurb).toBe(
      "Keep the vendors you're considering in one list, with their quotes, and link them to your budget.",
    );
  });

  it("opens the module on Browse until the plan includes the list", () => {
    expect(TIERS.map((tier) => vendorsOpensOn(tier))).toEqual(["browse", "browse", "index"]);
  });

  it("names both things the module does", () => {
    expect(moduleDef("vendors").hint).toBe("Find vendors and talk to them");
  });
});
