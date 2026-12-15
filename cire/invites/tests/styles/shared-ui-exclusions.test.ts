import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const CSS = readFileSync(join(ROOT, "src/styles/global.css"), "utf8");

const EXCLUDED = [
  ...CSS.matchAll(/^@source not "[^"]*\/shared\/ui\/src\/ui\/([\w-]+)\.\w+";$/gm),
].map((match) => match[1]!);

const SOURCES = readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" })
  .filter((path) => /\.(?:astro|[cm]?[jt]sx?)$/.test(path))
  .map((path) => ({ path, text: readFileSync(join(ROOT, "src", path), "utf8") }));

describe("the shared UI files the stylesheet leaves out of its scan", () => {
  it("holds the dialog and the modal parts, so the guard below has something to check", () => {
    expect(EXCLUDED).toContain("dialog");
    expect(EXCLUDED).toContain("modal-parts");
  });

  it.each(EXCLUDED)("are not imported: %s", (name) => {
    const importers = SOURCES.filter(({ text }) =>
      new RegExp(`["']@shared/ui/ui/${name}["']`).test(text),
    ).map(({ path }) => path);
    expect(importers).toEqual([]);
  });
});
