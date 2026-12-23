import { describe, expect, it } from "vitest";

import { pagesFor } from "../../../src/components/setup/setup-pages";

describe("pagesFor", () => {
  it("ends on the plan page where plans are sold", () => {
    expect(pagesFor(true)).toEqual(["names", "partner", "country", "month", "size", "plan"]);
  });

  it("ends on the size page where none are", () => {
    expect(pagesFor(false)).toEqual(["names", "partner", "country", "month", "size"]);
  });
});
