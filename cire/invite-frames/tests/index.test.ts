import { describe, expect, it } from "vitest";

import { FRAMES, isFrameId } from "../src/index";

describe("invite frame catalog", () => {
  it("has unique ids", () => {
    expect(new Set(FRAMES.map((f) => f.id)).size).toBe(FRAMES.length);
  });

  it("accepts every catalog id", () => {
    for (const f of FRAMES) expect(isFrameId(f.id)).toBe(true);
  });

  it("rejects unknown ids and non-strings", () => {
    expect(isFrameId("not-a-frame")).toBe(false);
    expect(isFrameId(42)).toBe(false);
    expect(isFrameId(null)).toBe(false);
    expect(isFrameId(undefined)).toBe(false);
  });
});
