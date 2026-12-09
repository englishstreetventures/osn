import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const pluginEntry = join(packageDirectory, "index.ts");

type Diagnostic = {
  message: string;
  code: string;
  filename: string;
};

const fixtures = {
  "zero-gap.ts": `
/** Describes something else entirely. */
/** Describes the constant. */
export const a = 1;
`,
  "blank-gap.ts": `
/** Describes something else entirely. */

/** Describes the constant. */
export const b = 2;
`,
  "three-deep.ts": `
/** One. */
/** Two. */
/** Three. */
export const c = 3;
`,
  "module-block.ts": `/** The module's own block, on line 1. */

/** Describes the constant. */
export const d = 4;
`,
  "module-block-plus-stack.ts": `/** The module's own block, on line 1. */

/** Describes something else entirely. */
/** Describes the constant. */
export const e = 5;
`,
  "single.ts": `
/** Describes the constant. */
export const f = 6;
`,
  "line-comment-above.ts": `
// An ordinary aside.
/** Describes the constant. */
export const g = 7;
`,
  "plain-block-above.ts": `
/* An ordinary aside. */
/** Describes the constant. */
export const h = 8;
`,
  "function-declaration.ts": `
/** Describes something else entirely. */
/** Runs the thing. */
function runThing() {}
`,
  "class-declaration.ts": `
/** Describes something else entirely. */
/** The thing. */
class Thing {}
`,
  "pragma-then-import.ts": `// @vitest-environment happy-dom
/** The module's own block, on line 2 behind the pragma. */
import { x } from "./x";

/** Describes the function. */
function load() {
  return x;
}
`,
} as const;

let fixtureDirectory: string;

function lintFixtures(): Diagnostic[] {
  const result = Bun.spawnSync({
    cmd: [
      "bunx",
      "--bun",
      "oxlint",
      "-c",
      join(fixtureDirectory, "oxlintrc.json"),
      "--format=json",
      ".",
    ],
    cwd: fixtureDirectory,
    stdout: "pipe",
    stderr: "pipe",
  });
  const parsed: { diagnostics?: Diagnostic[] } = JSON.parse(result.stdout.toString());
  return parsed.diagnostics ?? [];
}

function reportedFiles(diagnostics: Diagnostic[]): string[] {
  return [...new Set(diagnostics.map((d) => d.filename.split("/").at(-1) ?? ""))].toSorted();
}

function forFixture(diagnostics: Diagnostic[], name: string): Diagnostic[] {
  return diagnostics.filter((d) => d.filename.endsWith(name));
}

describe("house/no-stacked-doc-block", () => {
  let diagnostics: Diagnostic[];

  beforeAll(() => {
    fixtureDirectory = mkdtempSync(join(tmpdir(), "house-stacked-doc-"));
    writeFileSync(
      join(fixtureDirectory, "oxlintrc.json"),
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        rules: { "house/no-stacked-doc-block": "error" },
        jsPlugins: [{ name: "house", specifier: pluginEntry }],
      }),
    );
    for (const [name, source] of Object.entries(fixtures)) {
      writeFileSync(join(fixtureDirectory, name), source);
    }
    diagnostics = lintFixtures();
  });

  afterAll(() => {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  });

  it("reports a stack whether or not a blank line separates the blocks", () => {
    expect(reportedFiles(diagnostics)).toEqual([
      "blank-gap.ts",
      "class-declaration.ts",
      "function-declaration.ts",
      "module-block-plus-stack.ts",
      "three-deep.ts",
      "zero-gap.ts",
    ]);
  });

  it("reports each stacked declaration once, not once per surplus block", () => {
    expect(diagnostics).toHaveLength(6);
  });

  it("fires on declaration types other than a const export", () => {
    expect(forFixture(diagnostics, "function-declaration.ts")).toHaveLength(1);
    expect(forFixture(diagnostics, "class-declaration.ts")).toHaveLength(1);
  });

  it("counts the blocks in the message", () => {
    const message = diagnostics.find((d) => d.filename.endsWith("three-deep.ts"))?.message;
    expect(message).toContain("3 doc blocks");
  });

  it("exempts a block opening the file, and only that block", () => {
    expect(diagnostics.filter((d) => d.filename.endsWith("module-block.ts"))).toHaveLength(0);
    expect(
      diagnostics.filter((d) => d.filename.endsWith("module-block-plus-stack.ts")),
    ).toHaveLength(1);
  });

  it("passes a module block under a line-1 pragma when an import follows it", () => {
    expect(forFixture(diagnostics, "pragma-then-import.ts")).toHaveLength(0);
  });
});
