import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

setDefaultTimeout(60_000);

const root = join(import.meta.dir, "..", "..");
const SCRIPT = join(root, "scripts", "repeat-changed-tests.ts");
const ARTIFACT = join(root, "test-artifacts", "repeat-changed-tests-vitest.json");
const scratch = mkdtempSync(join(tmpdir(), "repeat-vitest-"));
const verdicts: Record<
  string,
  { readonly exitCode: number | null; readonly said: readonly string[] }
> = {};

afterAll(() => {
  mkdirSync(dirname(ARTIFACT), { recursive: true });
  writeFileSync(ARTIFACT, `${JSON.stringify(verdicts, null, 2)}\n`);
  rmSync(scratch, { recursive: true, force: true });
});

const vitest = (body: string) => `import { expect, test } from "vitest"; ${body}`;

const repeat = (
  name: string,
  tests: Readonly<Record<string, string>>,
  unlisted: Readonly<Record<string, string>> = {},
) => {
  const at = join(scratch, name);
  const pkg = join(at, "pkg");
  mkdirSync(join(pkg, "tests"), { recursive: true });
  symlinkSync(join(root, "shared/temporal/node_modules"), join(pkg, "node_modules"));
  writeFileSync(
    join(pkg, "package.json"),
    JSON.stringify({
      name: "pkg",
      type: "module",
      scripts: {
        test: "bunx --bun vitest --project unit",
        "test:repo": "bunx --bun vitest run --project repo",
      },
    }),
  );
  writeFileSync(
    join(pkg, "vitest.config.ts"),
    `import { defineConfig } from "vitest/config";
export default defineConfig({ test: { projects: [
  { test: { name: "unit", include: ["tests/**/*.test.{ts,tsx}"], exclude: ["tests/repo.test.ts"] } },
  { test: { name: "repo", include: ["tests/repo.test.ts"] } },
] } });`,
  );
  for (const [file, body] of Object.entries({ ...tests, ...unlisted }))
    writeFileSync(join(pkg, "tests", file), body);
  const result = Bun.spawnSync(
    [process.execPath, SCRIPT, "--tier", "unit", "--rounds", "4", "--build-command", "true"],
    {
      cwd: at,
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: "",
        REPEAT_FILES: JSON.stringify({
          unit: Object.keys(tests).map((file) => `pkg/tests/${file}`),
        }),
      },
    },
  );
  const output = result.stdout.toString() + result.stderr.toString();
  const said = output.split("\n").filter((line) => /^::(error|notice)::|^unit: /.test(line));
  verdicts[name] = { exitCode: result.exitCode, said };
  return { exitCode: result.exitCode, output, said };
};

describe("repeat-changed-tests.ts on real Vitest", () => {
  test("files that pass, one only test:repo selects included, pass after every round", () => {
    const { exitCode, output, said } = repeat("passes", {
      "ok.test.ts": vitest('test("ok", () => {});'),
      "repo.test.ts": vitest('test("reads the repo", () => {});'),
    });
    expect(exitCode, output).toBe(0);
    expect(said).toEqual(["unit: 4 of 4 rounds of 2 changed test files, 0 failing"]);
  });

  test("a file the change does not touch neither runs nor counts, one whose name extends a listed file's included", () => {
    const { exitCode, output } = repeat(
      "siblings",
      { "a.test.ts": vitest('test("a", () => {});') },
      {
        "other.test.ts": vitest('test("other", () => { console.log("OTHER RAN"); });'),
        "a.test.tsx": vitest('test("clash", () => { expect(1).toBe(2); });'),
      },
    );
    expect(exitCode, output).toBe(0);
    expect(output).not.toContain("OTHER RAN");
  });

  test("a file whose tests skip themselves after the first run fails", () => {
    const { exitCode, output } = repeat("hides", {
      "hides.test.ts": vitest(
        'import { appendFileSync, readFileSync } from "node:fs"; appendFileSync("../count", "x"); test.skipIf(readFileSync("../count", "utf8").length > 1)("hides", () => {});',
      ),
    });
    expect(exitCode, output).toBe(1);
  });

  test("a file whose tests are all skipped is named, beside one that runs", () => {
    const { exitCode, output, said } = repeat("skipped", {
      "ok.test.ts": vitest('test("ok", () => {});'),
      "later.test.ts": vitest('test.skip("later", () => {});'),
    });
    expect(exitCode, output).toBe(0);
    expect(said).toContain("::notice::Not repeated, no test ran: pkg/tests/later.test.ts");
  });

  test("a test that fails its first run only fails, with its count", () => {
    const { exitCode, output, said } = repeat("flaky", {
      "flaky.test.ts": vitest(
        `import { appendFileSync, readFileSync } from "node:fs"; test("settles", () => { appendFileSync("../count", "x"); expect(readFileSync("../count", "utf8").length).not.toBe(1); });`,
      ),
    });
    expect(exitCode, output).toBe(1);
    expect(said.join("\n")).toContain("pkg/tests/flaky.test.ts > settles — failed 1 of 4 runs");
  });

  test("a file that throws on load, and an error outside every test, each fail", () => {
    const crash = repeat("crash", { "crash.test.ts": 'throw new Error("boom at load");' });
    expect(crash.exitCode, crash.output).toBe(1);
    const late = repeat("late", {
      "late.test.ts": vitest(
        'test("a", () => { setTimeout(() => { throw new Error("late"); }, 0); }); test("b", () => new Promise((done) => setTimeout(done, 50)));',
      ),
    });
    expect(late.exitCode, late.output).toBe(1);
  });
});
