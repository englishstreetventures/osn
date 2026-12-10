import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "../src");
const routesDir = join(src, "routes");

const ENTRY =
  /path:\s*"([^"]+)",\s*component:\s*routePage\(\s*\(\)\s*=>\s*import\("\.\/routes\/([^"]+)"\)\s*\)/g;

function routeFiles(): string[] {
  return readdirSync(routesDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => relative(routesDir, join(routesDir, file)).replace(/\.tsx$/, ""))
    .toSorted();
}

function pathFor(file: string): string {
  const segments = file
    .split("/")
    .filter((segment) => segment !== "index")
    .map((segment) => segment.replace(/^\[(.+)\]$/, ":$1"));
  return `/${segments.join("/")}`;
}

describe("app.tsx's route table", () => {
  const entries = [...readFileSync(join(src, "app.tsx"), "utf8").matchAll(ENTRY)].map(
    ([, path, file]) => ({ path, file }),
  );

  it("routes every page file under src/routes once, and nothing else", () => {
    expect(entries.map((entry) => entry.file).toSorted()).toEqual(routeFiles());
  });

  it("gives each page the path its file name names", () => {
    expect(entries.map((entry) => [entry.file, entry.path])).toEqual(
      entries.map((entry) => [entry.file, pathFor(entry.file)]),
    );
  });
});
