import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

function sources(): Array<{ file: string; text: string }> {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(tsx?|astro|css)$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(SRC, file), "utf8") }));
}

describe("loading placeholders", () => {
  it("are Skeleton, never a hand-drawn animate-pulse block", () => {
    const all = sources();
    expect(all.length).toBeGreaterThan(100);
    const drawn = all.flatMap(({ file, text }) =>
      text
        .split("\n")
        .flatMap((line, i) => (/\banimate-pulse\b/.test(line) ? [`${file}:${i + 1}`] : [])),
    );
    expect(drawn).toEqual([]);
  });
});
