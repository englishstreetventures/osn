import { describe, expect, it } from "bun:test";

import { localChangeLimiters } from "../../src/lib/local-change-limits";

describe("localChangeLimiters", () => {
  it("leaves the app's own limits in place unless told otherwise", () => {
    expect(localChangeLimiters(false)).toEqual({});
  });

  it("admits every change when told to, past any limit", () => {
    const limiters = Object.entries(localChangeLimiters(true));
    expect(limiters.map(([name]) => name).toSorted()).toEqual([
      "changeApplyLimiter",
      "changePreviewLimiter",
      "changeRevertLimiter",
    ]);
    for (const [, limiter] of limiters) {
      const answers = Array.from({ length: 1_000 }, () => limiter.check("usr_a"));
      expect(new Set(answers)).toEqual(new Set([true]));
    }
  });
});
