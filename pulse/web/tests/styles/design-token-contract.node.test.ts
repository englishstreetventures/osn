import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { checkContractConformance } from "@shared/design-tokens/conformance";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(fileURLToPath(new URL("../../src/app.css", import.meta.url)), "utf8");

const SCOPES = [
  { name: "light", selectors: [":root"] },
  { name: "dark", selectors: [":root", ".dark"] },
] as const;

const WAIVED = {
  "--ui-hairline-strong": [
    "`--input` measures 1.13-1.27:1 in light and 1.10-1.31:1 in dark against",
    "pulse's own grounds, versus a 3:1 floor. Same class of defect as",
    "@musubi/social's and the same decision: darken the border and lose the",
    "hairline, or give controls a perceivable fill and keep it.",
  ].join(" "),
} as const;

describe("design-token contract", () => {
  it("maps every role without breaking contrast, in both themes", () => {
    const failures = checkContractConformance({ css: CSS, scopes: SCOPES, waived: WAIVED });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
  });

  it("holds an unchosen choice's edge at 3:1 on every ground, in both themes, with no waiver", () => {
    const grounds = [
      "--ui-ground",
      "--ui-ground-deep",
      "--ui-surface",
      "--ui-surface-raised",
      "--ui-surface-sunk",
    ];
    const failures = checkContractConformance({
      css: CSS,
      scopes: SCOPES,
      pairs: grounds.map((bg) => ({ fg: "--ui-choice-edge", bg, min: 3 })),
    });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
    expect(CSS).toMatch(/--ui-choice-edge:\s*var\(--subtle\)/);
  });

  it("sends the coral to nothing — `--ui-accent` is the neutral `--primary`", () => {
    expect(CSS).toMatch(/--ui-accent:\s*var\(--primary\)/);
    expect(CSS).not.toMatch(/--ui-accent:\s*var\(--pulse-accent\)/);
    expect(CSS).not.toMatch(/--ui-accent-soft:\s*var\(--pulse-accent-soft\)/);
  });

  it('holds the warning toast\'s triangle at 3:1 on the toast and its "!" at 4.5:1 on it', () => {
    const failures = checkContractConformance({
      css: CSS,
      scopes: SCOPES,
      pairs: [
        { fg: "--toast-mark-warn", bg: "--toast-surface", min: 3 },
        { fg: "--toast-mark-warn-ink", bg: "--toast-mark-warn", min: 4.5 },
      ],
    });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg} — ${f.reason}`)).toEqual([]);
  });

  it("imports the contract stylesheet, or the mapping is dead custom properties", () => {
    expect(CSS).toMatch(/@import\s+["']@shared\/design-tokens\/tokens\.css["']/);
  });

  it("maps all seven type steps rather than leaving gaps for the fallback", () => {
    for (const step of ["xs", "sm", "base", "md", "lg", "xl", "2xl"]) {
      expect(CSS).toMatch(new RegExp(`--ui-text-${step}:`));
    }
  });

  it("keeps the scale ascending, which is the one thing a list of sizes can get wrong", () => {
    const sizes = ["xs", "sm", "base", "md", "lg", "xl", "2xl"].map((step) => {
      const match = CSS.match(new RegExp(`--ui-text-${step}:\\s*([\\d.]+)px`));
      if (!match) throw new Error(`--ui-text-${step} is not a px value`);
      return Number.parseFloat(match[1]!);
    });
    expect(sizes).toEqual(sizes.toSorted((a, b) => a - b));
  });
});
