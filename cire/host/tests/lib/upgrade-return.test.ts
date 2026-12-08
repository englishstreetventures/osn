import { describe, expect, it } from "vitest";

import {
  clearUpgradeParams,
  POLL_ATTEMPTS,
  pollDelayMs,
  readUpgradeReturn,
} from "../../src/lib/upgrade-return";

describe("readUpgradeReturn", () => {
  it("reads a full receipt", () => {
    expect(readUpgradeReturn("?upgrade=upg_1&w=wed_1&m=registry")).toEqual({
      purchaseId: "upg_1",
      weddingId: "wed_1",
      module: "registry",
    });
  });

  it("refuses a dot-segment wedding or purchase id, which would resolve to another API path", () => {
    expect(readUpgradeReturn("?upgrade=upg_1&w=..")).toBeNull();
    expect(readUpgradeReturn("?upgrade=upg_1&w=%2E%2E")).toBeNull();
    expect(readUpgradeReturn("?upgrade=..&w=wed_1")).toBeNull();
    expect(readUpgradeReturn("?upgrade=.&w=wed_1")).toBeNull();
  });

  it("is absent when there is no receipt", () => {
    expect(readUpgradeReturn("")).toBeNull();
    expect(readUpgradeReturn("?foo=bar")).toBeNull();
    expect(readUpgradeReturn("?w=wed_1&m=registry")).toBeNull();
  });

  it("needs the wedding, since the poll is scoped to it", () => {
    expect(readUpgradeReturn("?upgrade=upg_1")).toBeNull();
  });

  it("refuses a module it does not recognise rather than routing to it", () => {
    expect(readUpgradeReturn("?upgrade=upg_1&w=wed_1&m=../../etc")?.module).toBeNull();
    expect(readUpgradeReturn("?upgrade=upg_1&w=wed_1&m=constructor")?.module).toBeNull();
    expect(readUpgradeReturn("?upgrade=upg_1&w=wed_1")?.module).toBeNull();
  });
});

describe("clearUpgradeParams", () => {
  it("removes the receipt and keeps everything else", () => {
    const url = new URL("https://host.test/?upgrade=upg_1&w=wed_1&m=registry&keep=1#/w/wed_1");
    expect(clearUpgradeParams(url)).toBe("/?keep=1#/w/wed_1");
  });

  it("leaves a path with no query at all clean", () => {
    const url = new URL("https://host.test/?upgrade=upg_1&w=wed_1&m=registry#/w/wed_1/registry");
    expect(clearUpgradeParams(url)).toBe("/#/w/wed_1/registry");
  });

  it("preserves the hash, which is the route", () => {
    const url = new URL("https://host.test/?upgrade=upg_1&w=wed_1#/w/wed_1/vendors/list");
    expect(clearUpgradeParams(url)).toContain("#/w/wed_1/vendors/list");
  });
});

describe("polling", () => {
  it("backs off and stops climbing", () => {
    expect(pollDelayMs(0)).toBe(500);
    expect(pollDelayMs(1)).toBe(1_000);
    expect(pollDelayMs(2)).toBe(2_000);
    expect(pollDelayMs(10)).toBe(8_000);
  });

  it("is bounded, so a webhook that never lands cannot spin", () => {
    expect(POLL_ATTEMPTS).toBeGreaterThan(0);
    expect(POLL_ATTEMPTS).toBeLessThanOrEqual(12);
    const total = Array.from({ length: POLL_ATTEMPTS }, (_, i) => pollDelayMs(i)).reduce(
      (a, b) => a + b,
      0,
    );
    expect(total).toBeGreaterThan(15_000);
    expect(total).toBeLessThan(90_000);
  });
});
