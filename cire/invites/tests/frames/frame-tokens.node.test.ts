import { readFileSync } from "node:fs";
import { join } from "node:path";

import { FRAMES } from "@cire/invite-frames";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src/frames");

function declared(css: string): string[] {
  const code = css.replaceAll(/\/\*[\s\S]*?\*\//g, "");
  return [...code.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)].map(([, name = ""]) => name);
}

describe("a frame declares no colour, corner or motion token of its own", () => {
  it("reads a planted token on :root, in @theme and after another declaration", () => {
    const planted = ":root{--ui-radius-lg:8px;--unlock-card-y:4px}@theme{--ease-spring: linear}";
    expect(declared(`/* --color-bg: red */${planted}`)).toEqual([
      "--ui-radius-lg",
      "--unlock-card-y",
      "--ease-spring",
    ]);
  });

  it.each(FRAMES.map(({ id }) => id))("%s sets only its unlock reveal's times", (id) => {
    const page = declared(readFileSync(join(SRC, id, "page.css"), "utf8"));
    const critical = declared(readFileSync(join(SRC, id, "critical.css"), "utf8"));
    expect(page.length).toBeGreaterThan(0);
    expect([...page, ...critical].filter((name) => !name.startsWith("--unlock-"))).toEqual([]);
  });
});
