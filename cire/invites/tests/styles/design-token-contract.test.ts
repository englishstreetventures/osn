import { readFileSync } from "node:fs";
import { join } from "node:path";

import { checkContractConformance } from "@shared/design-tokens/conformance";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(import.meta.dirname, "../../src/styles/global.css"), "utf8");

const SCOPES = [{ name: "evergreen", selectors: ["@theme", ":root"] }] as const;

describe("design-token contract", () => {
  it("maps every role without breaking contrast", () => {
    const failures = checkContractConformance({ css: CSS, scopes: SCOPES });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
  });

  it("imports the contract stylesheet, or none of the above is loaded at all", () => {
    expect(CSS).toMatch(/@import\s+["']@shared\/design-tokens\/tokens\.css["']/);
  });

  it("aliases `--color-*`, so an organiser's palette rides through the contract", () => {
    const mapping = CSS.slice(CSS.indexOf("--ui-ground:"), CSS.indexOf("--ui-radius-hair:"));
    const literals = [...mapping.matchAll(/(--ui-[\w-]+):\s*(oklch|#)/gi)].map((m) => m[1]);
    expect(literals).toEqual([]);
    expect(mapping).toMatch(/--ui-ground:\s*var\(--color-bg\)/);
  });

  it("names the control boundary rather than leaving it written out", () => {
    expect(CSS).toMatch(/--color-border-strong:/);
    expect(CSS).toMatch(/--ui-hairline-strong:\s*var\(--color-border-strong\)/);
  });

  it("maps all seven type steps rather than leaving gaps for the fallback", () => {
    for (const step of ["xs", "sm", "base", "md", "lg", "xl", "2xl"]) {
      expect(CSS).toMatch(new RegExp(`--ui-text-${step}:`));
    }
  });
});
