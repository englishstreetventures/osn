import { afterEach, describe, expect, it, vi } from "vitest";

import {
  returningHousehold,
  setReturningHousehold,
} from "../../src/components/returning-household";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("returningHousehold, in the Worker", () => {
  it("ignores a write, so one request's household can never reach another's HTML", () => {
    expect(typeof window).toBe("undefined");
    setReturningHousehold(true);
    expect(returningHousehold()).toBe(false);
  });
});
