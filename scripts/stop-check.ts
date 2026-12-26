#!/usr/bin/env bun

import { createHash, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join } from "node:path";

/** What the hook remembers between stops, per session and subagent. */
export interface StopState {
  readonly fingerprint: string;
  readonly streak: number;
  /** Whether this hook blocked the last stop it saw. */
  readonly blocked: boolean;
}

/** A worktree's content hash, and the untracked files it read on the way. */
export interface Fingerprint {
  readonly hash: string;
  readonly untracked: readonly string[];
}

/** What the checks found: failures block a stop, notes only inform. */
export interface CheckResult {
  readonly failures: readonly string[];
  readonly notes: readonly string[];
}

/** Everything the hook reads from outside its input, so tests can stand it in. */
export interface StopIo {
  readonly toplevel: (dir: string) => string | null;
  /** Whether a worktree root belongs to this project's repository. */
  readonly ours: (root: string) => boolean;
  /** The end of a transcript file, or an empty string. */
  readonly transcript: (path: string) => string;
  readonly branch: (root: string) => string | null;
  /** A hash of HEAD, the changed and untracked files' contents, deleted paths, NEW-FEAT.md and whether `node_modules` exists; null when git cannot list them. */
  readonly fingerprint: (root: string) => Fingerprint | null;
  /** Whether the directory beside the transcript can hold its state. */
  readonly stateDir: (transcript: string) => boolean;
  /** The state kept beside a transcript, or null when there is none or it cannot be read. */
  readonly readState: (transcript: string) => StopState | null;
  readonly writeState: (transcript: string, state: StopState) => void;
  /** Runs every check; `untracked`, when given, saves listing the worktree again. */
  readonly runChecks: (root: string, untracked?: readonly string[]) => CheckResult;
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

function worktreesToCheck(dirs: ReadonlySet<string>, io: StopIo): string[] {
  const verdicts = new Map<string, boolean>();
  for (const dir of dirs) {
    const root = io.toplevel(dir);
    if (root === null || verdicts.has(root)) continue;
    const branch = io.ours(root) ? io.branch(root) : null;
    verdicts.set(root, branch !== null && branch !== "main");
  }
  return [...verdicts]
    .filter(([, checked]) => checked)
    .map(([root]) => root)
    .toSorted();
}

/** Decides one Stop or SubagentStop event. */
export function decideStop(raw: unknown, io: StopIo): StopVerdict {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = new Map(Object.entries(raw));
  const cwd = text(input.get("cwd"));
  let transcript = text(input.get("transcript_path"));
  if (input.get("hook_event_name") === "SubagentStop") {
    const agent = text(input.get("agent_type"));
    if (agent === null || !CODE_WRITERS.has(agent)) return {};
    transcript = text(input.get("agent_transcript_path"));
  } else {
    const background = input.get("background_tasks");
    if (Array.isArray(background) && background.length > 0) return {};
  }
  if (cwd === null || transcript === null || !isAbsolute(transcript)) return {};
  if (!io.stateDir(transcript)) return {};

  const dirs = new Set([cwd, ...editedPaths(io.transcript(transcript)).map(dirname)]);
  const ordered = worktreesToCheck(dirs, io);
  if (ordered.length === 0) return {};
  const prints = ordered.map((root) => io.fingerprint(root));
  const combined = prints.every((print) => print !== null)
    ? ordered.map((root, k) => `${root}=${prints[k]?.hash}`).join("\n")
    : "";

  const saved = io.readState(transcript);
  const retry = input.get("stop_hook_active") === true && saved?.blocked === true;
  const streak = retry ? (saved?.streak ?? 0) : 0;
  if (combined !== "" && saved?.fingerprint === combined) {
    io.writeState(transcript, { fingerprint: combined, streak, blocked: false });
    return {};
  }

  const named = (root: string, line: string) => (ordered.length > 1 ? `${root}: ${line}` : line);
  const results = ordered.map((root, k) => io.runChecks(root, prints[k]?.untracked));
  const failures = results.flatMap((result, k) =>
    result.failures.map((line) => named(ordered[k] ?? "", line)),
  );
  const notes = results.flatMap((result, k) =>
    result.notes.map((line) => named(ordered[k] ?? "", line)),
  );
  const noted = notes.length === 0 ? "" : `\n\nNotes:\n${notes.join("\n")}`;
  if (failures.length === 0) {
    io.writeState(transcript, { fingerprint: combined, streak: 0, blocked: false });
    return notes.length === 0 ? {} : { systemMessage: `stop-check: ${notes.join("\n")}` };
  }
  if (streak >= MAX_RETRIES) {
    io.writeState(transcript, { fingerprint: combined, streak, blocked: false });
    return {
      systemMessage: `stop-check gave up after ${MAX_RETRIES} retries in a row; these still fail and CI will refuse them:\n${failures.join("\n")}${noted}`,
    };
  }
  io.writeState(transcript, { fingerprint: combined, streak: streak + 1, blocked: true });
  return {
    block: `stop-check: the branch's checks fail. Fix these before stopping, or say why they cannot pass yet:\n${failures.join("\n")}${noted}`,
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

/** Each lock in NEW-FEAT.md: the commit of every `Locked tests: <sha>` line and the paths listed under it. */
export function lockedTests(plan: string): { sha: string; paths: string[] }[] {
  const lines = plan.split("\n");
  const locks: { sha: string; paths: string[] }[] = [];
  lines.forEach((line, at) => {
    if (!/^Locked tests: [0-9a-f]{7,40}\s*$/.test(line)) return;
    const sha = line.slice("Locked tests: ".length).trim();
    const paths: string[] = [];
    for (const next of lines.slice(at + 1)) {
      if (next.trim() === "") continue;
      const match = /^- `([^`]+)`\s*$/.exec(next);
      if (match === null) break;
      paths.push(match[1] ?? "");
    }
    locks.push({ sha, paths });
  });
  return locks;
}

/** The assertion lines a unified diff removes or changes: `expect`, `assert`, `test`, `it`, `describe`. */
export function removedLines(diff: string): string[] {
  return diff
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---") && ASSERTION.test(line));
}

interface Ran {
  readonly status: number | null;
  readonly stdout: string;
  readonly out: string;
}

const QUIET: readonly (readonly [string, string])[] = [
  ["core.fsmonitor", "false"],
  ["core.hooksPath", "/dev/null"],
];

function gitEnv(settings: readonly (readonly [string, string])[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_NO_LAZY_FETCH: "1",
    GIT_CONFIG_COUNT: String(settings.length),
  };
  settings.forEach(([key, value], at) => {
    env[`GIT_CONFIG_KEY_${at}`] = key;
    env[`GIT_CONFIG_VALUE_${at}`] = value;
  });
  return env;
}

function withoutFilters(dir: string): NodeJS.ProcessEnv | null {
  const listed = process
    .getBuiltinModule("node:child_process")
    .spawnSync("git", ["-C", dir, "config", "--null", "--name-only", "--list"], {
      encoding: "utf8",
      env: gitEnv(QUIET),
      maxBuffer: 32 * 1024 * 1024,
      timeout: 5000,
    });
  if (listed.error !== undefined || listed.status !== 0) return null;
  const commands = listed.stdout
    .split("\0")
    .filter((key) => /^filter[.][^]*[.](?:clean|smudge|process|required)$/.test(key));
  if (commands.some((key) => key.includes("\uFFFD"))) return null;
  const filters = commands.map((key): [string, string] => [
    key,
    key.endsWith(".required") ? "false" : "",
  ]);
  return gitEnv([...QUIET, ...filters]);
}

function run(
  cwd: string,
  command: string,
  args: readonly string[],
  timeout = 240_000,
  env: NodeJS.ProcessEnv = process.env,
): Ran {
  const result = process.getBuiltinModule("node:child_process").spawnSync(command, [...args], {
    cwd,
    encoding: "utf8",
    env,
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  return { status: result.status, stdout, out: `${stdout}${result.stderr ?? ""}` };
}

function git(dir: string, args: readonly string[], env = gitEnv(QUIET)): string | null {
  const result = run(dir, "git", ["--no-optional-locks", "-C", dir, ...args], 10_000, env);
  return result.status === 0 ? result.stdout.replace(/\n$/, "") : null;
}

function gitDiff(dir: string, args: readonly string[]): string | null {
  const env = withoutFilters(dir);
  const quiet = ["--no-ext-diff", "--no-textconv", "--ignore-submodules=all"];
  return env === null ? null : git(dir, ["diff", ...quiet, ...args], env);
}

const nulList = (out: string): string[] => out.split("\0").filter((p) => p !== "");

const tail = (out: string, lines = 40) => out.trim().split("\n").slice(-lines).join("\n");

const untrackedFiles = (root: string): string[] | null => {
  const out = git(root, ["ls-files", "-z", "--others", "--exclude-standard"]);
  return out === null ? null : nulList(out);
};

function changedFiles(root: string, base: string, untracked: readonly string[]): string[] {
  const tracked = nulList(gitDiff(root, ["--name-only", "-z", "--diff-filter=d", base]) ?? "");
  return [...new Set([...tracked, ...untracked])];
}

function checkLockedTests(root: string): string[] {
  const fs = process.getBuiltinModule("node:fs");
  let plan: string;
  try {
    plan = fs.readFileSync(join(root, "NEW-FEAT.md"), "utf8");
  } catch {
    return [];
  }
  return lockedTests(plan).flatMap((lock) => checkLock(root, lock));
}

function checkLock(root: string, lock: { sha: string; paths: string[] }): string[] {
  if (lock.paths.length === 0) {
    return [
      `locked tests: the \`Locked tests: ${lock.sha}\` line in NEW-FEAT.md lists no paths, so it locks nothing`,
    ];
  }
  if (git(root, ["cat-file", "-e", `${lock.sha}^{commit}`]) === null) {
    return [`locked tests: ${lock.sha} in NEW-FEAT.md is not a commit in this repository`];
  }
  const listed = git(root, ["ls-tree", "-r", "-z", "--name-only", lock.sha, "--", ...lock.paths]);
  if (listed === null) return [`locked tests: git ls-tree on ${lock.sha} failed`];
  const present = nulList(listed);
  const missing = lock.paths.filter(
    (path) => !present.some((file) => file === path || file.startsWith(`${path}/`)),
  );
  const failures =
    missing.length === 0
      ? []
      : [`locked tests: not in ${lock.sha}, so they lock nothing: ${missing.join(", ")}`];
  const diff = gitDiff(root, ["--unified=0", lock.sha, "--", ...lock.paths]);
  if (diff === null) return [...failures, `locked tests: git diff against ${lock.sha} failed`];
  const removed = removedLines(diff);
  return removed.length === 0
    ? failures
    : [
        ...failures,
        `locked tests: ${removed.length} assertion line(s) removed or changed since ${lock.sha}; locked tests only grow (wiki/conventions/testing-patterns.md §Locked tests):\n${removed.slice(0, 20).join("\n")}`,
      ];
}

/** Runs the locked-tests check and oxlint on changed files in the worktree at `root`. */
export function runChecks(root: string, untracked?: readonly string[]): CheckResult {
  const failures = checkLockedTests(root);
  const base = git(root, ["merge-base", "HEAD", "refs/remotes/origin/main"]);
  if (base === null) {
    return {
      failures,
      notes: [
        "no merge base with refs/remotes/origin/main, so lint did not run; `git fetch origin main` and stop again",
      ],
    };
  }
  const fs = process.getBuiltinModule("node:fs");
  const listed = untracked ?? untrackedFiles(root) ?? [];
  const plan = planChecks(changedFiles(root, base, listed), (path) =>
    fs.existsSync(join(root, path)),
  );
  if (plan.missingInstall) {
    return {
      failures: [
        ...failures,
        "install: no node_modules. Read what this branch runs first (review-pr Step 2, when another author wrote it), then run `bun install --frozen-lockfile`",
      ],
      notes: [],
    };
  }
  if (plan.lint.length > 0) {
    const vendored = run(root, "bash", ["scripts/verify-vendored.sh", "tools/oxlint/anti-slop"]);
    if (vendored.status !== 0)
      failures.push(`lint: vendored plugin check failed\n${tail(vendored.out)}`);
    else {
      const files = plan.lint.filter((path) => fs.existsSync(join(root, path)));
      const lint = run(root, "bunx", ["--bun", "oxlint", "-c", "oxlintrc.json", "--", ...files]);
      if (lint.status !== 0 && !lint.out.includes("No files found to lint")) {
        failures.push(`lint:\n${tail(lint.out)}`);
      }
    }
  }
  return { failures, notes: [] };
}

const stateFile = (transcript: string): string => `${transcript}.stop-check.json`;

const commonDir = (dir: string): string | null =>
  git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

const projectCommon = (() => {
  let common: string | null | undefined;
  return (): string | null => {
    if (common === undefined) {
      const project = process.env.CLAUDE_PROJECT_DIR;
      common = project === undefined || project === "" ? null : commonDir(project);
    }
    return common;
  };
})();

function contentId(path: string): string {
  const fs = process.getBuiltinModule("node:fs");
  try {
    const stat = fs.lstatSync(path);
    if (stat.isSymbolicLink()) return `link ${fs.readlinkSync(path)}`;
    if (!stat.isFile()) return stat.isDirectory() ? `dir ${stat.mtimeMs}` : `other ${stat.mtimeMs}`;
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(1024 * 1024);
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      for (;;) {
        const read = fs.readSync(fd, buffer, 0, buffer.length, null);
        if (read === 0) break;
        hash.update(buffer.subarray(0, read));
      }
    } finally {
      fs.closeSync(fd);
    }
    return hash.digest("hex");
  } catch {
    return "unreadable";
  }
}

function fingerprint(root: string): Fingerprint | null {
  const head = git(root, ["rev-parse", "HEAD"]);
  const status = gitDiff(root, ["--name-status", "--no-renames", "-z", "HEAD"]);
  const untracked = untrackedFiles(root);
  if (head === null || status === null || untracked === null) return null;
  const entries = nulList(status);
  const changed: string[] = [];
  for (let k = 0; k + 1 < entries.length; k += 2) {
    if (entries[k] !== "D") changed.push(entries[k + 1] ?? "");
  }
  const hashed = [...changed, ...untracked];
  const objects = hashed.map((path) => contentId(join(root, path))).join("\n");
  const fs = process.getBuiltinModule("node:fs");
  let plan = "";
  try {
    plan = fs.readFileSync(join(root, "NEW-FEAT.md"), "utf8");
  } catch {}
  const installed = fs.existsSync(join(root, "node_modules"));
  const hash = createHash("sha256")
    .update(`${head}\n${installed}\n${plan}\n${status}\n${hashed.join("\0")}\n${objects}\n`)
    .digest("hex");
  return { hash, untracked };
}

function readState(transcript: string): StopState | null {
  const fs = process.getBuiltinModule("node:fs");
  let fd: number | undefined;
  try {
    fd = fs.openSync(stateFile(transcript), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const raw: unknown = JSON.parse(fs.readFileSync(fd, "utf8"));
    if (raw === null || typeof raw !== "object") return null;
    const state = new Map(Object.entries(raw));
    const print = state.get("fingerprint");
    const streak = state.get("streak");
    return typeof print === "string" && typeof streak === "number"
      ? { fingerprint: print, streak, blocked: state.get("blocked") === true }
      : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writeState(transcript: string, state: StopState): void {
  const fs = process.getBuiltinModule("node:fs");
  const file = stateFile(transcript);
  const temp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } catch {
    fs.rmSync(temp, { force: true });
  }
}

export const realIo: StopIo = {
  toplevel: (dir) => git(dir, ["rev-parse", "--show-toplevel"]),
  ours: (root) => {
    const mine = projectCommon();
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
  fingerprint,
  stateDir: (transcript) => {
    const fs = process.getBuiltinModule("node:fs");
    try {
      fs.accessSync(dirname(transcript), fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
  readState,
  writeState,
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
    const { failures, notes } = runChecks(root);
    const lines = [...failures, ...notes.map((note) => `note: ${note}`)];
    if (failures.length === 0) lines.unshift("stop-check: all checks pass");
    process.stdout.write(`${lines.join("\n\n")}\n`);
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
