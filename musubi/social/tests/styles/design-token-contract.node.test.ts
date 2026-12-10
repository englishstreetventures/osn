import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { contrastOklch, type Oklch, oklchToRgb, parseColor, rgbToOklch } from "@shared/color";
import { checkContractConformance } from "@shared/design-tokens/conformance";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(fileURLToPath(new URL("../../src/App.css", import.meta.url)), "utf8");

const SCOPES = [
  { name: "light", selectors: [":root"] },
  { name: "dark", selectors: [":root", ".dark"] },
] as const;

const WAIVED = {
  "--ui-hairline-strong": [
    "`--input` is #e2e2e2 (1.30:1 on --background, 1.18:1 on --muted) and",
    "#3a3a3a in dark (1.50:1 / 1.24:1), against a 3:1 floor. The fix is a",
    "design decision — darken the border and lose the hairline look, or give",
    "controls a perceivable fill and keep it.",
  ].join(" "),
} as const;

function declarations(selectors: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const selector of selectors) {
    const block = new RegExp(`^${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "gm");
    for (const [, body] of CSS.matchAll(block)) {
      for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        out.set(name, value.trim());
      }
    }
  }
  return out;
}

function colour(name: string, decls: Map<string, string>): Oklch {
  let value = decls.get(name);
  for (let hop = 0; value?.startsWith("var(") && hop < 8; hop++) {
    value = decls.get(/^var\(\s*(--[\w-]+)/.exec(value)?.[1] ?? "");
  }
  const parsed = value === undefined ? null : parseColor(value);
  if (!parsed) throw new Error(`\`${name}\` does not resolve to a colour`);
  return parsed;
}

function over(ink: Oklch, alpha: number, ground: Oklch): Oklch {
  const i = oklchToRgb(ink);
  const g = oklchToRgb(ground);
  return rgbToOklch({
    r: alpha * i.r + (1 - alpha) * g.r,
    g: alpha * i.g + (1 - alpha) * g.g,
    b: alpha * i.b + (1 - alpha) * g.b,
  });
}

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

  it("holds danger ink to 4.5:1 on the grounds an error line sits on", () => {
    const grounds = [
      "--ui-ground",
      "--ui-surface",
      "--ui-surface-raised",
      "--ui-ground-deep",
      "--ui-surface-sunk",
    ];
    const failures = checkContractConformance({
      css: CSS,
      scopes: SCOPES,
      pairs: grounds.map((bg) => ({ fg: "--ui-danger", bg, min: 4.5 })),
    });
    expect(failures.map((f) => `[${f.scope}] ${f.fg} on ${f.bg}`)).toEqual([
      "[light] --ui-danger on --ui-ground-deep",
      "[light] --ui-danger on --ui-surface-sunk",
    ]);
  });

  it("holds warn ink to 4.5:1 on a warn `Notice`'s wash, in both themes", () => {
    const notice = readFileSync(
      createRequire(import.meta.url).resolve("@shared/ui/ui/notice"),
      "utf8",
    );
    expect(notice).toMatch(/\bwarn:\s*"base:text-ui-warn"/);
    const percent = /\bwarn:\s*"base:bg-ui-warn\/(\d+)"/.exec(notice)?.[1];
    expect(percent, "notice.tsx's warn fill is no longer `base:bg-ui-warn/N`").toBeDefined();
    const alpha = Number(percent) / 100;

    const ratios = SCOPES.map((scope) => {
      const decls = declarations(scope.selectors);
      const ink = colour("--ui-warn", decls);
      return {
        scope: scope.name,
        ratio: contrastOklch(ink, over(ink, alpha, colour("--ui-ground", decls))),
      };
    });
    expect(
      ratios.filter((r) => r.ratio < 4.5).map((r) => `[${r.scope}] ${r.ratio.toFixed(2)}:1`),
    ).toEqual([]);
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

  it("imports the contract stylesheet, or none of the above is loaded at all", () => {
    expect(CSS).toMatch(/@import\s+["']@shared\/design-tokens\/tokens\.css["']/);
  });

  it("sends shadcn's neutral `--accent` to a surface, never to `--ui-accent-soft`", () => {
    expect(CSS).toMatch(/--ui-accent-soft:\s*var\(--muted\)/);
    expect(CSS).not.toMatch(/--ui-accent-soft:\s*var\(--accent\)/);
  });

  it("maps the contract through aliases, so `.dark` carries it automatically", () => {
    const start = CSS.indexOf("--ui-ground:");
    const end = CSS.indexOf("--ui-radius-hair:");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const entries = [...CSS.slice(start, end).matchAll(/(--ui-[\w-]+):\s*([^;]+);/g)];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.filter((m) => !m[2]!.includes("var(")).map((m) => m[1])).toEqual([]);
  });

  it("maps all seven type steps rather than leaving gaps for the fallback", () => {
    for (const step of ["xs", "sm", "base", "md", "lg", "xl", "2xl"]) {
      expect(CSS).toMatch(new RegExp(`--ui-text-${step}:`));
    }
  });
});
