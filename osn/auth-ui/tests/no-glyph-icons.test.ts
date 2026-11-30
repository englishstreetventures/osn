/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

/**
 * Every icon a view draws is an inline SVG (DESIGN.md §5), never a font
 * glyph: a "✕" or "›" takes the host font's shape, size and baseline, and a
 * screen reader may read its Unicode name. So `src/` is read for a symbol a
 * glyph icon would be, outside comments — an HTML character reference for one
 * (`&#10005;`, `&times;`), or a character from the blocks glyph icons come
 * from: ×, the angle quotes, the arrows, the technical symbols, and the
 * geometric shapes, symbols and dingbats (U+25A0 to U+27BF). Words keep their
 * punctuation: "…", "·" and "—" are not in these blocks. Musubi reads its own
 * `src/` the same way (`musubi/social/tests/styles/no-glyph-icons.test.ts`).
 * `SOURCES` holds every source file's text, by its path from this file.
 */

const SOURCES = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const GLYPH =
  /&#x?[0-9a-f]+;|&(?:times|check|cross|rarr|larr|uarr|darr|rsaquo|lsaquo|raquo|laquo);|[×«»‹›←-⇿⌀-⏿■-➿]/i;

/** The source with its comments blanked, line breaks kept so line numbers hold. */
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
