import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { takeRemovalCode } from "../../src/lib/removal-code";
import { forgetRemoval, keepCode, keptCode } from "../../src/lib/removal-storage";

beforeEach(() => forgetRemoval());

afterEach(() => {
  forgetRemoval();
  history.replaceState(null, "", "/");
});

describe("takeRemovalCode", () => {
  it("keeps the code it already holds when the address carries none", () => {
    keepCode("Zx9_kept_code");
    history.replaceState(null, "", "/#/remove-data");

    expect(takeRemovalCode()).toBeUndefined();
    expect(keptCode()).toBe("Zx9_kept_code");
    expect(window.location.hash).toBe("#/remove-data");
  });

  it("leaves another view's address as it is", () => {
    history.replaceState(null, "", "/#/w/wed_1/settings/export?from=menu");

    expect(takeRemovalCode()).toBeUndefined();
    expect(window.location.hash).toBe("#/w/wed_1/settings/export?from=menu");
    expect(keptCode()).toBeNull();
  });
});
