import { describe, expect, it } from "bun:test";

import { isVisibilitySection, sectionState, VISIBILITY_SECTIONS } from "../src/index";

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

describe("VISIBILITY_SECTIONS", () => {
  it("accepts its own members and nothing else", () => {
    for (const section of VISIBILITY_SECTIONS) expect(isVisibilitySection(section)).toBe(true);
    for (const other of ["welcome", "details", "registry", "Hero", "", "closing"]) {
      expect(isVisibilitySection(other)).toBe(false);
    }
  });
});
