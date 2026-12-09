import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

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

function fields(): Array<{ file: string; at: string; tag: string }> {
  const found: Array<{ file: string; at: string; tag: string }> = [];
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".tsx"),
  );
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/<(Input|Select)(?=[\s/>])/g)) {
      const line = text.slice(0, m.index).split("\n").length;
      found.push({ file, at: `${file}:${line}`, tag: openingTag(text, m.index) });
    }
  }
  return found;
}

describe("Input and Select", () => {
  it("all carry the one form-field height", () => {
    const all = fields();
    expect(all.length).toBeGreaterThan(5);
    const sized = (tag: string) => /\bsize="form(-compact)?"/.test(tag) && !/\bh-8\.5\b/.test(tag);
    expect(all.filter((f) => !sized(f.tag)).map((f) => f.at)).toEqual([]);
  });
});
