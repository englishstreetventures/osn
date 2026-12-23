import { describe, expect, it } from "vitest";

import { readUpgradeReturn } from "../../src/lib/upgrade-return";

describe("readUpgradeReturn, for setup", () => {
  it("reads a purchase made on setup's plan page", () => {
    expect(readUpgradeReturn("?w=wed_1&m=setup&upgrade=upg_1")).toEqual({
      weddingId: "wed_1",
      purchaseId: "upg_1",
      module: "setup",
    });
  });

  it("reads setup with no purchase as a cancelled one", () => {
    expect(readUpgradeReturn("?w=wed_1&m=setup")).toEqual({
      weddingId: "wed_1",
      purchaseId: null,
      module: "setup",
    });
  });

  it("reads a link to a module, or to no place it knows, with no purchase as nothing", () => {
    expect(readUpgradeReturn("?w=wed_1&m=budget")).toBeNull();
    expect(readUpgradeReturn("?w=wed_1&m=setup2")).toBeNull();
    expect(readUpgradeReturn("?w=wed_1")).toBeNull();
  });

  it("refuses an id of dots, and never takes a refused purchase for a cancel", () => {
    expect(readUpgradeReturn("?w=..&m=setup")).toBeNull();
    expect(readUpgradeReturn("?w=%2E&m=setup")).toBeNull();
    expect(readUpgradeReturn("?w=wed_1&m=setup&upgrade=..")).toBeNull();
  });

  it("needs the wedding, cancelled or not", () => {
    expect(readUpgradeReturn("?m=setup")).toBeNull();
    expect(readUpgradeReturn("?m=setup&upgrade=upg_1")).toBeNull();
  });
});
