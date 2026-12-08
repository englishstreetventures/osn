import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { cireStyle } from "../src/stories/cire-ui/cire-mapping.ts";

const MUSUBI_CSS = new URL("../../../musubi/social/src/App.css", import.meta.url);

const LEFT_TO_THE_LAB = ["--ui-font-body", "--ui-font-display", "--ui-font-mono"];

function musubiTokens(): string[] {
  const css = readFileSync(MUSUBI_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const declared = css.matchAll(/(?:^|[{;\s])(--ui-[a-z0-9-]+)\s*:/g);
  return [...new Set([...declared].map((match) => match[1]!))].toSorted();
}

describe("cireStyle", () => {
  const tokens = musubiTokens();

  it("finds Musubi's contract block", () => {
    expect(tokens).toContain("--ui-ink");
    expect(tokens).toContain("--ui-weight-title");
  });

  for (const theme of ["dark", "light"] as const) {
    it(`sets every token Musubi maps, in ${theme}`, () => {
      const set = Object.keys(cireStyle(theme));
      const missing = tokens.filter(
        (token) => !set.includes(token) && !LEFT_TO_THE_LAB.includes(token),
      );
      expect(missing).toEqual([]);
    });

    it(`leaves the lab's faces alone, in ${theme}`, () => {
      const set = Object.keys(cireStyle(theme));
      expect(LEFT_TO_THE_LAB.filter((token) => set.includes(token))).toEqual([]);
    });
  }

  it("excludes only tokens Musubi declares", () => {
    expect(LEFT_TO_THE_LAB.filter((token) => !tokens.includes(token))).toEqual([]);
  });
});
