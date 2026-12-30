import { describe, expect, it } from "bun:test";

import { imagesErrorCode, imagesRefusal } from "../../src/services/invite-image-transform";

describe("what the Images binding refused", () => {
  it.each([
    { cause: undefined },
    { cause: null },
    { cause: "9412" },
    { cause: 9412 },
    { cause: new Error("no answer") },
    { cause: { code: "9412" } },
  ])("reads no code in $cause", ({ cause }) => {
    expect(imagesErrorCode(cause)).toBeNull();
    expect(imagesRefusal(cause)).toBeNull();
  });

  it("reads the code of the binding's own error", () => {
    expect(imagesErrorCode({ code: 9412 })).toBe(9412);
    expect(imagesRefusal({ code: 9412 })).toBe("not_a_picture");
  });
});
