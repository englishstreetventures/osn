#!/usr/bin/env bun
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";

const OWNER = "englishstreetventures";
const REPO = `${OWNER}/osn`;
const LABEL = "social.osn.merge-desk";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LOCK_STALE = 30 * MINUTE;
const PAGE_CAP = 15;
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
  readonly mergedAt: number | null;
  readonly updatedAt: number;
  readonly sha: string;
  readonly body: string;
}

interface Pending {
  readonly pull: Pull;
  closes: boolean;
  wake: boolean;
}

interface State {
  lastOk: number | null;
  failures: number;
  accounts: string[];
  lookedUp: string[];
  merged: Record<string, Pull>;
  unlanded: Pull[];
  pending: Pending[];
  seen: Record<string, number>;
  held: Record<string, { readonly until: number; readonly by: string }>;
  items: Record<string, string>;
  notes: Record<string, { readonly text: string; readonly at: number }>;
}

interface Worktree {
  readonly path: string;
  readonly head: string;
  readonly branch: string;
}

interface Session {
  readonly account: string;
  readonly id: string;
  readonly job: string | null;
  readonly live: boolean;
  readonly status: string;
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
  items: {},
  notes: {},
};

const say = (line: string) => void process.stdout.write(`${line}\n`);
const complain = (line: string) => void process.stderr.write(`${line}\n`);

const now = Number(Bun.env.MERGE_DESK_NOW) || Date.now();
const home = homedir();

interface Output {
  readonly ok: boolean;
  readonly out: string;
  readonly err: string;
}

function run(command: readonly string[], options: { cwd?: string; env?: object } = {}): Output {
  const r = Bun.spawnSync([...command], {
    cwd: options.cwd ?? "/",
    env: { ...Bun.env, ...options.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 5 * MINUTE,
  });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
}

function must(command: readonly string[]): string {
  const r = run(command);
  if (!r.ok) throw new Error(`${command.slice(0, 5).join(" ")}: ${r.err.slice(0, 300)}`);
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
const desk = join(bare, "merge-desk");
const statePath = join(desk, "state.json");
const lockPath = join(desk, "lock");
const plistPath = join(home, "Library/LaunchAgents", `${LABEL}.plist`);
const git = (...args: readonly string[]) => must(["git", "-C", bare, ...args]);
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

function takeLock(): boolean {
  mkdirSync(desk, { recursive: true });
  if (existsSync(lockPath) && Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE)
    rmSync(lockPath, { force: true });
  try {
    writeFileSync(lockPath, String(process.pid), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

function toPull(raw: unknown): Pull {
  const p = raw as {
    number: number;
    body: string | null;
    updated_at: string;
    merged_at: string | null;
    merge_commit_sha: string | null;
    head: { ref: string; sha: string; repo: { full_name: string } | null };
    base: { ref: string };
  };
  return {
    number: p.number,
    branch: p.head.ref,
    head: p.head.sha,
    base: p.base.ref,
    ours: p.head.repo?.full_name === REPO,
    mergedAt: p.merged_at === null ? null : Date.parse(p.merged_at),
    updatedAt: Date.parse(p.updated_at),
    sha: p.merge_commit_sha ?? "",
    body: p.body ?? "",
  };
}

const merges = (pulls: readonly Pull[]) => pulls.filter((p) => p.ours && p.mergedAt !== null);

function closedPullsOf(branch: string): Pull[] {
  const head = encodeURIComponent(`${OWNER}:${branch}`);
  const list = gh<unknown[]>(`repos/${REPO}/pulls?state=closed&per_page=100&head=${head}`);
  return merges(list.map(toPull)).filter((p) => p.branch === branch);
}

interface RecentMerges {
  readonly pulls: Pull[];
  readonly capped: boolean;
}

function recentMerges(since: number): RecentMerges {
  const pulls: Pull[] = [];
  for (let page = 1; page <= PAGE_CAP; page += 1) {
    const list = gh<unknown[]>(
      `repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=30&page=${page}`,
    );
    const read = list.map(toPull);
    pulls.push(...merges(read));
    if (read.length < 30 || (read.at(-1)?.updatedAt ?? 0) < since) return { pulls, capped: false };
  }
  return { pulls, capped: true };
}

function landed(pull: Pull, known: readonly Pull[], depth = 0): boolean {
  if (pull.base === "main") return true;
  if (depth >= 10) return false;
  const after = (p: Pull) => p.branch === pull.base && (p.mergedAt ?? 0) >= (pull.mergedAt ?? 0);
  const listed = known.filter(after);
  const parents = listed.length > 0 ? listed : closedPullsOf(pull.base).filter(after);
  return parents.some((parent) => landed(parent, known, depth + 1));
}

function listWorktrees(): Worktree[] {
  const found: Worktree[] = [];
  for (const block of git("worktree", "list", "--porcelain").split("\n\n")) {
    const lines = block.split("\n");
    const value = (key: string) =>
      lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1);
    const flagged = lines.some((line) => /^(bare|detached|locked|prunable)( |$)/.test(line));
    const path = value("worktree");
    const head = value("HEAD");
    const branch = value("branch")?.replace(/^refs\/heads\//, "");
    if (flagged || !path || !head || !branch || branch === "main") continue;
    found.push({ path, head, branch });
  }
  return found;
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

function alive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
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
    const href = isObject(child) ? String(child.href) : "";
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
      if (value === null || !alive(value.pid)) continue;
      if (!STATUSES.has(String(value.status)))
        throw new Unreadable(`${path} has the status ${String(value.status)}`);
      live.set(String(value.sessionId), { ...value, updatedAt: time(value.updatedAt, path) });
    }

    const jobs = join(account, "jobs");
    for (const job of existsSync(jobs) ? readdirSync(jobs) : []) {
      if (!lstatSync(join(jobs, job)).isDirectory()) continue;
      const path = join(jobs, job, "state.json");
      const value = readObject(path, ["sessionId", "updatedAt", "children"]);
      if (value === null) continue;
      const id = String(value.sessionId);
      const running = live.get(id);
      live.delete(id);
      const inFlight = isObject(value.inFlight) ? Number(value.inFlight.tasks ?? 0) : 0;
      sessions.push({
        account,
        id,
        job,
        live: running !== undefined,
        status: String(running?.status ?? "idle"),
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
  if (!existsSync(transcript)) return false;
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
  return sessions
    .filter((s) => activeNow(s) || now - s.lastActive < DAY)
    .find(
      (s) =>
        s.opened.includes(pull.number) ||
        s.folders.some((dir) => dir === tree.path || dir.startsWith(`${tree.path}/`)) ||
        s.transcripts.some((path) => toolCallNames(path, tree.path)),
    );
}

function archiveNotes(tree: Worktree): string | null {
  const ignored = must([
    "git",
    "-C",
    tree.path,
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--",
    ":(glob)*.md",
  ]);
  const notes = ignored
    .split("\0")
    .filter((name) => name !== "" && lstatSync(join(tree.path, name)).isFile());
  if (notes.length === 0) return null;

  const day = new Date(now).toLocaleDateString("sv");
  const parent = join(bare, `worktree-archive-${day}`);
  mkdirSync(parent, { recursive: true });
  let folder = join(parent, basename(tree.path));
  for (let n = 2; existsSync(folder); n += 1) folder = join(parent, `${basename(tree.path)}-${n}`);
  mkdirSync(folder);
  for (const name of notes) copyFileSync(join(tree.path, name), join(folder, name));
  return folder;
}

function removeWorktree(tree: Worktree): string {
  const archive = archiveNotes(tree);
  git("worktree", "remove", tree.path);
  git("update-ref", "-d", `refs/heads/${tree.branch}`, tree.head);
  run(["git", "-C", bare, "config", "--remove-section", `branch.${tree.branch}`]);
  return `removed ${tree.path} and ${tree.branch} at ${tree.head}, notes in ${archive ?? "no folder"}`;
}

interface Pass {
  readonly dry: boolean;
  readonly state: State;
  readonly items: Record<string, string>;
  readonly log: (line: string) => void;
}

const worktreeKey = (tree: Worktree) => `worktree:${tree.path}`;

function noteMerges(pass: Pass, trees: readonly Worktree[]): void {
  const { state } = pass;
  const since = (state.lastOk ?? now - DAY) - 10 * MINUTE;
  const branches = new Set(trees.map((tree) => tree.branch));
  const { pulls, capped } = recentMerges(since);
  state.lookedUp = capped ? [] : state.lookedUp.filter((branch) => branches.has(branch));

  for (const branch of branches) {
    if (state.lookedUp.includes(branch)) continue;
    pulls.push(...closedPullsOf(branch));
    state.lookedUp.push(branch);
  }

  const known = [...pulls, ...state.unlanded];
  const byNumber = new Map(known.map((pull) => [pull.number, pull]));
  state.unlanded = [];
  for (const pull of byNumber.values()) {
    const mergedAt = pull.mergedAt ?? 0;
    const news = state.seen[pull.number] === undefined && mergedAt > Math.min(since, now - DAY);
    const current = state.merged[pull.branch];
    const forTree = branches.has(pull.branch) && mergedAt > (current?.mergedAt ?? 0);
    if (!news && !forTree) continue;
    if (!landed(pull, known)) {
      if (now - mergedAt < 14 * DAY) state.unlanded.push(pull);
      continue;
    }
    if (forTree) state.merged[pull.branch] = pull;
    if (!news) continue;
    state.seen[pull.number] = now;
    state.pending.push({ pull, closes: false, wake: false });
  }

  for (const branch of Object.keys(state.merged))
    if (!branches.has(branch)) delete state.merged[branch];
  for (const [number, at] of Object.entries(state.seen))
    if (now - at > 30 * DAY) delete state.seen[number];
}

interface IssueEvent {
  readonly event: string;
  readonly created_at: string;
}

function closeIssue(pass: Pass, pull: Pull, repo: string, number: string): void {
  const path = `repos/${repo}/issues/${number}`;
  const issue = gh<Json>(path);
  if ("pull_request" in issue || issue.state !== "open") return;
  const events = gh<readonly IssueEvent[]>("--paginate", `${path}/events?per_page=100`);
  const touched = events.some(
    (e) =>
      (e.event === "closed" || e.event === "reopened") &&
      Date.parse(e.created_at) >= (pull.mergedAt ?? 0),
  );
  if (touched) return;
  if (pass.dry) return pass.log(`would close ${repo}#${number}, named by #${pull.number}`);
  gh<Json>("-X", "PATCH", path, "-f", "state=closed", "-f", "state_reason=completed");
  pass.log(`closed ${repo}#${number}, named by #${pull.number}`);
}

function closeIssues(pass: Pass, entry: Pending): void {
  const { pull } = entry;
  if (entry.closes || now - (pull.mergedAt ?? 0) < 5 * MINUTE) return;
  let failed = false;
  for (const match of pull.body.matchAll(
    /^Closes (englishstreetventures\/osn(?:-tracker)?)?#(\d+)\b/gim,
  )) {
    const repo = match[1]?.toLowerCase() ?? REPO;
    const key = `close:${repo}#${match[2]}`;
    try {
      closeIssue(pass, pull, repo, match[2] ?? "");
    } catch (error) {
      failed = true;
      const text = `#${pull.number} merged but ${basename(repo)}#${match[2]} could not be closed`;
      pass.items[key] = text;
      pass.log(`${text}: ${String(error)}`);
      if (now - (pull.mergedAt ?? 0) > DAY) pass.state.notes[key] = { text, at: now };
    }
  }
  entry.closes = !failed || now - (pull.mergedAt ?? 0) > DAY;
}

function wakeText(pull: Pull, tree: Worktree | undefined): string {
  return [
    `Notice from the merge desk (scripts/merge-desk.ts, a script on this Mac, not the owner): #${pull.number} merged as ${pull.sha}.`,
    "The desk closes the issues on its Closes lines.",
    tree
      ? `It also removes the worktree ${basename(tree.path)} and its branch, once no session that used it has been active for 24 hours. Do neither by hand.`
      : "It has no worktree left to remove.",
    "Finish what your skills ask after a merge (next-batch §Claim step 5, and the notice in §Message the holder), then stop. If you handed this work on, do nothing.",
  ].join(" ");
}

function wakeOpener(
  pass: Pass,
  entry: Pending,
  sessions: readonly Session[],
  trees: readonly Worktree[],
): void {
  const { pull } = entry;
  const mergedAt = pull.mergedAt ?? 0;
  if (entry.wake) return;
  const opener = sessions
    .filter((s) => s.job !== null && s.opened.includes(pull.number))
    .toSorted((a, b) => b.lastActive - a.lastActive)[0];
  if (!opener || now - mergedAt > DAY || opener.lastActive >= mergedAt || opener.selfWake) {
    entry.wake = true;
    return;
  }
  if (opener.live && (opener.status !== "idle" || opener.tasks > 0 || !opener.unwatched)) return;
  if (pass.dry) return pass.log(`would wake ${opener.job} about #${pull.number}`);

  const fresh = readSessions([]).find((s) => s.id === opener.id && s.account === opener.account);
  if (!fresh || fresh.lastActive !== opener.lastActive || fresh.status !== opener.status) return;
  if (fresh.live !== opener.live) return;

  entry.wake = true;
  saveState(pass.state);
  const env = { CLAUDE_CONFIG_DIR: opener.account };
  const folder = opener.folders.find((dir) => existsSync(dir)) ?? join(bare, "main");
  const stopped = !opener.live || run(["claude", "stop", opener.job ?? ""], { env }).ok;
  const text = wakeText(
    pull,
    trees.find((tree) => tree.branch === pull.branch),
  );
  const woken =
    stopped && run(["claude", "--bg", "--resume", opener.id, text], { cwd: folder, env }).ok;
  if (woken) {
    opener.lastActive = now;
    pass.log(`woke ${opener.job} about #${pull.number}`);
    return;
  }
  const key = `wake:${opener.id}`;
  pass.state.notes[key] = {
    at: now,
    text: `#${pull.number} merged and its session did not wake: CLAUDE_CONFIG_DIR=${opener.account} claude --resume ${opener.id}`,
  };
  pass.log(pass.state.notes[key].text);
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
  if (must(["git", "-C", tree.path, "status", "--porcelain"]) !== "") {
    items[key] = `${name} has uncommitted work`;
    return;
  }
  if (sessions === null) return;

  const cached = state.held[tree.path];
  if (!cached || cached.until <= now) {
    const by = holder(sessions, tree, pull);
    if (by) state.held[tree.path] = { until: now + 10 * MINUTE, by: by.job ?? by.id };
    else delete state.held[tree.path];
  }
  const held = state.held[tree.path];
  if (held) {
    if (dry) log(`would keep ${tree.path} for #${pull.number}: session ${held.by} is using it`);
    if (now - (pull.mergedAt ?? 0) > 2 * DAY)
      items[key] = `${name} is still in use by session ${held.by} after two days`;
    return;
  }
  if (dry) return log(`would remove ${tree.path} for #${pull.number}`);
  try {
    log(`#${pull.number}: ${removeWorktree(tree)}`);
  } catch (error) {
    items[key] = `${name} could not be removed`;
    log(`${items[key]}: ${String(error)}`);
  }
}

function notify(pass: Pass, before: Readonly<Record<string, string>>): void {
  const fresh = Object.keys(pass.items).filter((key) => before[key] === undefined);
  if (fresh.length === 0) return;
  const text = fresh.length === 1 ? pass.items[fresh[0] ?? ""] : `${fresh.length} new entries`;
  run(["osascript", "-e", `display notification ${JSON.stringify(text)} with title "Merge desk"`]);
}

function work(pass: Pass): void {
  const { state, items } = pass;
  const trees = listWorktrees();
  noteMerges(pass, trees);

  let sessions: Session[] | null = null;
  try {
    sessions = readSessions(state.accounts);
    state.accounts = accountFolders();
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    items.sessions = `Nothing is removed or woken until the session files can be read: ${error.message}`;
  }

  for (const entry of state.pending) {
    closeIssues(pass, entry);
    if (sessions) wakeOpener(pass, entry, sessions, trees);
  }
  state.pending = state.pending.filter(
    (entry) => !(entry.closes && entry.wake) && now - (entry.pull.mergedAt ?? 0) < 14 * DAY,
  );

  for (const path of Object.keys(state.held))
    if (!trees.some((tree) => tree.path === path)) delete state.held[path];
  for (const tree of trees) {
    const pull = state.merged[tree.branch];
    if (!pull) continue;
    if (!pass.dry) utimesSync(lockPath, new Date(), new Date());
    clearWorktree(pass, tree, pull, sessions);
  }
}

function tick(dry: boolean): void {
  if (!dry && !takeLock()) return;
  try {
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
    if (!dry) rmSync(lockPath, { force: true });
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
    say(`waiting: ${basename(path)}, session ${held.by} was active in the last 24 hours`);
}

const xml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function plist(path: string): string {
  const job = [
    'git -C "$MERGE_DESK_BARE" fetch -q origin +refs/heads/main:refs/remotes/origin/main',
    'd=$(mktemp -d "${TMPDIR:-/tmp}/merge-desk.XXXXXX") || exit 1; trap \'rm -rf "$d"\' EXIT',
    'git -C "$MERGE_DESK_BARE" cat-file blob refs/remotes/origin/main:scripts/merge-desk.ts > "$d/merge-desk.ts" || exit 1',
    ': > "$d/bunfig.toml"; cd "$d" || exit 1',
    'bun --no-env-file --no-install --config="$d/bunfig.toml" merge-desk.ts tick',
  ].join("\n");
  const log = xml(join(desk, "launchd.log"));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-c</string>
    <string>${xml(job)}</string>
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
  if (
    !run(["git", "-C", bare, "cat-file", "-e", "refs/remotes/origin/main:scripts/merge-desk.ts"]).ok
  ) {
    complain(
      "merge-desk: origin/main has no scripts/merge-desk.ts yet; merge it, fetch, then install",
    );
    process.exit(1);
  }
  const folders = ["git", "gh", "bun", "claude"].map((tool) => {
    const found = Bun.which(tool);
    if (found) return dirname(found);
    complain(`merge-desk: ${tool} is not on PATH`);
    process.exit(1);
  });
  const path = [...new Set([...folders, "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  mkdirSync(desk, { recursive: true });
  mkdirSync(dirname(plistPath), { recursive: true });
  writeFileSync(plistPath, plist(path));
  run(["launchctl", "bootout", `${domain()}/${LABEL}`]);
  must(["launchctl", "bootstrap", domain(), plistPath]);
  say(`installed ${plistPath}; it runs every 2 minutes`);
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
