import { isSafeCssColor } from "@cire/theme";
import { describe, it, expect } from "vitest";

import { isValidColor as renderSideValidator } from "../../src/components/dress-code-render";

describe("WT-S-L1 colour-validator identity", () => {
  it("render-side isValidColor IS the @cire/theme isSafeCssColor (same function reference)", () => {
    expect(renderSideValidator).toBe(isSafeCssColor);
  });
});
