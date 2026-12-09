import { describe, expect, it } from "vitest";

import { buttonClass } from "../src/button";
import { GLASS_CHOICE, GLASS_FILL } from "../src/lib/glass";
import tabsSource from "../src/segmented-tabs.tsx?raw";

const CHOSEN = "base:[&:is([aria-pressed=true],[aria-checked=true])]:";

function stripHover(): string[] {
  return [...tabsSource.matchAll(/base:not-data-\[chosen\]:hover:(\[[^\]"]+\])/g)].map(
    (m) => m[1]!,
  );
}

describe("GLASS_CHOICE", () => {
  const classes = GLASS_CHOICE.split(/\s+/);

  it("wears the strip's glass, declaration for declaration, when chosen", () => {
    const chosen = classes.filter((c) => c.startsWith(CHOSEN));
    for (const fill of GLASS_FILL.split(/\s+/)) {
      expect(chosen).toContain(fill.replace("base:", CHOSEN));
    }
  });

  it("goes halfway under the pointer exactly as a strip's choice does", () => {
    const hover = stripHover();
    expect(hover).toHaveLength(2);
    const gate = "not-aria-pressed:not-aria-checked:not-aria-disabled:hover:base:";
    for (const declaration of hover) {
      expect(classes).toContain(`${gate}${declaration}`);
    }
  });

  it("is what `Button` draws for `glass`", () => {
    const button = buttonClass({ variant: "glass" }).split(/\s+/);
    for (const c of classes) expect(button).toContain(c);
  });
});
