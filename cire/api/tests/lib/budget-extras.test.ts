import { describe, expect, it } from "bun:test";

import { BUDGET_EXTRAS } from "../../src/lib/budget-extras";
import { isServiceCategory } from "../../src/lib/service-categories";

describe("the list of often-missed costs", () => {
  it("gives every extra a key of its own, so none is skipped as already added", () => {
    const keys = BUDGET_EXTRAS.map((extra) => extra.key);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  });

  it("files every extra under a service the budget has, with a name and a question", () => {
    for (const extra of BUDGET_EXTRAS) {
      expect(isServiceCategory(extra.category), extra.key).toBe(true);
      expect(extra.name.trim(), extra.key).not.toBe("");
      expect(extra.ask, extra.key).toMatch(/^\S.*\?$/);
    }
  });
});
