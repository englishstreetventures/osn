import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");

const CHECKED_BY_TYPES: ReadonlySet<string> = new Set(["cire/api/tests/services/invite.test.ts"]);

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

const emptiness = (file: string, source: string): string | null => {
  const code = transpilers[file.endsWith("x") ? "tsx" : "ts"].transformSync(source);
  if (!/\b(?:it|test)(?:\.\w+)*\s*[(`]/i.test(code)) return "holds no test";
  return /\bdescribe(?:\.\w+)*\((?:[^()]|\([^()]*\))*=>\s*\{\s*\}\s*\)/.test(code)
    ? "has a describe with no test"
    : null;
};

test("an empty file, a commented-out test and an empty describe are each caught", () => {
  const full = 'import { it } from "vitest";\nit("a", () => {});\n';
  expect(emptiness("a.test.ts", full)).toBeNull();
  expect(emptiness("a.test.ts", 'it.effect("a", () => {});')).toBeNull();
  expect(emptiness("a.test.ts", "")).toBe("holds no test");
  expect(emptiness("a.test.ts", 'export {};\n// it("a", () => {});')).toBe("holds no test");
  expect(emptiness("a.test.ts", `${full}describe("b", () => {\n  // it("c", () => {});\n});`)).toBe(
    "has a describe with no test",
  );
});

test("every test file of a package on `bun test` holds a test, which Bun does not check", () => {
  const packages = ["*/*/package.json", "tools/oxlint/*/package.json"]
    .flatMap((pattern) => Array.from(new Bun.Glob(pattern).scanSync(root)))
    .filter((path) => {
      const { scripts } = JSON.parse(readFileSync(join(root, path), "utf8")) as {
        scripts?: Record<string, string>;
      };
      return /\bbun test\b/.test(scripts?.test ?? "");
    })
    .map((path) => path.slice(0, -"/package.json".length));
  expect(packages.length).toBeGreaterThanOrEqual(19);
  const files = packages.flatMap((dir) =>
    [...new Bun.Glob("tests/**/*.test.{ts,tsx}").scanSync(join(root, dir))].map(
      (file) => `${dir}/${file}`,
    ),
  );
  const empty = files.flatMap((file) => {
    const why = CHECKED_BY_TYPES.has(file)
      ? null
      : emptiness(file, readFileSync(join(root, file), "utf8"));
    return why === null ? [] : [`${file} ${why}`];
  });
  expect(empty).toEqual([]);
});
