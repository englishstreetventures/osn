import { describe, expect, it } from "bun:test";

import { sectionState } from "../src/index";

describe("sectionState", () => {
  it("is shown when switched on and the section has content", () => {
    expect(sectionState(true, false)).toBe("shown");
  });

  it("is off when switched off, whether or not the section has content", () => {
    expect(sectionState(false, false)).toBe("off");
    expect(sectionState(false, true)).toBe("off");
  });

  it("is empty when switched on but the section has no content", () => {
    expect(sectionState(true, true)).toBe("empty");
  });

  it("reads an absent switch as on", () => {
    expect(sectionState(undefined, false)).toBe("shown");
    expect(sectionState(null, false)).toBe("shown");
    expect(sectionState(undefined, true)).toBe("empty");
  });
});
