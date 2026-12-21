#!/usr/bin/env bun

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonFile(path: string): JsonValue | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as JsonValue;
  } catch {
    return undefined;
  }
}

function workspaceGlobs(root: string): readonly string[] {
  const pkg = readJsonFile(join(root, "package.json"));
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

function expandWorkspaceGlob(root: string, pattern: string): readonly string[] {
  if (pattern.startsWith("!")) return [];
  const segments = pattern.split("/").filter(Boolean);
  let current: string[] = [""];

  for (const segment of segments) {
    const next: string[] = [];
    for (const prefix of current) {
      const base = prefix === "" ? root : join(root, prefix);
      if (segment === "*") {
        let entries: readonly string[] = [];
        try {
          entries = readdirSync(base, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
            .map((entry) => entry.name);
        } catch {
          entries = [];
        }
        for (const name of entries) {
          next.push(prefix === "" ? name : `${prefix}/${name}`);
        }
      } else {
        const candidate = prefix === "" ? segment : `${prefix}/${segment}`;
        if (existsSync(join(root, candidate))) {
          next.push(candidate);
        }
      }
    }
    current = next;
  }

  return current;
}

function listWorkspaceEntries(root: string): readonly WorkspaceEntry[] {
  const globs = workspaceGlobs(root);
  const byDir = new Map<string, WorkspaceEntry>();

  for (const glob of globs) {
    for (const dir of expandWorkspaceGlob(root, glob)) {
      const manifestPath = join(root, dir, "package.json");
      if (!existsSync(manifestPath)) continue;
      const manifest = readJsonFile(manifestPath);
      if (!isJsonObject(manifest) || typeof manifest.name !== "string") continue;
      byDir.set(dir, {
        dir,
        name: manifest.name,
        versioned: typeof manifest.version === "string",
      });
    }
  }

  return [...byDir.values()].toSorted((a, b) => a.dir.localeCompare(b.dir));
}

/** Map changed repository-relative paths to exact affected workspace package names. */
export function detectAffectedWorkspaces(
  root: string,
  changedFiles: readonly string[],
): readonly AffectedWorkspace[] {
  const workspaces = listWorkspaceEntries(root);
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

/** Validate `.changeset/*.md` package names and versioned/unversioned mixing without jq or bash 4. */
export function validateChangesetsInTree(root: string): ChangesetValidationResult {
  const workspaces = listWorkspaceEntries(root);
  const byName = new Map(workspaces.map((ws) => [ws.name, ws]));
  const changesetDir = join(root, ".changeset");
  if (!existsSync(changesetDir)) {
    return { files: [], errors: [] };
  }

  const files = readdirSync(changesetDir)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .toSorted()
    .map((name) => `.changeset/${name}`);

  const errors: string[] = [];
  if (files.length > 0 && byName.size === 0) {
    errors.push("refusing to validate changesets against an empty workspace name set");
    return { files, errors };
  }

  const entryPattern = /^\s*"([^"]+)"\s*:\s*(patch|minor|major)\s*$/;
  for (const relPath of files) {
    const content = readFileSync(join(root, relPath), "utf8");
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

/** Parse NUL-delimited `git status --porcelain=v1 -z --untracked-files=all` paths. */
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
  const pkgFiles = [
    ...new Set(
      candidateFiles.filter((file) => file === "package.json" || file.endsWith("/package.json")),
    ),
  ].toSorted();

  const changed: string[] = [];
  for (const file of pkgFiles) {
    const baseRes = Bun.spawnSync(["git", "show", `${forkSha}:${file}`], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const baseText = baseRes.success ? baseRes.stdout.toString() : null;
    const headPath = join(root, file);
    const headText = existsSync(headPath) ? readFileSync(headPath, "utf8") : null;

    const baseScripts = extractScriptsJson(baseText);
    const headScripts = extractScriptsJson(headText);
    if (!baseScripts.ok || !headScripts.ok || baseScripts.value !== headScripts.value) {
      changed.push(file);
    }
  }

  return changed;
}

function gitText(cwd: string, args: readonly string[]): string | null {
  const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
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
  });
  if (!res.success) return "error";
  const verdict = res.stdout.toString().trim();
  if (verdict === "required" || verdict === "skip") return verdict;
  return "error";
}

function computeReviewScope(root: string, diffBase: string): ReviewScope {
  const committed = gitText(root, ["diff", "--raw", "-z", "--no-renames", `${diffBase}...HEAD`]);
  const uncommitted = gitText(root, ["diff", "--raw", "-z", "--no-renames", "HEAD"]);
  const untrackedRaw = gitText(root, ["ls-files", "-z", "--others", "--exclude-standard"]);
  if (committed === null || uncommitted === null || untrackedRaw === null) return "full-state";

  const untracked = untrackedRaw
    .split("\0")
    .filter(Boolean)
    .map((path): ChangedPath => ({
      path,
      modes: [],
      symlink: lstatSync(join(root, path)).isSymbolicLink(),
    }));

  const changes = [...parseRawZ(committed), ...parseRawZ(uncommitted), ...untracked];
  const baseScope = reviewScope(changes);
  const untrackedPaths = new Set(untracked.map((change) => change.path));

  const diffOf = (range: string, path: string) =>
    changedLines(
      gitText(root, [
        "--literal-pathspecs",
        "diff",
        "-U0",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        range,
        "--",
        path,
      ]) ?? "",
    );

  const state =
    baseScope === "full" &&
    [...new Set(changes.filter(stateCandidate).map((change) => change.path))].some((path) => {
      const full = join(root, path);
      const lines = untrackedPaths.has(path)
        ? readFileSync(full, "utf8").split("\n")
        : [...diffOf(`${diffBase}...HEAD`, path), ...diffOf("HEAD", path)];
      const contents = existsSync(full) ? readFileSync(full, "utf8") : lines.join("\n");
      return writesState(path, lines, contents);
    });

  const design = baseScope === "full" && changes.some(designCandidate);
  return reviewScope(changes, state, design);
}

function buildPreflightReport(cwd: string, noFetch: boolean): PreflightReport {
  const root = gitText(cwd, ["rev-parse", "--show-toplevel"])?.trim() ?? cwd;
  const branch = gitText(root, ["branch", "--show-current"])?.trim() ?? "";
  const configuredBase = branch
    ? gitText(root, ["config", "--get", `branch.${branch}.gh-merge-base`])?.trim()
    : null;
  const base = configuredBase || "main";

  let network: "yes" | "no" | "skipped" = "skipped";
  let gh: "yes" | "no" | "skipped" = "skipped";
  if (!noFetch) {
    const lsRemote = Bun.spawnSync(["git", "ls-remote", "--exit-code", "origin", "HEAD"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    });
    network = lsRemote.success ? "yes" : "no";
    if (lsRemote.success) {
      Bun.spawnSync(["git", "fetch", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 15000,
      });
    }
    const ghRes = Bun.spawnSync(["gh", "auth", "status"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    });
    gh = ghRes.success ? "yes" : "no";
  }

  const deps: "installed" | "absent" = existsSync(join(root, "node_modules"))
    ? "installed"
    : "absent";
  const transcripts: "yes" | "no" = existsSync(join(homedir(), ".claude", "projects"))
    ? "yes"
    : "no";

  let diffBase = base;
  const originRef = `refs/remotes/origin/${base}`;
  const isAncestor = Bun.spawnSync(["git", "merge-base", "--is-ancestor", base, originRef], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (isAncestor.success) {
    diffBase = originRef;
  }

  const forkSha = gitText(root, ["merge-base", diffBase, "HEAD"])?.trim() ?? null;
  const statusRaw =
    gitText(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) ?? "";
  const uncommittedFiles = parseStatusZ(statusRaw).toSorted();
  const committedRaw = gitText(root, ["diff", "--name-only", `${diffBase}...HEAD`]) ?? "";
  const committedFiles = committedRaw.split("\n").filter(Boolean);
  const changedFiles = [...new Set([...committedFiles, ...uncommittedFiles])].toSorted();

  const affectedWorkspaces = detectAffectedWorkspaces(root, changedFiles);
  const changesetRequired = runChangesetRequired(changedFiles);
  const changesets = validateChangesetsInTree(root);
  const scope = computeReviewScope(root, diffBase);
  const scriptsChanged = forkSha ? detectScriptsChanges(root, forkSha, changedFiles) : [];

  const diffForComments = forkSha
    ? (gitText(root, ["diff", forkSha, "--", "*.ts", "*.tsx", "*.mjs", "*.js"]) ?? "")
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
    if (arg === "--no-fetch") noFetch = true;
    else if (arg === "--json") json = true;
    else if (arg === "--cwd" && argv[i + 1]) {
      cwd = argv[i + 1]!;
      i += 1;
    }
  }

  const report = buildPreflightReport(cwd, noFetch);
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatTextReport(report));
  }
}
