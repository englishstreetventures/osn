import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pluginEntry = join(dirname(dirname(fileURLToPath(import.meta.url))), "index.ts");

const FULL = 'it("a", () => {});\n';

const reported = {
  "empty.test.ts": "",
  "commented-out.test.ts": 'export {};\n// it("a", () => {});\n',
  "regex-test-call.test.ts": 'export const ok = /x/.test("x");\n',
  "bare-describe.test.ts": `${FULL}describe("b", () => {});\n`,
  "set-up-only.test.ts": `${FULL}describe("b", () => {
  const made = make();
  beforeEach(() => { made.reset(); });
});\n`,
  "helper-in-a-hook.test.ts": `${FULL}describe("b", () => { beforeEach(() => { seed(); }); });\n`,
  "only-a-helper-left.test.ts":
    "function open() { connect(); }\nconst shut = () => { close(); };\n",
  "function-callback.test.ts": `${FULL}describe("b", function () { const x = 1; });\n`,
  "describe-each.test.ts": `${FULL}describe.each([1, 2])("b %s", (n) => { const x = n; });\n`,
  "nested.test.ts": `describe("a", () => { ${FULL} describe("b", () => {}); });\n`,
  "beside-a-full-one.test.ts": `describe("a", () => { ${FULL} });\ndescribe("b", () => {});\n`,
} as const;

const passed = {
  "plain.test.ts": FULL,
  "bun-test-name.test.ts": 'test.skip("a", () => {});\n',
  "each.test.ts": 'it.each([1])("a %s", () => {});\n',
  "tagged-each.test.ts": "it.each`a\n${1}`('a', () => {});\n",
  "effect.test.ts": 'describe("a", () => { it.effect("b", () => run); });\n',
  "effect-alias.test.ts": 'describe("a", () => { effectIt.effect("b", () => run); });\n',
  "in-a-loop.test.ts": `describe("a", () => { for (const n of [1]) { ${FULL} } });\n`,
  "helper.test.ts": 'describe("a", () => { storageContract(() => open()); });\n',
  "helper-in-a-loop.test.ts":
    'describe("a", () => { DRIVERS.forEach((d) => { contract(d); }); });\n',
  "nested-only.test.ts": `describe("a", () => { describe("b", () => { ${FULL} }); });\n`,
} as const;

let directory: string;
let files: Record<string, number>;

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "house-empty-suite-"));
  writeFileSync(
    join(directory, "oxlintrc.json"),
    JSON.stringify({
      plugins: [],
      categories: { correctness: "off" },
      rules: { "house/no-empty-suite": "error" },
      jsPlugins: [{ name: "house", specifier: pluginEntry }],
    }),
  );
  for (const [name, source] of Object.entries({ ...reported, ...passed })) {
    writeFileSync(join(directory, name), source);
  }
  const { stdout } = Bun.spawnSync({
    cmd: ["bunx", "--bun", "oxlint", "-c", "oxlintrc.json", "--format=json", "."],
    cwd: directory,
  });
  const { diagnostics } = JSON.parse(stdout.toString()) as {
    diagnostics: { filename: string }[];
  };
  files = {};
  for (const { filename } of diagnostics) {
    const name = filename.split("/").at(-1) ?? "";
    files[name] = (files[name] ?? 0) + 1;
  }
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("house/no-empty-suite", () => {
  it("reports each file or describe that declares no test, once, and no other", () => {
    expect(files).toEqual(Object.fromEntries(Object.keys(reported).map((name) => [name, 1])));
  });
});
