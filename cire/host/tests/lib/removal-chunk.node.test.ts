import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const STATIC_FROM = /^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"(\.[^"]+)"/gm;
const DYNAMIC = /\bimport\("(\.[^"]+)"\)/g;

const resolve = (from: string, target: string): string => {
  const base = join(dirname(from), target.replace(/\?url$/, ""));
  const found = [base, `${base}.ts`, `${base}.tsx`].find(
    (path) => /\.\w+$/.test(path) && existsSync(path),
  );
  if (!found) throw new Error(`${relative(SRC, from)} imports ${target}, which is not a file`);
  return found;
};

const importsOf = (file: string, pattern: RegExp): string[] =>
  [...readFileSync(file, "utf8").matchAll(pattern)].map(([, target]) => resolve(file, target!));

function staticGraph(entry: string): Set<string> {
  const seen = new Set([entry]);
  for (const file of seen) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const next of importsOf(file, STATIC_FROM)) seen.add(next);
  }
  return new Set([...seen].map((file) => relative(SRC, file)));
}

describe("the removal calls' chunk", () => {
  it("loads with the Remove my Cire data screen and not with the dashboard", () => {
    const app = join(SRC, "components/OrganiserApp.tsx");
    const screen = join(SRC, "components/RemoveCireData.tsx");

    const dashboard = staticGraph(app);
    expect(dashboard).toContain("lib/removal-code.ts");
    expect(dashboard).toContain("lib/removal-storage.ts");
    expect(dashboard).not.toContain("lib/account-removal.ts");

    expect(importsOf(app, DYNAMIC)).toContain(screen);
    expect(staticGraph(screen)).toContain("lib/account-removal.ts");
  });
});
