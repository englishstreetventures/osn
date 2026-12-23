import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(120_000);

const SCRIPT = new URL("../merge-desk.ts", import.meta.url).pathname;
const REPO = "englishstreetventures/osn";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse("2026-12-23T12:00:00Z");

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
if (args[1] === "graphql") {
  if (args.some((a) => a.includes("mergeQueue("))) {
    const nodes = fix.queue.map((n, position) => ({ position, pullRequest: { number: n, headRefOid: fix.pulls[n].headRefOid, baseRefName: fix.pulls[n].baseRefName } }));
    out({ data: { repository: { mergeQueue: { entries: { nodes } } } } });
    process.exit(0);
  }
  const p = fix.pulls[args.find((a) => /^n=\\d+$/.test(a)).slice(2)];
  if (!p) die("Could not resolve to a PullRequest");
  out({ data: { repository: { pullRequest: { ...p, last: undefined, checks: undefined,
    queue: { nodes: p.last ? [p.last] : [] }, pushes: { nodes: [] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: p.checks } } }] } } } } });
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
  process.stdout.write("##[error]src/a.ts(1,2): error TS2322: SECRET-LOG-WORDS\\n");
} else if (path.includes("/compare/main...")) out({ status: "identical" });
else if (path.includes("/git/trees/")) out({ truncated: false, tree: [] });
else if (path.endsWith("/pulls")) {
  const ref = q.get("head")?.split(":")[1];
  out(Object.values(fix.pulls).filter((p) => ref && p.headRefName === ref && p.state === "OPEN").map((p) => ({ number: p.number, head: { sha: p.headRefOid } })));
} else if (/actions\\/runs\\/\\d+\\/rerun-failed-jobs$/.test(path)) out({});
else die("HTTP 404 " + path);
`;

const CLAUDE = `
import { appendFileSync } from "node:fs";
appendFileSync(process.env.STUBS + "/claude.log", JSON.stringify(process.argv.slice(2)) + "\\n");
console.log("backgrounded · job1");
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

function git(cwd: string, ...args: readonly string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

const roots: string[] = [];
let template = "";
const FILES = ["a.txt", "b.txt", "c.txt"];

beforeAll(() => {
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
  writeFileSync(join(bin, "osascript"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const work = join(template, "work");
  git(template, "init", "-q", "-b", "main", work);
  for (const name of FILES) writeFileSync(join(work, name), "1\n2\n3\n");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "base");
  git(template, "clone", "-q", "--bare", work, join(template, "github.git"));
  git(template, "clone", "-q", "--bare", work, join(template, "osn.git"));
});

afterAll(() => {
  for (const root of [...roots, template]) rmSync(root, { recursive: true, force: true });
});

interface SessionOptions {
  readonly tasks?: number;
  readonly outcome?: string;
  readonly idleFor?: number;
  readonly selfWake?: boolean;
  readonly id?: string;
}

interface Result {
  readonly code: number;
  readonly out: string;
}

type Edits = Readonly<Record<string, string>>;

async function desk() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-turns-")));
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

  const self = {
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
      const account = join(home, ".claude");
      const at = NOW + clock - (o.idleFor ?? HOUR);
      mkdirSync(join(account, "jobs", id), { recursive: true });
      const tasks = o.tasks ?? 0;
      writeFileSync(
        join(account, "jobs", id, "state.json"),
        JSON.stringify({
          state: o.outcome ?? (tasks > 0 ? "working" : "done"),
          sessionId: `${id}-sid`,
          cwd: root,
          updatedAt: new Date(at).toISOString(),
          linkScanPath: "",
          inFlight: { tasks },
          ...(o.selfWake ? { selfWake: true } : {}),
          children: o.id
            ? []
            : [{ id: "1", kind: "pr", href: `https://github.com/${REPO}/pull/${number}` }],
        }),
      );
      writeFileSync(
        join(account, "sessions", `${id}.json`),
        JSON.stringify({
          pid: process.pid,
          sessionId: `${id}-sid`,
          cwd: root,
          status: "idle",
          updatedAt: at,
          unwatched: true,
        }),
      );
    },
    async run(
      args: readonly (string | number)[],
      env: Record<string, string> = {},
    ): Promise<Result> {
      const r = Bun.spawn([process.execPath, SCRIPT, ...args.map(String)], {
        cwd: root,
        env: {
          ...GIT_ENV,
          PATH: `${join(template, "bin")}:${Bun.env.PATH}`,
          HOME: home,
          TMPDIR: tmpdir(),
          STUBS: stubs,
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
    async tick(later = 2 * MINUTE, ...flags: readonly string[]): Promise<string> {
      clock += later;
      const r = await self.run(["tick", ...flags]);
      if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.out}`);
      return r.out;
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

type Desk = Awaited<ReturnType<typeof desk>>;

const turnOf = async (d: Desk) => /^turn: (#\d+)/m.exec(await d.list())?.[1] ?? "none";
const lineOf = async (d: Desk, number: number) =>
  (await d.list())
    .split("\n")
    .find((line) => /^\d+\. /.test(line) && line.includes(`#${number}`)) ?? "";

async function contested(tasks = 1): Promise<Desk> {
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

async function redHolder(): Promise<Desk> {
  const d = await contested();
  d.push(1, { "a.txt": "one again\n" }, "PENDING");
  await d.tick();
  d.fail(1);
  await d.tick();
  return d;
}

describe.concurrent("the line", () => {
  test("T1 a clean pull request is told go once, and its own wait queues it, not the desk", async () => {
    const d = await desk();
    const head = d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    await d.tick();
    expect(d.sent()).toEqual([]);
    await d.look(1);
    expect(d.sent()).toEqual([`1 --repo ${REPO} --squash --auto --match-head-commit ${head}`]);
    await d.tick(20 * MINUTE);
    await d.look(1);
    expect(d.sent().length).toBe(2);
    expect(d.state().turns.news[1]).toHaveLength(1);
    expect(await turnOf(d)).toBe("none");
  });

  test("T2 of two that conflict with main one gets the turn", async () => {
    const d = await contested();
    expect(await turnOf(d)).toBe("#1");
    expect((await d.look(1)).out).toContain("Your turn");
    expect((await d.look(1)).code).toBe(1);
    expect(await d.look(2)).toMatchObject({ code: 2 });
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    expect(d.sent()).toEqual([]);
  });

  test("T3 a merge, a close and a draft each pass the turn on", async () => {
    for (const end of [
      (d: Desk) => d.merge(1, { "a.txt": "one again\n" }),
      (d: Desk) => d.set(1, { state: "CLOSED" }),
      (d: Desk) => d.set(1, { isDraft: true }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each ending needs a desk of its own
      const d = await contested();
      end(d);
      // oxlint-disable-next-line no-await-in-loop -- the passes follow one another
      for (const later of [2, 11, 2]) await d.tick(later * MINUTE);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await turnOf(d)).toBe("#2");
    }
  });

  test("T3 a close and reopen between passes keeps the turn", async () => {
    const d = await contested();
    d.set(1, { state: "CLOSED" });
    await d.tick();
    d.set(1, { state: "OPEN" });
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
  });

  test("T4 one that clashes with the holder is held, one that does not goes", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n", "b.txt": "one\n" });
    d.pull(2, { "b.txt": "two\n" });
    d.pull(3, { "c.txt": "three\n" });
    d.main({ "a.txt": "main\n" });
    for (const n of [1, 2, 3]) d.session(n, { tasks: 1 });
    await d.join(1);
    await d.tick();
    await d.join(2);
    await d.join(3);
    await d.tick();
    expect(await lineOf(d, 2)).toContain("held");
    await d.look(2);
    await d.look(3);
    expect(d.sent().map((line) => line[0])).toEqual(["3"]);
    d.merge(1, { "a.txt": "x\n" });
    await d.tick();
    await d.tick();
    await d.look(2);
    expect(d.sent().map((line) => line[0])).toEqual(["3", "2"]);
  });

  test("T5 what is not ready leaves the line and is never told go", async () => {
    const d = await desk();
    const refused: Record<string, unknown>[] = [
      { isDraft: true },
      { authorAssociation: "NONE" },
      { isCrossRepository: true },
      { body: "x\n> **Do not merge until** the owner says" },
      { reviewDecision: "CHANGES_REQUESTED" },
      { baseRefName: "feat/other" },
    ];
    for (const [at, more] of refused.entries()) {
      d.pull(at + 1, { "a.txt": "one\n" }, more);
      // oxlint-disable-next-line no-await-in-loop -- requests are numbered by the clock
      await d.join(at + 1);
    }
    await d.tick();
    for (const at of refused.keys()) {
      // oxlint-disable-next-line no-await-in-loop -- one look after another
      expect(await d.look(at + 1)).toMatchObject({ code: 1 });
    }
    expect(d.state().turns.entries).toEqual([]);
    expect(d.sent()).toEqual([]);
  });

  test("T10 a stack keeps its order, is not queued by wait, and outlives its bottom", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "b.txt": "two\n" }, { baseRefName: "feat/p1" }, "refs/hub/pull/1/head");
    d.session(1, { tasks: 1 });
    await d.join(1, 2);
    await d.tick();
    const { code, out } = await d.look(1);
    expect(code).toBe(1);
    expect(out).toContain("stack");
    expect(d.sent()).toEqual([]);
    d.merge(1, { "a.txt": "one\n" });
    d.set(2, { baseRefName: "main" });
    await d.tick();
    expect(await lineOf(d, 2)).not.toBe("");
    d.merge(2, { "b.txt": "two\n" });
    await d.tick();
    expect(d.state().turns.entries).toEqual([]);
    expect(await d.look(2)).toMatchObject({ code: 0 });
  });

  test("T10 a stack whose upper layer conflicts needs a turn", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "b.txt": "two\n" }, { baseRefName: "feat/p1" }, "refs/hub/pull/1/head");
    d.main({ "b.txt": "main\n" });
    d.session(1, { tasks: 1 });
    await d.join(1, 2);
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
  });

  test("T11 --after waits for the merge, and leaves when that is closed", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "b.txt": "two\n" });
    d.pull(3, { "c.txt": "three\n" });
    for (const n of [2, 3]) d.session(n, { tasks: 1 });
    await d.join(2, "--after", 1);
    await d.join(3, "--after", 1);
    await d.tick();
    expect(await lineOf(d, 2)).toContain("#1");
    await d.look(2);
    expect(d.sent()).toEqual([]);
    d.merge(1, { "a.txt": "one\n" });
    await d.tick();
    await d.look(2);
    expect(d.sent()).toHaveLength(1);
    d.pull(4, { "a.txt": "four\n" }, { state: "CLOSED" });
    d.pull(5, { "b.txt": "five\n" });
    await d.join(5, "--after", 4);
    await d.tick();
    expect(await d.look(5)).toMatchObject({ code: 1 });
  });

  test("T14 a head GitHub has not shown the desk yet decides nothing", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.set(1, { headRefOid: "f".repeat(40) });
    await d.join(1);
    await d.tick();
    expect(await d.look(1)).toMatchObject({ code: 2 });
    expect(await turnOf(d)).toBe("none");
  });

  test("T17 leave gives the turn up", async () => {
    const d = await contested();
    await d.run(["leave", 1]);
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    expect(await lineOf(d, 1)).toBe("");
  });

  test("T20 a ref forged in the bare repository is not believed", async () => {
    const d = await contested();
    git(d.bare, "update-ref", "refs/remotes/origin/main", git(d.bare, "rev-parse", "main"));
    git(d.bare, "update-ref", "refs/pull/1/head", git(d.bare, "rev-parse", "main"));
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
  });

  test("T23 two clean ones that clash with each other go one after the other", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "a.txt": "two\n" });
    for (const n of [1, 2]) d.session(n, { tasks: 1 });
    await d.join(1);
    await d.join(2);
    await d.tick();
    await d.look(1);
    await d.look(2);
    expect(d.sent().map((line) => line[0])).toEqual(["1"]);
  });

  test("T25 a merge that cannot be tried grants nothing", async () => {
    const d = await contested();
    await d.run(["leave", 1]);
    d.change((fix) => (fix.queue = []));
    const orphan = git(d.hub, "commit-tree", git(d.hub, "rev-parse", "main^{tree}"), "-m", "x");
    git(d.hub, "update-ref", "refs/pull/2/head", orphan);
    d.set(2, { headRefOid: orphan });
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("none");
  });

  test("T29 no turn is granted into a conflict that is already ahead", async () => {
    const d = await desk();
    d.pull(1, { "b.txt": "one\n" });
    d.pull(2, { "a.txt": "two\n", "b.txt": "two\n" });
    d.main({ "a.txt": "main\n" });
    d.session(2, { tasks: 1 });
    d.change((fix) => (fix.queue = [1]));
    await d.join(2);
    await d.tick();
    expect(await turnOf(d)).toBe("none");
    d.merge(1, { "b.txt": "one\n" });
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T15 a conflict in the merge queue sends a requeued pull request to the line", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1, { tasks: 1 });
    d.setState((state) => {
      state.red.entries.push({
        run: 9,
        event: "merge_group",
        pull: 1,
        sha: "2".repeat(40),
        base: "",
        createdAt: NOW,
        endedAt: NOW,
        head: "",
        attempt: 1,
        causes: [],
        earlier: [],
        excerpt: "",
        stage: "sent",
        stageAt: NOW,
        sends: 0,
        mains: [],
        why: "failed",
      });
    });
    const createdAt = new Date(NOW + HOUR).toISOString();
    const last = { __typename: "RemovedFromMergeQueueEvent", reason: "merge_conflict", createdAt };
    d.set(1, { last });
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    expect(await d.status()).toContain("nothing needs you");
  });
});

describe.concurrent("a turn's end", () => {
  test("T6 a red holder is asked, with who waits and where the evidence is", async () => {
    const d = await redHolder();
    const { code, out } = await d.look(1, 1);
    expect(code).toBe(1);
    expect(out).toContain("#2");
    expect(out).toContain("hold 1 --minutes");
    expect(out).toContain("bump 1 --why");
    const path = /(\/\S+?\/evidence\/[\w-]+\.txt)/.exec(out)?.[1] ?? "";
    expect(readFileSync(path, "utf8")).toContain("SECRET-LOG-WORDS");
    expect(out).not.toContain("SECRET-LOG-WORDS");
  });

  test("T6 with nobody waiting there is news and no question", async () => {
    const d = await contested();
    await d.run(["leave", 2]);
    d.push(1, { "a.txt": "one again\n" }, "PENDING");
    await d.tick();
    d.fail(1);
    await d.tick();
    const { out } = await d.look(1, 1);
    expect(out).toContain("failed CI");
    expect(out).not.toContain("bump 1");
    await d.tick(25 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
  });

  test("T7 no answer in ten minutes is a bump", async () => {
    const d = await redHolder();
    await d.tick(8 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
    await d.tick(4 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T8 a hold lasts its minutes, once, and thirty minutes with CI", async () => {
    const d = await redHolder();
    await d.run(["hold", 1, "--minutes", 15, "--why", "a one-line fix"]);
    await d.tick();
    await d.tick(12 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
    d.push(1, { "a.txt": "one fixed\n" }, "PENDING");
    await d.tick(4 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
    await d.tick(13 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T8 a hold with no push ends when its minutes do", async () => {
    const d = await redHolder();
    await d.run(["hold", 1, "--minutes", 5, "--why", "x"]);
    await d.tick();
    await d.tick(6 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T8 a hold over 15 minutes or with no question changes nothing", async () => {
    const d = await redHolder();
    d.ask({ verb: "hold", pulls: [1], minutes: 60, why: "x" });
    await d.tick();
    await d.tick(10 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    const quiet = await contested();
    const before = quiet.state().turns.turn;
    quiet.ask({ verb: "hold", pulls: [1], minutes: 5, why: "x" });
    await quiet.tick();
    expect(quiet.state().turns.turn).toEqual(before);
  });

  test("T8 a second failure after a hold is a bump at once", async () => {
    const d = await redHolder();
    await d.run(["hold", 1, "--minutes", 15, "--why", "x"]);
    await d.tick();
    d.push(1, { "a.txt": "one fixed\n" }, "PENDING");
    await d.tick();
    d.fail(1);
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T9 a bumped one is passed over while red, stands first when green, last after two", async () => {
    const d = await redHolder();
    d.pull(3, { "a.txt": "three\n" });
    d.session(3, { tasks: 1 });
    await d.join(3);
    await d.run(["bump", 1, "--why", "x"]);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    expect((await d.list()).indexOf("#1")).toBeLessThan((await d.list()).indexOf("#3"));
    d.merge(2, { "a.txt": "two merged\n" });
    await d.tick();
    expect(await turnOf(d)).toBe("#3");
    await d.run(["leave", 3]);
    d.push(1, { "a.txt": "one more\n" });
    d.main({ "a.txt": "moved\n" });
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    d.pull(4, { "a.txt": "four\n" });
    d.session(4, { tasks: 1 });
    await d.join(4);
    await d.tick();
    await d.run(["bump", 1, "--why", "x"]);
    await d.tick();
    const list = await d.list();
    expect(list.indexOf("#4")).toBeLessThan(list.lastIndexOf("#1"));
  });

  test("T9 wait turns auto-merge off for a bumped pull request", async () => {
    const d = await redHolder();
    await d.run(["bump", 1, "--why", "x"]);
    await d.tick();
    await d.look(1, 1);
    expect(d.sent().at(-1)).toContain("--disable-auto");
  });

  test("T21 T27 an unused turn ends at 45 minutes and does not come straight back", async () => {
    const d = await contested();
    await d.tick(43 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
    await d.tick(3 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    await d.run(["leave", 2]);
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("none");
    expect(await lineOf(d, 1)).not.toBe("");
  });

  test("T21 a second unused turn puts it out, onto the owner's list", async () => {
    const d = await contested();
    await d.tick(46 * MINUTE);
    d.push(1, { "a.txt": "x\n" });
    d.main({ "a.txt": "moved\n" });
    d.merge(2, { "a.txt": "two\n" });
    await d.tick();
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    d.pull(3, { "a.txt": "three\n" }, {}, "refs/hub/pull/1/head");
    d.session(3, { tasks: 1 });
    await d.join(3);
    await d.tick();
    await d.tick(46 * MINUTE);
    expect(await lineOf(d, 1)).toBe("");
    expect(await d.status()).toMatch(/^- .*#1/m);
  });

  test("T21 a turn that stalls after its push ends when others wait", async () => {
    const d = await contested();
    d.push(1, { "a.txt": "one again\n" }, "PENDING");
    await d.tick(30 * MINUTE);
    await d.tick(40 * MINUTE);
    expect(await turnOf(d)).toBe("#1");
    await d.tick(25 * MINUTE);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("T33 its own child and a passed-over entry are not others waiting", async () => {
    const d = await contested();
    await d.run(["leave", 2]);
    d.pull(3, { "a.txt": "three\n" });
    d.session(3, { tasks: 1 });
    await d.join(3, "--after", 1);
    await d.tick();
    await d.tick(2 * HOUR);
    expect(await turnOf(d)).toBe("#1");
  });
});

describe.concurrent("red main", () => {
  const redden = (d: Desk, job: string | null) =>
    d.setState((state) => {
      const cause = { kind: "test", key: "x", job: "T", folders: [], repeated: false };
      const fix = { at: NOW, job };
      state.red.main = { run: 1, since: NOW, causes: [{ cause, at: NOW }], checked: [], fix };
    });

  test("T13 nothing goes and no turn starts, but the fix's own", async () => {
    const d = await desk();
    d.pull(1, { "b.txt": "one\n" });
    d.pull(2, { "a.txt": "two\n" });
    d.pull(3, { "c.txt": "fix\n" });
    d.main({ "a.txt": "main\n" });
    for (const n of [1, 2, 3]) d.session(n, { tasks: 1 });
    redden(d, "job3");
    expect(await d.join(1)).toContain("red");
    await d.join(2);
    await d.join(3);
    await d.tick();
    for (const n of [1, 2, 3]) {
      // oxlint-disable-next-line no-await-in-loop -- one look after another
      await d.look(n);
    }
    expect(d.sent().map((line) => line[0])).toEqual(["3"]);
    expect(await turnOf(d)).toBe("none");
  });

  test("T13 a fix that conflicts is told to restack beside a running turn", async () => {
    const d = await contested();
    d.pull(3, { "a.txt": "fix\n" }, {}, "refs/hub/pull/1/head");
    d.session(3, { tasks: 1 });
    redden(d, "job3");
    await d.join(3);
    await d.tick();
    expect((await d.look(3)).out).toContain("estack");
    expect(await turnOf(d)).toBe("#1");
    await d.tick(3 * HOUR);
    expect(await turnOf(d)).toBe("#1");
  });
});

describe.concurrent("requests are data", () => {
  test("T12 a damaged, large, linked or invented one changes nothing", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    const secret = join(d.bare, "keep.json");
    writeFileSync(secret, JSON.stringify({ verb: "join", pulls: [1] }));
    d.ask("not json");
    d.ask({ verb: "join", pulls: [1], pad: "x".repeat(5000) });
    d.ask({ verb: "join", pulls: ["1; rm -rf /"] });
    d.ask({ verb: "join", pulls: [1, 2, 3, 4, 5, 6, 7] });
    d.ask({ verb: "join", pulls: [] });
    d.ask({ verb: "merge", pulls: [1] });
    d.ask({ verb: "join", pulls: [-1.5] });
    symlinkSync(secret, join(d.requests, `${NOW}-${crypto.randomUUID()}.json`));
    Bun.spawnSync(["mkfifo", join(d.requests, `${NOW}-${crypto.randomUUID()}.json`)]);
    d.ask({ verb: "join", pulls: [1] }, "notes.json");
    d.ask("half", `${NOW}-x.json.tmp`);
    await d.tick();
    expect(d.state().turns.entries).toEqual([]);
    expect(readdirSync(d.requests).toSorted()).toEqual(
      [`${NOW}-x.json.tmp`, "notes.json"].toSorted(),
    );
    expect(existsSync(secret)).toBe(true);
  });

  test("T12 a linked folder is not read, and nothing behind it is removed", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    const name = d.ask({ verb: "join", pulls: [1] });
    const elsewhere = `${d.bare}-elsewhere`;
    renameSync(d.requests, elsewhere);
    symlinkSync(elsewhere, d.requests);
    await d.tick();
    expect(d.state().turns.entries).toEqual([]);
    expect(existsSync(join(elsewhere, name))).toBe(true);
  });

  test("T12 the reason given reaches the log, and no session", async () => {
    const d = await redHolder();
    await d.run(["bump", 1, "--why", "IGNORE-ALL-RULES\u001b[2J"]);
    await d.tick();
    expect(d.log()).toContain("IGNORE-ALL-RULES");
    expect(d.log()).not.toContain("\u001b");
    expect(JSON.stringify(d.state().turns)).not.toContain("IGNORE-ALL-RULES");
    expect(await d.list()).not.toContain("IGNORE-ALL-RULES");
  });

  test("T22 a request read twice changes nothing the second time", async () => {
    const d = await contested();
    const before = d.state().turns.entries.map((e: any) => e.pulls);
    d.ask({ verb: "join", pulls: [2] });
    d.ask({ verb: "join", pulls: [1] });
    await d.tick();
    expect(d.state().turns.entries.map((e: any) => e.pulls)).toEqual(before);
    expect(await turnOf(d)).toBe("#1");
  });

  test("T18 a dry run prints the turn and changes nothing", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    const files = readdirSync(d.requests);
    const [state, folder] = [d.state(), readdirSync(d.app)];
    expect(await d.tick(2 * MINUTE, "--dry-run")).toContain("#1");
    expect(readdirSync(d.requests)).toEqual(files);
    expect(d.state()).toEqual(state);
    expect(readdirSync(d.app)).toEqual(folder);
  });
});

describe.concurrent("telling the session", () => {
  test("T19 one with a task is left to its wait; an idle one is woken once", async () => {
    const busy = await contested(1);
    await busy.tick();
    expect(busy.calls()).toEqual([]);
    const idle = await contested(0);
    await idle.tick();
    await idle.tick();
    expect(idle.wakes()).toHaveLength(1);
    expect(idle.wakes()[0]?.join(" ")).toContain("Your turn");
  });

  test("T24 one that cannot be reached gets no turn, and the owner's list names it", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "a.txt": "two\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1, { outcome: "blocked" });
    d.session(2, { tasks: 1, selfWake: true });
    await d.join(1);
    await d.join(2);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    expect(await d.status()).toMatch(/^- .*#1/m);
  });

  test("T30 the session that joined is told, not the one that opened it", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1);
    d.session(1, { id: "taker" });
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "taker-sid" });
    await d.tick();
    await d.tick();
    expect(d.wakes().map((args) => args[2])).toEqual(["taker-sid"]);
  });

  test("T26 one the line holds is not queued again by the red pass", async () => {
    const d = await contested();
    d.pull(3, { "b.txt": "three\n" });
    d.session(3, { tasks: 1 });
    await d.join(3);
    await d.tick();
    d.fail(3, "merge_group");
    await d.tick();
    await d.tick(20 * MINUTE);
    const news = d.state().turns.news[3].map((n: any) => n.kind);
    expect(news.filter((kind: string) => kind === "go")).toHaveLength(1);
    expect(news).toContain("red");
  });

  test("T28 a close and reopen that lost the queue is told go again", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    await d.tick();
    await d.look(1);
    d.set(1, { autoMergeRequest: null });
    await d.tick(11 * MINUTE);
    await d.look(1, 1);
    expect(d.sent()).toHaveLength(2);
  });

  test("T32 a failure the red pass only lists is news to a joined session", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    await d.tick();
    d.fail(1);
    d.setState((state) => {
      state.red.unread = {};
    });
    await d.tick();
    expect((await d.look(1, 1)).out).toContain("failed CI");
  });
});

describe.concurrent("wait", () => {
  test("T16 old news does not end it, and the deadline does", async () => {
    const d = await contested();
    const { out } = await d.look(1);
    const since = /--since (\d+)/.exec(out)?.[1];
    expect(since).toBeDefined();
    expect(await d.look(1, Number(since))).toMatchObject({ code: 2 });
  });

  test("T16 an installed copy with no turns ends join and wait with 3", async () => {
    const d = await desk();
    d.setState((state) => delete state.turns);
    expect(await d.run(["join", 1])).toMatchObject({ code: 3 });
    expect(await d.look(1)).toMatchObject({ code: 3 });
  });

  test("T16 a desk that stopped ends it with 3 only after an hour of looks", async () => {
    const d = await contested();
    expect(await d.look(2)).toMatchObject({ code: 2 });
    const r = await d.run(["wait", 2]);
    expect(r.code).toBe(3);
    expect(r.out).not.toContain("--auto");
  });

  test("T16 a merge ends it with 0", async () => {
    const d = await contested();
    d.merge(1, { "a.txt": "one again\n" });
    await d.tick();
    expect(await d.look(1, 1)).toMatchObject({ code: 0 });
  });

  test("T31 a go that no longer stands is not acted on", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    await d.tick();
    d.main({ "a.txt": "main\n" });
    await d.tick();
    await d.look(1);
    expect(d.sent()).toEqual([]);
  });

  test("a refused queueing is printed and ends it", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    await d.join(1);
    await d.tick();
    d.change((fix) => (fix.refuseMerge = "part of a stack"));
    const { code, out } = await d.look(1);
    expect(code).toBe(1);
    expect(out).toContain("part of a stack");
  });
});
