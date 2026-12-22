import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetRemoval,
  keepAnswers,
  keepCode,
  keptAnswers,
  keptCode,
} from "../../src/lib/removal-storage";

const ANSWERS = { answered: ["cire:wedding:wed_1"], deleteEverything: true };

beforeEach(() => sessionStorage.clear());

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const storeRaw = (raw: string) => {
  keepAnswers(ANSWERS);
  expect(sessionStorage).toHaveLength(1);
  sessionStorage.setItem(sessionStorage.key(0)!, raw);
};

describe("the removal's kept answers and code", () => {
  it("keeps each on its own and forgets both", () => {
    keepAnswers(ANSWERS);
    expect(keptCode()).toBeNull();
    keepCode("Zx9");
    expect(keptAnswers()).toEqual(ANSWERS);
    expect(keptCode()).toBe("Zx9");
    forgetRemoval();
    expect(keptAnswers()).toBeNull();
    expect(keptCode()).toBeNull();
  });

  it.each([
    ["not JSON", "{"],
    ["null", "null"],
    ["answers that are not a list", '{"answered":"wed_1","deleteEverything":true}'],
    ["no switch", '{"answered":["wed_1"]}'],
  ])("reads kept answers in another shape as none: %s", (_shape, raw) => {
    storeRaw(raw);
    expect(keptAnswers()).toBeNull();
  });

  it("drops an answer that is not an id", () => {
    storeRaw('{"answered":["wed_1",7,null],"deleteEverything":false}');
    expect(keptAnswers()).toEqual({ answered: ["wed_1"], deleteEverything: false });
  });

  it("keeps nothing and throws nothing where the browser refuses storage", () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    keepAnswers(ANSWERS);
    keepCode("Zx9");
    expect(keptAnswers()).toBeNull();
    expect(keptCode()).toBeNull();
    forgetRemoval();
  });
});
