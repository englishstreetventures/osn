import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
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
const DEADLINE_SECONDS = 1500;
const E2E_GRACE_SECONDS = 30;
const KEPT_OUTPUT = 4 * 1024 * 1024;
const BROKEN_AFTER = 4;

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
  readonly cut: boolean;
}

interface Progress {
  suite: Suite;
  runs: number;
  cut: boolean;
}

let root = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "repeat-changed-tests-"));
let reports = 0;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const annotate = (level: "error" | "notice", text: string): void => {
  say(`::${level}::${text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
};

const alive = (group: number): boolean => {
  try {
    process.kill(-group, 0);
    return true;
  } catch {
    return false;
  }
};

const signal = (group: number, name: "SIGTERM" | "SIGKILL"): void => {
  if (alive(group)) process.kill(-group, name);
};

const execute = (
  command: readonly string[],
  cwd: string,
  cutSeconds: number,
  graceSeconds = 5,
): Promise<{ readonly status: number; readonly cut: boolean; readonly output: string }> =>
  new Promise((resolve) => {
    const child = spawn(command[0] ?? "", command.slice(1), {
      cwd,
      detached: true,
      env: { ...process.env, CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const group = child.pid;
    const chunks: Buffer[] = [];
    let held = 0;
    let dropped = false;
    let cut = false;
    const keep = (chunk: Buffer) => {
      chunks.push(chunk);
      held += chunk.length;
      while (held > KEPT_OUTPUT && chunks.length > 1) {
        held -= chunks.shift()?.length ?? 0;
        dropped = true;
      }
    };
    const finish = (status: number, extra = "") => {
      const start = dropped ? "[the start of this output was dropped]\n" : "";
      resolve({ status, cut, output: start + Buffer.concat(chunks).toString("utf8") + extra });
    };
    const timer = setTimeout(async () => {
      cut = true;
      if (group === undefined) return;
      signal(group, "SIGTERM");
      for (let waits = 0; waits < graceSeconds * 10 && alive(group); waits += 1) {
        // oxlint-disable-next-line no-await-in-loop
        await Bun.sleep(100);
      }
      signal(group, "SIGKILL");
      finish(1);
    }, cutSeconds * 1000);
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => {
      clearTimeout(timer);
      finish(1, String(error));
    });
    child.on("exit", async (code) => {
      if (cut) return;
      clearTimeout(timer);
      await Bun.sleep(100);
      if (group !== undefined) signal(group, "SIGKILL");
      finish(code ?? 1);
    });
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

const BUN_MATCHED_NOTHING =
  /^(The following filters did not match any test files( in .*)?:$|Test filter ".*" had no matches)/m;
const BUN_LOAD_ERROR = /^\s*\d+ errors?$/m;

const matchedNothing = (suite: Suite, xml: string | null, output: string): boolean =>
  suite.runner === "bun"
    ? xml === null && BUN_MATCHED_NOTHING.test(output) && !BUN_LOAD_ERROR.test(output)
    : xml !== null && xml.includes("</testsuites>") && casesIn(xml).length === 0;

const runTests = async (suite: Suite, cutSeconds: number): Promise<Outcome> => {
  reports += 1;
  const report = join(scratch, `report-${reports}.xml`);
  const flags =
    suite.runner === "bun"
      ? ["--reporter=junit", `--reporter-outfile=${report}`]
      : [
          "--reporter=default",
          "--reporter=junit",
          `--outputFile.junit=${report}`,
          "--silent=passed-only",
        ];
  const paths = suite.files.map((file) => `./${relative(suite.dir, file)}`);
  const command =
    suite.script === null
      ? [process.execPath, "test", ...paths, ...flags]
      : [process.execPath, "run", suite.script, ...paths, ...flags];
  const { status, cut, output } = await execute(command, join(root, suite.dir), cutSeconds);
  const ran = new Set<string>();
  if (cut) {
    return {
      ran,
      failures: [`${suite.files.join(", ")}: cut at its ${cutSeconds} s limit`],
      output,
      cut,
    };
  }
  const xml = existsSync(report) ? readFileSync(report, "utf8") : null;
  const cases = casesIn(xml ?? "");
  const listed = new Set(suite.files);
  const known = new Set(
    cases.map((one) => join(suite.dir, one.file)).filter((file) => existsSync(join(root, file))),
  );
  for (const one of cases) {
    if (!one.skipped) ran.add(join(suite.dir, one.file));
  }
  const fail = (what: string): Outcome => ({
    ran,
    failures: [`${suite.files.join(", ")}: ${what}`],
    output,
    cut,
  });
  if (status === 0) {
    return xml === null ? fail("exited 0 and wrote no report") : { ran, failures: [], output, cut };
  }
  const failed = cases.filter((one) => one.failed);
  const ours = failed.filter((one) => {
    const file = join(suite.dir, one.file);
    return listed.has(file) || !known.has(file);
  });
  if (ours.length > 0) {
    return {
      ran,
      failures: ours.map((one) => `${join(suite.dir, one.file)} > ${one.name}`),
      output,
      cut,
    };
  }
  if (failed.length > 0 || matchedNothing(suite, xml, output)) {
    return { ran, failures: [], output, cut };
  }
  return fail(`exited ${status} without naming a failing test`);
};

interface Flow {
  readonly flow: string;
  readonly status: string;
}

const flowsIn = (path: string): readonly Flow[] | null => {
  if (!existsSync(path)) return null;
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { readonly flows: readonly Flow[] }).flows;
  } catch {
    return null;
  }
};

const runFlows = async (suite: Suite, cutSeconds: number, round: number): Promise<Outcome> => {
  const paths = suite.files.map((file) => `./${relative(suite.dir, file)}`);
  const { status, cut, output } = await execute(
    [process.execPath, "run", suite.script ?? "e2e", ...paths],
    join(root, suite.dir),
    cutSeconds,
    E2E_GRACE_SECONDS,
  );
  const artifacts = join(root, "e2e-artifacts");
  const flows = flowsIn(join(artifacts, "results.json"));
  if (existsSync(artifacts)) {
    const kept = join(root, "repeat-e2e-artifacts", `run-${round}`);
    rmSync(kept, { recursive: true, force: true });
    mkdirSync(dirname(kept), { recursive: true });
    renameSync(artifacts, kept);
  }
  const played = new Set(
    (flows ?? []).filter((one) => one.status !== "skipped").map((one) => one.flow),
  );
  const ran = new Set(suite.files.filter((file) => played.has(basename(file, ".flow.ts"))));
  const fail = (what: string): Outcome => ({ ran, failures: [`flows: ${what}`], output, cut });
  if (cut) return fail(`cut at their ${cutSeconds} s limit`);
  if (status === 0) {
    return flows === null
      ? fail("exited 0 and wrote no results")
      : { ran, failures: [], output, cut };
  }
  if (flows === null || flows.length === 0) return fail("the stack did not start, so no flow ran");
  const failed = flows.filter((one) => one.status !== "passed" && one.status !== "skipped");
  return failed.length > 0
    ? { ran, failures: failed.map((one) => one.flow), output, cut }
    : fail(`exited ${status} without naming a failing flow`);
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
  const top = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], { cwd: root });
  if (top.exitCode !== 0) throw new Error(top.stderr.toString());
  root = top.stdout.toString().trimEnd();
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
      "deadline-seconds": { type: "string" },
      "build-command": { type: "string" },
    },
  });
  const tier = values.tier as Tier;
  if (!Object.hasOwn(LIMITS, tier))
    throw new Error("usage: --tier unit|browser|e2e [--base <ref>]");
  const rounds = Number(values.rounds ?? LIMITS[tier].rounds);
  const copies = Number(values.copies ?? LIMITS[tier].copies);
  const cutSeconds = Number(values["cut-seconds"] ?? LIMITS[tier].cutSeconds);
  const capSeconds = Number(values["cap-seconds"] ?? CAP_SECONDS);
  const deadline =
    performance.now() + 1000 * Number(values["deadline-seconds"] ?? DEADLINE_SECONDS);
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
  const capped = () => (performance.now() - started) / 1000 >= capSeconds;
  const failures = new Map<string, { suite: Progress; runs: number; alone: boolean }>();
  const clock = { timedOut: false };
  const runSuite = async (progress: Progress, run: number): Promise<Outcome | null> => {
    const left = (deadline - performance.now()) / 1000;
    const limit = Math.min(cutSeconds, left);
    if (left <= 0) {
      clock.timedOut = true;
      return null;
    }
    const outcome =
      progress.suite.runner === "e2e"
        ? await runFlows(progress.suite, limit, run)
        : await runTests(progress.suite, limit);
    if (!outcome.cut || limit === cutSeconds) return outcome;
    clock.timedOut = true;
    return null;
  };
  const record = (progress: Progress, run: number, alone: boolean, outcome: Outcome): void => {
    progress.runs += 1;
    progress.cut ||= outcome.cut;
    for (const failure of new Set(outcome.failures)) {
      const seen = failures.get(failure) ?? { suite: progress, runs: 0, alone: false };
      seen.runs += 1;
      seen.alone ||= alone;
      failures.set(failure, seen);
    }
    if (outcome.failures.length > 0) {
      const token = crypto.randomUUID();
      say(`::group::${progress.suite.dir} run ${run} failed\n::stop-commands::${token}`);
      say(`${outcome.output}\n::${token}::\n::endgroup::`);
    }
  };
  const broken = (progress: Progress): boolean =>
    progress.runs >= BROKEN_AFTER &&
    [...failures.values()].some((one) => one.suite === progress && one.runs === progress.runs);

  const all: Progress[] = [];
  const unfinished: string[] = [];
  for (const [dir, owned] of byPackage) {
    const scripts = dir === "." ? {} : (manifestOf(dir).scripts ?? {});
    const candidates =
      dir === "."
        ? [null]
        : SCRIPTS[tier].filter(
            (name) =>
              scripts[name] !== undefined &&
              !(name === "test" && scripts["test:run"] !== undefined),
          );
    let left: readonly string[] = owned;
    for (const script of candidates) {
      if (left.length === 0) break;
      const text = script === null ? "bun test" : (scripts[script] ?? "");
      const runner = tier === "e2e" ? "e2e" : /\bvitest\b/.test(text) ? "vitest" : "bun";
      const progress: Progress = {
        suite: { dir, script, runner, files: left },
        runs: 0,
        cut: false,
      };
      // oxlint-disable-next-line no-await-in-loop
      const outcome = await runSuite(progress, 1);
      if (outcome === null) {
        unfinished.push(...left);
        left = [];
        break;
      }
      const seen = left.filter((file) => outcome.ran.has(file));
      const claimed = outcome.failures.length > 0 && seen.length === 0 ? left : seen;
      if (claimed.length === 0) continue;
      progress.suite = { ...progress.suite, files: claimed };
      record(progress, 1, true, outcome);
      all.push(progress);
      left = left.filter((file) => !claimed.includes(file));
    }
    unrun.push(...left);
  }

  const wanted = (progress: Progress): boolean =>
    progress.runs < rounds && !progress.cut && !broken(progress);
  while (!capped() && !clock.timedOut && all.some(wanted)) {
    for (const progress of all.filter(wanted)) {
      if (capped() || clock.timedOut) break;
      const together = ONE_AT_A_TIME.has(progress.suite.dir)
        ? 1
        : Math.min(copies, rounds - progress.runs);
      const first = progress.runs + 1;
      const numbers = Array.from({ length: together }, (_, i) => first + i);
      // oxlint-disable-next-line no-await-in-loop
      const outcomes = await Promise.all(numbers.map((run) => runSuite(progress, run)));
      for (const [i, outcome] of outcomes.entries()) {
        if (outcome === null) continue;
        const missed =
          outcome.failures.length > 0
            ? []
            : progress.suite.files.filter((file) => !outcome.ran.has(file));
        record(progress, numbers[i] ?? 0, together === 1, {
          ...outcome,
          failures: [
            ...outcome.failures,
            ...missed.map((file) => `${file}: ran before, and no test of it ran this time`),
          ],
        });
      }
    }
  }

  for (const file of unrun) annotate("notice", `Not repeated, no test ran: ${file}`);
  const lines = [
    ...[...failures].map(
      ([name, { suite, runs, alone }]) =>
        `${name} — failed ${runs} of ${suite.runs} runs${alone ? "" : ", only beside other copies of itself"}`,
    ),
    ...unfinished.map((file) => `${file}: the job's time ran out before its first run ended`),
  ];
  for (const line of lines) annotate("error", line);
  const done = all.length === 0 ? 0 : Math.min(...all.map((progress) => progress.runs));
  const verdict = `${tier}: ${done} of ${rounds} rounds of ${files.length - unrun.length} changed test files, ${lines.length} failing`;
  if (done < rounds && lines.length === 0 && all.length > 0) annotate("notice", verdict);
  else say(verdict);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const detail = [...lines, ...unrun.map((file) => `Not repeated, no test ran: ${file}`)].join(
      "\n",
    );
    const longest = Math.max(2, ...[...detail.matchAll(/`+/g)].map(([ticks]) => ticks.length));
    const fence = "`".repeat(longest + 1);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        `### Repeat changed tests (${tier})`,
        "",
        verdict,
        "",
        ...(detail === "" ? [] : [`${fence}text`, detail, fence, ""]),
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
