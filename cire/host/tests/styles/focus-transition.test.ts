import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

const FOCUSABLE = /^<(?:button|a|input|select|textarea|Button)(?=[\s/>])/;

function openingTag(text: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (depth === 0 && (ch === '"' || ch === "'")) {
      quote = ch;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    } else if (ch === ">" && depth === 0) {
      return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

function callText(text: string, start: number): string {
  let depth = 0;
  for (let i = text.indexOf("(", start); i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

function controls(): Array<{ at: string; text: string }> {
  const found: Array<{ at: string; text: string }> = [];
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    /\.(tsx|astro)$/.test(f),
  );
  for (const file of files) {
    const source = readFileSync(join(SRC, file), "utf8");
    const add = (index: number, text: string) =>
      found.push({ at: `${file}:${source.slice(0, index).split("\n").length}`, text });
    for (const m of source.matchAll(/<[A-Za-z][\w.]*(?=[\s/>])/g)) {
      const tag = openingTag(source, m.index);
      if (FOCUSABLE.test(tag) || /\btabindex\b/i.test(tag)) add(m.index, tag);
    }
    for (const m of source.matchAll(/\bbuttonClass\(/g)) add(m.index, callText(source, m.index));
  }
  return found;
}

describe("focusable controls", () => {
  it("fade no outline colour, so the focus ring lands at once", () => {
    const all = controls();
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((c) => c.text.includes("transition-colors")).map((c) => c.at)).toEqual([]);
  });
});

describe("every colour change in the portals", () => {
  it("names its properties rather than fading every colour", () => {
    const roots = [SRC, join(import.meta.dirname, "..", "..", "..", "vendor", "src")];
    const found: string[] = [];
    let scanned = 0;
    for (const root of roots) {
      for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
        if (!/\.(tsx?|astro|css)$/.test(file)) continue;
        scanned += 1;
        readFileSync(join(root, file), "utf8")
          .split("\n")
          .forEach((line, i) => {
            if (/\btransition-colors\b/.test(line)) found.push(`${file}:${i + 1}`);
          });
      }
    }
    expect(scanned).toBeGreaterThan(100);
    expect(found).toEqual([]);
  });
});
