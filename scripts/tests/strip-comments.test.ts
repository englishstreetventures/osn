import { afterEach, beforeEach, expect, test as bunTest } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../strip-comments.ts", import.meta.url).pathname;
const OXLINT = new URL("../../node_modules/oxlint/bin/oxlint", import.meta.url).pathname;
const test = bunTest.skipIf(!existsSync(OXLINT));
const DISABLE = ["oxlint", "disable", "next", "line"].join("-");

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "strip-comments-"));
  writeFileSync(
    join(root, "oxlintrc.json"),
    `{\n  // a comment, as the real config has\n  "ignorePatterns": ["vendor/**"]\n}\n`,
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, text: string): string {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function run(...args: readonly string[]): { code: number; out: string } {
  const result = Bun.spawnSync(["bun", SCRIPT, "--root", root, ...args], {
    cwd: root,
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString() + result.stderr.toString(),
  };
}

function strip(path: string, text: string): string {
  const file = write(path, text);
  const { code, out } = run(path);
  expect({ code, out }).toMatchObject({ code: 0 });
  return readFileSync(file, "utf8");
}

test("removes a whole-line comment with its newline", () => {
  expect(strip("a.ts", "const a = 1;\n// prose\nconst b = 2;\n")).toBe(
    "const a = 1;\nconst b = 2;\n",
  );
});

test("keeps code before a trailing comment and drops the trailing space", () => {
  expect(strip("a.ts", "const a = 1; // prose\n")).toBe("const a = 1;\n");
});

test("removes a multi-line doc block on an unexported declaration", () => {
  expect(strip("a.ts", "/**\n * prose\n */\nconst a = 1;\nexport { };\n")).toBe(
    "const a = 1;\nexport { };\n",
  );
});

test("joins the tokens around an inline block comment with one space", () => {
  expect(strip("a.ts", "const a = f(1, /* prose */ 2);\n")).toBe("const a = f(1, 2);\n");
});

test("removes a JSX comment container on its own line and inline", () => {
  const out = strip(
    "a.tsx",
    "export const A = () => (\n  <div>\n    {/* prose */}\n    <span>x</span>{/* more */}\n  </div>\n);\n",
  );
  expect(out).toBe("export const A = () => (\n  <div>\n    <span>x</span>\n  </div>\n);\n");
});

test("lands offsets right after non-ASCII text", () => {
  expect(strip("a.ts", 'const a = "é—ü"; // prose\nconst b = "—"; /* x */\n')).toBe(
    'const a = "é—ü";\nconst b = "—";\n',
  );
});

test("keeps directives, allowed prefixes, exported TSDoc and licence headers", () => {
  const text = [
    "#!/usr/bin/env bun",
    "/* Upstream header.",
    " * @license MIT */",
    `// ${DISABLE} no-console`,
    "console.log(1);",
    "// @ts-expect-error",
    "const a: number = 'x';",
    "// WARNING: order matters",
    "// DEFER: bounded until englishstreetventures/osn#1 lands.",
    "/** Documented export. */",
    "export const b = a;",
    "",
  ].join("\n");
  expect(strip("a.ts", text)).toBe(text);
});

test("leaves comment markers inside strings and templates alone", () => {
  const text = 'export const a = "// not a comment";\nexport const b = `/* nor ${a} this */`;\n';
  expect(strip("a.ts", text)).toBe(text);
});

test("leaves a file with no reports byte-identical", () => {
  const text = "export const a = 1;\r\n\r\n\r\nexport const b = 2;";
  expect(strip("a.ts", text)).toBe(text);
});

test("collapses the blank-line pair a removed comment leaves", () => {
  expect(strip("a.ts", "const a = 1;\n\n// prose\n\nexport { a };\n")).toBe(
    "const a = 1;\n\nexport { a };\n",
  );
});

test("leaves no blank first line when the opening block goes", () => {
  expect(strip("a.ts", "/* prose */\n\nexport const a = 1;\n")).toBe("export const a = 1;\n");
});

test("is idempotent", () => {
  const once = strip("a.ts", "const a = 1; // x\n/* y */\nexport { a };\n");
  const file = join(root, "a.ts");
  expect(run("a.ts").code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(once);
});

test("refuses a file holding a pragma the rule reports, and leaves it untouched", () => {
  const env = "// @vitest-environment happy-dom\n// prose\nexport const a = 1;\n";
  const refresh = "/* @refresh reload */\n// prose\nexport const b = 1;\n";
  const envFile = write("tests/a.test.ts", env);
  const refreshFile = write("src/index.tsx", refresh);
  const { code, out } = run("tests", "src");
  expect(code).toBe(1);
  expect(out).toContain("tests/a.test.ts");
  expect(out).toContain("src/index.tsx");
  expect(readFileSync(envFile, "utf8")).toBe(env);
  expect(readFileSync(refreshFile, "utf8")).toBe(refresh);
});

test("leaves an empty block that still parses", () => {
  const out = strip(
    "a.ts",
    "export function f() {\n  try {\n    f();\n  } catch {\n    /* ignore */\n  }\n}\n",
  );
  expect(out).toBe("export function f() {\n  try {\n    f();\n  } catch {\n  }\n}\n");
  expect(() => new Bun.Transpiler({ loader: "ts" }).transformSync(out)).not.toThrow();
});

test("skips files under the root config's ignorePatterns", () => {
  const text = "// prose\nexport const a = 1;\n";
  const file = write("vendor/lib.ts", text);
  write("a.ts", "export const a = 1;\n");
  expect(run(".").code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(text);
});

test("--dry-run reports file, line and text and changes nothing", () => {
  const text = "const a = 1;\n// first line\n// second\nexport { a };\n";
  const file = write("a.ts", text);
  const report = join(root, "report.tsv");
  expect(run("--dry-run", report, "a.ts").code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(text);
  expect(readFileSync(report, "utf8")).toBe("a.ts\t2\tfirst line\na.ts\t3\tsecond\n");
});
