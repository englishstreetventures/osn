import { afterEach, describe, expect, it } from "vitest";

import {
  addressToResume,
  dropReturn,
  heldReturn,
  holdReturn,
  stateFor,
} from "../../src/lib/entry-state";
import { readUpgradeReturn, type UpgradeReturn } from "../../src/lib/upgrade-return";

const PAID: UpgradeReturn = { weddingId: "wed_1", purchaseId: "upg_1", module: "setup" };

afterEach(() => {
  history.replaceState(null, "", "/");
});

describe("a return held by a history entry", () => {
  it("leaves the address, and is kept when the entry's address is replaced, not pushed", () => {
    history.replaceState(null, "", "/?keep=1&w=wed_1&m=setup&upgrade=upg_1#/weddings");
    holdReturn(PAID);
    expect(window.location.search + window.location.hash).toBe("?keep=1#/weddings");
    expect(heldReturn()).toEqual(PAID);
    history.replaceState(stateFor("replace", 0), "", "#/w/wed_1");
    expect(heldReturn()).toEqual(PAID);
    expect(stateFor("push", 1)).toEqual({ setupDepth: 1 });
    dropReturn();
    expect(heldReturn()).toBeNull();
    expect(history.state).toEqual({ setupDepth: 0 });
  });

  it("reads as none from a state that is not one", () => {
    for (const state of [null, 3, {}, { upgradeReturn: "upg_1" }, { upgradeReturn: {} }]) {
      history.replaceState(state, "");
      expect(heldReturn()).toBeNull();
    }
  });

  it.each([PAID, { ...PAID, purchaseId: null, module: "setup" as const }])(
    "goes through sign-in in the address, since a new entry holds nothing",
    (found) => {
      history.replaceState(null, "", "/?keep=1#/w/wed_1/setup/plan");
      holdReturn(found);
      const url = new URL(addressToResume(), "https://host.test");
      expect(url.hash).toBe("#/w/wed_1/setup/plan");
      expect(url.searchParams.get("keep")).toBe("1");
      expect(readUpgradeReturn(url.search)).toEqual(found);
    },
  );

  it("adds nothing to an address that holds none", () => {
    history.replaceState(null, "", "/?keep=1#/w/wed_1");
    expect(addressToResume()).toBe("/?keep=1#/w/wed_1");
  });
});
