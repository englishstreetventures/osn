import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const CSS = readFileSync(
  join(import.meta.dirname, "..", "..", "src", "styles", "global.css"),
  "utf8",
);

describe("the reduced-motion clamp", () => {
  it("leaves a Modal's panel to its own fade", () => {
    const clamp = CSS.slice(CSS.indexOf("@media (prefers-reduced-motion: reduce)"));
    const selector = clamp.slice(clamp.indexOf("html {"), clamp.indexOf("animation-duration"));

    expect(selector).toContain("*:not(.ui-modal),");
    expect(selector).not.toMatch(/^\s*\*,\s*$/m);
  });
});
