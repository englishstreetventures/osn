import { readFileSync } from "node:fs";
import { join } from "node:path";

import smallMonogram from "@cire/ui/brand/monogram-small.svg?raw";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function oklchBgHex(css: string): string {
  const m = /--color-bg:\s*oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/.exec(css);
  if (!m) throw new Error("--color-bg is not a literal oklch(L% C H)");
  const l = Number(m[1]) / 100;
  const c = Number(m[2]);
  const h = (Number(m[3]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
  return `#${linear
    .map((v) => {
      const x = Math.min(1, Math.max(0, v));
      const encoded = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

const drawingIn = (svg: string) => /<svg\b[^>]*>(.*)<\/svg>/s.exec(svg)?.[1]?.trim() ?? "";
const cropOf = (svg: string) => /<svg\b[^>]*\sviewBox="([^"]+)"/.exec(svg)?.[1];

describe("the page background colour, --color-bg", () => {
  const ground = oklchBgHex(read("src/styles/global.css"));

  it("is the fill of public/favicon.svg's background <rect>", () => {
    const fill = /<rect\b[^>]*\bfill="(#[0-9a-f]{6})"/i.exec(read("public/favicon.svg"))?.[1];
    expect(fill?.toLowerCase()).toBe(ground);
  });

  it("is the theme-color BaseLayout.astro sets", () => {
    const content = /<meta\s+name="theme-color"\s+content="(#[0-9a-f]{6})"/i.exec(
      read("src/layouts/BaseLayout.astro"),
    )?.[1];
    expect(content?.toLowerCase()).toBe(ground);
  });
});

describe("public/favicon.svg", () => {
  it("draws @cire/ui's small monogram, as `bun run --cwd cire/invites favicon` writes it", () => {
    const mark = drawingIn(smallMonogram);
    expect(mark).toContain("<path");
    expect(read("public/favicon.svg")).toContain(mark);
  });

  it("crops it as that file does", () => {
    const placed = read("public/favicon.svg").split("<rect")[1]!;
    expect(cropOf(smallMonogram)).toMatch(/^0 0 /);
    expect(cropOf(placed)).toBe(cropOf(smallMonogram));
  });
});
