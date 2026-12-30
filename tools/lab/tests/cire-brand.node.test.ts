import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SITE_COLOR } from "../src/stories/cire-ui/cire-brand.ts";

function declared(site: string, token: string): string | undefined {
  const file = new URL(`../../../cire/${site}/src/styles/global.css`, import.meta.url);
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return new RegExp(`(?:^|[{;\\s])${token}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
}

describe("SITE_COLOR, the brand page's landing and guest colours", () => {
  for (const site of ["landing", "invites"]) {
    it.each(Object.entries(SITE_COLOR))(`%s is what cire/${site} declares`, (token, value) => {
      expect(declared(site, token)).toBe(value);
    });
  }
});
