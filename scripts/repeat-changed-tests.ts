import { spawn } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";

type Tier = "unit" | "browser" | "e2e";

interface Limits {
  readonly rounds: number;
  readonly copies: number;
  readonly cutSeconds: number;
}

const LIMITS = {
  unit: { rounds: 10, copies: 3, cutSeconds: 300 },
  browser: { rounds: 10, copies: 1, cutSeconds: 420 },
  e2e: { rounds: 3, copies: 1, cutSeconds: 900 },
} as const satisfies Record<Tier, Limits>;
const CAP_SECONDS = 600;

const SCRIPTS = {
  unit: ["test:run", "test", "test:repo", "test:alchemy"],
  browser: ["test:browser"],
  e2e: ["e2e"],
} as const satisfies Record<Tier, readonly string[]>;

const ONE_AT_A_TIME: ReadonlySet<string> = new Set(["cire/invites", "tools/oxlint/house"]);

interface Suite {
  readonly dir: string;
  readonly script: string | null;
  readonly runner: "bun" | "vitest" | "e2e";
  readonly files: readonly string[];
}

interface Outcome {
  readonly ran: ReadonlySet<string>;
  readonly failures: readonly string[];
  readonly output: string;
}

const root = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "repeat-changed-tests-"));
let reports = 0;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const annotate = (level: "error" | "notice", text: string): void => {
  say(`::${level}::${text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
};

const execute = (
  command: readonly string[],
  cwd: string,
  cutSeconds: number,
): Promise<{ readonly status: number; readonly cut: boolean; readonly output: string }> =>
  new Promise((resolve) => {
    const child = spawn(command[0] ?? "", command.slice(1), {
      cwd,
      detached: true,
      env: { ...process.env, CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let cut = false;
    const stop = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        return;
      }
    };
    const timer = setTimeout(() => {
      cut = true;
      stop();
    }, cutSeconds * 1000);
    const end = (status: number, extra = "") => {
      clearTimeout(timer);
      stop();
      resolve({ status, cut, output: Buffer.concat(chunks).toString("utf8") + extra });
    };
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", (error) => end(1, String(error)));
    child.on("exit", (code) => setTimeout(() => end(code ?? 1), 100));
  });

const unescapeXml = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

const casesIn = (xml: string) =>
  [...xml.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(
    ([, attributes = "", body = ""]) => {
      const read = (name: string) =>
        unescapeXml(new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? "");
      return {
        file: read("file") || read("classname"),
        name: read("name"),
        skipped: /<skipped\b/.test(body),
        failed: /<(failure|error)\b/.test(body),
      };
    },
  );

const NOTHING_MATCHED = /did not match any test files|No test files found/;

const runTests = async (suite: Suite, cutSeconds: number): Promise<Outcome> => {
  reports += 1;
  const report = join(scratch, `report-${reports}.xml`);
  const flags =
    suite.runner === "bun"
      ? ["--reporter=junit", `--reporter-outfile=${report}`]
      : ["--reporter=default", "--reporter=junit", `--outputFile.junit=${report}`];
  const paths = suite.files.map((file) => relative(suite.dir, file));
  const command =
    suite.script === null
      ? [process.execPath, "test", ...paths.map((path) => `./${path}`), ...flags]
      : [process.execPath, "run", suite.script, ...paths, ...flags];
  const { status, cut, output } = await execute(command, join(root, suite.dir), cutSeconds);
  const ran = new Set<string>();
  if (cut) {
    return {
      ran,
      failures: [`${suite.files.join(", ")}: cut at its ${cutSeconds} s limit`],
      output,
    };
  }
  const cases = existsSync(report) ? casesIn(readFileSync(report, "utf8")) : [];
  for (const one of cases) {
    if (!one.skipped) ran.add(join(suite.dir, one.file));
  }
  if (status === 0) return { ran, failures: [], output };
  const failures = cases
    .filter((one) => one.failed)
    .map((one) => `${join(suite.dir, one.file)} > ${one.name}`);
  if (failures.length > 0) return { ran, failures, output };
  if (cases.length === 0 && NOTHING_MATCHED.test(output)) return { ran, failures: [], output };
  return {
    ran,
    failures: [`${suite.files.join(", ")}: exited ${status} without naming a failing test`],
    output,
  };
};

const runFlows = async (suite: Suite, cutSeconds: number, round: number): Promise<Outcome> => {
  const paths = suite.files.map((file) => relative(suite.dir, file));
  const { status, cut, output } = await execute(
    [process.execPath, "run", suite.script ?? "e2e", ...paths],
    join(root, suite.dir),
    cutSeconds,
  );
  const artifacts = join(root, "e2e-artifacts");
  const results = join(artifacts, "results.json");
  const flows = existsSync(results)
    ? (
        JSON.parse(readFileSync(results, "utf8")) as {
          readonly flows: readonly { readonly flow: string; readonly status: string }[];
        }
      ).flows
    : [];
  if (existsSync(artifacts)) {
    const kept = join(root, "repeat-e2e-artifacts", `run-${round}`);
    rmSync(kept, { recursive: true, force: true });
    cpSync(artifacts, kept, { recursive: true });
    renameSync(artifacts, join(scratch, `e2e-artifacts-${round}`));
  }
  const ran = new Set(flows.length > 0 ? suite.files : []);
  if (cut) return { ran, failures: [`flows: cut at their ${cutSeconds} s limit`], output };
  if (status === 0) return { ran, failures: [], output };
  const failed = flows.filter((one) => one.status !== "passed" && one.status !== "skipped");
  if (failed.length > 0) return { ran, failures: failed.map((one) => one.flow), output };
  return {
    ran,
    failures: [
      flows.length === 0
        ? "flows: the stack did not start, so no flow ran"
        : `flows: exited ${status} without naming a failing flow`,
    ],
    output,
  };
};

const packageOf = (file: string): string | null => {
  for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) {
    if (existsSync(join(root, dir, "package.json"))) return dir;
  }
  return null;
};

const manifestOf = (dir: string) =>
  JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as {
    readonly name: string;
    readonly scripts?: Readonly<Record<string, string>>;
  };

const filesFor = (tier: Tier, base: string | undefined): readonly string[] => {
  if (base === undefined) {
    const all = JSON.parse(process.env.REPEAT_FILES ?? "{}") as Partial<Record<Tier, string[]>>;
    return all[tier] ?? [];
  }
  const diff = Bun.spawnSync(["git", "diff", "-M", "-z", "--name-status", `${base}...HEAD`], {
    cwd: root,
  });
  if (diff.exitCode !== 0) throw new Error(diff.stderr.toString());
  const listed = Bun.spawnSync(["bash", join(import.meta.dir, "changed-test-files.sh")], {
    stdin: diff.stdout,
  });
  if (listed.exitCode !== 0) throw new Error(listed.stderr.toString());
  return (JSON.parse(listed.stdout.toString()) as Partial<Record<Tier, string[]>>)[tier] ?? [];
};

const buildFor = async (dirs: readonly string[], command: string | undefined): Promise<boolean> => {
  if (dirs.length === 0) return true;
  const filters = dirs.map((dir) => `--filter=${manifestOf(dir).name}^...`);
  const { status, output } = await execute(
    command === undefined
      ? ["bunx", "--no-install", "turbo", "run", "build", ...filters]
      : [command],
    root,
    900,
  );
  if (status === 0) return true;
  say(output);
  annotate("error", "Repeat changed tests: the packages these tests import did not build");
  return false;
};

/**
 * Runs the test files a pull request adds or edits several times over, each
 * run in new processes, so a test that fails only sometimes fails on the pull
 * request that brings it. CI's `Repeat changed tests` job runs it; by hand:
 *
 *   bun scripts/repeat-changed-tests.ts --tier unit --base origin/main
 *
 * A run's report, not a file's path, says whether the file ran: one whose
 * tests are all skipped, or that no script of its package selects, is named in
 * a notice and never counted as a pass. Exit 1 when any run failed.
 * See wiki/conventions/testing-patterns.md, "A test that fails only sometimes".
 */
export const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      tier: { type: "string" },
      base: { type: "string" },
      rounds: { type: "string" },
      copies: { type: "string" },
      "cut-seconds": { type: "string" },
      "cap-seconds": { type: "string" },
      "build-command": { type: "string" },
    },
  });
  const tier = values.tier as Tier;
  if (!(tier in LIMITS)) throw new Error("usage: --tier unit|browser|e2e [--base <ref>]");
  const rounds = Number(values.rounds ?? LIMITS[tier].rounds);
  const copies = Number(values.copies ?? LIMITS[tier].copies);
  const cutSeconds = Number(values["cut-seconds"] ?? LIMITS[tier].cutSeconds);
  const capSeconds = Number(values["cap-seconds"] ?? CAP_SECONDS);
  const files = filesFor(tier, values.base);
  if (files.length === 0) {
    if (values.base !== undefined) {
      say(`No ${tier} test file changed since ${values.base}.`);
      return 0;
    }
    throw new Error(`REPEAT_FILES names no ${tier} file`);
  }

  const byPackage = new Map<string, string[]>();
  const unrun: string[] = [];
  for (const file of files) {
    const dir = file.startsWith("scripts/") ? "." : packageOf(file);
    if (dir === null) unrun.push(file);
    else byPackage.set(dir, [...(byPackage.get(dir) ?? []), file]);
  }
  const packages = [...byPackage.keys()].filter((dir) => dir !== ".");
  if (tier !== "e2e" && !(await buildFor(packages, values["build-command"]))) return 1;

  const started = performance.now();
  const failures = new Map<string, { runs: Set<number>; alone: boolean }>();
  let runs = 0;
  const record = (run: number, alone: boolean, outcome: Outcome): void => {
    for (const failure of new Set(outcome.failures)) {
      const seen = failures.get(failure) ?? { runs: new Set<number>(), alone: false };
      seen.runs.add(run);
      seen.alone ||= alone;
      failures.set(failure, seen);
    }
    if (outcome.failures.length > 0) {
      say(`::group::run ${run} failed\n${outcome.output}\n::endgroup::`);
    }
  };
  const runSuite = (suite: Suite, run: number): Promise<Outcome> =>
    suite.runner === "e2e" ? runFlows(suite, cutSeconds, run) : runTests(suite, cutSeconds);

  runs = 1;
  const suites: Suite[] = [];
  for (const [dir, owned] of byPackage) {
    const scripts = dir === "." ? {} : (manifestOf(dir).scripts ?? {});
    const candidates =
      dir === "." ? [null] : SCRIPTS[tier].filter((name) => scripts[name] !== undefined);
    let left = owned;
    for (const script of candidates) {
      if (left.length === 0) break;
      const text = script === null ? "bun test" : (scripts[script] ?? "");
      const runner = tier === "e2e" ? "e2e" : /\bvitest\b/.test(text) ? "vitest" : "bun";
      const suite: Suite = { dir, script, runner, files: left };
      // oxlint-disable-next-line no-await-in-loop
      const outcome = await runSuite(suite, 1);
      record(1, true, outcome);
      if (outcome.failures.length > 0) {
        suites.push(suite);
        left = [];
        break;
      }
      const claimed = left.filter((file) => outcome.ran.has(file));
      if (claimed.length > 0) suites.push({ ...suite, files: claimed });
      left = left.filter((file) => !outcome.ran.has(file));
    }
    unrun.push(...left);
  }

  while (suites.length > 0 && runs < rounds && (performance.now() - started) / 1000 < capSeconds) {
    const batch = Math.min(copies, rounds - runs);
    for (const suite of suites) {
      const together = ONE_AT_A_TIME.has(suite.dir) ? 1 : batch;
      for (let first = 0; first < batch; first += together) {
        const numbers = Array.from({ length: together }, (_, i) => runs + first + i + 1);
        // oxlint-disable-next-line no-await-in-loop
        const outcomes = await Promise.all(numbers.map((run) => runSuite(suite, run)));
        for (const [i, outcome] of outcomes.entries()) {
          record(numbers[i] ?? 0, together === 1, outcome);
        }
      }
    }
    runs += batch;
  }

  for (const file of unrun) annotate("notice", `Not repeated, no test ran: ${file}`);
  const lines = [...failures].map(
    ([name, { runs: failed, alone }]) =>
      `${name} — failed ${failed.size} of ${runs} runs${alone ? "" : ", only beside other copies of itself"}`,
  );
  for (const line of lines) annotate("error", line);
  const verdict = `${tier}: ${runs} of ${rounds} rounds of ${files.length - unrun.length} changed test files, ${lines.length} failing`;
  say(verdict);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        `### Repeat changed tests (${tier})`,
        "",
        verdict,
        "",
        ...lines.map((line) => `- ${line}`),
        ...unrun.map((file) => `- Not repeated, no test ran: \`${file}\``),
        "",
      ].join("\n"),
    );
  }
  return lines.length > 0 ? 1 : 0;
};

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    annotate(
      "error",
      `Repeat changed tests: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
