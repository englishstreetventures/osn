import { expect } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LSOF } from "./merge-desk-trees-world";

export const SCRIPT = new URL("../index.ts", import.meta.url).pathname;
export const REPO = "englishstreetventures/osn";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const NOW = Date.parse("2026-12-23T12:00:00Z");

const GH = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const file = process.env.STUBS + "/gh.json";
const fix = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const save = () => writeFileSync(file, JSON.stringify(fix));
const out = (v) => console.log(JSON.stringify(v));
const die = (text) => { console.error(text); process.exit(1); };
const at = new Date(Number(process.env.MERGE_DESK_NOW)).toISOString();
if (args[0] === "pr" && args[1] === "merge") {
  appendFileSync(process.env.STUBS + "/sent.log", args.slice(2).join(" ") + "\\n");
  if (fix.refuseMerge) die(fix.refuseMerge);
  fix.pulls[args[2]].autoMergeRequest = args.includes("--disable-auto") ? null : { enabledAt: at };
  save();
  process.exit(0);
}
const shown = (p) => p && ({ id: "PR" + p.number, ...p, last: undefined, checks: undefined,
  queue: { nodes: p.last ? [p.last] : [] }, pushes: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: p.checks } } }] } });
if (args[1] === "graphql") {
  const query = args.find((a) => a.startsWith("query="));
  if (query.includes("dequeuePullRequest")) {
    const n = Number(args.find((a) => a.startsWith("id=")).slice(5));
    appendFileSync(process.env.STUBS + "/sent.log", n + " dequeue\\n");
    fix.queue = fix.queue.filter((other) => other !== n);
    fix.pulls[n].last = null;
    save();
    out({ data: {} });
    process.exit(0);
  }
  if (query.includes("issueOrPullRequest(")) {
    appendFileSync(process.env.STUBS + "/looked.log", query + "\\n");
    if (fix.issuesDown) die("HTTP 502");
    const name = query.includes('name:"osn-tracker"') ? "osn-tracker" : "osn";
    const numbers = [...query.matchAll(/ i(\\d+):issueOrPullRequest\\(number:\\1\\)/g)].map((m) => m[1]);
    const states = Object.fromEntries(numbers.map((n) => ["i" + n, fix.issues?.[name + "#" + n] ? { state: fix.issues[name + "#" + n] } : null]));
    const errors = numbers.filter((n) => states["i" + n] === null).map(() => ({ type: "NOT_FOUND" }));
    out({ data: { repository: states }, ...(errors.length > 0 ? { errors } : {}) });
    process.exit(errors.length > 0 ? 1 : 0);
  }
  if (query.includes("pullRequests(states:OPEN")) {
    appendFileSync(process.env.STUBS + "/looked.log", "open pulls\\n");
    if (fix.githubDown) die("HTTP 502");
    const from = Number(args.find((a) => a.startsWith("after="))?.slice(6) ?? 0);
    const to = from + (fix.pageSize ?? 100);
    const open = Object.values(fix.pulls).filter((p) => p.state === "OPEN").map(shown);
    const pageInfo = { hasNextPage: to < open.length, endCursor: String(to) };
    out({ data: { repository: { pullRequests: { pageInfo, nodes: open.slice(from, to) } } } });
    process.exit(0);
  }
  if (query.includes("mergeQueue(")) {
    if (fix.githubDown) die("HTTP 502");
    const nodes = fix.queue.map((n, position) => ({ position, pullRequest: { number: n, headRefOid: fix.pulls[n].headRefOid, baseRefName: fix.pulls[n].baseRefName } }));
    const oid = Bun.spawnSync(["git", "-C", process.env.MERGE_DESK_MIRROR, "rev-parse", "refs/heads/main"]).stdout.toString().trim();
    const numbers = [...query.matchAll(/ p(\\d+):pullRequest\\(number:\\1\\)/g)].map((m) => m[1]);
    const pulls = Object.fromEntries(numbers.map((n) => ["p" + n, shown(fix.pulls[n]) ?? null]));
    out({ data: { repository: { ref: { target: { oid } }, mergeQueue: { entries: { nodes: query.includes("first:") ? nodes : null } }, ...pulls } } });
    if (Object.values(pulls).includes(null)) die("Could not resolve to a PullRequest");
    process.exit(0);
  }
  const p = fix.pulls[args.find((a) => /^n=\\d+$/.test(a)).slice(2)];
  if (!p) die("Could not resolve to a PullRequest");
  out({ data: { repository: { pullRequest: shown(p) } } });
  process.exit(0);
}
const url = new URL("https://x/" + args.find((a) => /^(repos|search)\\//.test(a)));
const path = url.pathname.slice(1);
const q = url.searchParams;
const shape = (r) => ({ id: r.id, run_attempt: 1, event: r.event, head_branch: r.branch, head_sha: r.sha,
  head_repository: { full_name: "${REPO}" }, created_at: r.at, updated_at: r.at, status: "completed", conclusion: r.conclusion });
let m;
if (/actions(?:\\/workflows\\/[\\w.-]+)?\\/runs$/.test(path)) {
  const flow = /workflows\\/([\\w.-]+)/.exec(path)?.[1];
  const runs = fix.runs
    .filter(() => Number(q.get("page") ?? 1) === 1 && (!flow || flow === "ci.yml"))
    .filter((r) => !q.get("status") || r.conclusion === q.get("status"))
    .filter((r) => !q.get("event") || r.event === q.get("event"))
    .filter((r) => !q.get("head_sha") || r.sha === q.get("head_sha"));
  out({ workflow_runs: runs.map(shape).toReversed() });
} else if ((m = /actions\\/runs\\/(\\d+)\\/attempts\\/1\\/jobs$/.exec(path))) {
  out({ jobs: [{ id: Number(m[1]), name: "Type Check", conclusion: "failure", steps: [] }] });
} else if (/actions\\/jobs\\/\\d+\\/logs$/.test(path)) {
  process.stdout.write((fix.log ?? "##[error]src/a.ts(1,2): error TS2322: SECRET-LOG-WORDS") + "\\n");
} else if (path.includes("/compare/main...")) out({ status: "identical", merge_base_commit: { sha: "a".repeat(40) } });
else if (path.endsWith("/commits/main") && fix.desk) out({ sha: fix.desk.commit });
else if (path.includes("/contents/tools/merge-desk/") && fix.desk) {
  const name = path.split("/").at(-1);
  appendFileSync(process.env.STUBS + "/desk-files.log", name + " " + (q.get("ref") ?? "main") + "\\n");
  if (fix.desk.down) die("HTTP 502");
  const text = name === "index.ts" ? readFileSync(fix.desk.script, "utf8") : name === "package.json" ? fix.desk.package : fix.desk.changelog;
  if (text === null || fix.desk.missing === name) die("HTTP 404");
  if (args.includes("-H")) process.stdout.write(text);
  else out({ sha: new Bun.CryptoHasher("sha1").update("blob " + Buffer.byteLength(text) + "\\0" + text).digest("hex") });
} else if (path.includes("/contents/scripts/")) fix.contentsDown ? die("HTTP 502") : out({ sha: fix.hookSha ?? "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391" });
else if (path.includes("/git/trees/")) out({ truncated: false, tree: fix.tree ?? [] });
else if (path.endsWith("/pulls") && q.get("state") === "closed") out(q.get("head") ? [] : (fix.closed ?? []));
else if (path.endsWith("/pulls")) {
  const ref = q.get("head")?.split(":")[1];
  out(Object.values(fix.pulls).filter((p) => ref && p.headRefName === ref && p.state === "OPEN").map((p) => ({ number: p.number, head: { sha: p.headRefOid } })));
} else if (/actions\\/runs\\/\\d+\\/rerun-failed-jobs$/.test(path)) out({});
else die("HTTP 404 " + path);
`;

const CLAUDE = `
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const log = process.env.STUBS + "/claude.log";
appendFileSync(log, JSON.stringify(args) + "\\n");
const file = process.env.STUBS + "/claude.json";
const how = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
if (!how) {
  console.log("backgrounded · job1");
  process.exit(0);
}
const account = process.env.CLAUDE_CONFIG_DIR;
const at = new Date(Number(process.env.MERGE_DESK_NOW)).toISOString();
const write = (path, value) => writeFileSync(path, JSON.stringify(value));
if (args[0] === "stop") {
  if (how.stopFails) process.exit(1);
  const isLost = how.stopSaysNo;
  if (how.hubFails) {
    const hub = process.env.STUBS + "/gh.json";
    write(hub, { ...JSON.parse(readFileSync(hub, "utf8")), contentsDown: true });
  }
  if (how.dies) process.kill(process.ppid, "SIGKILL");
  if (how.onStop) writeFileSync(how.onStop, "{}");
  const path = account + "/jobs/" + args[1] + "/state.json";
  write(path, { ...JSON.parse(readFileSync(path, "utf8")), state: "stopped", updatedAt: at });
  rmSync(account + "/sessions/" + args[1] + ".json", { force: true });
  process.exit(isLost ? 1 : 0);
}
if (how.fails) process.exit(1);
if (how.onStart) writeFileSync(how.onStart, "{}");
if (args.includes("--resume")) process.exit(0);
const state = process.env.HOME + "/Library/Application Support/osn-merge-desk/state.json";
const id = "new" + readFileSync(log, "utf8").split("\\n").filter((line) => line.includes('"-n"')).length;
const start = { id, account, cwd: process.cwd(), name: args[2], text: args[3], state: JSON.parse(readFileSync(state, "utf8")) };
appendFileSync(process.env.STUBS + "/starts.log", JSON.stringify(start) + "\\n");
mkdirSync(account + "/jobs/" + id, { recursive: true });
mkdirSync(account + "/sessions", { recursive: true });
const cwd = process.cwd();
write(account + "/jobs/" + id + "/state.json", { name: args[2], state: "working", sessionId: id + "-sid", cwd,
  updatedAt: at, inFlight: { tasks: 0 }, children: [], linkScanPath: "" });
write(account + "/sessions/" + id + ".json", { pid: how.pid, sessionId: id + "-sid", cwd, status: "busy", updatedAt: at, unwatched: true });
if (!how.silent) console.log("backgrounded · " + id);
`;

const GIT_ENV: Record<string, string> = {
  PATH: Bun.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

export function git(cwd: string, ...args: readonly string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

interface Release {
  readonly version?: string;
  readonly package?: string | null;
  readonly changelog?: string;
  readonly script?: string;
  readonly down?: boolean;
  readonly missing?: string;
}

export const roots: string[] = [];
let template = "";
export const standIns = () => join(template, "bin");
const FILES = ["a.txt", "b.txt", "c.txt"];

export function buildTemplate(): void {
  template = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-turns-template-")));
  const bin = join(template, "bin");
  mkdirSync(bin);
  for (const [name, body] of [
    ["gh", GH],
    ["claude", CLAUDE],
  ] as const) {
    writeFileSync(join(bin, `${name}.ts`), body);
    writeFileSync(
      join(bin, name),
      `#!/bin/sh\nexec "${process.execPath}" "${bin}/${name}.ts" "$@"\n`,
      { mode: 0o755 },
    );
  }
  writeFileSync(join(bin, "osascript"), '#!/bin/sh\necho "$@" >> "$STUBS/notices.log"\n', {
    mode: 0o755,
  });
  writeFileSync(join(bin, "lsof"), LSOF, { mode: 0o755 });
  writeFileSync(join(bin, "launchctl"), '#!/bin/sh\necho "$@" >> "$STUBS/launchctl.log"\n', {
    mode: 0o755,
  });
  const work = join(template, "work");
  git(template, "init", "-q", "-b", "main", work);
  for (const name of FILES) writeFileSync(join(work, name), "1\n2\n3\n");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "base");
  git(template, "clone", "-q", "--bare", work, join(template, "github.git"));
  git(template, "clone", "-q", "--bare", work, join(template, "osn.git"));
  git(work, "checkout", "-q", "--detach");
  mkdirSync(join(work, "scripts"));
  for (const name of ["agent-guard", "stop-check"])
    writeFileSync(join(work, `scripts/${name}.ts`), "");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "hooks");
  git(work, "push", "-q", join(template, "osn.git"), "HEAD:refs/remotes/origin/main");
}

export function removeTemplate(): void {
  for (const root of [...roots.splice(0), template]) rmSync(root, { recursive: true, force: true });
}

interface SessionOptions {
  readonly tasks?: number;
  readonly outcome?: string;
  readonly idleFor?: number;
  readonly selfWake?: boolean;
  readonly id?: string;
  readonly live?: boolean;
  readonly cwd?: string;
  readonly liveCwd?: string;
  readonly worktree?: string;
  readonly status?: string;
  readonly unwatched?: boolean;
  readonly transcript?: boolean;
  readonly account?: string;
  readonly needs?: string;
  readonly name?: string;
}

interface Result {
  readonly code: number;
  readonly out: string;
}

interface Start {
  readonly id: string;
  readonly account: string;
  readonly cwd: string;
  readonly name: string;
  readonly text: string;
  readonly state: any;
}

type Edits = Readonly<Record<string, string>>;

export async function desk() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-")));
  roots.push(root);
  const [bare, hub, work, home, stubs] = ["osn.git", "github.git", "work", "home", "stubs"].map(
    (name) => join(root, name),
  ) as [string, string, string, string, string];
  for (const dir of [stubs, join(home, ".claude/sessions"), join(home, ".claude/jobs")])
    mkdirSync(dir, { recursive: true });
  cpSync(join(template, "osn.git"), bare, { recursive: true });
  cpSync(join(template, "github.git"), hub, { recursive: true });
  git(root, "clone", "-q", hub, work);
  git(bare, "worktree", "add", "-q", join(bare, "main"), "main");
  const app = join(home, "Library/Application Support/osn-merge-desk");
  const copy = join(app, "merge-desk.ts");
  const requests = join(bare, "merge-turns");
  const file = join(stubs, "gh.json");
  writeFileSync(file, JSON.stringify({ pulls: {}, queue: [], runs: [] }));
  let clock = 0;
  let ids = 100;

  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const lines = (name: string) =>
    read(join(stubs, name))
      .split("\n")
      .filter((line) => line !== "");
  const change = (edit: (fix: any) => void) => {
    const fix = JSON.parse(readFileSync(file, "utf8"));
    edit(fix);
    writeFileSync(file, JSON.stringify(fix));
  };
  const commit = (from: string, edits: Edits, to: string) => {
    git(work, "fetch", "-q", "origin", "+refs/*:refs/hub/*");
    git(work, "checkout", "-q", "--detach", from);
    for (const [name, text] of Object.entries(edits)) writeFileSync(join(work, name), text);
    git(work, "add", ".");
    git(work, "commit", "-q", "--allow-empty", "-m", "c");
    git(work, "push", "-q", "--force", "origin", `HEAD:${to}`);
    return git(work, "rev-parse", "HEAD");
  };

  const jobFile = (id: string, account: string) => join(home, account, "jobs", id, "state.json");
  const transcriptOf = (id: string) => join(home, ".claude/projects/p", `${id}-sid.jsonl`);

  const self = {
    now: () => NOW + clock,
    home,
    transcriptOf,
    app,
    bare,
    hub,
    requests,
    change,
    commit,
    pull(
      number: number,
      edits: Edits,
      more: Record<string, unknown> = {},
      from = "refs/hub/heads/main",
    ) {
      const head = commit(from, edits, `refs/pull/${number}/head`);
      change((fix) => {
        fix.pulls[number] = {
          number,
          state: "OPEN",
          isDraft: false,
          isCrossRepository: false,
          reviewDecision: null,
          baseRefName: "main",
          headRefName: `feat/p${number}`,
          body: "",
          authorAssociation: "MEMBER",
          autoMergeRequest: null,
          last: null,
          checks: "SUCCESS",
          ...more,
          headRefOid: head,
        };
      });
      return head;
    },
    push(number: number, edits: Edits, checks = "SUCCESS") {
      const head = commit("refs/hub/heads/main", edits, `refs/pull/${number}/head`);
      change((fix) => Object.assign(fix.pulls[number], { headRefOid: head, checks }));
      return head;
    },
    main: (edits: Edits) => commit("refs/hub/heads/main", edits, "refs/heads/main"),
    merge(number: number, edits: Edits) {
      self.main(edits);
      change((fix) => {
        fix.pulls[number].state = "MERGED";
        fix.queue = fix.queue.filter((n: number) => n !== number);
      });
    },
    set: (number: number, more: object) => change((fix) => Object.assign(fix.pulls[number], more)),
    fail(number: number, event = "pull_request") {
      ids += 1;
      const id = ids;
      const at = new Date(NOW + clock).toISOString();
      change((fix) => {
        const pull = fix.pulls[number];
        const queued = event === "merge_group";
        const sha = queued ? String(id).padStart(40, "0") : pull.headRefOid;
        const branch = queued
          ? `gh-readonly-queue/main/pr-${number}-${"1".repeat(40)}`
          : pull.headRefName;
        fix.runs.push({ id, event, sha, branch, at, conclusion: "failure" });
        pull.checks = queued ? "SUCCESS" : "FAILURE";
        if (queued) {
          const last = { reason: "failed_checks", beforeCommit: { oid: sha }, createdAt: at };
          pull.last = { __typename: "RemovedFromMergeQueueEvent", ...last };
          pull.autoMergeRequest = null;
        }
      });
    },
    session(number: number, o: SessionOptions = {}) {
      const id = o.id ?? `job${number}`;
      const account = join(home, o.account ?? ".claude");
      const at = NOW + clock - (o.idleFor ?? HOUR);
      for (const dir of ["sessions", `jobs/${id}`])
        mkdirSync(join(account, dir), { recursive: true });
      const tasks = o.tasks ?? 0;
      writeFileSync(
        join(account, "jobs", id, "state.json"),
        JSON.stringify({
          state: o.outcome ?? (tasks > 0 ? "working" : "done"),
          sessionId: `${id}-sid`,
          cwd: o.cwd ?? join(bare, "main"),
          worktreePath: o.worktree,
          updatedAt: new Date(at).toISOString(),
          linkScanPath: o.transcript ? transcriptOf(id) : "",
          inFlight: { tasks },
          ...(o.needs ? { needs: o.needs } : {}),
          ...(o.name ? { name: o.name } : {}),
          ...(o.selfWake ? { selfWake: true } : {}),
          children: o.id
            ? []
            : [{ id: "1", kind: "pr", href: `https://github.com/${REPO}/pull/${number}` }],
        }),
      );
      if (o.live !== false)
        writeFileSync(
          join(account, "sessions", `${id}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: `${id}-sid`,
            cwd: o.liveCwd ?? o.cwd ?? join(bare, "main"),
            status: o.status ?? "idle",
            updatedAt: at,
            unwatched: o.unwatched ?? true,
          }),
        );
    },
    async run(
      args: readonly (string | number)[],
      env: Record<string, string> = {},
      script = SCRIPT,
    ): Promise<Result> {
      const r = Bun.spawn([process.execPath, script, ...args.map(String)], {
        cwd: root,
        env: {
          ...GIT_ENV,
          PATH: `${join(template, "bin")}:${Bun.env.PATH}`,
          HOME: home,
          TMPDIR: tmpdir(),
          STUBS: stubs,
          OSN_HEAVY_DIR: join(root, "heavy"),
          MERGE_DESK_BARE: bare,
          MERGE_DESK_MIRROR: hub,
          MERGE_DESK_POLL: "1",
          MERGE_DESK_NOW: String(NOW + clock),
          ...env,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(r.stdout).text(),
        new Response(r.stderr).text(),
        r.exited,
      ]);
      return { code, out: out + err };
    },
    release(o: Release) {
      change((fix) => {
        fix.desk = {
          commit: "c".repeat(40),
          script: SCRIPT,
          changelog: "",
          down: false,
          ...fix.desk,
          ...(o.version ? { package: JSON.stringify({ version: o.version }) } : {}),
          ...o,
        };
      });
    },
    copy,
    async install(script = SCRIPT) {
      const r = await self.run(["install"], {}, script);
      if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.out}`);
      return r.out;
    },
    deskFiles: () => lines("desk-files.log"),
    notices: () => lines("notices.log"),
    async tick(
      later = 2 * MINUTE,
      env: Record<string, string> = {},
      script = SCRIPT,
    ): Promise<string> {
      clock += later;
      const r = await self.run(["tick"], env, script);
      if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.out}`);
      return r.out;
    },
    async rehearse(later = 2 * MINUTE): Promise<string> {
      clock += later;
      return (await self.run(["tick", "--dry-run"])).out;
    },
    async join(...args: readonly (string | number)[]) {
      const r = await self.run(["join", ...args]);
      expect(r).toMatchObject({ code: 0 });
      return r.out;
    },
    look: (number: number, since = 0) =>
      self.run(["wait", number, "--since", since, "--minutes", 0]),
    async list() {
      return (await self.run(["list"])).out;
    },
    async status() {
      return (await self.run(["status"])).out;
    },
    ask(body: unknown, name = `${NOW + clock}-${crypto.randomUUID()}.json`) {
      mkdirSync(requests, { recursive: true });
      const text = typeof body === "string" ? body : JSON.stringify(body);
      writeFileSync(join(requests, name), text);
      return name;
    },
    board: () => JSON.parse(read(join(app, "board.json")) || "null"),
    mail: (): { id: string; session: string; text: string }[] => self.board()?.mail ?? [],
    write(id: string, line: object) {
      mkdirSync(join(home, ".claude/projects/p"), { recursive: true });
      appendFileSync(transcriptOf(id), `${JSON.stringify(line)}\n`);
    },
    hear(id: string, text: string, origin: object = { kind: "plugin", name: "merge-desk" }) {
      self.write(id, { type: "user", message: { role: "user", content: text }, origin });
    },
    record(id: string, edit: object) {
      const path = join(home, ".claude/sessions", `${id}.json`);
      writeFileSync(path, JSON.stringify({ ...JSON.parse(read(path)), ...edit }));
    },
    open(id: string, number: number) {
      const path = join(home, ".claude/jobs", id, "state.json");
      const job = JSON.parse(read(path));
      job.children.push({ id: "2", kind: "pr", href: `https://github.com/${REPO}/pull/${number}` });
      writeFileSync(path, JSON.stringify(job));
    },
    worktree(number: number, branch = `feat/p${number}`) {
      const path = join(bare, `p${number}`);
      git(bare, "worktree", "add", "-q", "-b", branch, path, "main");
      return path;
    },
    claude: (
      how: {
        fails?: boolean;
        silent?: boolean;
        stopFails?: boolean;
        dies?: boolean;
        onStart?: string;
        hubFails?: boolean;
        stopSaysNo?: boolean;
        onStop?: string;
      } = {},
    ) => writeFileSync(join(stubs, "claude.json"), JSON.stringify({ pid: process.pid, ...how })),
    starts: (): Start[] => lines("starts.log").map((line) => JSON.parse(line)),
    over(
      id: string,
      outcome: string,
      more: { needs?: string; idleFor?: number; account?: string } = {},
    ) {
      const account = more.account ?? ".claude";
      rmSync(join(home, account, "sessions", `${id}.json`), { force: true });
      const path = jobFile(id, account);
      const updatedAt = new Date(NOW + clock - (more.idleFor ?? 0)).toISOString();
      const job = { ...JSON.parse(read(path)), state: outcome, updatedAt, needs: more.needs };
      writeFileSync(path, JSON.stringify(job));
    },
    gone(id: string, account = ".claude") {
      rmSync(join(home, account, "sessions", `${id}.json`), { force: true });
      rmSync(join(home, account, "jobs", id), { recursive: true, force: true });
    },
    ticket(age = 0, name = "000000000000001-77.ticket") {
      const path = join(bare, "heavy-tests", name);
      mkdirSync(join(bare, "heavy-tests"), { recursive: true });
      writeFileSync(path, "{}");
      const at = (NOW + clock - age) / 1000;
      utimesSync(path, at, at);
      return path;
    },
    end: (id: string) => rmSync(join(home, ".claude/sessions", `${id}.json`)),
    looked: () => lines("looked.log"),
    launchctl: () => lines("launchctl.log"),
    sent: () => lines("sent.log"),
    wakes: (): string[][] =>
      lines("claude.log")
        .map((line) => JSON.parse(line))
        .filter((args) => args.includes("--resume")),
    calls: () => lines("claude.log"),
    log: () => read(join(app, "desk.log")),
    state: () => JSON.parse(read(join(app, "state.json"))),
    setState: (edit: (state: any) => void) => {
      const state = self.state();
      edit(state);
      writeFileSync(join(app, "state.json"), JSON.stringify(state));
    },
  };
  await self.tick();
  return self;
}

export type Desk = Awaited<ReturnType<typeof desk>>;

export const turnOf = async (d: Desk) => /^turn: (#\d+)/m.exec(await d.list())?.[1] ?? "none";
export const lineOf = async (d: Desk, number: number) =>
  (await d.list())
    .split("\n")
    .find((line) => /^\d+\. /.test(line) && line.includes(`#${number}`)) ?? "";

export async function contested(tasks = 1): Promise<Desk> {
  const d = await desk();
  d.pull(1, { "a.txt": "one\n" });
  d.pull(2, { "a.txt": "two\n" });
  d.main({ "a.txt": "main\n" });
  d.session(1, { tasks });
  d.session(2, { tasks });
  await d.join(1);
  await d.join(2);
  await d.tick();
  return d;
}

export async function redHolder(): Promise<Desk> {
  const d = await contested();
  d.push(1, { "a.txt": "one again\n" }, "PENDING");
  await d.tick();
  d.fail(1);
  await d.tick();
  return d;
}
