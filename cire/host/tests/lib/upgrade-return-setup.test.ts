import { afterEach, describe, expect, it, vi } from "vitest";

import { startUpgrade } from "../../src/lib/upgrade-api";
import {
  forgetSetupCheckout,
  readUpgradeReturn,
  rememberSaid,
  rememberSetupCheckout,
  setupCheckout,
  wasSaid,
} from "../../src/lib/upgrade-return";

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

describe("readUpgradeReturn, for a checkout setup took up again", () => {
  it("is setup's when the wedding is the one that last left from setup", () => {
    expect(readUpgradeReturn("?w=wed_1&m=registry&upgrade=upg_1", "wed_1")).toEqual({
      weddingId: "wed_1",
      purchaseId: "upg_1",
      module: "setup",
    });
    expect(readUpgradeReturn("?w=wed_1&m=registry", "wed_1")).toEqual({
      weddingId: "wed_1",
      purchaseId: null,
      module: "setup",
    });
  });

  it("is not, for another wedding", () => {
    expect(readUpgradeReturn("?w=wed_2&m=registry&upgrade=upg_1", "wed_1")).toMatchObject({
      module: "registry",
    });
    expect(readUpgradeReturn("?w=wed_2&m=registry", "wed_1")).toBeNull();
    expect(readUpgradeReturn("", "wed_1")).toBeNull();
  });
});

describe("an outcome already said in this tab", () => {
  const paid = { weddingId: "wed_1", purchaseId: "upg_1", module: "setup" } as const;
  const cancelled = { ...paid, purchaseId: null };

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("is known by its wedding and its purchase", () => {
    rememberSaid(paid);
    rememberSaid({ ...paid, purchaseId: "upg_2" });
    expect(wasSaid(paid)).toBe(true);
    expect(wasSaid({ ...paid, purchaseId: "upg_2" })).toBe(true);
    expect(wasSaid({ ...paid, purchaseId: "upg_3" })).toBe(false);
    expect(wasSaid({ ...paid, weddingId: "wed_2" })).toBe(false);
  });

  it("is never a cancel, since the next one names no purchase either", () => {
    rememberSaid(cancelled);
    expect(wasSaid(cancelled)).toBe(false);
  });

  it("reads as none where storage holds something else, or throws", () => {
    for (const held of ["{", "3", '{"a":1}']) {
      vi.stubGlobal("sessionStorage", { getItem: () => held, setItem: () => {} });
      expect(wasSaid(paid)).toBe(false);
      expect(() => rememberSaid(paid)).not.toThrow();
    }
    const denied = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("sessionStorage", { getItem: denied, setItem: denied });
    expect(() => rememberSaid(paid)).not.toThrow();
    expect(wasSaid(paid)).toBe(false);
  });
});

describe("the checkout setup began", () => {
  const paid = async () =>
    new Response(JSON.stringify({ purchaseId: "upg_1", url: "https://pay.test/x", reused: false }));

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("is remembered as setup sends them to Stripe, until it is forgotten", async () => {
    await startUpgrade(paid, "wed_1", "gold", "setup");
    expect(setupCheckout()).toBe("wed_1");
    forgetSetupCheckout();
    expect(setupCheckout()).toBeNull();
  });

  it("is forgotten when the next one begins on the dashboard", async () => {
    await startUpgrade(paid, "wed_1", "gold", "setup");
    await startUpgrade(paid, "wed_1", "gold", "registry");
    expect(setupCheckout()).toBeNull();
  });

  it("is not remembered when Stripe's page was refused", async () => {
    const refuse = async () =>
      new Response(JSON.stringify({ error: "processing" }), { status: 409 });
    await expect(startUpgrade(refuse, "wed_1", "gold", "setup")).rejects.toThrow("processing");
    expect(setupCheckout()).toBeNull();
  });

  it("reads as none where only its use throws", () => {
    const denied = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("sessionStorage", { getItem: denied, setItem: denied, removeItem: denied });
    try {
      expect(() => rememberSetupCheckout("wed_1")).not.toThrow();
      expect(() => forgetSetupCheckout()).not.toThrow();
      expect(setupCheckout()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads as none where storage throws, and stops nothing", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect((await startUpgrade(paid, "wed_1", "gold", "setup")).purchaseId).toBe("upg_1");
    expect(() => rememberSetupCheckout("wed_1")).not.toThrow();
    expect(() => forgetSetupCheckout()).not.toThrow();
    expect(setupCheckout()).toBeNull();
  });
});
