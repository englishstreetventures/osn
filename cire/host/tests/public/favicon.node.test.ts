import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import smallMonogram from "@cire/ui/brand/monogram-small.svg?raw";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const PAGES = join(ROOT, "src/pages");
const favicon = () => readFileSync(join(ROOT, "public/favicon.svg"), "utf8");

const drawingIn = (svg: string) => /<svg\b[^>]*>(.*)<\/svg>/s.exec(svg)?.[1]?.trim() ?? "";
const cropOf = (svg: string) => /<svg\b[^>]*\sviewBox="([^"]+)"/.exec(svg)?.[1];

describe("public/favicon.svg", () => {
  it("draws @cire/ui's small monogram, as `bun run --cwd cire/invites favicon` writes it", () => {
    const mark = drawingIn(smallMonogram);
    expect(mark).toContain("<path");
    expect(favicon()).toContain(mark);
  });

  it("crops it as that file does", () => {
    const placed = favicon().split("<rect")[1]!;
    expect(cropOf(smallMonogram)).toMatch(/^0 0 /);
    expect(cropOf(placed)).toBe(cropOf(smallMonogram));
  });

  it("is the icon every page names", () => {
    const pages = readdirSync(PAGES, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".astro"),
    );
    expect(pages).toContain("index.astro");
    const without = pages.filter((file) => {
      const head = /<head>([\s\S]*?)<\/head>/.exec(readFileSync(join(PAGES, file), "utf8"))?.[1];
      return !head?.includes('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    });
    expect(without).toEqual([]);
  });
});
