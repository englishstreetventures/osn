import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

const METAL = /text-gold(?:-dim)?(?![-\w])/g;

const METAL_VAR = /(?:text-\[|color:\s*["']?)var\(--color-gold(?!-ink)/g;

const CSS_TEXT_COLOUR = /(?<![-\w])color:\s*["']?var\(--color-gold[^)]*\)/g;

function stripComments(source: string): string {
  return source
    .replaceAll(/\{[ \t]*\/\*[\s\S]*?\*\/[ \t]*\}/g, "")
    .replaceAll(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
    .replaceAll(/^\s*\/\/[^\n]*$/gm, "");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
      continue;
    }
    if (/\.(tsx|ts|astro)$/.test(entry) && !entry.includes(".test.")) out.push(path);
  }
  return out;
}

function relative(path: string): string {
  return path.slice(SRC.length + 1).replaceAll("\\", "/");
}

function metalUsage(): { file: string; metal: number }[] {
  return sourceFiles(SRC)
    .map((path) => ({
      file: relative(path),
      metal: (() => {
        const source = stripComments(readFileSync(path, "utf8"));
        return (source.match(METAL) ?? []).length + (source.match(METAL_VAR) ?? []).length;
      })(),
    }))
    .filter((entry) => entry.metal > 0)
    .toSorted((a, b) => (a.file < b.file ? -1 : 1));
}

const ALLOWED: { file: string; metal: number; reason: string }[] = [
  {
    file: "components/DetailsPanel.tsx",
    metal: 1,
    reason: "the key facts' glyphs — aria-hidden SVGs, graphical objects, not text",
  },
  {
    file: "components/MapPreview.tsx",
    metal: 1,
    reason: "the map pin — an aria-hidden SVG, a graphical object, not text",
  },
  {
    file: "components/NotFoundDocument.astro",
    metal: 1,
    reason: "the 404 numeral — clamp(3rem,…) = 48px, large text",
  },
  {
    file: "components/gift-registry/GiftRegistryDocument.astro",
    metal: 1,
    reason: "the gift page's masthead heading — clamp(2.25rem,…) × 0.85 = 30.6px, large text",
  },
  {
    file: "frames/atelier/InviteHeader.tsx",
    metal: 2,
    reason: "the hero couple names — clamp(2.5rem,…) × 0.85 = 34px, large text",
  },
  {
    file: "frames/classic/InviteHeader.tsx",
    metal: 2,
    reason: "the hero couple names — clamp(2.5rem,…) × 0.85 = 34px, large text",
  },
  {
    file: "frames/classic/login-panel.ts",
    metal: 1,
    reason: "classic's welcome greeting — clamp(2rem,…) × 0.85 = 27.2px, large text",
  },
  {
    file: "frames/gala/InviteHeader.tsx",
    metal: 2,
    reason: "the hero couple names — clamp(2.75rem,…) × 0.85 = 37.4px, large text",
  },
];

describe("gold token usage", () => {
  it("paints no normal-size text in the metal gold", () => {
    expect(metalUsage()).toEqual(ALLOWED.map(({ file, metal }) => ({ file, metal })));
  });

  it("sets no text colour from raw CSS in the metal gold", () => {
    const offenders = sourceFiles(SRC).flatMap((path) =>
      (stripComments(readFileSync(path, "utf8")).match(CSS_TEXT_COLOUR) ?? [])
        .filter((declaration) => !declaration.includes("--color-gold-ink"))
        .map((declaration) => ({ file: relative(path), declaration })),
    );
    expect(offenders).toEqual([]);
  });

  it("still matches the raw-CSS declarations it is meant to be checking", () => {
    const sample = `
      .a { color: var(--color-gold); }
      .b { color:var(--color-gold-dim) }
      .c { color: "var(--color-gold)" }
      .d { color: var(--color-gold-ink); }
      .e { background-color: var(--color-gold); }
    `;
    const found = sample.match(CSS_TEXT_COLOUR) ?? [];
    expect(found).toHaveLength(4);
    expect(found.filter((declaration) => !declaration.includes("--color-gold-ink"))).toEqual([
      "color: var(--color-gold)",
      "color:var(--color-gold-dim)",
      'color: "var(--color-gold)',
    ]);
  });

  it("declares the prose token so every swapped utility resolves", () => {
    const css = readFileSync(join(SRC, "styles/global.css"), "utf8");
    expect(css).toMatch(/--color-gold-ink:/);
  });
});
