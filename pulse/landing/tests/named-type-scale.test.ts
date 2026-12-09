import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");

const LITERAL_TYPE_VALUE =
  /(?:text|tracking|leading)-\[(?![^\]]*(?:var|clamp|calc|env|min)\()[^\]]+\]/g;

function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, acc);
    else if (entry.name.endsWith(".astro") || entry.name.endsWith(".tsx")) acc.push(path);
  }
  return acc;
}

describe("the named type scale", () => {
  it("is what every type utility on the site reads", () => {
    const offenders = sourceFiles(SRC).flatMap((file) => {
      const matches = readFileSync(file, "utf8").match(LITERAL_TYPE_VALUE) ?? [];
      return matches.map((value) => `${file.slice(SRC.length + 1)}: ${value}`);
    });

    expect(offenders).toEqual([]);
  });

  it("declares every step the sections name", () => {
    const css = readFileSync(join(SRC, "styles", "global.css"), "utf8");

    for (const token of [
      "--text-tag",
      "--text-meta",
      "--text-eyebrow",
      "--text-copy",
      "--text-lede",
      "--text-subhead",
      "--text-glyph-sm",
      "--text-glyph-lg",
      "--tracking-mono-wide",
      "--tracking-mono-wider",
      "--tracking-mono-widest",
      "--leading-display",
      "--leading-heading",
      "--leading-copy",
    ]) {
      expect(css).toContain(`${token}:`);
    }
  });
});
