#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { join } from "node:path";

/** What the hook remembers between stops, per session and subagent. */
export interface StopState {
  readonly fingerprint: string;
  readonly streak: number;
}

/** Everything the hook reads from outside its input, so tests can stand it in. */
export interface StopIo {
  readonly toplevel: (dir: string) => string | null;
  readonly branch: (root: string) => string | null;
  /** A hash of HEAD, the diff against it and every untracked file, or null. */
  readonly fingerprint: (root: string) => string | null;
  readonly readState: (key: string) => StopState | null;
  readonly writeState: (key: string, state: StopState) => void;
  /** Runs every check and returns one line per failure, none when all pass. */
  readonly runChecks: (root: string) => readonly string[];
}

/** What the hook tells Claude Code: block with a reason, a note, or nothing. */
export interface StopVerdict {
  readonly block?: string;
  readonly systemMessage?: string;
}

/** The checks a set of changed files calls for. */
export interface CheckPlan {
  readonly lint: readonly string[];
  readonly typecheck: boolean;
  readonly scripts: boolean;
  readonly missingInstall: boolean;
}

const CODE_WRITERS: ReadonlySet<string> = new Set([
  "implementer",
  "mechanic",
  "designer",
  "design-mechanic",
]);
const MAX_RETRIES = 3;
const LINTABLE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const TYPECHECKED =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|astro)$|(?:^|\/)(?:package\.json|tsconfig[^/]*\.json)$|^shared\/typescript-config\//;
const LINT_EXCLUDED = /^(?:\.agents\/|shared\/ui\/vendor\/|cire\/waves\/vendor\/)/;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** Decides one Stop or SubagentStop event. */
export function decideStop(raw: unknown, io: StopIo): StopVerdict {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = new Map(Object.entries(raw));
  const cwd = text(input.get("cwd"));
  const session = text(input.get("session_id"));
  if (cwd === null || session === null) return {};
  let key = session;
  if (input.get("hook_event_name") === "SubagentStop") {
    const agent = text(input.get("agent_type"));
    if (agent === null || !CODE_WRITERS.has(agent)) return {};
    key = `${session}.${text(input.get("agent_id")) ?? agent}`;
  }

  const root = io.toplevel(cwd);
  if (root === null) return {};
  const branch = io.branch(root);
  if (branch === null || branch === "main") return {};
  const fingerprint = io.fingerprint(root);
  if (fingerprint === null) return {};

  const saved = io.readState(key);
  const streak = input.get("stop_hook_active") === true ? (saved?.streak ?? 0) : 0;
  if (saved?.fingerprint === fingerprint) {
    io.writeState(key, { fingerprint, streak });
    return {};
  }

  const failures = io.runChecks(root);
  if (failures.length === 0) {
    io.writeState(key, { fingerprint, streak: 0 });
    return {};
  }
  if (streak >= MAX_RETRIES) {
    io.writeState(key, { fingerprint, streak });
    return {
      systemMessage: `stop-check gave up after ${MAX_RETRIES} retries in a row; these still fail and CI will refuse them:\n${failures.join("\n")}`,
    };
  }
  io.writeState(key, { fingerprint, streak: streak + 1 });
  return {
    block: `stop-check: the branch's checks fail. Fix these before stopping, or say why they cannot pass yet:\n${failures.join("\n")}`,
  };
}

/** The checks a list of changed repo-relative paths calls for. */
export function planChecks(
  changed: readonly string[],
  exists: (path: string) => boolean,
): CheckPlan {
  const typecheck = changed.some((path) => TYPECHECKED.test(path));
  if (!typecheck) return { lint: [], typecheck: false, scripts: false, missingInstall: false };
  if (!exists("node_modules"))
    return { lint: [], typecheck: false, scripts: false, missingInstall: true };
  return {
    lint: changed.filter((path) => LINTABLE.test(path) && !LINT_EXCLUDED.test(path)),
    typecheck: true,
    scripts: changed.some((path) => path.startsWith("scripts/") && LINTABLE.test(path)),
    missingInstall: false,
  };
}

/** The lock commit and paths from NEW-FEAT.md's `Locked tests: <sha>` line, or null. */
export function lockedTests(plan: string): { sha: string; paths: string[] } | null {
  const lines = plan.split("\n");
  const at = lines.findIndex((line) => /^Locked tests: [0-9a-f]{7,40}\s*$/.test(line));
  if (at < 0) return null;
  const sha = (lines[at] ?? "").slice("Locked tests: ".length).trim();
  const paths: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const match = /^- `([^`]+)`\s*$/.exec(line);
    if (match === null) break;
    paths.push(match[1] ?? "");
  }
  return { sha, paths };
}

/** The lines a unified diff removes, headers excluded. */
export function removedLines(diff: string): string[] {
  return diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
}

interface Ran {
  readonly status: number | null;
  readonly out: string;
}

function run(cwd: string, command: string, args: readonly string[], timeout = 240_000): Ran {
  const result = process
    .getBuiltinModule("node:child_process")
    .spawnSync(command, [...args], { cwd, encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024 });
  return { status: result.status, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function git(dir: string, args: readonly string[]): string | null {
  const result = run(dir, "git", ["-C", dir, ...args], 10_000);
  return result.status === 0 ? result.out.replace(/\n$/, "") : null;
}

const tail = (out: string, lines = 40) => out.trim().split("\n").slice(-lines).join("\n");

function changedFiles(root: string, base: string): string[] {
  const tracked = git(root, ["diff", "--name-only", "--diff-filter=d", base]) ?? "";
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]) ?? "";
  return [...new Set([...tracked.split("\n"), ...untracked.split("\n")])].filter((p) => p !== "");
}

function checkLockedTests(root: string): string[] {
  const fs = process.getBuiltinModule("node:fs");
  let plan: string;
  try {
    plan = fs.readFileSync(join(root, "NEW-FEAT.md"), "utf8");
  } catch {
    return [];
  }
  const lock = lockedTests(plan);
  if (lock === null || lock.paths.length === 0) return [];
  if (run(root, "git", ["merge-base", "--is-ancestor", lock.sha, "HEAD"], 10_000).status !== 0) {
    return [`locked tests: ${lock.sha} in NEW-FEAT.md is not a commit on this branch`];
  }
  const diff = git(root, ["diff", "--no-ext-diff", "--unified=0", lock.sha, "--", ...lock.paths]);
  if (diff === null) return [`locked tests: git diff against ${lock.sha} failed`];
  const removed = removedLines(diff);
  return removed.length === 0
    ? []
    : [
        `locked tests: ${removed.length} line(s) removed or changed since ${lock.sha}; locked tests only grow (wiki/conventions/testing-patterns.md §Locked tests):\n${removed.slice(0, 20).join("\n")}`,
      ];
}

/** Runs every check on the worktree at `root`; one entry per failure. */
export function runChecks(root: string): string[] {
  const base = git(root, ["merge-base", "HEAD", "refs/remotes/origin/main"]);
  if (base === null) return [];
  const fs = process.getBuiltinModule("node:fs");
  const plan = planChecks(changedFiles(root, base), (path) => fs.existsSync(join(root, path)));
  const failures = checkLockedTests(root);
  if (plan.missingInstall) {
    return [...failures, "install: no node_modules; run `bun install --frozen-lockfile`"];
  }
  if (plan.lint.length > 0) {
    const vendored = run(root, "bash", ["scripts/verify-vendored.sh", "tools/oxlint/anti-slop"]);
    if (vendored.status !== 0)
      failures.push(`lint: vendored plugin check failed\n${tail(vendored.out)}`);
    else {
      const files = plan.lint.filter((path) => fs.existsSync(join(root, path)));
      const lint = run(root, "bunx", ["--bun", "oxlint", "-c", "oxlintrc.json", ...files]);
      if (lint.status !== 0 && !lint.out.includes("No files found to lint")) {
        failures.push(`lint:\n${tail(lint.out)}`);
      }
    }
  }
  if (plan.typecheck) {
    const types = run(root, "bunx", [
      "--bun",
      "turbo",
      "typecheck",
      `--filter=...[${base}]`,
      "--output-logs=errors-only",
    ]);
    if (types.status !== 0) failures.push(`typecheck:\n${tail(types.out)}`);
  }
  if (plan.scripts) {
    const scripts = run(root, "bun", ["check", "--no-script", "-p", "scripts/tsconfig.json"]);
    if (scripts.status !== 0) failures.push(`typecheck scripts/:\n${tail(scripts.out)}`);
  }
  return failures;
}

function stateFile(key: string): string {
  const dir = join(process.env.TMPDIR ?? "/tmp", "claude-stop-check");
  return join(dir, `${key.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
}

export const realIo: StopIo = {
  toplevel: (dir) => git(dir, ["rev-parse", "--show-toplevel"]),
  branch: (root) => {
    const name = git(root, ["branch", "--show-current"]);
    return name === "" ? null : name;
  },
  fingerprint: (root) => {
    const head = git(root, ["rev-parse", "HEAD"]);
    const diff = git(root, ["diff", "--no-ext-diff", "HEAD"]);
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]);
    if (head === null || diff === null || untracked === null) return null;
    const hash = createHash("sha256").update(`${head}\n${diff}\n`);
    const paths = untracked.split("\n").filter((p) => p !== "");
    if (paths.length > 0) {
      const objects = run(root, "git", ["-C", root, "hash-object", "--", ...paths], 10_000);
      if (objects.status !== 0) return null;
      hash.update(`${untracked}\n${objects.out}`);
    }
    return hash.digest("hex");
  },
  readState: (key) => {
    try {
      const raw: unknown = JSON.parse(
        process.getBuiltinModule("node:fs").readFileSync(stateFile(key), "utf8"),
      );
      if (raw === null || typeof raw !== "object") return null;
      const state = new Map(Object.entries(raw));
      const fingerprint = state.get("fingerprint");
      const streak = state.get("streak");
      return typeof fingerprint === "string" && typeof streak === "number"
        ? { fingerprint, streak }
        : null;
    } catch {
      return null;
    }
  },
  writeState: (key, state) => {
    try {
      const fs = process.getBuiltinModule("node:fs");
      const file = stateFile(key);
      fs.mkdirSync(join(file, ".."), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(state));
    } catch {}
  },
  runChecks,
};

async function main(): Promise<void> {
  const at = process.argv.indexOf("--check");
  if (at >= 0) {
    const root = git(process.argv[at + 1] ?? process.cwd(), ["rev-parse", "--show-toplevel"]);
    if (root === null) {
      process.stderr.write("stop-check: not inside a git worktree\n");
      process.exit(1);
    }
    const failures = runChecks(root);
    process.stdout.write(
      failures.length === 0 ? "stop-check: all checks pass\n" : `${failures.join("\n\n")}\n`,
    );
    process.exit(failures.length === 0 ? 0 : 1);
  }
  try {
    const verdict = decideStop(JSON.parse(await Bun.stdin.text()), realIo);
    if (verdict.block !== undefined) {
      process.stdout.write(JSON.stringify({ decision: "block", reason: verdict.block }));
    } else if (verdict.systemMessage !== undefined) {
      process.stdout.write(JSON.stringify({ systemMessage: verdict.systemMessage }));
    }
  } catch {}
}

if (import.meta.main) await main();
