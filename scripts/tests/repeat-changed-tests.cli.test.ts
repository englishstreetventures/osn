import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

setDefaultTimeout(30_000);

const SCRIPT = join(import.meta.dir, "..", "repeat-changed-tests.ts");
const scratch = mkdtempSync(join(tmpdir(), "repeat-changed-tests-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const PASS = 'import { test } from "bun:test"; test("passes", () => {});';
const countTo = (at: string) =>
  `import { appendFileSync, readFileSync } from "node:fs"; appendFileSync(${JSON.stringify(at)}, "x"); const n = readFileSync(${JSON.stringify(at)}, "utf8").length;`;

const repo = (contents: Readonly<Record<string, string>>) => {
  const at = mkdtempSync(join(scratch, "repo-"));
  const all = {
    "package.json": JSON.stringify({ name: "root", scripts: { test: "exit 9" } }),
    "pkg/package.json": JSON.stringify({ name: "pkg", scripts: { test: "bun test" } }),
    ...contents,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(at, path)), { recursive: true });
    writeFileSync(join(at, path), content);
  }
  return at;
};

const run = async (
  at: string,
  tier: string,
  paths: readonly string[],
  ...flags: readonly string[]
) => {
  const summary = join(at, "summary.md");
  const proc = Bun.spawn(
    [process.execPath, SCRIPT, "--tier", tier, "--build-command", "true", ...flags],
    {
      cwd: at,
      env: {
        ...process.env,
        REPEAT_FILES: JSON.stringify({ [tier]: paths }),
        GITHUB_STEP_SUMMARY: summary,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return {
    exitCode: await proc.exited,
    output: out + err,
    summary: existsSync(summary) ? readFileSync(summary, "utf8") : "",
  };
};

describe("repeat-changed-tests.ts", () => {
  test("a test that passes every time passes after every round, and its sibling never runs", async () => {
    const at = repo({
      "pkg/tests/a.test.ts": `${countTo(join(scratch, "a-count"))} ${PASS}`,
      "pkg/tests/sibling.test.ts": `${countTo(join(scratch, "sibling-count"))} ${PASS}`,
    });
    const { exitCode, output } = await run(at, "unit", ["pkg/tests/a.test.ts"], "--rounds", "5");
    expect(exitCode, output).toBe(0);
    expect(output).toContain("5 of 5 rounds");
    expect(readFileSync(join(scratch, "a-count"), "utf8")).toHaveLength(5);
    expect(existsSync(join(scratch, "sibling-count"))).toBe(false);
  });

  test("a test that fails one run in three fails the step, named with its count", async () => {
    const at = repo({});
    mkdirSync(join(at, "pkg/tests"), { recursive: true });
    writeFileSync(
      join(at, "pkg/tests/flaky.test.ts"),
      `${countTo(join(at, "count"))} import { expect, test } from "bun:test"; test("settles", () => { expect(n % 3).not.toBe(0); });`,
    );
    const { exitCode, output, summary } = await run(
      at,
      "unit",
      ["pkg/tests/flaky.test.ts"],
      "--rounds",
      "6",
      "--copies",
      "1",
    );
    expect(exitCode, output).toBe(1);
    for (const text of [output, summary]) {
      expect(text).toContain("pkg/tests/flaky.test.ts");
      expect(text).toContain("settles");
      expect(text).toContain("failed 2 of 6 runs");
    }
  });

  test("a test that fails only beside a copy of itself is found, and said to pass alone", async () => {
    const at = repo({
      "pkg/tests/lock.test.ts": `import { expect, test } from "bun:test"; import { mkdirSync, rmdirSync } from "node:fs";
        test("has the lock", async () => { let held = false; try { mkdirSync("lock"); held = true; } catch {} await Bun.sleep(1500); if (held) rmdirSync("lock"); expect(held).toBe(true); });`,
    });
    const { exitCode, output } = await run(at, "unit", ["pkg/tests/lock.test.ts"], "--rounds", "4");
    expect(exitCode, output).toBe(1);
    expect(output).toContain("only beside other copies");
  });

  test("a file that throws as it loads fails, alone or next to one that passes", async () => {
    const at = repo({
      "pkg/tests/crash.test.ts": 'throw new Error("boom at load");',
      "pkg/tests/ok.test.ts": PASS,
    });
    for (const paths of [
      ["pkg/tests/crash.test.ts"],
      ["pkg/tests/crash.test.ts", "pkg/tests/ok.test.ts"],
    ]) {
      const { exitCode, output } = await run(at, "unit", paths, "--rounds", "2");
      expect(exitCode, output).toBe(1);
      expect(output).toContain("boom at load");
    }
  });

  test("a file whose tests are skipped, or that its script leaves out, is named as not repeated beside one that ran", async () => {
    const at = repo({
      "pkg/package.json": JSON.stringify({
        name: "pkg",
        scripts: { test: "bun test --path-ignore-patterns='tests/d1.test.ts'" },
      }),
      "pkg/tests/d1.test.ts": PASS,
      "pkg/tests/skipped.test.ts": 'import { test } from "bun:test"; test.skip("later", () => {});',
      "pkg/tests/ok.test.ts": PASS,
    });
    const both = await run(
      at,
      "unit",
      ["pkg/tests/d1.test.ts", "pkg/tests/skipped.test.ts", "pkg/tests/ok.test.ts"],
      "--rounds",
      "2",
    );
    expect(both.exitCode, both.output).toBe(0);
    expect(both.output).toContain("::notice::Not repeated, no test ran: pkg/tests/d1.test.ts");
    expect(both.output).toContain("::notice::Not repeated, no test ran: pkg/tests/skipped.test.ts");
    expect(both.output).not.toContain("no test ran: pkg/tests/ok.test.ts");
    const alone = await run(at, "unit", ["pkg/tests/d1.test.ts"], "--rounds", "2");
    expect(alone.exitCode, alone.output).toBe(0);
    expect(alone.output).toContain("::notice::Not repeated, no test ran: pkg/tests/d1.test.ts");
  });

  test("a file only `test:repo` selects runs through it", async () => {
    const at = repo({
      "pkg/package.json": JSON.stringify({
        name: "pkg",
        scripts: {
          test: "bun test --path-ignore-patterns='tests/repo.test.ts'",
          "test:repo": "bun test",
        },
      }),
      "pkg/tests/repo.test.ts": `${countTo(join(scratch, "repo-count"))} ${PASS}`,
    });
    const { exitCode, output } = await run(at, "unit", ["pkg/tests/repo.test.ts"], "--rounds", "3");
    expect(exitCode, output).toBe(0);
    expect(output).not.toContain("Not repeated");
    expect(readFileSync(join(scratch, "repo-count"), "utf8")).toHaveLength(3);
  });

  test("a scripts/ file runs under bun test from the root, and a file outside every package is named, never given to the root's script", async () => {
    const at = repo({
      "scripts/tests/x.test.ts": PASS,
      ".claude/mods/m/tests/y.test.ts": PASS,
    });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["scripts/tests/x.test.ts", ".claude/mods/m/tests/y.test.ts"],
      "--rounds",
      "2",
    );
    expect(exitCode, output).toBe(0);
    expect(output).toContain("Not repeated, no test ran: .claude/mods/m/tests/y.test.ts");
    expect(output).not.toContain("no test ran: scripts/tests/x.test.ts");
  });

  test("a run past its limit is cut and counted as failed", async () => {
    const at = repo({
      "pkg/tests/hang.test.ts":
        'import { test } from "bun:test"; test("hangs", async () => { await Bun.sleep(60_000); }, 90_000);',
    });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/hang.test.ts"],
      "--rounds",
      "1",
      "--cut-seconds",
      "2",
    );
    expect(exitCode, output).toBe(1);
    expect(output).toContain("cut at its 2 s limit");
  });

  test("the time cap ends after a whole round, passes, and says how many rounds ran", async () => {
    const at = repo({ "pkg/tests/a.test.ts": PASS });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/a.test.ts"],
      "--rounds",
      "10",
      "--cap-seconds",
      "0",
    );
    expect(exitCode, output).toBe(0);
    expect(output).toContain("1 of 10 rounds");
  });

  test("a failed dependency build fails as a build, before any test runs", async () => {
    const at = repo({ "pkg/tests/a.test.ts": `${countTo(join(scratch, "built"))} ${PASS}` });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/a.test.ts"],
      "--build-command",
      "false",
    );
    expect(exitCode, output).toBe(1);
    expect(output).toContain("the packages these tests import did not build");
    expect(existsSync(join(scratch, "built"))).toBe(false);
  });

  const launcher = (body: string) => ({
    "tools/e2e/package.json": JSON.stringify({ name: "e2e", scripts: { e2e: "bun launcher.ts" } }),
    "tools/e2e/launcher.ts": `import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
      const root = "../..";
      appendFileSync(root + "/runs", "x"); const n = readFileSync(root + "/runs", "utf8").length;
      rmSync(root + "/e2e-artifacts", { recursive: true, force: true }); mkdirSync(root + "/e2e-artifacts");
      const results = (status: string) => writeFileSync(root + "/e2e-artifacts/results.json", JSON.stringify({ flows: [{ flow: "opens the invite", status }] }));
      ${body}`,
    "tools/e2e/tests/flows/a.flow.ts": "",
  });

  test("a flow that fails its first run and then passes fails the step and keeps the failed run's artifacts", async () => {
    const at = repo(
      launcher('results(n === 1 ? "failed" : "passed"); process.exit(n === 1 ? 1 : 0);'),
    );
    const { exitCode, output } = await run(at, "e2e", ["tools/e2e/tests/flows/a.flow.ts"]);
    expect(exitCode, output).toBe(1);
    expect(output).toContain("opens the invite");
    expect(output).toContain("failed 1 of 3 runs");
    expect(readFileSync(join(at, "repeat-e2e-artifacts/run-1/results.json"), "utf8")).toContain(
      "failed",
    );
    expect(existsSync(join(at, "repeat-e2e-artifacts/run-3/results.json"))).toBe(true);
  });

  test("a stack that never starts is said to be that, not a failed flow", async () => {
    const at = repo(launcher("process.exit(1);"));
    const { exitCode, output } = await run(at, "e2e", ["tools/e2e/tests/flows/a.flow.ts"]);
    expect(exitCode, output).toBe(1);
    expect(output).toContain("the stack did not start");
  });

  test("no files for the tier, or a file list that does not parse, fails", async () => {
    const at = repo({});
    expect((await run(at, "unit", [])).exitCode).toBe(1);
    const broken = Bun.spawnSync([process.execPath, SCRIPT, "--tier", "unit"], {
      cwd: at,
      env: { ...process.env, REPEAT_FILES: "{" },
    });
    expect(broken.exitCode).toBe(1);
  });
});
