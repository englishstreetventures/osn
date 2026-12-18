#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

/** What the hook remembers between stops, per session and subagent. */
export interface StopState {
  readonly fingerprint: string;
  readonly streak: number;
  /** Whether this hook blocked the last stop it saw. */
  readonly blocked: boolean;
}

/** Everything the hook reads from outside its input, so tests can stand it in. */
export interface StopIo {
  readonly toplevel: (dir: string) => string | null;
  /** Whether a worktree root belongs to this project's repository. */
  readonly ours: (root: string) => boolean;
  /** The end of a transcript file, or an empty string. */
  readonly transcript: (path: string) => string;
  readonly branch: (root: string) => string | null;
  /** A hash of HEAD, the diff against it, every untracked file, NEW-FEAT.md and whether `node_modules` exists, or null. */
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
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);
const ASSERTION = /\b(?:expect|assert|test|it|describe)\s*[.(]/;
const LINT_EXCLUDED = /^(?:\.agents\/|shared\/ui\/vendor\/|cire\/waves\/vendor\/)/;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

const entriesOf = (value: unknown): Map<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : null;

function blockPaths(block: unknown): string[] {
  const entries = entriesOf(block);
  const name = entries?.get("name");
  if (entries?.get("type") !== "tool_use" || typeof name !== "string" || !EDIT_TOOLS.has(name)) {
    return [];
  }
  const args = entriesOf(entries.get("input"));
  const path = args?.get("file_path") ?? args?.get("notebook_path");
  return typeof path === "string" && path.startsWith("/") ? [path] : [];
}

function entryPaths(entry: unknown): string[] {
  const content = entriesOf(entriesOf(entry)?.get("message"))?.get("content");
  return Array.isArray(content) ? content.flatMap(blockPaths) : [];
}

/** The files an assistant edited, read from a transcript's JSON lines. */
export function editedPaths(jsonl: string): string[] {
  const paths = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (!line.includes('"tool_use"')) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    for (const path of entryPaths(entry)) paths.add(path);
  }
  return [...paths];
}

/** Decides one Stop or SubagentStop event. */
export function decideStop(raw: unknown, io: StopIo): StopVerdict {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = new Map(Object.entries(raw));
  const cwd = text(input.get("cwd"));
  const session = text(input.get("session_id"));
  if (cwd === null || session === null) return {};
  let key = session;
  let transcript = text(input.get("transcript_path"));
  if (input.get("hook_event_name") === "SubagentStop") {
    const agent = text(input.get("agent_type"));
    if (agent === null || !CODE_WRITERS.has(agent)) return {};
    key = `${session}.${text(input.get("agent_id")) ?? agent}`;
    transcript = text(input.get("agent_transcript_path"));
  } else {
    const background = input.get("background_tasks");
    if (Array.isArray(background) && background.length > 0) return {};
  }

  const dirs = [
    cwd,
    ...(transcript === null ? [] : editedPaths(io.transcript(transcript)).map(dirname)),
  ];
  const roots = new Set<string>();
  for (const dir of dirs) {
    const root = io.toplevel(dir);
    if (root === null || roots.has(root) || !io.ours(root)) continue;
    const branch = io.branch(root);
    if (branch !== null && branch !== "main") roots.add(root);
  }
  if (roots.size === 0) return {};
  const ordered = [...roots].toSorted();
  const prints = ordered.map((root) => io.fingerprint(root));
  if (prints.some((print) => print === null)) return {};
  const fingerprint = ordered.map((root, k) => `${root}=${prints[k]}`).join("\n");

  const saved = io.readState(key);
  const retry = input.get("stop_hook_active") === true && saved?.blocked === true;
  const streak = retry ? (saved?.streak ?? 0) : 0;
  if (saved?.fingerprint === fingerprint) {
    io.writeState(key, { fingerprint, streak, blocked: false });
    return {};
  }

  const failures = ordered.flatMap((root) =>
    io.runChecks(root).map((failure) => (ordered.length > 1 ? `${root}: ${failure}` : failure)),
  );
  if (failures.length === 0) {
    io.writeState(key, { fingerprint, streak: 0, blocked: false });
    return {};
  }
  if (streak >= MAX_RETRIES) {
    io.writeState(key, { fingerprint, streak, blocked: false });
    return {
      systemMessage: `stop-check gave up after ${MAX_RETRIES} retries in a row; these still fail and CI will refuse them:\n${failures.join("\n")}`,
    };
  }
  io.writeState(key, { fingerprint, streak: streak + 1, blocked: true });
  return {
    block: `stop-check: the branch's checks fail. Fix these before stopping, or say why they cannot pass yet:\n${failures.join("\n")}`,
  };
}

/** The checks a list of changed repo-relative paths calls for. */
export function planChecks(
  changed: readonly string[],
  exists: (path: string) => boolean,
): CheckPlan {
  const lint = changed.filter((path) => LINTABLE.test(path) && !LINT_EXCLUDED.test(path));
  if (lint.length === 0) return { lint: [], missingInstall: false };
  return exists("node_modules")
    ? { lint, missingInstall: false }
    : { lint: [], missingInstall: true };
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

/** The assertion lines a unified diff removes or changes: `expect`, `assert`, `test`, `it`, `describe`. */
export function removedLines(diff: string): string[] {
  return diff
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---") && ASSERTION.test(line));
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
  if (git(root, ["cat-file", "-e", `${lock.sha}^{commit}`]) === null) {
    return [`locked tests: ${lock.sha} in NEW-FEAT.md is not a commit in this repository`];
  }
  const diff = git(root, ["diff", "--no-ext-diff", "--unified=0", lock.sha, "--", ...lock.paths]);
  if (diff === null) return [`locked tests: git diff against ${lock.sha} failed`];
  const removed = removedLines(diff);
  return removed.length === 0
    ? []
    : [
        `locked tests: ${removed.length} assertion line(s) removed or changed since ${lock.sha}; locked tests only grow (wiki/conventions/testing-patterns.md §Locked tests):\n${removed.slice(0, 20).join("\n")}`,
      ];
}

/** Runs oxlint on changed files and the locked-tests check on the worktree at `root`; one entry per failure. */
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
  return failures;
}

function stateFile(key: string): string {
  const dir = join(process.env.TMPDIR ?? "/tmp", "claude-stop-check");
  return join(dir, `${key.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
}

const commonDir = (dir: string): string | null =>
  git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

export const realIo: StopIo = {
  toplevel: (dir) => git(dir, ["rev-parse", "--show-toplevel"]),
  ours: (root) => {
    const project = process.env.CLAUDE_PROJECT_DIR;
    if (project === undefined || project === "") return false;
    const mine = commonDir(project);
    return mine !== null && commonDir(root) === mine;
  },
  transcript: (path) => {
    try {
      const fs = process.getBuiltinModule("node:fs");
      const size = fs.statSync(path).size;
      const length = Math.min(size, 8 * 1024 * 1024);
      const buffer = Buffer.alloc(length);
      const fd = fs.openSync(path, "r");
      fs.readSync(fd, buffer, 0, length, size - length);
      fs.closeSync(fd);
      return buffer.toString("utf8");
    } catch {
      return "";
    }
  },
  branch: (root) => {
    const name = git(root, ["branch", "--show-current"]);
    return name === "" ? null : name;
  },
  fingerprint: (root) => {
    const head = git(root, ["rev-parse", "HEAD"]);
    const diff = git(root, ["diff", "--no-ext-diff", "HEAD"]);
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]);
    if (head === null || diff === null || untracked === null) return null;
    const fs = process.getBuiltinModule("node:fs");
    let plan = "";
    try {
      plan = fs.readFileSync(join(root, "NEW-FEAT.md"), "utf8");
    } catch {}
    const installed = fs.existsSync(join(root, "node_modules"));
    const hash = createHash("sha256").update(`${head}\n${installed}\n${plan}\n${diff}\n`);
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
        ? { fingerprint, streak, blocked: state.get("blocked") === true }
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
