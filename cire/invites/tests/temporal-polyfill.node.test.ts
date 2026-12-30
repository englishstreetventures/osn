import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "vitest";

const ROOTS = ["../src", "../../ui/src"].map((dir) => join(import.meta.dirname, dir));
const MAIN_ENTRY = /^(?!\s*(?:import|export)\s+type\b).*["']@shared\/temporal["']/m;

const sources = ROOTS.flatMap((root) =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(?:tsx?|astro|mjs)$/.test(name))
    .map((name) => join(root, name)),
);

it("reads time through @shared/temporal/now and /iso, never the entry that ships the polyfill", () => {
  expect(sources.length).toBeGreaterThan(20);
  expect(
    sources
      .filter((file) => MAIN_ENTRY.test(readFileSync(file, "utf8")))
      .map((file) => relative(import.meta.dirname, file)),
  ).toEqual([]);
});
