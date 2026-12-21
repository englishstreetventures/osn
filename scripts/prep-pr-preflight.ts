#!/usr/bin/env bun

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";

import { countCommentDelta, type CommentDelta } from "./comment-delta";
import {
  changedLines,
  designCandidate,
  parseRawZ,
  reviewScope,
  stateCandidate,
  writesState,
  type ChangedPath,
  type ReviewScope,
} from "./review-scope";

/** One workspace matched by the root package.json workspaces globs. */
export interface AffectedWorkspace {
  readonly dir: string;
  readonly name: string;
}

/** Result of validating `.changeset/*.md` frontmatter against workspace names. */
export interface ChangesetValidationResult {
  readonly files: readonly string[];
  readonly errors: readonly string[];
}

interface WorkspaceEntry {
  readonly dir: string;
  readonly name: string;
  readonly versioned: boolean;
}

interface WorkspaceScan {
  readonly entries: readonly WorkspaceEntry[];
  readonly hasNegatedGlob: boolean;
}

interface PreflightReport {
  readonly env: {
    readonly network: "yes" | "no" | "skipped";
    readonly gh: "yes" | "no" | "skipped";
    readonly deps: "installed" | "absent";
    readonly transcripts: "yes" | "no";
  };
  readonly branch: string;
  readonly base: string;
  readonly diffBase: string;
  readonly forkSha: string | null;
  readonly uncommittedFiles: readonly string[];
  readonly changedFiles: readonly string[];
  readonly affectedWorkspaces: readonly AffectedWorkspace[];
  readonly changesetRequired: "required" | "skip" | "no-changes" | "error";
  readonly changesets: ChangesetValidationResult;
  readonly reviewScope: ReviewScope;
  readonly scriptsChanged: readonly string[];
  readonly commentDelta: CommentDelta & { readonly dirty: boolean };
}

type JsonScalar = string | number | boolean | null;
type JsonObject = { readonly [key: string]: JsonValue };
/** Recursive JSON value type used for canonical manifest comparison. */
export type JsonValue = JsonScalar | readonly JsonValue[] | JsonObject;

interface ScriptsSnapshot {
  readonly ok: boolean;
  readonly value: string;
}

const MAX_READ_BYTES = 5 * 1024 * 1024;
const MAX_GLOB_RESULTS = 500;
const LOCAL_TIMEOUT_MS = 15_000;
const FULL_SHA = /^[0-9a-f]{40}$/i;
const COMMENT_FILE_EXT = /\.(?:[cm]?js|tsx?)$/;

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSafeText(path: string, realRoot?: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
    if (realRoot !== undefined) {
      const resolved = realpathSync(path);
      const rel = relative(realRoot, resolved);
      if (rel.startsWith("..") || rel.startsWith(sep)) return null;
    }
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function readJsonFile(path: string, realRoot?: string): JsonValue | undefined {
  const text = readSafeText(path, realRoot);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
}

function workspaceGlobs(root: string, realRoot: string): readonly string[] {
  const pkg = readJsonFile(join(root, "package.json"), realRoot);
  if (!isJsonObject(pkg)) return [];
  const raw = pkg.workspaces;
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string");
  }
  if (isJsonObject(raw) && Array.isArray(raw.packages)) {
    return raw.packages.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function isRealDirInside(path: string, realRoot: string): boolean {
  try {
    const stat = lstatSync(path);
    if (!stat.isDirectory()) return false;
    const resolved = realpathSync(path);
    const rel = relative(realRoot, resolved);
    return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
  } catch {
    return false;
  }
}

function expandWorkspaceGlob(root: string, realRoot: string, pattern: string): readonly string[] {
  if (pattern.startsWith("!")) return [];
  const segments = pattern.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "." || seg === "..")) return [];

  let current: string[] = [""];
  for (const segment of segments) {
    const next: string[] = [];
    for (const prefix of current) {
      if (next.length >= MAX_GLOB_RESULTS) break;
      const base = prefix === "" ? root : join(root, prefix);
      if (segment === "*") {
        let entries: readonly string[] = [];
        try {
          entries = readdirSync(base, { withFileTypes: true })
            .filter(
              (entry) =>
                entry.isDirectory() &&
                !entry.isSymbolicLink() &&
                entry.name !== "node_modules" &&
                entry.name !== ".git",
            )
            .map((entry) => entry.name);
        } catch {
          entries = [];
        }
        for (const name of entries) {
          if (next.length >= MAX_GLOB_RESULTS) break;
          const rel = prefix === "" ? name : `${prefix}/${name}`;
          if (isRealDirInside(join(root, rel), realRoot)) {
            next.push(rel);
          }
        }
      } else {
        const candidate = prefix === "" ? segment : `${prefix}/${segment}`;
        if (isRealDirInside(join(root, candidate), realRoot)) {
          next.push(candidate);
        }
      }
    }
    current = next;
  }

  return current;
}

function scanWorkspaces(root: string): WorkspaceScan {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return { entries: [], hasNegatedGlob: false };
  }
  const globs = workspaceGlobs(root, realRoot);
  const hasNegatedGlob = globs.some((glob) => glob.startsWith("!"));
  const byDir = new Map<string, WorkspaceEntry>();

  for (const glob of globs) {
    for (const dir of expandWorkspaceGlob(root, realRoot, glob)) {
      const manifestPath = join(root, dir, "package.json");
      const manifest = readJsonFile(manifestPath, realRoot);
      if (!isJsonObject(manifest) || typeof manifest.name !== "string") continue;
      byDir.set(dir, {
        dir,
        name: manifest.name,
        versioned: typeof manifest.version === "string",
      });
    }
  }

  return {
    entries: [...byDir.values()].toSorted((a, b) => a.dir.localeCompare(b.dir)),
    hasNegatedGlob,
  };
}

function matchAffectedWorkspaces(
  workspaces: readonly WorkspaceEntry[],
  changedFiles: readonly string[],
): readonly AffectedWorkspace[] {
  const matched = new Map<string, AffectedWorkspace>();

  for (const file of changedFiles) {
    let best: WorkspaceEntry | null = null;
    for (const ws of workspaces) {
      if (file === ws.dir || file.startsWith(`${ws.dir}/`)) {
        if (best === null || ws.dir.length > best.dir.length) {
          best = ws;
        }
      }
    }
    if (best !== null) {
      matched.set(best.dir, { dir: best.dir, name: best.name });
    }
  }

  return [...matched.values()].toSorted((a, b) => a.dir.localeCompare(b.dir));
}

/** Map changed repository-relative paths to exact affected workspace package names. */
export function detectAffectedWorkspaces(
  root: string,
  changedFiles: readonly string[],
): readonly AffectedWorkspace[] {
  return matchAffectedWorkspaces(scanWorkspaces(root).entries, changedFiles);
}

function validateChangesetsWithScan(root: string, scan: WorkspaceScan): ChangesetValidationResult {
  const errors: string[] = [];
  if (scan.hasNegatedGlob) {
    errors.push("package.json workspaces holds a '!' exclusion, which cannot be expanded");
  }

  const changesetDir = join(root, ".changeset");
  if (!existsSync(changesetDir)) {
    return { files: [], errors };
  }

  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return { files: [], errors };
  }

  const files = readdirSync(changesetDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        entry.name.endsWith(".md") &&
        entry.name !== "README.md",
    )
    .map((entry) => `.changeset/${entry.name}`)
    .toSorted();

  const byName = new Map(scan.entries.map((ws) => [ws.name, ws]));
  if (files.length > 0 && byName.size === 0) {
    errors.push("refusing to validate changesets against an empty workspace name set");
    return { files, errors };
  }

  const entryPattern = /^\s*"([^"]+)"\s*:\s*(patch|minor|major)\s*$/;
  for (const relPath of files) {
    const content = readSafeText(join(root, relPath), realRoot);
    if (content === null) {
      errors.push(`${relPath}: unreadable or non-regular file`);
      continue;
    }
    const lines = content.split(/\r?\n/);
    let delimiters = 0;
    let sawVersioned = false;
    let sawIgnored = false;

    for (const line of lines) {
      if (line === "---") {
        delimiters += 1;
        if (delimiters === 2) break;
        continue;
      }
      if (delimiters !== 1) continue;
      const match = entryPattern.exec(line);
      if (!match) continue;
      const pkgName = match[1]!;
      const ws = byName.get(pkgName);
      if (!ws) {
        errors.push(`${relPath}: package '${pkgName}' is not a workspace name`);
      } else if (ws.versioned) {
        sawVersioned = true;
      } else {
        sawIgnored = true;
      }
    }

    if (sawVersioned && sawIgnored) {
      errors.push(`${relPath}: mixes ignored (version-less) and versioned packages`);
    }
  }

  return { files, errors };
}

/** Validate `.changeset/*.md` package names and versioned/unversioned mixing without jq or bash 4. */
export function validateChangesetsInTree(root: string): ChangesetValidationResult {
  return validateChangesetsWithScan(root, scanWorkspaces(root));
}

interface ParsedStatus {
  readonly paths: readonly string[];
  readonly untrackedPaths: readonly string[];
}

function parseStatusEntries(output: string): ParsedStatus {
  const fields = output.split("\0");
  const paths: string[] = [];
  const untrackedPaths: string[] = [];

  for (let i = 0; i < fields.length; i += 1) {
    const entry = fields[i]!;
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    paths.push(path);
    if (status === "??") {
      untrackedPaths.push(path);
    }
    const isRename = status[0] === "R" || status[1] === "R";
    const isCopy = status[0] === "C" || status[1] === "C";
    if (isRename) {
      const sourcePath = fields[i + 1];
      if (sourcePath) paths.push(sourcePath);
      i += 1;
    } else if (isCopy) {
      i += 1;
    }
  }

  return { paths, untrackedPaths };
}

/** Parse NUL-delimited `git status --porcelain=v1 -z --untracked-files=all` paths (retaining rename targets). */
export function parseStatusZ(output: string): readonly string[] {
  const fields = output.split("\0");
  const paths: string[] = [];

  for (let i = 0; i < fields.length; i += 1) {
    const entry = fields[i]!;
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    paths.push(path);
    const isRenameOrCopy =
      status[0] === "R" || status[1] === "R" || status[0] === "C" || status[1] === "C";
    if (isRenameOrCopy) {
      i += 1;
    }
  }

  return paths;
}

function normalizeJsonValue(value: JsonValue): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (!isJsonObject(value)) {
    return value.map((item) => normalizeJsonValue(item));
  }
  const sorted: { [key: string]: JsonValue } = {};
  for (const key of Object.keys(value).toSorted()) {
    const val = value[key];
    if (val !== undefined) {
      sorted[key] = normalizeJsonValue(val);
    }
  }
  return sorted;
}

/** Serialize a JSON value with recursively sorted object keys for order-insensitive equality. */
export function canonicalJson(value: JsonValue): string {
  return JSON.stringify(normalizeJsonValue(value));
}

function extractScriptsJson(raw: string | null): ScriptsSnapshot {
  if (raw === null) return { ok: true, value: "null" };
  try {
    const parsed = JSON.parse(raw) as JsonValue;
    if (!isJsonObject(parsed)) return { ok: false, value: "invalid" };
    return { ok: true, value: canonicalJson(parsed.scripts ?? null) };
  } catch {
    return { ok: false, value: "invalid" };
  }
}

/** Return every changed `package.json` whose `.scripts` block differs from `forkSha`. */
export function detectScriptsChanges(
  root: string,
  forkSha: string,
  candidateFiles: readonly string[],
): readonly string[] {
  if (!FULL_SHA.test(forkSha)) return [];
  let realRoot: string | undefined;
  try {
    realRoot = realpathSync(root);
  } catch {
    realRoot = undefined;
  }

  const pkgFiles = [
    ...new Set(
      candidateFiles.filter((file) => file === "package.json" || file.endsWith("/package.json")),
    ),
  ].toSorted();

  const changed: string[] = [];
  for (const file of pkgFiles) {
    const baseRes = Bun.spawnSync(["git", "show", "--end-of-options", `${forkSha}:${file}`], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: LOCAL_TIMEOUT_MS,
    });
    const baseText = baseRes.success ? baseRes.stdout.toString() : null;
    const headPath = join(root, file);
    const headText = existsSync(headPath) ? readSafeText(headPath, realRoot) : null;
    if (existsSync(headPath) && headText === null) {
      changed.push(file);
      continue;
    }

    const baseScripts = extractScriptsJson(baseText);
    const headScripts = extractScriptsJson(headText);
    if (!baseScripts.ok || !headScripts.ok || baseScripts.value !== headScripts.value) {
      changed.push(file);
    }
  }

  return changed;
}

function gitText(cwd: string, args: readonly string[]): string | null {
  const res = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCAL_TIMEOUT_MS,
  });
  return res.success ? res.stdout.toString() : null;
}

function runChangesetRequired(
  changedFiles: readonly string[],
): "required" | "skip" | "no-changes" | "error" {
  if (changedFiles.length === 0) return "no-changes";
  const scriptPath = join(import.meta.dir, "changeset-required.sh");
  const payload = `${changedFiles.join("\n")}\n`;
  const res = Bun.spawnSync(["bash", scriptPath], {
    stdin: new TextEncoder().encode(payload),
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCAL_TIMEOUT_MS,
  });
  if (!res.success) return "error";
  const verdict = res.stdout.toString().trim();
  if (verdict === "required" || verdict === "skip") return verdict;
  return "error";
}

function splitDiffByFile(patch: string): ReadonlyMap<string, readonly string[]> {
  const byFile = new Map<string, string[]>();
  let currentPath: string | null = null;
  let currentLines: string[] = [];

  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      if (currentPath !== null) {
        byFile.set(currentPath, changedLines(currentLines.join("\n")));
      }
      const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      currentPath = match ? match[2]! : null;
      currentLines = [line];
    } else if (currentPath !== null) {
      currentLines.push(line);
    }
  }
  if (currentPath !== null) {
    byFile.set(currentPath, changedLines(currentLines.join("\n")));
  }
  return byFile;
}

function computeReviewScope(
  root: string,
  diffBase: string,
  committedChanges: readonly ChangedPath[],
  uncommittedChanges: readonly ChangedPath[],
  untrackedPaths: readonly string[],
): ReviewScope {
  const untracked: ChangedPath[] = [];
  for (const path of untrackedPaths) {
    let isSymlink = false;
    try {
      isSymlink = lstatSync(join(root, path)).isSymbolicLink();
    } catch {
      continue;
    }
    untracked.push({ path, modes: [], symlink: isSymlink });
  }

  const changes = [...committedChanges, ...uncommittedChanges, ...untracked];
  const baseScope = reviewScope(changes);
  const untrackedSet = new Set(untracked.map((change) => change.path));
  const committedSet = new Set(committedChanges.map((change) => change.path));
  const uncommittedSet = new Set(uncommittedChanges.map((change) => change.path));

  const statePaths = [...new Set(changes.filter(stateCandidate).map((change) => change.path))];

  let state = false;
  if (baseScope === "full" && statePaths.length > 0) {
    const committedCandidates = statePaths.filter((p) => committedSet.has(p));
    const uncommittedCandidates = statePaths.filter((p) => uncommittedSet.has(p));

    const committedPatch =
      committedCandidates.length > 0
        ? (gitText(root, [
            "--literal-pathspecs",
            "diff",
            "-U0",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "--end-of-options",
            `${diffBase}...HEAD`,
            "--",
            ...committedCandidates,
          ]) ?? "")
        : "";
    const uncommittedPatch =
      uncommittedCandidates.length > 0
        ? (gitText(root, [
            "--literal-pathspecs",
            "diff",
            "-U0",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "--end-of-options",
            "HEAD",
            "--",
            ...uncommittedCandidates,
          ]) ?? "")
        : "";

    const committedByFile = splitDiffByFile(committedPatch);
    const uncommittedByFile = splitDiffByFile(uncommittedPatch);

    state = statePaths.some((path) => {
      const full = join(root, path);
      const diskText = readSafeText(full);
      const lines = untrackedSet.has(path)
        ? (diskText ?? "").split("\n")
        : [...(committedByFile.get(path) ?? []), ...(uncommittedByFile.get(path) ?? [])];
      const contents = diskText ?? lines.join("\n");
      return writesState(path, lines, contents);
    });
  }

  const design = baseScope === "full" && changes.some(designCandidate);
  return reviewScope(changes, state, design);
}

async function runWithTimeout(
  cmd: readonly string[],
  cwd: string,
  timeoutMs: number,
): Promise<boolean> {
  const proc = Bun.spawn([...cmd], { cwd, stdout: "ignore", stderr: "ignore" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);
  const code = await proc.exited;
  clearTimeout(timer);
  return !timedOut && code === 0;
}

function isSafeBranchName(cwd: string, name: string): boolean {
  if (name === "" || name.startsWith("-")) return false;
  const res = Bun.spawnSync(["git", "check-ref-format", "--branch", name], {
    cwd,
    stdout: "ignore",
    stderr: "ignore",
    timeout: LOCAL_TIMEOUT_MS,
  });
  return res.success;
}

async function buildPreflightReport(cwd: string, noFetch: boolean): Promise<PreflightReport> {
  const root = gitText(cwd, ["rev-parse", "--show-toplevel"])?.trim() ?? cwd;
  const branch = gitText(root, ["branch", "--show-current"])?.trim() ?? "";
  const configuredBase = branch
    ? gitText(root, ["config", "--get", `branch.${branch}.gh-merge-base`])?.trim()
    : null;
  const base = configuredBase && isSafeBranchName(root, configuredBase) ? configuredBase : "main";

  let network: "yes" | "no" | "skipped" = "skipped";
  let gh: "yes" | "no" | "skipped" = "skipped";
  if (!noFetch) {
    const [fetchOk, ghOk] = await Promise.all([
      runWithTimeout(
        ["git", "fetch", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`],
        root,
        15_000,
      ),
      runWithTimeout(["gh", "auth", "status"], root, 5_000),
    ]);
    gh = ghOk ? "yes" : "no";
    if (fetchOk) {
      network = "yes";
    } else {
      const lsOk = await runWithTimeout(
        ["git", "ls-remote", "--exit-code", "origin", "HEAD"],
        root,
        5_000,
      );
      network = lsOk ? "yes" : "no";
    }
  }

  const deps: "installed" | "absent" = existsSync(join(root, "node_modules"))
    ? "installed"
    : "absent";
  const transcripts: "yes" | "no" = existsSync(join(homedir(), ".claude", "projects"))
    ? "yes"
    : "no";

  let diffBase = base;
  const originRef = `refs/remotes/origin/${base}`;
  const isAncestor = Bun.spawnSync(
    ["git", "merge-base", "--is-ancestor", "--end-of-options", base, originRef],
    {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: LOCAL_TIMEOUT_MS,
    },
  );
  if (isAncestor.success) {
    diffBase = originRef;
  }

  const forkSha =
    gitText(root, ["merge-base", "--end-of-options", diffBase, "HEAD"])?.trim() ?? null;
  const statusRaw =
    gitText(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) ?? "";
  const statusParsed = parseStatusEntries(statusRaw);
  const uncommittedFiles = [...new Set(statusParsed.paths)].toSorted();

  const committedRaw =
    gitText(root, [
      "diff",
      "--raw",
      "-z",
      "--no-color",
      "--no-ext-diff",
      "--no-renames",
      "--end-of-options",
      `${diffBase}...HEAD`,
    ]) ?? "";
  const uncommittedDiffRaw =
    gitText(root, [
      "diff",
      "--raw",
      "-z",
      "--no-color",
      "--no-ext-diff",
      "--no-renames",
      "--end-of-options",
      "HEAD",
    ]) ?? "";

  const committedChanges = parseRawZ(committedRaw);
  const uncommittedChanges = parseRawZ(uncommittedDiffRaw);
  const committedFiles = committedChanges.map((change) => change.path);
  const changedFiles = [...new Set([...committedFiles, ...uncommittedFiles])].toSorted();

  const scan = scanWorkspaces(root);
  const affectedWorkspaces = matchAffectedWorkspaces(scan.entries, changedFiles);
  const changesetRequired = runChangesetRequired(changedFiles);
  const changesets = validateChangesetsWithScan(root, scan);
  const scope = computeReviewScope(
    root,
    diffBase,
    committedChanges,
    uncommittedChanges,
    statusParsed.untrackedPaths,
  );
  const scriptsChanged = forkSha ? detectScriptsChanges(root, forkSha, changedFiles) : [];

  const hasJsTsChanges = changedFiles.some((file) => COMMENT_FILE_EXT.test(file));
  const diffForComments =
    forkSha && hasJsTsChanges
      ? (gitText(root, [
          "diff",
          "--no-color",
          "--no-ext-diff",
          "--end-of-options",
          forkSha,
          "--",
          "*.ts",
          "*.tsx",
          "*.mjs",
          "*.js",
        ]) ?? "")
      : "";
  const commentDelta = {
    ...countCommentDelta(diffForComments),
    dirty: uncommittedFiles.length > 0,
  };

  return {
    env: { network, gh, deps, transcripts },
    branch,
    base,
    diffBase,
    forkSha,
    uncommittedFiles,
    changedFiles,
    affectedWorkspaces,
    changesetRequired,
    changesets,
    reviewScope: scope,
    scriptsChanged,
    commentDelta,
  };
}

function formatTextReport(report: PreflightReport): string {
  const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  const wsLine =
    report.affectedWorkspaces.length > 0
      ? report.affectedWorkspaces.map((ws) => `${ws.name} (${ws.dir})`).join(", ")
      : "none";
  const csFiles = report.changesets.files.length > 0 ? report.changesets.files.join(", ") : "none";
  const csValid =
    report.changesets.errors.length === 0
      ? "valid"
      : `INVALID (${report.changesets.errors.join("; ")})`;
  const scriptsLine = report.scriptsChanged.length > 0 ? report.scriptsChanged.join(", ") : "none";

  return [
    `env: network=${report.env.network} gh=${report.env.gh} deps=${report.env.deps} transcripts=${report.env.transcripts}`,
    `branch: ${report.branch} (base: ${report.base}, diff_base: ${report.diffBase})`,
    `files: ${report.changedFiles.length} changed, ${report.uncommittedFiles.length} uncommitted`,
    `workspaces: ${wsLine}`,
    `changeset: required=${report.changesetRequired} files=${csFiles} validation=${csValid}`,
    `review-scope: ${report.reviewScope}`,
    `scripts-changed: ${scriptsLine}`,
    `comment-delta: +${report.commentDelta.addedComments} -${report.commentDelta.removedComments} (net ${signed(report.commentDelta.netComments)})${report.commentDelta.dirty ? " [includes uncommitted]" : ""}`,
    "",
  ].join("\n");
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  let noFetch = false;
  let json = false;
  let cwd = process.cwd();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--no-fetch") {
      noFetch = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--cwd") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) {
        process.stderr.write("error: --cwd requires a directory path\n");
        process.exit(1);
      }
      cwd = value;
      i += 1;
    } else {
      process.stderr.write(`error: unknown argument ${arg}\n`);
      process.exit(1);
    }
  }

  const report = await buildPreflightReport(cwd, noFetch);
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatTextReport(report));
  }
}
