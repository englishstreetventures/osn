import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = new URL("../../src/", import.meta.url).pathname;

const GLYPH =
  /&#x?[0-9a-f]+;|&(?:times|check|cross|rarr|larr|uarr|darr|rsaquo|lsaquo|raquo|laquo);|[×«»‹›←-⇿⌀-⏿■-➿]/i;

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("no glyph icons", () => {
  it("knows the glyphs it is looking for", () => {
    const hits = ["&#10005;", "&times;", "✕", "✓", "×", "›", "→", "◠", "★", "&#x2715;"];
    expect(hits.filter((hit) => !GLYPH.test(hit))).toEqual([]);
    const allowed = [
      "Creating…",
      "Discover · Musubi",
      "Musubi — identity",
      "@alice",
      "Step 2 of 3",
    ];
    expect(allowed.filter((ok) => GLYPH.test(ok))).toEqual([]);
  });

  it("leaves comments alone", () => {
    expect(GLYPH.test(withoutComments("// Settings → Security\nconst a = 1;"))).toBe(false);
    expect(GLYPH.test(withoutComments("{/* Settings → Security */}"))).toBe(false);
    expect(GLYPH.test(withoutComments('const url = "https://x"; // → ok'))).toBe(false);
    expect(GLYPH.test(withoutComments("<span>✕</span> // close"))).toBe(true);
  });

  it("finds none in src/", () => {
    const found = sourceFiles(SRC).flatMap((file) =>
      withoutComments(readFileSync(file, "utf8"))
        .split("\n")
        .flatMap((line, index) =>
          GLYPH.test(line) ? [`${relative(SRC, file)}:${index + 1}: ${line.trim()}`] : [],
        ),
    );
    expect(found).toEqual([]);
  });
});
