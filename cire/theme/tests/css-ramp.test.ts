import { describe, expect, it } from "bun:test";

import { cssBlockBody, cssRamp } from "../src/css-ramp";

const SHEET = `:root {
  color-scheme: dark;
  --bg: oklch(17% 0.02 142);
}
@media (prefers-color-scheme: light) {
  :root:not([data-theme]) {
    --bg: oklch(90% 0.02 85);
  }
}
`;

describe("cssBlockBody", () => {
  it("reads the block a selector names when the selector carries its own brace", () => {
    expect(cssRamp(SHEET, ":root {\n  color-scheme: dark;").get("bg")?.l).toBeCloseTo(0.17);
  });

  it("reads the block after a selector with no brace", () => {
    expect(cssBlockBody(SHEET, ":root:not([data-theme])").trim()).toBe("--bg: oklch(90% 0.02 85);");
  });
});
