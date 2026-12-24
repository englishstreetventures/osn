import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(import.meta.dirname, "../../src/styles/global.css"), "utf8");

describe("root type scale", () => {
  it("keeps the browser's own text size as the base every rem in the invite is measured against", () => {
    expect(CSS).toMatch(/html\s*\{[^}]*font-size:\s*100%/);
  });

  it("steps the root size up on desktop", () => {
    const step = CSS.match(
      /@media\s*\(min-width:\s*(\d+)px\)\s*\{\s*html\s*\{\s*font-size:\s*([\d.]+)%/,
    );
    expect(step).not.toBeNull();
    const [, breakpoint, size] = step!;
    expect(Number(breakpoint)).toBeGreaterThanOrEqual(1024);
    expect(Number(size)).toBeGreaterThan(100);
  });

  it("states the desktop breakpoint in px, never rem", () => {
    const queries = CSS.match(/@media\s*\([^)]*\)\s*\{\s*html\s*\{\s*font-size/g) ?? [];
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) expect(query).not.toContain("rem");
  });
});
