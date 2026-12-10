import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = new URL("../src/", import.meta.url).pathname;
const ROOT = new URL("../../../", import.meta.url).pathname;
const CLI = new URL("../../pr-metrics/index.ts", import.meta.url).pathname;

function staticImports(source: string): string[] {
  const runtime = source.replaceAll(/^\s*(?:import|export)\s+type\s[^;]*;/gm, "");

  return [
    ...runtime.matchAll(/\bfrom\s*["']([^"']+)["']/g),
    ...runtime.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
  ].map((match) => match[1] as string);
}

function resolveFile(base: string): string | null {
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];

  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

function locate(specifier: string, importer: string): string | null {
  if (specifier.startsWith(".")) return resolveFile(resolve(dirname(importer), specifier));
  if (specifier.startsWith("node:") || !specifier.startsWith("@")) return null;

  const [scope, name, ...subpath] = specifier.split("/");

  let search = dirname(importer);
  let linked = join(search, "node_modules", `${scope}/${name}`);
  while (!existsSync(linked) && search.startsWith(ROOT) && search !== ROOT) {
    search = dirname(search);
    linked = join(search, "node_modules", `${scope}/${name}`);
  }
  if (!existsSync(linked)) return null;

  const dir = realpathSync(linked);
  if (dir.includes("/node_modules/")) return null;
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    exports?: Record<string, string>;
  };
  const target = manifest.exports?.[subpath.length > 0 ? `./${subpath.join("/")}` : "."];

  return target === undefined ? null : resolveFile(resolve(dir, target));
}

function walk(entries: string[]): { files: Set<string>; builtins: Map<string, string> } {
  const files = new Set<string>();
  const builtins = new Map<string, string>();
  const queue = [...entries];

  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);

    for (const specifier of staticImports(readFileSync(file, "utf8"))) {
      if (specifier.startsWith("node:")) builtins.set(file, specifier);

      const next = locate(specifier, file);
      if (next !== null) queue.push(next);
    }
  }

  return { files, builtins };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);

    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("the dashboard's module graph stays browser-safe", () => {
  const { files, builtins } = walk(sourceFiles(SRC));

  it("never reaches the pr-metrics CLI entry point", () => {
    expect([...files].filter((file) => file === CLI)).toEqual([]);
  });

  it("statically imports no Node builtin", () => {
    expect([...builtins].map(([file, specifier]) => `${file} → ${specifier}`)).toEqual([]);
  });

  it("walks past a workspace package rather than stopping at it", () => {
    expect([...files].some((file) => file.includes("/shared/ui/src/"))).toBe(true);
  });
});
