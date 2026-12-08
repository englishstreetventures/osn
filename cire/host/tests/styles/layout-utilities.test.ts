import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");
const CSS = readFileSync(join(SRC, "styles/global.css"), "utf8");

function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, acc);
      continue;
    }
    if (!/\.(tsx|astro|css)$/.test(entry) || entry.includes(".test.")) continue;
    acc.push(path);
  }
  return acc;
}

const FILES = sourceFiles(SRC);
const ALL_SOURCE = FILES.map((f) => readFileSync(f, "utf8")).join("\n");

const DEFINED_UTILITIES = new Set(
  [...CSS.matchAll(/@utility\s+([a-z0-9-]+)\s*\{/g)].map((m) => m[1]!),
);

function utilityBody(name: string): string {
  const start = CSS.indexOf(`@utility ${name} {`);
  if (start === -1) return "";
  let depth = 0;
  for (let i = CSS.indexOf("{", start); i < CSS.length; i++) {
    if (CSS[i] === "{") depth++;
    else if (CSS[i] === "}" && --depth === 0) return CSS.slice(start, i + 1);
  }
  return "";
}

describe("layout utilities", () => {
  it("defines the two utilities the portal's layout is built on", () => {
    expect(DEFINED_UTILITIES).toContain("page-frame");
    expect(DEFINED_UTILITIES).toContain("auto-grid");
  });

  it("uses both utilities from source (a rename would orphan every call site)", () => {
    for (const name of ["page-frame", "auto-grid"]) {
      const uses = [...ALL_SOURCE.matchAll(new RegExp(`class="[^"]*\\b${name}\\b`, "g"))];
      expect(uses.length, `${name} has no call sites`).toBeGreaterThan(0);
    }
  });

  it("reads every layout custom property that source files set", () => {
    const set = new Set(
      [...ALL_SOURCE.matchAll(/\[(--(?:page-max|auto-grid)[a-z-]*):[^\]]+\]/g)].map((m) => m[1]!),
    );
    const read = new Set(
      [...CSS.matchAll(/var\((--(?:page-max|auto-grid)[a-z-]*)/g)].map((m) => m[1]!),
    );
    expect(set.size, "no layout custom properties found in source").toBeGreaterThan(0);
    for (const property of set) {
      expect(read, `${property} is set in a class but no @utility reads it`).toContain(property);
    }
  });

  it("keeps every layout custom property inside the utility that owns it", () => {
    expect(utilityBody("page-frame")).toContain("var(--page-max");
    const autoGrid = utilityBody("auto-grid");
    expect(autoGrid).toContain("var(--auto-grid-min");
    expect(autoGrid).toContain("var(--auto-grid-gap");
  });

  it("gives every layout custom property a fallback", () => {
    for (const [, ref] of CSS.matchAll(/(var\((--(?:page-max|auto-grid)[a-z-]*)[^)]*\))/g)) {
      expect(ref, `${ref} has no fallback value`).toMatch(/,/);
    }
  });

  it("keeps auto-grid's track minimum a fixed length", () => {
    const track =
      /grid-template-columns:\s*repeat\(\s*auto-fit\s*,\s*minmax\(\s*min\(\s*100%\s*,\s*var\(--auto-grid-min\s*,\s*[\d.]+rem\s*\)\s*\)\s*,\s*1fr\s*\)\s*\)/;
    expect(utilityBody("auto-grid")).toMatch(track);
  });
});

describe("the `frame` container", () => {
  const INDEX_ASTRO = readFileSync(join(SRC, "pages/index.astro"), "utf8");

  it("is declared on the document wrapper, since every `@2xl/frame:*` class is inert without it", () => {
    expect(INDEX_ASTRO).toContain("@container/frame");
  });

  it("declares every container that a `@<size>/<name>:` variant queries", () => {
    const queried = new Set(
      [...ALL_SOURCE.matchAll(/@[\w.[\]()-]+\/([\w-]+):/g)].map((m) => m[1]!),
    );
    expect(queried.size).toBeGreaterThan(0);

    const undeclared = [...queried].filter(
      (name) => !new RegExp(String.raw`@container/${name}\b`).test(ALL_SOURCE),
    );
    expect(undeclared).toEqual([]);
  });
});
