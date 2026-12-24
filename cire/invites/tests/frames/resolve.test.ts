import { describe, expect, it } from "vitest";

import { resolveFrameId } from "../../src/frames/resolve";

describe("resolveFrameId", () => {
  it("returns a known catalog id unchanged", () => {
    expect(resolveFrameId("classic")).toBe("classic");
  });

  it("falls back to classic for an unknown id", () => {
    expect(resolveFrameId("not-a-frame")).toBe("classic");
  });

  it("accepts gala and atelier", () => {
    expect(resolveFrameId("gala")).toBe("gala");
    expect(resolveFrameId("atelier")).toBe("atelier");
  });

  it("falls back to classic for missing or malformed values", () => {
    expect(resolveFrameId(undefined)).toBe("classic");
    expect(resolveFrameId(null)).toBe("classic");
    expect(resolveFrameId(42)).toBe("classic");
  });
});
