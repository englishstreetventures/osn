#!/usr/bin/env bun
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

/** Marks the hook as this script's, so a later run recognises its own work. */
export const GUARD_MARKER = "bare-root-guard";

/**
 * Bumped whenever the refusal text changes. A run replaces an older guard and
 * leaves an equal or newer one alone, so the text can be corrected on machines
 * that already have it.
 */
export const GUARD_VERSION = 2;

const GUARD_COMMENT = `# ${GUARD_MARKER} v${GUARD_VERSION}`;
const GUARD_PATTERN = new RegExp(`#\\s*${GUARD_MARKER}\\s+v(\\d+)`);

const REFUSAL = [
  "STOP — this directory holds the repository worktrees. It is not one of them.",
  "This session has none of the repository configuration: no hooks, no skills, no AGENTS.md.",
  "Moving does not fix it. Neither cd nor EnterWorktree reloads project settings — they are read from the directory the session started in.",
  "Do no work here. Ask the user to start a session inside a worktree (main/, or one beside it).",
  "Git commands that need a working tree fail here: fatal: this operation must be run in a work tree. Nothing is broken and there is nothing to repair — the working tree is in the worktrees.",
] as const;

/** The `SessionStart` hook command: the refusal, then the version marker. */
export function guardCommand(): string {
  const args = REFUSAL.map((line) => `'${line}'`).join(" ");
  return `printf '%s\\n' ${args} ${GUARD_COMMENT}`;
}

type Hook = { readonly type: "command"; readonly command: string; readonly timeout: number };
type HookGroup = { readonly hooks: readonly Hook[] };

function guardGroup(): HookGroup {
  return { hooks: [{ type: "command", command: guardCommand(), timeout: 5 }] };
}

type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;
type JsonObject = { readonly [key: string]: JsonValue };

export type SettingsPlan =
  | { readonly action: "created" | "merged"; readonly json: string; readonly note: string }
  | { readonly action: "unchanged" | "refused"; readonly note: string };

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function guardVersionOf(group: unknown): number | null {
  if (!isObject(group) || !Array.isArray(group.hooks)) return null;

  for (const hook of group.hooks) {
    if (!isObject(hook) || typeof hook.command !== "string") continue;
    const match = GUARD_PATTERN.exec(hook.command);
    if (match?.[1] !== undefined) return Number(match[1]);
  }

  return null;
}

function render(settings: JsonObject): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/**
 * Decide what to do with an existing `settings.json`, given its text (or
 * `null` when there is none).
 *
 * The file may already carry someone's own hooks and permissions, so this
 * never rewrites it wholesale: it keeps every key and every other hook, and
 * appends or replaces one `SessionStart` group. Any shape the merge cannot
 * reason about is refused rather than guessed at — and each of those shapes is
 * also one Claude Code itself rejects, so a refusal here names a file that is
 * already broken for the harness.
 *
 * The round trip through `JSON.parse` and `JSON.stringify` reprints the file:
 * comments are impossible in this format anyway, but indentation and blank
 * lines do not survive.
 */
export function planSettings(existing: string | null): SettingsPlan {
  if (existing === null || existing.trim() === "") {
    return {
      action: "created",
      json: render({
        $schema: "https://json.schemastore.org/claude-code-settings.json",
        hooks: { SessionStart: [guardGroup()] },
      }),
      note: "no settings.json was there",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(existing);
  } catch {
    return {
      action: "refused",
      note: "settings.json is not valid JSON — Claude Code cannot read it either; fix it, then run this again",
    };
  }

  if (!isObject(parsed)) return { action: "refused", note: "settings.json is not a JSON object" };

  const hooks = parsed.hooks;
  if (hooks !== undefined && !isObject(hooks)) {
    return { action: "refused", note: 'settings.json has a "hooks" that is not an object' };
  }

  const sessionStart = isObject(hooks) ? hooks.SessionStart : undefined;
  if (sessionStart !== undefined && !Array.isArray(sessionStart)) {
    return {
      action: "refused",
      note: 'settings.json has a "hooks.SessionStart" that is not an array',
    };
  }

  const groups: readonly JsonValue[] = Array.isArray(sessionStart) ? sessionStart : [];
  for (const group of groups) {
    if (!isObject(group) || (group.hooks !== undefined && !Array.isArray(group.hooks))) {
      return {
        action: "refused",
        note: "settings.json has a SessionStart entry this script does not recognise as a hook group",
      };
    }
  }

  const existingIndex = groups.findIndex((group) => guardVersionOf(group) !== null);
  if (existingIndex !== -1) {
    const version = guardVersionOf(groups[existingIndex]) ?? 0;
    if (version >= GUARD_VERSION) {
      return { action: "unchanged", note: `the guard is already there (v${version})` };
    }
  }

  const merged: readonly JsonValue[] =
    existingIndex === -1
      ? [...groups, guardGroup()]
      : groups.map((group, index) => (index === existingIndex ? guardGroup() : group));

  const otherHooks: JsonObject = isObject(hooks) ? hooks : {};

  return {
    action: "merged",
    json: render({ ...parsed, hooks: { ...otherHooks, SessionStart: merged } }),
    note:
      existingIndex === -1
        ? "kept every other key and hook"
        : "replaced an older version of the guard",
  };
}

/** The worktree paths in `git worktree list --porcelain` output. */
export function parseWorktreeList(porcelain: string): readonly string[] {
  return porcelain
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length).trim())
    .filter((path) => path !== "");
}

function withoutTrailingSlash(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end);
}

/**
 * The directory that holds the worktrees, or `null` when this checkout is not
 * laid out that way.
 *
 * Two conditions, and both are needed. The common directory is git's own
 * directory: in an ordinary clone it is `<repo>/.git`, and in this layout it
 * is the directory the worktrees sit in. So the basename decides the shape.
 * A `--separate-git-dir` clone also has a common directory named something
 * else, which is what the second condition rules out: at least one registered
 * worktree has to live inside it.
 *
 * `git worktree list` reports the common directory itself first — that row is
 * how git names the repository's main worktree, which in this layout has no
 * working tree of its own — so the descendant test is strict. That row is also
 * why the skills link below names `main/` directly instead of looking for "the
 * worktree on main", which would find this one.
 *
 * Both arguments must already be resolved to real paths: macOS resolves `/tmp`
 * to `/private/tmp`, and a prefix test on the two spellings of one directory
 * answers no.
 */
export function bareRootFrom(commonDir: string, worktrees: readonly string[]): string | null {
  const root = withoutTrailingSlash(commonDir.trim());
  if (root === "" || basename(root) === ".git") return null;

  const prefix = root.endsWith("/") ? root : `${root}/`;
  const holdsAWorktree = worktrees.some((worktree) => {
    const path = withoutTrailingSlash(worktree.trim());
    return path !== root && path.startsWith(prefix);
  });

  return holdsAWorktree ? root : null;
}

export type Step = {
  /** `settings`, `skills` or `mods`. */
  readonly what: string;
  /** What happened: `created`, `merged`, `unchanged`, `refused`, `linked`, `skipped`. */
  readonly action: string;
  readonly note: string;
};

async function pathKind(path: string): Promise<"missing" | "symlink" | "other"> {
  try {
    const stats = await lstat(path);
    return stats.isSymbolicLink() ? "symlink" : "other";
  } catch {
    return "missing";
  }
}

async function symlinkTarget(path: string): Promise<string | null> {
  try {
    return await readlink(path);
  } catch {
    return null;
  }
}

async function writeSettings(claudeDir: string): Promise<Step> {
  const path = join(claudeDir, "settings.json");

  let existing: string | null = null;
  try {
    existing = await readFile(path, "utf8");
  } catch {
    existing = null;
  }

  const plan = planSettings(existing);
  if (!("json" in plan)) return { what: "settings", action: plan.action, note: plan.note };

  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, plan.json);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }

  return { what: "settings", action: plan.action, note: plan.note };
}

async function linkSkills(bareRoot: string, claudeDir: string): Promise<Step> {
  const link = join(claudeDir, "skills");
  const target = join(bareRoot, "main", ".claude", "skills");
  const relative = join("..", "main", ".claude", "skills");

  const kind = await pathKind(link);
  if (kind === "symlink") {
    const current = await symlinkTarget(link);
    const points = current === null ? null : resolve(claudeDir, current);
    return points === target
      ? { what: "skills", action: "unchanged", note: `already linked to ${relative}` }
      : {
          what: "skills",
          action: "skipped",
          note: `a link is already there, pointing at ${current ?? "nothing readable"}`,
        };
  }

  if (kind === "other") {
    return {
      what: "skills",
      action: "skipped",
      note: "a real directory is already there — left alone",
    };
  }

  if ((await pathKind(target)) === "missing") {
    return { what: "skills", action: "skipped", note: `no skills to link at ${target}` };
  }

  await symlink(relative, link);
  return { what: "skills", action: "linked", note: `${link} -> ${relative}` };
}

async function refusedOnError(what: string, step: Promise<Step>): Promise<Step> {
  try {
    return await step;
  } catch (error) {
    return { what, action: "refused", note: error instanceof Error ? error.message : "failed" };
  }
}

/**
 * Write the guard into `<bareRoot>/.claude/`, and link the skills there to the
 * `main` worktree's. Reports one step each; neither ever replaces something it
 * did not write.
 */
export async function bootstrap(bareRoot: string): Promise<readonly Step[]> {
  const claudeDir = join(bareRoot, ".claude");
  await mkdir(claudeDir, { recursive: true });

  return [
    await refusedOnError("settings", writeSettings(claudeDir)),
    await refusedOnError("skills", linkSkills(bareRoot, claudeDir)),
  ];
}

async function realPathOr(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return path;
  }
}

type GitResult = { readonly stdout: string; readonly error: string | null };

async function runGit(...args: readonly string[]): Promise<GitResult> {
  try {
    const proc = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    return { stdout, error: exitCode === 0 ? null : stderr.trim().replaceAll("\n", " / ") };
  } catch {
    return { stdout: "", error: "no git on PATH" };
  }
}

async function git(...args: readonly string[]): Promise<string | null> {
  const { stdout, error } = await runGit(...args);
  if (error === null) return stdout;
  console.log(`bootstrap-bare-root: git ${args[0]} failed — ${error}`);
  return null;
}

const MAIN_REF = "refs/remotes/origin/main";

/**
 * Create the detached `claude-mods` worktree that Claude Code loads the mods
 * from, at origin's `main`. An existing one is never moved or changed; an
 * empty folder counts as missing.
 *
 * `--force` is for a worktree folder that was deleted by hand: git still has
 * it registered and refuses a plain `worktree add` there. `worktrees` holds
 * the registered paths, already resolved to real paths.
 */
export async function restoreMods(bareRoot: string, worktrees: readonly string[]): Promise<Step> {
  const path = join(bareRoot, "claude-mods");
  const files = await readdir(path).catch(() => null);
  if ((await pathKind(path)) !== "missing" && files?.length !== 0) {
    return files?.includes(".git") === true && worktrees.includes(await realPathOr(path))
      ? { what: "mods", action: "unchanged", note: `already a worktree at ${path}` }
      : { what: "mods", action: "skipped", note: `${path} is there but is not a working worktree` };
  }

  const fetched = await runGit("-C", bareRoot, "fetch", "origin", `+refs/heads/main:${MAIN_REF}`);
  const added = await runGit(
    "-C",
    bareRoot,
    "worktree",
    "add",
    "--force",
    "--detach",
    path,
    MAIN_REF,
  );
  if (added.error !== null) {
    const reasons = [fetched.error, added.error].filter((reason) => reason !== null);
    return { what: "mods", action: "refused", note: reasons.join("; ") };
  }

  const stale = fetched.error === null ? "" : ` as last fetched (${fetched.error})`;
  return { what: "mods", action: "created", note: `${path}, detached at origin/main${stale}` };
}

function pluginDirsOf(settings: string): readonly string[] | null {
  try {
    const parsed: unknown = JSON.parse(settings);
    const env = isObject(parsed) ? parsed.env : undefined;
    const dirs = isObject(env) ? env.CLAUDE_CODE_PLUGIN_DIRS : undefined;
    return typeof dirs === "string" ? dirs.split(":").filter((dir) => dir !== "") : [];
  } catch {
    return null;
  }
}

async function accountWarnings(account: string): Promise<readonly string[]> {
  const path = join(account, "settings.json");
  const settings = await readFile(path, "utf8").catch(() => null);
  if (settings === null) return [];

  const dirs = pluginDirsOf(settings);
  if (dirs === null) return [`${path} is not valid JSON, so its mods folders were not checked`];

  const missing = await Promise.all(
    dirs.map((dir) =>
      realpath(dir).then(
        () => null,
        () => dir,
      ),
    ),
  );
  return missing
    .filter((dir) => dir !== null)
    .map((dir) => `WARNING — ${path} names a mods folder that does not exist: ${dir}`);
}

/**
 * One warning for each folder that an account's `CLAUDE_CODE_PLUGIN_DIRS`
 * names and that does not exist. Claude Code says nothing about such a folder;
 * its mods just do not load. The accounts are `$CLAUDE_CONFIG_DIR`,
 * `~/.claude` and every `~/.claude-*`. Reads the settings files only.
 */
export async function missingModsWarnings(
  home: string,
  configDir: string | undefined,
): Promise<readonly string[]> {
  const entries = await readdir(home).catch(() => []);
  const accounts = entries
    .filter((name) => name === ".claude" || name.startsWith(".claude-"))
    .map((name) => join(home, name));
  if (configDir !== undefined && configDir !== "") accounts.push(resolve(configDir));

  const warnings = await Promise.all([...new Set(accounts)].map(accountWarnings));
  return warnings.flat();
}

async function warnAlsoAboutMods(warnings: readonly string[]): Promise<void> {
  const missingMods = await missingModsWarnings(homedir(), process.env.CLAUDE_CONFIG_DIR);
  for (const warning of [...warnings, ...missingMods]) {
    console.error(`bootstrap-bare-root: ${warning}`);
  }
}

if (import.meta.main) {
  const commonDir = await git("rev-parse", "--path-format=absolute", "--git-common-dir");
  const worktreeList = commonDir === null ? null : await git("worktree", "list", "--porcelain");

  if (commonDir === null || worktreeList === null) process.exit(0);

  const resolved = await realPathOr(commonDir.trim());
  const worktrees = await Promise.all(parseWorktreeList(worktreeList).map(realPathOr));

  const bareRoot = bareRootFrom(resolved, worktrees);

  if (bareRoot === null) {
    console.log("bootstrap-bare-root: this checkout keeps its worktrees elsewhere, nothing to do");
    await warnAlsoAboutMods([]);
    process.exit(0);
  }

  const steps = [...(await bootstrap(bareRoot)), await restoreMods(bareRoot, worktrees)];
  console.log(`bootstrap-bare-root: ${bareRoot}`);
  for (const step of steps) console.log(`   ${step.what}: ${step.action} — ${step.note}`);

  const refused = (what: string) =>
    steps.some((step) => step.what === what && step.action === "refused");
  await warnAlsoAboutMods([
    ...(refused("settings")
      ? ["the guard is NOT installed — a session started there still gets no warning."]
      : []),
    ...(refused("mods")
      ? ["the claude-mods worktree is NOT there — no session loads the mods from it."]
      : []),
  ]);

  process.exit(0);
}
