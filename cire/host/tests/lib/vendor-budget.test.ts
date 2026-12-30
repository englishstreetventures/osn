import { describe, expect, it } from "vitest";

import { linkableLines } from "../../src/lib/vendor-budget";
import { lineRow, NO_BUDGET } from "../test-support/vendor-budget-server";

describe("the lines a vendor could be linked to", () => {
  it("leaves out a cost couples often miss, in the vendor's service and in others", () => {
    const own = lineRow({ id: "own", category: "venue" });
    const typed = lineRow({ id: "typed", category: "catering", extraKey: null });
    const lines = linkableLines(
      {
        ...NO_BUDGET,
        items: [
          own,
          typed,
          lineRow({ id: "corkage", category: "venue", extraKey: "corkage" }),
          lineRow({ id: "meals", category: "catering", extraKey: "supplier-meals" }),
        ],
      },
      "venue",
    );
    expect(lines).toEqual({ alike: [own], other: [typed] });
  });
});
