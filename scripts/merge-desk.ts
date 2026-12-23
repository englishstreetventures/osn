#!/usr/bin/env bun
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  constants,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";

const OWNER = "englishstreetventures";
const REPO = `${OWNER}/osn`;
const LABEL = "social.osn.merge-desk";
const SOURCE = "scripts/merge-desk.ts";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LOCK_STALE = 30 * MINUTE;
const PAGE_CAP = 30;
const PER_PAGE = 10;
const LOG_CAP = 1024 * 1024;
const NOTES_CAP = 50 * 1024 * 1024;
const GENERATED = [
  "node_modules",
  "dist",
  "reports",
  "e2e-artifacts",
  "test-artifacts",
  "d1-artifacts",
  "__screenshots__",
  ".turbo",
  ".wrangler",
  ".astro",
  ".vitest",
  ".vite",
  ".alchemy",
  ".local-billing",
  ".cc-writes",
];
const STATUSES: ReadonlySet<string> = new Set(["busy", "shell", "waiting", "idle"]);

type JsonValue = string | number | boolean | null | readonly JsonValue[] | Json;
interface Json {
  readonly [key: string]: JsonValue;
}

interface Pull {
  readonly number: number;
  readonly branch: string;
  readonly head: string;
  readonly base: string;
  readonly ours: boolean;
  readonly mergedAt: number;
  readonly sha: string;
  readonly body: string;
}

interface Pending {
  readonly pull: Pull;
  readonly landedAt: number;
  closes: boolean;
  wake: boolean;
  closed: string[];
  retryAt: number;
}

interface Unlanded {
  readonly pull: Pull;
  readonly news: boolean;
  readonly since: number;
  readonly retryAt: number;
}

interface Held {
  readonly until: number;
  readonly by: string;
}

interface Note {
  readonly text: string;
  readonly at: number;
}

interface State {
  lastOk: number | null;
  failures: number;
  accounts: string[];
  lookedUp: string[];
  merged: Record<string, Pull>;
  unlanded: Unlanded[];
  pending: Pending[];
  seen: Record<string, number>;
  held: Record<string, Held>;
  retry: Record<string, Note>;
  leftovers: Record<string, string>;
  items: Record<string, string>;
  notes: Record<string, Note>;
  versionAt: number;
  outdated: boolean;
}

interface Worktree {
  readonly path: string;
  readonly head: string;
  readonly branch: string;
  readonly nested: boolean;
}

interface Session {
  readonly account: string;
  readonly id: string;
  readonly job: string | null;
  readonly live: boolean;
  readonly status: string;
  readonly outcome: string;
  readonly tasks: number;
  readonly unwatched: boolean;
  readonly selfWake: boolean;
  lastActive: number;
  readonly folders: readonly string[];
  readonly opened: readonly number[];
  readonly transcripts: readonly string[];
}

const EMPTY: State = {
  lastOk: null,
  failures: 0,
  accounts: [],
  lookedUp: [],
  merged: {},
  unlanded: [],
  pending: [],
  seen: {},
  held: {},
  retry: {},
  leftovers: {},
  items: {},
  notes: {},
  versionAt: 0,
  outdated: false,
};

const say = (line: string) => void process.stdout.write(`${line}\n`);
const complain = (line: string) => void process.stderr.write(`${line}\n`);

const home = homedir();
const rehearsal = home.startsWith(`${realpathSync(tmpdir())}/`);
const now = (rehearsal && Number(Bun.env.MERGE_DESK_NOW)) || Date.now();

interface Output {
  readonly ok: boolean;
  readonly out: string;
  readonly err: string;
}

interface RunOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
}

const CLEAN_ENV = Object.fromEntries(
  Object.entries(Bun.env).filter(([key]) => !key.startsWith("GIT_") || rehearsal),
);

function run(command: readonly string[], options: RunOptions = {}): Output {
  const r = Bun.spawnSync([...command], {
    cwd: options.cwd ?? "/",
    env: { ...CLEAN_ENV, GIT_NO_REPLACE_OBJECTS: "1", ...options.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 5 * MINUTE,
  });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
}

function must(command: readonly string[], options: RunOptions = {}): string {
  const r = run(command, options);
  if (!r.ok) throw new Error(`${command.join(" ").slice(0, 160)}: ${r.err.slice(0, 300)}`);
  return r.out;
}

function gh<T>(...args: readonly string[]): T {
  return JSON.parse(must(["gh", "api", ...args])) as T;
}

function findBare(): string {
  if (Bun.env.MERGE_DESK_BARE) return Bun.env.MERGE_DESK_BARE;
  const r = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: process.cwd(),
  });
  const bare = r.out.trim();
  if (!r.ok || basename(bare) === ".git") {
    complain("merge-desk: run it from a worktree of the bare repository");
    process.exit(1);
  }
  return bare;
}

const bare = findBare();
const desk = join(home, "Library/Application Support/osn-merge-desk");
const installed = join(desk, "merge-desk.ts");
const statePath = join(desk, "state.json");
const lockPath = join(desk, "lock");
const plistPath = join(home, "Library/LaunchAgents", `${LABEL}.plist`);
const SAFE = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
];
const git = (...args: readonly string[]) => must(["git", "-C", bare, ...SAFE, ...args]);

function gitIn(tree: Worktree, ...args: readonly string[]): string {
  const pointer = readFileSync(join(tree.path, ".git"), "utf8").trim();
  const admin = pointer.replace(/^gitdir: /, "");
  const own =
    dirname(admin) === join(bare, "worktrees") &&
    readFileSync(join(admin, "gitdir"), "utf8").trim() === join(tree.path, ".git") &&
    readFileSync(join(admin, "commondir"), "utf8").trim() === "../..";
  if (!own) throw new Error(`${tree.path}/.git does not point at this repository`);
  return must(["git", ...SAFE, ...args], {
    cwd: tree.path,
    env: { GIT_DIR: admin, GIT_COMMON_DIR: bare, GIT_WORK_TREE: tree.path },
  });
}
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function loadState(): State {
  if (!existsSync(statePath)) return structuredClone(EMPTY);
  return { ...structuredClone(EMPTY), ...(JSON.parse(readFileSync(statePath, "utf8")) as State) };
}

function saveState(state: State): void {
  const next = `${statePath}.next`;
  writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(next, statePath);
}

const token = randomUUID();

function takeLock(): boolean {
  mkdirSync(desk, { recursive: true, mode: 0o700 });
  if (existsSync(lockPath) && Math.abs(Date.now() - statSync(lockPath).mtimeMs) > LOCK_STALE)
    rmSync(lockPath, { force: true });
  try {
    writeFileSync(lockPath, token, { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") return false;
    throw error;
  }
}

const holdsLock = () => existsSync(lockPath) && readFileSync(lockPath, "utf8") === token;

function keepLock(): void {
  if (!holdsLock()) throw new Error("another pass took the lock");
  utimesSync(lockPath, new Date(), new Date());
}

function trimLog(name: string): void {
  const path = join(desk, name);
  if (!existsSync(path) || statSync(path).size <= LOG_CAP) return;
  writeFileSync(path, readFileSync(path).subarray(-LOG_CAP / 2));
}

function toPull(raw: unknown): Pull[] {
  const p = raw as {
    number: number;
    body: string | null;
    author_association: string;
    merged_at: string | null;
    merge_commit_sha: string | null;
    head: { ref: string; sha: string; repo: { full_name: string } | null };
    base: { ref: string };
  };
  if (p.merged_at === null) return [];
  const trusted = ["OWNER", "MEMBER", "COLLABORATOR"].includes(p.author_association);
  const pull = {
    number: p.number,
    branch: p.head.ref,
    head: p.head.sha,
    base: p.base.ref,
    ours: trusted && p.head.repo?.full_name === REPO,
    mergedAt: Date.parse(p.merged_at),
    sha: p.merge_commit_sha ?? "",
    body: p.body ?? "",
  };
  return [pull];
}

const ours = (list: readonly unknown[]) => list.flatMap(toPull).filter((p) => p.ours);

function mergedPullsOf(branch: string): Pull[] {
  const head = encodeURIComponent(`${OWNER}:${branch}`);
  const list = gh<unknown[]>(`repos/${REPO}/pulls?state=closed&per_page=100&head=${head}`);
  return ours(list).filter((p) => p.branch === branch);
}

interface RecentMerges {
  readonly pulls: Pull[];
  readonly capped: boolean;
}

function recentMerges(since: number): RecentMerges {
  const pulls: Pull[] = [];
  for (let page = 1; page <= PAGE_CAP; page += 1) {
    const list = gh<readonly { updated_at: string }[]>(
      `repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=${PER_PAGE}&page=${page}`,
    );
    pulls.push(...ours(list));
    if (list.length < PER_PAGE || Date.parse(list.at(-1)?.updated_at ?? "") < since)
      return { pulls, capped: false };
  }
  return { pulls, capped: true };
}

function landed(pull: Pull, depth = 0): boolean {
  if (pull.base === "main") return true;
  if (depth >= 10 || !/^[0-9a-f]{40}$/.test(pull.sha)) return false;
  const compared = gh<{ status: string }>(`repos/${REPO}/compare/main...${pull.sha}?per_page=1`);
  if (compared.status === "behind" || compared.status === "identical") return true;
  return mergedPullsOf(pull.base)
    .filter((parent) => parent.mergedAt >= pull.mergedAt - MINUTE)
    .some((parent) => landed(parent, depth + 1));
}

function listWorktrees(): Worktree[] {
  const found: Omit<Worktree, "nested">[] = [];
  const paths: string[] = [];
  for (const block of git("worktree", "list", "--porcelain").split("\n\n")) {
    const lines = block.split("\n");
    const value = (key: string) =>
      lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1);
    const flagged = lines.some((line) => /^(bare|detached|locked|prunable)( |$)/.test(line));
    const path = value("worktree");
    if (path) paths.push(path);
    const head = value("HEAD");
    const branch = value("branch")?.replace(/^refs\/heads\//, "");
    if (flagged || !path || !head || !branch || branch === "main") continue;
    found.push({ path, head, branch });
  }
  return found.map((tree) =>
    Object.assign(tree, { nested: paths.some((path) => path.startsWith(`${tree.path}/`)) }),
  );
}

class Unreadable extends Error {}

function readObject(path: string, required: readonly string[]): Json | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw new Unreadable(`${path} cannot be read`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Unreadable(`${path} is not JSON`);
  }
  if (!isObject(value)) throw new Unreadable(`${path} is not an object`);
  for (const key of required) if (!(key in value)) throw new Unreadable(`${path} has no ${key}`);
  return value;
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

function accountFolders(): string[] {
  return readdirSync(home)
    .filter((name) => /^\.claude(-|$)/.test(name) && existsSync(join(home, name, "sessions")))
    .toSorted();
}

const strings = (values: readonly unknown[]) =>
  values.filter((v): v is string => typeof v === "string" && v !== "");

function time(value: unknown, path: string): number {
  const at = typeof value === "number" ? value : Date.parse(String(value));
  if (Number.isNaN(at)) throw new Unreadable(`${path} has no usable updatedAt`);
  return at;
}

function openedBy(children: unknown, path: string): number[] {
  if (children === null) return [];
  if (!Array.isArray(children)) throw new Unreadable(`${path} has children that are not a list`);
  return children.flatMap((child: unknown) => {
    if (!isObject(child) || typeof child.kind !== "string")
      throw new Unreadable(`${path} has a child of no known kind`);
    if (child.kind !== "pr") return [];
    if (typeof child.href !== "string")
      throw new Unreadable(`${path} has a pull request with no href`);
    const { href } = child;
    const match = new RegExp(`github\\.com/${REPO}/pull/(\\d+)$`).exec(href);
    return match ? [Number(match[1])] : [];
  });
}

function readSessions(known: readonly string[]): Session[] {
  const accounts = accountFolders();
  const gone = known.filter((name) => !accounts.includes(name));
  if (gone.length > 0) throw new Unreadable(`${gone.join(", ")} is gone`);

  const sessions: Session[] = [];
  for (const name of accounts) {
    const account = join(home, name);
    const live = new Map<string, Json>();
    for (const file of readdirSync(join(account, "sessions"))) {
      if (!file.endsWith(".json")) continue;
      const path = join(account, "sessions", file);
      const value = readObject(path, ["pid", "sessionId", "status", "updatedAt"]);
      if (value === null) continue;
      if (typeof value.pid !== "number")
        throw new Unreadable(`${path} has a pid that is not a number`);
      if (!alive(value.pid)) continue;
      if (!STATUSES.has(String(value.status)))
        throw new Unreadable(`${path} has the status ${String(value.status)}`);
      live.set(String(value.sessionId), { ...value, updatedAt: time(value.updatedAt, path) });
    }

    const jobs = join(account, "jobs");
    if (!existsSync(jobs)) throw new Unreadable(`${jobs} is gone`);
    for (const job of readdirSync(jobs)) {
      if (!lstatSync(join(jobs, job)).isDirectory()) continue;
      const path = join(jobs, job, "state.json");
      const value = readObject(path, ["sessionId", "updatedAt", "children", "state"]);
      if (value === null) continue;
      const id = String(value.sessionId);
      const running = live.get(id);
      live.delete(id);
      const inFlight = isObject(value.inFlight) ? Number(value.inFlight.tasks ?? 1) : 1;
      sessions.push({
        account,
        id,
        job,
        live: running !== undefined,
        status: String(running?.status ?? "idle"),
        outcome: String(value.state),
        tasks: running ? inFlight : 0,
        unwatched: running ? running.unwatched === true : true,
        selfWake: Boolean(value.selfWake),
        lastActive: Math.max(time(value.updatedAt, path), Number(running?.updatedAt ?? 0)),
        folders: strings([value.cwd, value.worktreePath, running?.cwd]),
        opened: openedBy(value.children, path),
        transcripts: strings([value.linkScanPath]),
      });
    }

    for (const [id, value] of live) {
      const projects = join(account, "projects");
      const folders = existsSync(projects) ? readdirSync(projects) : [];
      sessions.push({
        account,
        id,
        job: null,
        live: true,
        status: String(value.status),
        outcome: "",
        tasks: 0,
        unwatched: false,
        selfWake: false,
        lastActive: Number(value.updatedAt),
        folders: strings([value.cwd]),
        opened: [],
        transcripts: folders
          .map((folder) => join(projects, folder, `${id}.jsonl`))
          .filter((path) => existsSync(path)),
      });
    }
  }
  return sessions;
}

function toolCallNames(transcript: string, worktree: string): boolean {
  if (!existsSync(transcript)) return true;
  const name = relative(bare, worktree);
  const path = new RegExp(
    `(?:${RegExp.escape(basename(bare))}|\\.\\.)/${RegExp.escape(name)}(?![\\w.-])`,
  );
  return readFileSync(transcript, "utf8")
    .split("\n")
    .some((line) => {
      if (!line.includes(name) || !line.includes('"tool_use"')) return false;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        return false;
      }
      const message = isObject(record) && isObject(record.message) ? record.message : {};
      const content = Array.isArray(message.content) ? message.content : [];
      return content.some(
        (part: unknown) =>
          isObject(part) && part.type === "tool_use" && path.test(JSON.stringify(part.input)),
      );
    });
}

const activeNow = (s: Session) =>
  s.live && (s.status === "busy" || s.status === "shell" || s.tasks > 0);

function holder(sessions: readonly Session[], tree: Worktree, pull: Pull): Session | undefined {
  const recent = sessions.filter((s) => activeNow(s) || now - s.lastActive < DAY);
  return (
    recent.find((s) => s.opened.includes(pull.number)) ??
    recent.find((s) =>
      s.folders.some((dir) => dir === tree.path || dir.startsWith(`${tree.path}/`)),
    ) ??
    recent.find((s) => s.job !== null && s.transcripts.length === 0) ??
    recent.find((s) => s.transcripts.some((path) => toolCallNames(path, tree.path)))
  );
}

function copyNote(from: string, name: string, folder: string): void {
  const source = join(from, name);
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile() || realpathSync(source) !== source)
      throw new Error(`${name} is reached through a link`);
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), readFileSync(fd), { flag: "wx", mode: 0o600 });
  } finally {
    closeSync(fd);
  }
}

function uncommitted(tree: Worktree): string | null {
  if (/^160000 /m.test(gitIn(tree, "ls-files", "--stage")))
    return "has another repository committed inside it";
  const changes = gitIn(
    tree,
    "status",
    "--porcelain",
    "--untracked-files=normal",
    "--ignore-submodules=all",
  );
  return changes === "" ? null : "has uncommitted work";
}

function archiveNotes(tree: Worktree): string | null {
  const names = gitIn(
    tree,
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--",
    ".",
    ...GENERATED.map((name) => `:(exclude,glob)**/${name}/**`),
  )
    .split("\0")
    .filter((name) => name !== "" && lstatSync(join(tree.path, name)).isFile());
  if (names.length === 0) return null;
  const size = names.reduce((sum, name) => sum + statSync(join(tree.path, name)).size, 0);
  if (size > NOTES_CAP) throw new Error(`its ignored files come to ${size} bytes`);

  const parent = join(desk, `worktree-archive-${new Date(now).toLocaleDateString("sv")}`);
  let folder = join(parent, basename(tree.path));
  for (let n = 2; existsSync(folder); n += 1) folder = join(parent, `${basename(tree.path)}-${n}`);
  mkdirSync(folder, { recursive: true });
  try {
    for (const name of names) copyNote(tree.path, name, folder);
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return folder;
}

function removeWorktree(pass: Pass, tree: Worktree): string {
  const archive = archiveNotes(tree);
  try {
    const found = uncommitted(tree);
    if (found) throw new Error(`it ${found}`);
    git("worktree", "remove", "--force", tree.path);
  } catch (error) {
    const registered = git("worktree", "list", "--porcelain").includes(`worktree ${tree.path}\n`);
    if (registered && archive) rmSync(archive, { recursive: true, force: true });
    if (!registered)
      pass.state.leftovers[tree.path] =
        `git removed only part of ${tree.path}. Delete the folder, then the branch ${tree.branch}; its notes are in ${archive ?? "no folder"}`;
    throw error;
  }
  git("update-ref", "-d", `refs/heads/${tree.branch}`, tree.head);
  run(["git", "-C", bare, ...SAFE, "config", "--remove-section", `branch.${tree.branch}`]);
  return `removed ${tree.path} and ${tree.branch} at ${tree.head}, notes in ${archive ?? "no folder"}`;
}

interface Pass {
  readonly dry: boolean;
  readonly state: State;
  readonly items: Record<string, string>;
  readonly log: (line: string) => void;
}

const worktreeKey = (tree: Worktree) => `worktree:${tree.path}`;

function noteMerges(state: State, trees: readonly Worktree[]): void {
  const since = (state.lastOk ?? now - DAY) - 10 * MINUTE;
  const branches = new Set(trees.map((tree) => tree.branch));
  const { pulls, capped } = recentMerges(since);
  state.lookedUp = capped ? [] : state.lookedUp.filter((branch) => branches.has(branch));

  for (const branch of branches) {
    if (state.lookedUp.includes(branch)) continue;
    pulls.push(...mergedPullsOf(branch));
    state.lookedUp.push(branch);
  }

  const waiting = new Map(state.unlanded.map((entry) => [entry.pull.number, entry]));
  const byNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  for (const entry of state.unlanded) byNumber.set(entry.pull.number, entry.pull);
  state.unlanded = [];
  for (const pull of byNumber.values()) {
    const earlier = waiting.get(pull.number);
    const news =
      state.seen[pull.number] === undefined &&
      (earlier?.news ?? pull.mergedAt > Math.min(since, now - DAY));
    const current = state.merged[pull.branch];
    const forTree = branches.has(pull.branch) && pull.mergedAt > (current?.mergedAt ?? 0);
    if (!news && !forTree) continue;
    if (earlier && earlier.retryAt > now) {
      state.unlanded.push(earlier);
      continue;
    }
    if (!landed(pull)) {
      const first = earlier?.since ?? now;
      if (now - first < 30 * DAY)
        state.unlanded.push({ pull, news, since: first, retryAt: now + HOUR });
      continue;
    }
    if (forTree) state.merged[pull.branch] = pull;
    if (!news) continue;
    state.seen[pull.number] = now;
    const landedAt = earlier ? now : pull.mergedAt;
    state.pending.push({ pull, landedAt, closes: false, wake: false, closed: [], retryAt: 0 });
  }

  for (const branch of Object.keys(state.merged))
    if (!branches.has(branch)) delete state.merged[branch];
  for (const [number, at] of Object.entries(state.seen))
    if (now - at > 60 * DAY) delete state.seen[number];
}

interface IssueEvent {
  readonly event: string;
  readonly created_at: string;
}

function closeIssue(pass: Pass, pull: Pull, repo: string, issueNumber: string): void {
  const path = `repos/${repo}/issues/${issueNumber}`;
  const issue = gh<Json>(path);
  if ("pull_request" in issue || issue.state !== "open") return;
  const events = gh<readonly IssueEvent[]>("--paginate", `${path}/events?per_page=100`);
  const touched = events.some(
    (e) =>
      (e.event === "closed" || e.event === "reopened") && Date.parse(e.created_at) >= pull.mergedAt,
  );
  if (touched) return;
  if (pass.dry) return pass.log(`would close ${repo}#${issueNumber}, named by #${pull.number}`);
  gh<Json>("-X", "PATCH", path, "-f", "state=closed", "-f", "state_reason=completed");
  pass.log(`closed ${repo}#${issueNumber}, named by #${pull.number}`);
}

function closeIssues(pass: Pass, entry: Pending): void {
  const { pull } = entry;
  if (entry.closes || now - entry.landedAt < 5 * MINUTE) return;
  const last = now - entry.landedAt > DAY;
  const due = entry.retryAt <= now;
  let failed = false;
  for (const match of pull.body.matchAll(
    /^Closes (englishstreetventures\/osn(?:-tracker)?)?#(\d+)\b/gim,
  )) {
    const repo = match[1]?.toLowerCase() ?? REPO;
    const key = `close:${repo}#${match[2]}`;
    if (entry.closed.includes(key)) continue;
    const text = `#${pull.number} merged but ${basename(repo)}#${match[2]} could not be closed`;
    try {
      if (due) {
        closeIssue(pass, pull, repo, match[2] ?? "");
        entry.closed.push(key);
        continue;
      }
    } catch (error) {
      pass.log(`${text}: ${String(error)}`);
    }
    failed = true;
    pass.items[key] = text;
    if (last) pass.state.notes[key] = { text, at: now };
  }
  if (failed && due) entry.retryAt = now + HOUR;
  entry.closes = !failed || last;
}

function wakeText(pulls: readonly Pull[], trees: readonly Worktree[]): string {
  const names = pulls.map((pull) => `#${pull.number} as ${pull.sha}`).join(", ");
  const folders = trees
    .filter((tree) => pulls.some((pull) => pull.branch === tree.branch))
    .map((tree) => basename(tree.path));
  return [
    `Notice from the merge desk (scripts/merge-desk.ts, a script on this Mac, not the owner): merged ${names}.`,
    "The desk closes the issues on the Closes lines.",
    folders.length > 0
      ? `It also removes the worktree ${folders.join(", ")} and its branch, once no session that used it has been active for 24 hours. Do neither by hand.`
      : "No worktree is left to remove.",
    "Finish what your skills ask after a merge (next-batch §Claim step 5, and the notice in §Message the holder), then stop. If you handed this work on, do nothing.",
  ].join(" ");
}

type Readiness = "never" | "later" | "now";

function readiness(opener: Session, entry: Pending): Readiness {
  if (now - entry.landedAt > DAY || opener.lastActive >= entry.landedAt) return "never";
  if (opener.selfWake || opener.outcome === "stopped" || opener.outcome === "failed")
    return "never";
  if (opener.outcome !== "done") return "later";
  if (opener.live && (opener.status !== "idle" || opener.tasks > 0 || !opener.unwatched))
    return "later";
  return "now";
}

function wakeOpeners(pass: Pass, sessions: readonly Session[], trees: readonly Worktree[]): void {
  const ready = new Map<Session, Pending[]>();
  for (const entry of pass.state.pending) {
    if (entry.wake) continue;
    const opener = sessions
      .filter((s) => s.job !== null && s.opened.includes(entry.pull.number))
      .toSorted((a, b) => b.lastActive - a.lastActive)[0];
    const when = opener ? readiness(opener, entry) : "never";
    entry.wake = when === "never";
    if (opener && when === "now") ready.set(opener, [...(ready.get(opener) ?? []), entry]);
  }
  for (const [opener, entries] of ready) wake(pass, opener, entries, trees);
}

function wake(
  pass: Pass,
  opener: Session,
  entries: readonly Pending[],
  trees: readonly Worktree[],
): void {
  const names = entries.map((entry) => `#${entry.pull.number}`).join(", ");
  if (pass.dry) return pass.log(`would wake ${opener.job} about ${names}`);

  const fresh = readSessions([]).find((s) => s.id === opener.id && s.account === opener.account);
  if (!fresh || fresh.live !== opener.live) return;
  if (entries.some((entry) => readiness(fresh, entry) !== "now")) return;

  for (const entry of entries) entry.wake = true;
  saveState(pass.state);
  const env = { CLAUDE_CONFIG_DIR: opener.account };
  const cwd = opener.folders.find((dir) => existsSync(dir)) ?? join(bare, "main");
  const pulls = entries.map((entry) => entry.pull);
  const command = ["claude", "--bg", "--resume", opener.id, wakeText(pulls, trees)];
  const stopped = !opener.live || run(["claude", "stop", opener.job ?? ""], { env }).ok;
  if (stopped && run(command, { cwd, env }).ok) {
    opener.lastActive = now;
    return pass.log(`woke ${opener.job} about ${names}`);
  }
  const text = `${names} merged and its session did not wake: CLAUDE_CONFIG_DIR=${opener.account} claude --resume ${opener.id}`;
  pass.state.notes[`wake:${opener.id}`] = { at: now, text };
  pass.log(text);
}

function findHolder(
  state: State,
  tree: Worktree,
  pull: Pull,
  sessions: readonly Session[],
): Held | undefined {
  const cached = state.held[tree.path];
  if (cached && cached.until > now) return cached;
  const by = holder(sessions, tree, pull);
  if (by) state.held[tree.path] = { until: now + 10 * MINUTE, by: by.job ?? by.id };
  else delete state.held[tree.path];
  return state.held[tree.path];
}

function clearWorktree(
  pass: Pass,
  tree: Worktree,
  pull: Pull,
  sessions: readonly Session[] | null,
): void {
  const { state, items, dry, log } = pass;
  const key = worktreeKey(tree);
  const name = `#${pull.number} merged, but ${basename(tree.path)}`;
  if (tree.head !== pull.head) {
    items[key] = `${name} has a different commit from the one that merged`;
    return;
  }
  if (tree.nested) {
    items[key] = `${name} has another worktree inside it`;
    return;
  }
  const retry = state.retry[tree.path];
  if (retry && retry.at > now) {
    items[key] = retry.text;
    return;
  }
  const held = sessions && findHolder(state, tree, pull, sessions);
  if (held) {
    if (dry) log(`would keep ${tree.path} for #${pull.number}: session ${held.by} is using it`);
    if (now - pull.mergedAt > 2 * DAY)
      items[key] = `${name} is still in use by session ${held.by} after two days`;
    return;
  }
  try {
    const found = uncommitted(tree);
    if (found) {
      items[key] = `${name} ${found}`;
      return;
    }
    if (sessions === null) return;
    if (dry) return log(`would remove ${tree.path} for #${pull.number}`);
    log(`#${pull.number}: ${removeWorktree(pass, tree)}`);
    delete state.retry[tree.path];
  } catch (error) {
    const text = `${name} could not be removed: ${String(error).slice(0, 200)}`;
    items[key] = text;
    state.retry[tree.path] = { text, at: now + 6 * HOUR };
    log(text);
  }
}

function notify(pass: Pass, before: Readonly<Record<string, string>>): void {
  const fresh = Object.keys(pass.items).filter((key) => before[key] === undefined);
  if (fresh.length === 0) return;
  const text = fresh.length === 1 ? pass.items[fresh[0] ?? ""] : `${fresh.length} new entries`;
  run(["osascript", "-e", `display notification ${JSON.stringify(text)} with title "Merge desk"`]);
}

function checkVersion(state: State): void {
  if (dirname(import.meta.path) !== desk || now - state.versionAt < HOUR) return;
  const own = readFileSync(import.meta.path);
  const blob = createHash("sha1").update(`blob ${own.length}\0`).update(own).digest("hex");
  state.outdated = gh<{ sha: string }>(`repos/${REPO}/contents/${SOURCE}`).sha !== blob;
  state.versionAt = now;
}

function work(pass: Pass): void {
  const { state, items } = pass;
  const trees = listWorktrees();
  const next = structuredClone(state);
  noteMerges(next, trees);
  checkVersion(next);
  Object.assign(state, next);
  if (state.outdated)
    items.version = `${SOURCE} changed on main and this Mac runs the older copy. Read the change, then: bun ${SOURCE} install`;

  let sessions: Session[] | null = null;
  try {
    sessions = readSessions(state.accounts);
    state.accounts = accountFolders();
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    items.sessions = `Nothing is removed or woken until the session files can be read: ${error.message}`;
  }

  for (const entry of state.pending) {
    if (!pass.dry) keepLock();
    closeIssues(pass, entry);
  }
  if (sessions) wakeOpeners(pass, sessions, trees);
  state.pending = state.pending.filter(
    (entry) => !(entry.closes && entry.wake) && now - entry.landedAt < 14 * DAY,
  );

  for (const kept of [state.held, state.retry])
    for (const path of Object.keys(kept))
      if (!trees.some((tree) => tree.path === path)) delete kept[path];
  for (const tree of trees) {
    const pull = state.merged[tree.branch];
    if (!pull) continue;
    if (!pass.dry) keepLock();
    clearWorktree(pass, tree, pull, sessions);
  }
  for (const [path, text] of Object.entries(state.leftovers)) {
    if (existsSync(path)) items[`leftover:${path}`] = text;
    else delete state.leftovers[path];
  }
}

function tick(dry: boolean): void {
  if (!dry && !takeLock()) return;
  try {
    if (!dry) for (const name of ["desk.log", "launchd.log"]) trimLog(name);
    const state = loadState();
    const before = state.items;
    const pass: Pass = {
      dry,
      state,
      items: {},
      log(line) {
        say(line);
        if (!dry)
          appendFileSync(join(desk, "desk.log"), `${new Date(now).toISOString()} ${line}\n`);
      },
    };
    try {
      work(pass);
      state.lastOk = now;
      state.failures = 0;
    } catch (error) {
      state.failures += 1;
      pass.log(`pass failed: ${String(error)}`);
      for (const [key, text] of Object.entries(before)) pass.items[key] ??= text;
      if (state.failures >= 5)
        pass.items.failing = `The last ${state.failures} passes failed: ${String(error).slice(0, 200)}`;
    }
    for (const [key, note] of Object.entries(state.notes)) {
      if (now - note.at > 7 * DAY) delete state.notes[key];
      else pass.items[key] = note.text;
    }
    if (dry) {
      for (const text of Object.values(pass.items)) say(`owner: ${text}`);
      return;
    }
    state.items = pass.items;
    saveState(state);
    notify(pass, before);
  } finally {
    if (!dry && holdsLock()) rmSync(lockPath, { force: true });
  }
}

function status(): void {
  const state = loadState();
  const last = state.lastOk === null ? "never" : new Date(state.lastOk).toLocaleString("sv");
  say(`last good pass: ${last}`);
  const items = Object.values(state.items);
  say(items.length === 0 ? "nothing needs you" : "needs you:");
  for (const text of items) say(`- ${text}`);
  for (const [path, held] of Object.entries(state.held))
    say(`waiting: ${basename(path)}, session ${held.by} is active or was in the last 24 hours`);
}

const xml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function plist(bun: string, path: string): string {
  const log = xml(join(desk, "launchd.log"));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(bun)}</string>
    <string>--no-env-file</string>
    <string>--no-install</string>
    <string>--config=${xml(join(desk, "bunfig.toml"))}</string>
    <string>${xml(installed)}</string>
    <string>tick</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${xml(home)}</string>
    <key>MERGE_DESK_BARE</key>
    <string>${xml(bare)}</string>
    <key>PATH</key>
    <string>${xml(path)}</string>
  </dict>
  <key>StartInterval</key>
  <integer>120</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/dev/null</string>
  <key>StandardErrorPath</key>
  <string>${log}</string>
</dict>
</plist>
`;
}

const domain = () => `gui/${process.getuid?.()}`;

function install(): void {
  const main = run([
    "gh",
    "api",
    "-H",
    "Accept: application/vnd.github.raw",
    `repos/${REPO}/contents/${SOURCE}`,
  ]);
  if (!main.ok || main.out === "") {
    complain(`merge-desk: GitHub's main has no ${SOURCE} to install: ${main.err}`);
    process.exit(1);
  }
  const tools = ["bun", "git", "gh", "claude"].map((tool) => {
    const found = Bun.which(tool);
    if (found) return found;
    complain(`merge-desk: ${tool} is not on PATH`);
    process.exit(1);
  });
  const folders = [...tools.map((tool) => dirname(tool)), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  const path = [...new Set(folders)].join(":");
  mkdirSync(desk, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(plistPath), { recursive: true });
  run(["launchctl", "bootout", `${domain()}/${LABEL}`]);
  writeFileSync(join(desk, "bunfig.toml"), "");
  writeFileSync(installed, main.out);
  if (existsSync(statePath)) saveState({ ...loadState(), versionAt: 0, outdated: false });
  writeFileSync(plistPath, plist(tools[0] ?? "", path));
  must(["launchctl", "bootstrap", domain(), plistPath]);
  say(`installed main's copy at ${installed}; it runs every 2 minutes with PATH ${path}`);
}

function uninstall(): void {
  run(["launchctl", "bootout", `${domain()}/${LABEL}`]);
  rmSync(plistPath, { force: true });
  say("uninstalled");
}

const [command, flag, ...rest] = process.argv.slice(2);
if (command === "tick" && (flag === undefined || flag === "--dry-run") && rest.length === 0)
  tick(flag === "--dry-run");
else if (command === "status" && flag === undefined) status();
else if (command === "install" && flag === undefined) install();
else if (command === "uninstall" && flag === undefined) uninstall();
else {
  complain("usage: merge-desk.ts tick [--dry-run] | status | install | uninstall");
  process.exit(1);
}
