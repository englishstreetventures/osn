import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

function boxes(): Array<{ at: string; tag: string }> {
  const found: Array<{ at: string; tag: string }> = [];
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    /\.(tsx|astro)$/.test(f),
  );
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/<input\b/g)) {
      const end = text.indexOf("/>", m.index);
      const tag = text.slice(m.index, end === -1 ? undefined : end + 2);
      if (!/type=["'](checkbox|radio)["']/.test(tag)) continue;
      const line = text.slice(0, m.index).split("\n").length;
      found.push({ at: `${file}:${line}`, tag });
    }
  }
  return found;
}

describe("native checkboxes and radios", () => {
  it("carry no accent colour, so a ticked one is the browser's own", () => {
    const all = boxes();
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(all.filter((box) => /\baccent-/.test(box.tag)).map((box) => box.at)).toEqual([]);
  });
});
