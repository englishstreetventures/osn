import { globSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const HOST = join(import.meta.dirname, "..");
const REPO = join(HOST, "..", "..");
const SELF = "tests/repo-inputs.test.ts";

const read = (path: string) => readFileSync(join(HOST, path), "utf8");
const isOutside = (path: string) => relative(HOST, path).startsWith("..");
const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory();
const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();

const listed = /export const READS_REPO = \[([^\]]*)\]/.exec(read("vitest.config.ts"))?.[1] ?? "";
const READS_REPO = [...listed.matchAll(/"([^"]+)"/g)].map((path) => path[1]!);

function waysOut(test: string): string[] {
  const source = read(test);
  const here = join(HOST, dirname(test));
  const literals = [...source.matchAll(/["'`](\.\.\/[^"'`\n]*)["'`]/g)].map((path) => path[1]!);
  const climbs = [...source.matchAll(/import\.meta\.dirname((?:,\s*"\.\.")+)/g)].map((climb) =>
    climb[1]!.replaceAll(/[\s,"]+/g, "/").slice(1),
  );
  return [...literals, ...climbs].map((path) => join(here, path)).filter(isOutside);
}

function outsideInputs(test: string): string[] {
  const names = [...read(test).matchAll(/"([\w.@-]*\w[\w./@-]*)"/g)].map((name) => name[1]!);
  const found = waysOut(test).flatMap((out) => {
    if (isFile(out)) return [out];
    const paths = names.map((name) => join(out, name)).filter(isOutside);
    return paths.flatMap((path) => {
      if (isFile(path)) return [path];
      if (!isFolder(path)) return [];
      const packageSource = join(path, "src");
      return [`${isFolder(packageSource) ? packageSource : path}/**`];
    });
  });
  const trees = found.filter((path) => path.endsWith("/**")).map((path) => path.slice(0, -2));
  return found
    .filter((path) => path.endsWith("/**") || !trees.some((tree) => path.startsWith(tree)))
    .map((path) => relative(REPO, path));
}

const turbo = JSON.parse(read("turbo.json").replaceAll(/^\s*\/\/.*$/gm, "")) as {
  tasks: Record<string, { inputs?: string[]; dependsOn?: string[] }>;
};

describe("the tests that read another package's files rerun when one of them changes", () => {
  it("every file and folder they name, and no other, is an input of test:repo", () => {
    const readers = READS_REPO.filter((test) => test !== SELF);
    expect(readers.length).toBeGreaterThan(0);
    expect(readers.filter((test) => outsideInputs(test).length === 0)).toEqual([]);
    const inputs = turbo.tasks["test:repo"]!.inputs!;
    expect(inputs.slice(0, 2)).toEqual(["$TURBO_DEFAULT$", "!**/*.md"]);
    expect(inputs.slice(2)).toEqual(
      [...new Set(readers.flatMap(outsideInputs))].toSorted().map((path) => `$TURBO_ROOT$/${path}`),
    );
  });

  it("test waits for test:repo", () => {
    expect(turbo.tasks.test!.dependsOn).toContain("test:repo");
  });

  it("every file outside the browser tier whose paths leave the package is one of them", () => {
    const files = globSync("tests/**/*.{ts,tsx}", { cwd: HOST }).filter(
      (file) => !file.includes(".browser.test.") && file !== SELF,
    );
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((file) => waysOut(file).length > 0).toSorted()).toEqual(
      READS_REPO.filter((file) => file !== SELF).toSorted(),
    );
  });
});
