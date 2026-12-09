/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const GLYPH =
  /&#x?[0-9a-f]+;|&(?:times|check|cross|rarr|larr|uarr|darr|rsaquo|lsaquo|raquo|laquo);|[×«»‹›←-⇿⌀-⏿■-➿]/i;

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

describe("no glyph icons", () => {
  it("knows the glyphs it is looking for, and leaves words and comments alone", () => {
    const hits = ["&#10005;", "&times;", "✕", "✓", "×", "›", "→", "◠"];
    expect(hits.filter((hit) => !GLYPH.test(hit))).toEqual([]);
    const allowed = ["Creating…", "Musubi · Settings", "a — b", "@alice"];
    expect(allowed.filter((ok) => GLYPH.test(ok))).toEqual([]);
    expect(GLYPH.test(withoutComments("{/* Settings → Security */}"))).toBe(false);
    expect(GLYPH.test(withoutComments("<span>✕</span> // close"))).toBe(true);
  });

  it("finds none in src/", () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(10);
    const found = Object.entries(SOURCES).flatMap(([file, source]) =>
      withoutComments(source)
        .split("\n")
        .flatMap((line, index) =>
          GLYPH.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : [],
        ),
    );
    expect(found).toEqual([]);
  });
});
