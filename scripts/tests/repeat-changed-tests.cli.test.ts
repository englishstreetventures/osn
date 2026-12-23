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

  test.each([
    ["on Linux", "The following filters did not match any test files:"],
    ["on macOS", 'The following filters did not match any test files in --cwd="/a b/pkg":'],
    ["for one path", 'Test filter "./tests/a.test.ts" had no matches in --cwd="/a b/pkg"'],
  ])("bun's words for no match %s make a notice, not a failure", async (_, words) => {
    const at = repo({
      "pkg/package.json": JSON.stringify({ name: "pkg", scripts: { test: "sh words.sh" } }),
      "pkg/words.sh": `printf '%s\\n' 'bun test v1.4.5' '${words}'; exit 1`,
      "pkg/tests/a.test.ts": PASS,
    });
    const { exitCode, output } = await run(at, "unit", ["pkg/tests/a.test.ts"], "--rounds", "2");
    expect(exitCode, output).toBe(0);
    expect(output).toContain("::notice::Not repeated, no test ran: pkg/tests/a.test.ts");
  });

  test("commands a test prints reach the log as text, never as GitHub commands", async () => {
    const at = repo({
      "pkg/tests/prints.test.ts":
        'import { test } from "bun:test"; test("prints", () => { console.log("::error::from the test"); console.log("::endgroup::"); throw new Error("boom"); });',
    });
    const { output } = await run(at, "unit", ["pkg/tests/prints.test.ts"], "--rounds", "1");
    const lines = output.split("\n");
    const stop = lines.findIndex((line) => line.startsWith("::stop-commands::"));
    const token = lines[stop]?.slice("::stop-commands::".length) ?? "";
    expect(token.length).toBeGreaterThan(20);
    const printed = lines.findIndex((line) => line === "::error::from the test");
    expect(printed).toBeGreaterThan(stop);
    expect(lines.indexOf(`::${token}::`)).toBeGreaterThan(printed);
    expect(lines.lastIndexOf("::endgroup::")).toBeGreaterThan(lines.indexOf(`::${token}::`));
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

  test("a suite that was cut is not run again, and the other suite keeps its rounds", async () => {
    const at = repo({
      "pkg/tests/hang.test.ts": `${countTo(join(scratch, "hang-count"))} import { test } from "bun:test"; test("hangs", async () => { await Bun.sleep(60_000); }, 90_000);`,
      "other/package.json": JSON.stringify({ name: "other", scripts: { test: "bun test" } }),
      "other/tests/ok.test.ts": `${countTo(join(scratch, "beside-count"))} ${PASS}`,
    });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/hang.test.ts", "other/tests/ok.test.ts"],
      "--rounds",
      "4",
      "--cut-seconds",
      "2",
    );
    expect(exitCode, output).toBe(1);
    expect(readFileSync(join(scratch, "hang-count"), "utf8")).toHaveLength(1);
    expect(readFileSync(join(scratch, "beside-count"), "utf8")).toHaveLength(4);
    expect(output).toContain("failed 1 of 1 runs");
  });

  test("the deadline ends a first round that has not finished, fails, and still writes the summary", async () => {
    const at = repo({
      "pkg/tests/slow.test.ts":
        'import { test } from "bun:test"; test("slow", async () => { await Bun.sleep(60_000); }, 90_000);',
    });
    const { exitCode, output, summary } = await run(
      at,
      "unit",
      ["pkg/tests/slow.test.ts"],
      "--deadline-seconds",
      "2",
    );
    expect(exitCode, output).toBe(1);
    expect(output).toContain("the job's time ran out");
    expect(summary).toContain("the job's time ran out");
  });

  test("the deadline in a later round is a notice, not a failure", async () => {
    const at = repo({
      "pkg/tests/later.test.ts": `${countTo(join(scratch, "later-count"))} import { test } from "bun:test"; test("slow later", async () => { if (n > 1) await Bun.sleep(60_000); }, 90_000);`,
    });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/later.test.ts"],
      "--copies",
      "1",
      "--deadline-seconds",
      "3",
    );
    expect(exitCode, output).toBe(0);
    expect(output).toContain("1 of 10 rounds");
  });

  test("a test that has failed every one of four runs is not run again", async () => {
    const at = repo({
      "pkg/tests/broken.test.ts": `${countTo(join(scratch, "broken-count"))} import { expect, test } from "bun:test"; test("is broken", () => { expect(1).toBe(2); });`,
    });
    const { exitCode, output } = await run(at, "unit", ["pkg/tests/broken.test.ts"]);
    expect(exitCode, output).toBe(1);
    expect(output).toContain("failed 4 of 4 runs");
    expect(readFileSync(join(scratch, "broken-count"), "utf8")).toHaveLength(4);
  });

  test("a directory that starts with a dash is a path to the runner, so its sibling does not run", async () => {
    const at = repo({
      "pkg/--bail/tests/a.test.ts": PASS,
      "pkg/tests/sibling.test.ts": `${countTo(join(scratch, "dash-sibling"))} ${PASS}`,
    });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/--bail/tests/a.test.ts"],
      "--rounds",
      "1",
    );
    expect(exitCode, output).toBe(0);
    expect(existsSync(join(scratch, "dash-sibling"))).toBe(false);
  });

  test("a test's name reaches the summary as text, not Markdown", async () => {
    const at = repo({
      "pkg/tests/name.test.ts":
        'import { expect, test } from "bun:test"; test("draws <img src=x> and ```", () => { expect(1).toBe(2); });',
    });
    const { summary } = await run(at, "unit", ["pkg/tests/name.test.ts"], "--rounds", "1");
    expect(summary).toMatch(/^````text\n[\s\S]*draws <img src=x> and ```[\s\S]*\n````$/m);
  });

  test("a time cap already spent ends after the first round, passes, and says how many rounds ran", async () => {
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
      writeFileSync(root + "/argv", JSON.stringify(process.argv.slice(2)));
      const results = (status: string) => writeFileSync(root + "/e2e-artifacts/results.json", JSON.stringify({ flows: [{ flow: "opens the invite", status }] }));
      ${body}`,
    "tools/e2e/tests/flows/opens the invite.flow.ts": "",
  });

  test("a flow that fails its first run and then passes fails the step and keeps the failed run's artifacts", async () => {
    const at = repo(
      launcher('results(n === 1 ? "failed" : "passed"); process.exit(n === 1 ? 1 : 0);'),
    );
    const { exitCode, output } = await run(at, "e2e", [
      "tools/e2e/tests/flows/opens the invite.flow.ts",
    ]);
    expect(exitCode, output).toBe(1);
    expect(output).toContain("opens the invite");
    expect(output).toContain("failed 1 of 3 runs");
    expect(readFileSync(join(at, "repeat-e2e-artifacts/run-1/results.json"), "utf8")).toContain(
      "failed",
    );
    expect(existsSync(join(at, "repeat-e2e-artifacts/run-3/results.json"))).toBe(true);
  });

  test("a flow run that is cut stops the apps its launcher started in groups of their own", async () => {
    const at = repo(
      launcher(`const { spawn } = await import("node:child_process");
      const app = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
      writeFileSync(root + "/app-pid", String(app.pid));
      process.on("SIGTERM", () => { setTimeout(() => { process.kill(-(app.pid ?? 0), "SIGKILL"); process.exit(1); }, 500); });
      await Bun.sleep(60_000);`),
    );
    const { exitCode, output } = await run(
      at,
      "e2e",
      ["tools/e2e/tests/flows/opens the invite.flow.ts"],
      "--cut-seconds",
      "3",
    );
    expect(exitCode, output).toBe(1);
    const pid = Number(readFileSync(join(at, "app-pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  test("a file that ran once and then runs no test fails the run it missed", async () => {
    const at = repo({
      "pkg/tests/exits.test.ts": `${countTo(join(scratch, "exits-count"))} import { expect, test } from "bun:test"; test("leaves", () => { if (n > 1) process.exit(0); }); test("is broken later", () => { expect(n).toBe(1); });`,
      "pkg/tests/skips.test.ts": `${countTo(join(scratch, "skips-count"))} import { test } from "bun:test"; test.skipIf(n > 1)("hides", () => {});`,
    });
    for (const file of ["pkg/tests/exits.test.ts", "pkg/tests/skips.test.ts"]) {
      const { exitCode, output } = await run(at, "unit", [file], "--rounds", "3", "--copies", "1");
      expect(exitCode, output).toBe(1);
      expect(output).toMatch(new RegExp(`${file}: .*failed 2 of 3 runs`));
    }
  });

  test("a run that exits 0 and writes no report fails", async () => {
    const at = repo({
      "pkg/tests/exits.test.ts":
        'import { expect, test } from "bun:test"; test("leaves", () => { process.exit(0); }); test("is broken", () => { expect(1).toBe(2); });',
      "pkg/tests/ok.test.ts": PASS,
    });
    const paths = ["pkg/tests/exits.test.ts", "pkg/tests/ok.test.ts"];
    const { exitCode, output } = await run(at, "unit", paths, "--rounds", "1");
    expect(exitCode, output).toBe(1);
    expect(output).toContain("exited 0 and wrote no report");
  });

  test.each([
    ["on load", 'const phrase = "No test files found";\nthrow new Error("boom " + phrase.length);'],
    ["on load, in its message", 'throw new Error("boom\\nNo test files found");'],
    [
      "in a test",
      'import { test } from "bun:test"; test("prints", () => { console.log("No test files found"); throw new Error("boom"); });',
    ],
  ])("a file that prints a runner's own no-match words and throws %s fails", async (_, body) => {
    const at = repo({ "pkg/tests/words.test.ts": body });
    const { exitCode, output } = await run(
      at,
      "unit",
      ["pkg/tests/words.test.ts"],
      "--rounds",
      "1",
    );
    expect(exitCode, output).toBe(1);
  });

  test("a crash is said to name no failing test, and an unrun file is in the summary", async () => {
    const at = repo({
      "pkg/tests/crash.test.ts": 'throw new Error("boom at load");',
      ".claude/mods/m/tests/y.test.ts": PASS,
    });
    const paths = ["pkg/tests/crash.test.ts", ".claude/mods/m/tests/y.test.ts"];
    const { output, summary } = await run(at, "unit", paths, "--rounds", "1");
    expect(output).toContain("without naming a failing test");
    expect(summary).toContain("Not repeated, no test ran: .claude/mods/m/tests/y.test.ts");
  });

  test("a file only `test:alchemy` selects runs through it", async () => {
    const at = repo({
      "pkg/package.json": JSON.stringify({
        name: "pkg",
        scripts: {
          test: "bun test --path-ignore-patterns='tests/stack.test.ts'",
          "test:alchemy": "bun test",
        },
      }),
      "pkg/tests/stack.test.ts": `${countTo(join(scratch, "alchemy-count"))} ${PASS}`,
    });
    const { output } = await run(at, "unit", ["pkg/tests/stack.test.ts"], "--rounds", "2");
    expect(output).not.toContain("Not repeated");
    expect(readFileSync(join(scratch, "alchemy-count"), "utf8")).toHaveLength(2);
  });

  test("a unit file runs ten times, and a browser file ten times through test:browser", async () => {
    const at = repo({
      "pkg/package.json": JSON.stringify({
        name: "pkg",
        scripts: { test: "bun test", "test:browser": "bun test" },
      }),
      "web/package.json": JSON.stringify({
        name: "web",
        scripts: { test: "exit 9", "test:browser": "bun test" },
      }),
      "pkg/tests/unit.test.ts": `${countTo(join(scratch, "unit-ten"))} ${PASS}`,
      "web/tests/page.browser.test.ts": `${countTo(join(scratch, "browser-ten"))} ${PASS}`,
    });
    const unit = await run(at, "unit", ["pkg/tests/unit.test.ts"]);
    expect(unit.output).toContain("10 of 10 rounds");
    expect(readFileSync(join(scratch, "unit-ten"), "utf8")).toHaveLength(10);
    const browser = await run(at, "browser", ["web/tests/page.browser.test.ts"]);
    expect(browser.exitCode, browser.output).toBe(0);
    expect(browser.output).toContain("10 of 10 rounds");
    expect(readFileSync(join(scratch, "browser-ten"), "utf8")).toHaveLength(10);
  });

  test.each(["cire/invites", "tools/oxlint/house"])(
    "%s, a real package, runs its copies one at a time",
    async (dir) => {
      expect(existsSync(join(import.meta.dir, "..", "..", dir, "package.json"))).toBe(true);
      const at = repo({
        [`${dir}/package.json`]: JSON.stringify({ name: "alone", scripts: { test: "bun test" } }),
        [`${dir}/tests/lock.test.ts`]: `import { expect, test } from "bun:test"; import { mkdirSync, rmdirSync } from "node:fs";
          test("has the lock", async () => { mkdirSync("lock"); await Bun.sleep(400); rmdirSync("lock"); });`,
      });
      const { exitCode, output } = await run(
        at,
        "unit",
        [`${dir}/tests/lock.test.ts`],
        "--rounds",
        "4",
      );
      expect(exitCode, output).toBe(0);
    },
  );

  test("--base lists the committed changes itself, from a subdirectory too, and refuses an unknown ref", () => {
    const at = repo({ "sub/keep": "" });
    const git = (...args: string[]) => {
      const flags = ["user.name=t", "user.email=t@example.com", "commit.gpgsign=false"];
      const result = Bun.spawnSync(["git", ...flags.flatMap((flag) => ["-c", flag]), ...args], {
        cwd: at,
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    };
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "--no-verify", "-m", "one");
    mkdirSync(join(at, "pkg/tests"), { recursive: true });
    writeFileSync(
      join(at, "pkg/tests/bad.test.ts"),
      'import { expect, test } from "bun:test"; test("bad", () => { expect(1).toBe(2); });',
    );
    git("add", ".");
    git("commit", "-q", "--no-verify", "-m", "two");
    const from = (cwd: string, base: string) => {
      const result = Bun.spawnSync(
        [
          process.execPath,
          SCRIPT,
          "--tier",
          "unit",
          "--rounds",
          "1",
          "--build-command",
          "true",
        ].concat(["--base", base]),
        { cwd, env: { ...process.env, GITHUB_STEP_SUMMARY: "" } },
      );
      return { exitCode: result.exitCode, output: result.stdout.toString() };
    };
    for (const cwd of [at, join(at, "sub")]) {
      const { exitCode, output } = from(cwd, "HEAD^1");
      expect(exitCode, output).toBe(1);
      expect(output).toContain("pkg/tests/bad.test.ts > bad");
    }
    expect(from(at, "HEAD").exitCode).toBe(0);
    expect(from(at, "no-such-ref").exitCode).toBe(1);
  });

  const FLOW = "tools/e2e/tests/flows/opens the invite.flow.ts";

  test("the launcher is given the changed flow and nothing else, three times", async () => {
    const at = repo(launcher('results("passed");'));
    const { exitCode, output } = await run(at, "e2e", [FLOW]);
    expect(exitCode, output).toBe(0);
    expect(output).toContain("3 of 3 rounds");
    expect(JSON.parse(readFileSync(join(at, "argv"), "utf8"))).toEqual([
      "./tests/flows/opens the invite.flow.ts",
    ]);
  });

  test.each([
    ["exits 0 and writes no results", "", "wrote no results"],
    ["writes results on its first run only", 'if (n === 1) results("passed");', "wrote no results"],
    ["passes every flow and exits 1", 'results("passed"); process.exit(1);', "without naming"],
    [
      "cuts its results short",
      'writeFileSync(root + "/e2e-artifacts/results.json", "{"); process.exit(1);',
      "did not start",
    ],
  ])("a launcher that %s fails, and its first run's artifacts are kept", async (_, body, said) => {
    const at = repo(launcher(body));
    const { exitCode, output } = await run(at, "e2e", [FLOW]);
    expect(exitCode, output).toBe(1);
    expect(output).toContain(said);
    expect(existsSync(join(at, "repeat-e2e-artifacts/run-1"))).toBe(true);
  });

  test("a flow that is skipped is named as not repeated", async () => {
    const at = repo(launcher('results("skipped");'));
    const { exitCode, output } = await run(at, "e2e", [FLOW]);
    expect(exitCode, output).toBe(0);
    expect(output).toContain(`Not repeated, no test ran: ${FLOW}`);
  });

  test("a stack that never starts is said to be that, not a failed flow", async () => {
    const at = repo(launcher("process.exit(1);"));
    const { exitCode, output } = await run(at, "e2e", [
      "tools/e2e/tests/flows/opens the invite.flow.ts",
    ]);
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
