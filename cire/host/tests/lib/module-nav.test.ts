import { describe, expect, it } from "vitest";

import { MODULES, type Module } from "../../src/lib/dashboard-route";
import { isModuleLocked, MODULE_NAV, MODULE_SECTIONS, moduleDef } from "../../src/lib/module-nav";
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

  it("gates the Gold modules and the Crimson module, and nothing else", () => {
    const gated = Object.fromEntries(
      MODULE_NAV.filter((mod) => mod.lock !== undefined).map((mod) => [mod.id, mod.lock!.tier]),
    );
    expect(gated).toEqual({
      checklist: "gold",
      "run-sheet": "gold",
      budget: "gold",
      registry: "gold",
      seating: "gold",
      vendors: "crimson",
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
    for (const id of [
      "checklist",
      "run-sheet",
      "budget",
      "registry",
      "seating",
      "vendors",
    ] as const) {
      expect(isModuleLocked(id, "ivory"), `${id} on Ivory`).toBe(true);
    }
  });

  it("opens the Gold modules on Gold and keeps Vendors locked", () => {
    expect(isModuleLocked("checklist", "gold")).toBe(false);
    expect(isModuleLocked("run-sheet", "gold")).toBe(false);
    expect(isModuleLocked("budget", "gold")).toBe(false);
    expect(isModuleLocked("registry", "gold")).toBe(false);
    expect(isModuleLocked("vendors", "gold")).toBe(true);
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
