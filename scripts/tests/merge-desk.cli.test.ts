import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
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
import { dirname, join } from "node:path";

const SCRIPT = new URL("../merge-desk.ts", import.meta.url).pathname;
const REPO = "englishstreetventures/osn";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse("2026-12-23T12:00:00Z");

const GH = `
import { appendFileSync, readFileSync } from "node:fs";
const fix = JSON.parse(readFileSync(process.env.STUBS + "/gh.json", "utf8"));
const args = process.argv.slice(2);
appendFileSync(process.env.STUBS + "/gh.log", args.join(" ") + "\\n");
if (fix.down) { console.error("gh: HTTP 401"); process.exit(1); }
const path = args.find((a) => a.startsWith("repos/"));
const url = new URL("https://x/" + path);
const out = (v) => console.log(JSON.stringify(v));
if (args.includes("PATCH")) {
  if (fix.refusePatch) { console.error("HTTP 403"); process.exit(1); }
  out({});
} else if (url.pathname.endsWith("/pulls")) {
  const head = url.searchParams.get("head");
  const page = Number(url.searchParams.get("page") ?? 1);
  const branch = head?.split(":")[1];
  out(page > 1 ? [] : fix.pulls.filter((p) => (head ? !branch || p.head.ref === branch : !p.unlisted)));
} else if (fix.api[url.pathname.slice(1)]) out(fix.api[url.pathname.slice(1)]);
else { console.error("HTTP 404 " + path); process.exit(1); }
`;

const CLAUDE = `
import { appendFileSync, existsSync } from "node:fs";
const args = process.argv.slice(2);
const account = (process.env.CLAUDE_CONFIG_DIR ?? "none").split("/").at(-1);
appendFileSync(process.env.STUBS + "/claude.log", account + " " + args.join(" ") + "\\n");
if (args[0] !== "stop" && existsSync(process.env.STUBS + "/refuse-resume")) process.exit(1);
if (args[0] !== "stop") console.log("backgrounded · abc");
`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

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

let template = "";

beforeAll(() => {
  template = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-template-")));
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
  for (const name of ["osascript", "launchctl"])
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$STUBS/${name}.log"\n`, {
      mode: 0o755,
    });

  const origin = join(template, "origin.git");
  const seed = join(template, "seed");
  const bare = join(template, "osn.git");
  git(template, "init", "-q", "--bare", "-b", "main", origin);
  git(template, "clone", "-q", origin, seed);
  writeFileSync(join(seed, ".gitignore"), "/*.md\nscratch/\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "base");
  git(seed, "push", "-q", "origin", "HEAD:main");
  git(template, "clone", "-q", "--bare", origin, bare);
  git(bare, "fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main");
});

afterAll(() => rmSync(template, { recursive: true, force: true }));

interface PullOptions {
  readonly mergedAgo?: number | null;
  readonly base?: string;
  readonly body?: string;
  readonly repo?: string;
  readonly unlisted?: boolean;
}

interface SessionOptions {
  readonly idleFor: number;
  readonly status?: string;
  readonly live?: boolean;
  readonly opened?: number;
  readonly cwd?: string;
  readonly toolCall?: string;
  readonly tasks?: number;
  readonly watched?: boolean;
  readonly selfWake?: boolean;
  readonly account?: string;
}

function desk() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-desk-")));
  roots.push(root);
  const bare = join(root, "osn.git");
  const home = join(root, "home");
  const stubs = join(root, "stubs");
  for (const dir of [stubs, join(home, ".claude/sessions"), join(home, ".claude/jobs")])
    mkdirSync(dir, { recursive: true });
  const seed = join(root, "seed");
  for (const name of ["osn.git", "origin.git", "seed"])
    cpSync(join(template, name), join(root, name), { recursive: true });
  git(bare, "remote", "set-url", "origin", join(root, "origin.git"));
  git(seed, "remote", "set-url", "origin", join(root, "origin.git"));
  git(bare, "worktree", "add", "-q", join(bare, "main"), "main");

  const pulls: unknown[] = [];
  const api: Record<string, unknown> = {};
  let down = false;
  let refusePatch = false;
  let jobs = 0;

  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const self = {
    root,
    bare,
    home,
    stubs,
    seed,
    api,
    dir: (name: string) => join(bare, name),
    setDown: (value: boolean) => void (down = value),
    refusePatch: () => void (refusePatch = true),
    worktree(name: string): string {
      const path = join(bare, name);
      git(bare, "worktree", "add", "-q", path, "-b", `feat/${name}`, "main");
      writeFileSync(join(path, `${name}.txt`), "work\n");
      git(path, "add", "-A");
      git(path, "commit", "-q", "-m", name);
      writeFileSync(join(path, "NEW-FEAT.md"), `notes for ${name}\n`);
      return git(path, "rev-parse", "HEAD");
    },
    pull(number: number, name: string, sha: string, o: PullOptions = {}) {
      const ago = o.mergedAgo === undefined ? 10 * MINUTE : o.mergedAgo;
      const at = new Date(NOW - (ago ?? 0)).toISOString();
      pulls.push({
        number,
        body: o.body ?? "",
        updated_at: at,
        merged_at: ago === null ? null : at,
        merge_commit_sha: "f".repeat(40),
        head: { ref: `feat/${name}`, sha, repo: { full_name: o.repo ?? REPO } },
        base: { ref: o.base ?? "main" },
        unlisted: o.unlisted,
      });
    },
    issue(repo: string, number: number, value: object, events: readonly [string, number][] = []) {
      api[`repos/${repo}/issues/${number}`] = { number, state: "open", ...value };
      api[`repos/${repo}/issues/${number}/events`] = events.map(([event, ago]) => ({
        event,
        created_at: new Date(NOW - ago).toISOString(),
      }));
    },
    session(o: SessionOptions): string {
      jobs += 1;
      const id = `job${jobs}`;
      const account = join(home, o.account ?? ".claude");
      const at = NOW - o.idleFor;
      const transcript = join(account, "projects/p", `${id}-sid.jsonl`);
      for (const dir of [dirname(transcript), join(account, "sessions"), join(account, "jobs", id)])
        mkdirSync(dir, { recursive: true });
      writeFileSync(
        transcript,
        o.toolCall === undefined
          ? `${JSON.stringify({ type: "user", message: { content: `see ${bare}/one` } })}\n`
          : `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", input: { command: o.toolCall } }] } })}\n`,
      );
      writeFileSync(
        join(account, "jobs", id, "state.json"),
        JSON.stringify({
          state: "done",
          sessionId: `${id}-sid`,
          cwd: o.cwd ?? join(bare, "main"),
          updatedAt: new Date(at).toISOString(),
          linkScanPath: transcript,
          inFlight: { tasks: o.tasks ?? 0 },
          ...(o.selfWake ? { selfWake: true } : {}),
          children:
            o.opened === undefined
              ? null
              : [
                  {
                    id: String(o.opened),
                    kind: "pr",
                    href: `https://github.com/${REPO}/pull/${o.opened}`,
                  },
                ],
        }),
      );
      if (o.live !== false)
        writeFileSync(
          join(account, "sessions", `${id}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: `${id}-sid`,
            jobId: id,
            kind: "bg",
            cwd: o.cwd ?? join(bare, "main"),
            status: o.status ?? "idle",
            updatedAt: at,
            ...(o.watched ? {} : { unwatched: true }),
          }),
        );
      return id;
    },
    tick(later = 0, ...flags: readonly string[]): string {
      writeFileSync(join(stubs, "gh.json"), JSON.stringify({ pulls, api, down, refusePatch }));
      return self.run(["tick", ...flags], later);
    },
    run(args: readonly string[], later = 0, expected = 0): string {
      const r = Bun.spawnSync([process.execPath, SCRIPT, ...args], {
        cwd: root,
        env: {
          ...GIT_ENV,
          PATH: `${join(template, "bin")}:${Bun.env.PATH}`,
          HOME: home,
          STUBS: stubs,
          MERGE_DESK_BARE: bare,
          MERGE_DESK_NOW: String(NOW + later),
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = r.stdout.toString() + r.stderr.toString();
      if (r.exitCode !== expected) throw new Error(`exit ${r.exitCode}: ${output}`);
      return output;
    },
    log: (name: string) => read(join(stubs, `${name}.log`)),
    list: () => self.run(["status"]),
    branch: (name: string) =>
      Bun.spawnSync(["git", "rev-parse", "-q", "--verify", `refs/heads/feat/${name}`], {
        cwd: bare,
      }).exitCode === 0,
  };
  return self;
}

describe("worktrees", () => {
  test("a merged, clean worktree goes, with its branch, after its notes are archived", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    git(d.dir("one"), "config", "branch.feat/one.gh-merge-base", "main");
    d.tick();

    expect(existsSync(d.dir("one"))).toBe(false);
    expect(d.branch("one")).toBe(false);
    expect(git(d.bare, "config", "--list")).not.toContain("branch.feat/one.");
    expect(
      readFileSync(join(d.bare, "worktree-archive-2026-12-23/one/NEW-FEAT.md"), "utf8"),
    ).toContain("notes for one");
  });

  test("a merge older than the desk's first pass is found by its branch", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { mergedAgo: 90 * HOUR, unlisted: true });
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(false);
  });

  test("uncommitted work keeps it, and is raised once", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    writeFileSync(join(d.dir("one"), "one.txt"), "changed\n");
    d.tick();
    d.tick(2 * MINUTE);

    expect(readFileSync(join(d.dir("one"), "one.txt"), "utf8")).toBe("changed\n");
    expect(d.list()).toContain("#1");
    expect(d.log("osascript").trim().split("\n")).toHaveLength(1);
  });

  test("a commit GitHub did not merge keeps it", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    git(d.dir("one"), "commit", "-q", "--allow-empty", "-m", "later");
    d.tick();
    expect(d.branch("one")).toBe(true);
    expect(existsSync(d.dir("one"))).toBe(true);
    expect(d.list()).toContain("#1");
  });

  const holders: readonly [string, SessionOptions][] = [
    ["idle for an hour", { opened: 1, idleFor: HOUR }],
    ["retired an hour ago", { opened: 1, idleFor: HOUR, live: false }],
    [
      "waiting with a task in flight",
      { opened: 1, idleFor: 30 * HOUR, status: "waiting", tasks: 1 },
    ],
    ["busy", { opened: 1, idleFor: 30 * HOUR, status: "busy" }],
    ["running a shell", { opened: 1, idleFor: 30 * HOUR, status: "shell" }],
    ["linked only by a tool call", { idleFor: HOUR, toolCall: "cd ~/.work/osn.git/one && ls" }],
    ["in another account", { opened: 1, idleFor: HOUR, account: ".claude-two" }],
  ];
  for (const [name, options] of holders)
    test(`a session ${name} holds it`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"));
      d.session(options);
      d.tick();
      expect(existsSync(d.dir("one"))).toBe(true);
    });

  test("a session whose folder is the worktree holds it", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ idleFor: HOUR, cwd: d.dir("one") });
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(true);
  });

  const free: readonly [string, SessionOptions][] = [
    ["idle for 25 hours", { opened: 1, idleFor: 25 * HOUR }],
    ["that only read about it", { idleFor: HOUR }],
    ["on a worktree whose name starts the same", { idleFor: HOUR, toolCall: "cd osn.git/one-two" }],
  ];
  for (const [name, options] of free)
    test(`a session ${name} does not hold it`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"), { mergedAgo: 24.5 * HOUR });
      d.session(options);
      d.tick();
      expect(existsSync(d.dir("one"))).toBe(false);
    });

  test("one still held 48 hours after the merge is listed", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { mergedAgo: 49 * HOUR });
    d.session({ opened: 1, idleFor: HOUR, status: "shell" });
    d.tick();
    expect(d.list()).toContain("#1");
  });

  test("main, detached, locked, open, unmerged and fork worktrees stay", () => {
    const d = desk();
    const open = d.worktree("open");
    d.pull(1, "closed", d.worktree("closed"), { mergedAgo: null });
    d.pull(2, "fork", d.worktree("fork"), { repo: "someone/osn" });
    d.pull(3, "locked", d.worktree("locked"));
    git(d.bare, "worktree", "lock", d.dir("locked"));
    const detached = d.worktree("detached");
    d.pull(4, "detached", detached);
    git(d.dir("detached"), "checkout", "-q", "--detach");
    d.tick();
    expect(open).toHaveLength(40);
    for (const name of ["main", "open", "closed", "fork", "locked", "detached"])
      expect(existsSync(d.dir(name))).toBe(true);
  });

  test("a stacked child goes once its parent has landed, and not before", () => {
    const d = desk();
    d.pull(2, "child", d.worktree("child"), { base: "feat/parent", mergedAgo: 20 * MINUTE });
    d.tick();
    expect(existsSync(d.dir("child"))).toBe(true);
    d.pull(1, "parent", d.worktree("parent"));
    d.tick(2 * MINUTE);
    expect(existsSync(d.dir("child"))).toBe(false);
  });

  test("a failed archive keeps it", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    writeFileSync(join(d.bare, "worktree-archive-2026-12-23"), "a file, not a folder");
    d.tick();
    expect(existsSync(join(d.dir("one"), "NEW-FEAT.md"))).toBe(true);
    expect(d.list()).toContain("#1");
  });

  test("--dry-run says what it would do and changes nothing", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { body: "Closes #7" });
    d.issue(REPO, 7, {});
    d.session({ opened: 1, idleFor: HOUR, live: false });
    d.pull(2, "two", d.worktree("two"));
    const output = d.tick(0, "--dry-run");
    expect(output).toContain("would remove");
    expect(output).toContain("would close");
    expect(output).toContain("would wake");
    expect(existsSync(d.dir("two"))).toBe(true);
    expect(existsSync(join(d.bare, "merge-desk"))).toBe(false);
    expect(d.log("gh")).not.toContain("PATCH");
    expect(d.log("claude")).toBe("");
    expect(d.log("osascript")).toBe("");
  });
});

describe("fails closed", () => {
  const broken: readonly [string, (d: ReturnType<typeof desk>, id: string) => void][] = [
    ["is not JSON", (d, id) => writeFileSync(join(d.home, ".claude/sessions", `${id}.json`), "{")],
    [
      "has a status it does not know",
      (d, id) => {
        const path = join(d.home, ".claude/sessions", `${id}.json`);
        writeFileSync(path, readFileSync(path, "utf8").replace('"idle"', '"resting"'));
      },
    ],
    [
      "has no list of children",
      (d, id) => {
        const path = join(d.home, ".claude/jobs", id, "state.json");
        writeFileSync(path, readFileSync(path, "utf8").replace('"children"', '"kids"'));
      },
    ],
  ];
  for (const [name, breakIt] of broken)
    test(`nothing is removed when a file ${name}`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"));
      breakIt(d, d.session({ idleFor: 90 * HOUR }));
      d.tick();
      expect(existsSync(d.dir("one"))).toBe(true);
      expect(d.list()).toContain("session files");
    });

  test("nothing is removed when an account folder seen before is gone", () => {
    const d = desk();
    d.session({ idleFor: 90 * HOUR, account: ".claude-two" });
    d.tick();
    rmSync(join(d.home, ".claude-two"), { recursive: true });
    d.pull(1, "one", d.worktree("one"));
    d.tick(2 * MINUTE);
    expect(existsSync(d.dir("one"))).toBe(true);
    expect(d.list()).toContain(".claude-two");
  });

  test("nothing is removed when GitHub refuses, and the fifth time is listed", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.setDown(true);
    for (let i = 0; i < 4; i += 1) d.tick(i * 2 * MINUTE);
    expect(d.log("osascript")).toBe("");
    d.tick(8 * MINUTE);
    expect(existsSync(d.dir("one"))).toBe(true);
    expect(d.list()).toContain("HTTP 401");
    expect(d.log("osascript").trim().split("\n")).toHaveLength(1);
    d.setDown(false);
    d.tick(10 * MINUTE);
    expect(existsSync(d.dir("one"))).toBe(false);
  });

  test("a second pass does nothing while one runs, and takes over an old lock", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    mkdirSync(join(d.bare, "merge-desk"));
    const lock = join(d.bare, "merge-desk/lock");
    writeFileSync(lock, "1");
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(true);
    const old = (Date.now() - 31 * MINUTE) / 1000;
    utimesSync(lock, old, old);
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });
});

describe("issues", () => {
  const TRACKER = "englishstreetventures/osn-tracker";
  const patched = (d: ReturnType<typeof desk>) =>
    d
      .log("gh")
      .split("\n")
      .filter((line) => line.includes("PATCH"));

  test("one GitHub left open is closed once, with passes two minutes apart", () => {
    const d = desk();
    d.pull(1, "one", "0".repeat(40), {
      mergedAgo: MINUTE,
      body: `Closes #7\nCloses ${TRACKER}#8\nPart of #9\nThis closes #10`,
    });
    for (const n of [7, 9, 10]) d.issue(REPO, n, {});
    d.issue(TRACKER, 8, {});
    d.tick();
    d.tick(2 * MINUTE);
    expect(patched(d)).toHaveLength(0);
    d.tick(4 * MINUTE);
    d.tick(6 * MINUTE);
    expect(patched(d)).toHaveLength(2);
    expect(patched(d).join("\n")).toContain(`repos/${REPO}/issues/7 `);
    expect(patched(d).join("\n")).toContain(`repos/${TRACKER}/issues/8 `);
  });

  test("one reopened after the merge, one already closed and a pull request are left", () => {
    const d = desk();
    d.pull(1, "one", "0".repeat(40), { body: "Closes #7\nCloses #8\nCloses #9" });
    d.issue(REPO, 7, {}, [
      ["closed", 9 * MINUTE],
      ["reopened", 8 * MINUTE],
    ]);
    d.issue(REPO, 8, { state: "closed" });
    d.issue(REPO, 9, { pull_request: {} });
    d.tick();
    expect(patched(d)).toHaveLength(0);
  });

  test("a refused close is listed and does not stop the pass", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { body: "Closes #7" });
    d.issue(REPO, 7, {});
    d.refusePatch();
    d.tick();
    expect(d.list()).toContain("osn#7");
    expect(existsSync(d.dir("one"))).toBe(false);
  });
});

describe("waking", () => {
  const woken = (d: ReturnType<typeof desk>) =>
    d
      .log("claude")
      .split("\n")
      .filter((line) => /^\S+ (stop|--bg)/.test(line));

  test("a live idle opener is stopped and resumed once, in its own account", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const id = d.session({ opened: 1, idleFor: HOUR, account: ".claude-two" });
    d.tick();
    d.tick(2 * MINUTE);
    const calls = woken(d);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe(`.claude-two stop ${id}`);
    expect(calls[1]).toContain(`.claude-two --bg --resume ${id}-sid Notice from the merge desk`);
    expect(calls[1]).toContain("#1");
    expect(existsSync(d.dir("one"))).toBe(true);
  });

  test("a retired opener is resumed without a stop", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ opened: 1, idleFor: HOUR, live: false });
    d.tick();
    expect(woken(d)).toHaveLength(1);
    expect(woken(d)[0]).toContain("--resume");
  });

  test("of two openers, only the one active last is woken", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ opened: 1, idleFor: 5 * HOUR, live: false });
    const last = d.session({ opened: 1, idleFor: HOUR, live: false });
    d.tick();
    expect(woken(d)).toHaveLength(1);
    expect(woken(d)[0]).toContain(`${last}-sid`);
  });

  const quiet: readonly [string, SessionOptions][] = [
    ["was active after the merge", { opened: 1, idleFor: 5 * MINUTE }],
    ["is busy", { opened: 1, idleFor: HOUR, status: "busy" }],
    ["waits on the owner", { opened: 1, idleFor: HOUR, status: "waiting" }],
    ["has a task in flight", { opened: 1, idleFor: HOUR, tasks: 1 }],
    ["is being watched", { opened: 1, idleFor: HOUR, watched: true }],
    ["will wake itself", { opened: 1, idleFor: HOUR, selfWake: true }],
    ["did not open it", { idleFor: HOUR }],
  ];
  for (const [name, options] of quiet)
    test(`a session that ${name} is left alone`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"));
      d.session(options);
      d.tick();
      expect(woken(d)).toHaveLength(0);
    });

  test("a busy opener is woken on a later pass, once it is idle", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const id = d.session({ opened: 1, idleFor: HOUR, status: "busy" });
    d.tick();
    const path = join(d.home, ".claude/sessions", `${id}.json`);
    writeFileSync(path, readFileSync(path, "utf8").replace('"busy"', '"idle"'));
    d.tick(2 * MINUTE);
    expect(woken(d)).toHaveLength(2);
  });

  test("a resume that fails is listed and not tried again", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ opened: 1, idleFor: HOUR });
    writeFileSync(join(d.stubs, "refuse-resume"), "");
    d.tick();
    d.tick(2 * MINUTE);
    expect(woken(d)).toHaveLength(2);
    expect(d.list()).toContain("claude --resume");
  });

  test("a merge first seen a day late wakes nobody", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { mergedAgo: 25 * HOUR });
    d.session({ opened: 1, idleFor: 26 * HOUR, live: false });
    d.tick();
    expect(woken(d)).toHaveLength(0);
  });
});

describe("install", () => {
  test("is refused while main lacks the script", () => {
    const d = desk();
    expect(d.run(["install"], 0, 1)).toContain("origin/main");
    expect(d.log("launchctl")).toBe("");
  });

  test("the job, started with an empty environment, runs main's copy", () => {
    const d = desk();
    mkdirSync(join(d.seed, "scripts"));
    writeFileSync(
      join(d.seed, "scripts/merge-desk.ts"),
      `console.log("ran", process.argv.slice(2).join(" "), process.env.MERGE_DESK_BARE, Bun.which("bun") !== null);`,
    );
    git(d.seed, "add", "-A");
    git(d.seed, "commit", "-q", "-m", "desk");
    git(d.seed, "push", "-q", "origin", "HEAD:main");
    git(d.bare, "fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main");
    d.run(["install"]);

    const path = join(d.home, "Library/LaunchAgents/social.osn.merge-desk.plist");
    const plist = readFileSync(path, "utf8");
    expect(d.log("launchctl")).toContain(`bootstrap gui/${process.getuid?.()} ${path}`);
    expect(plist).toMatch(/<key>StartInterval<\/key>\s*<integer>120<\/integer>/);

    const text = (raw: string) =>
      raw
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&amp;", "&");
    const args = [
      .../<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/
        .exec(plist)![1]!
        .matchAll(/<string>([\s\S]*?)<\/string>/g),
    ].map((m) => text(m[1]!));
    const env = Object.fromEntries(
      [
        .../<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/
          .exec(plist)![1]!
          .matchAll(/<key>(.*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g),
      ].map((m) => [m[1]!, text(m[2]!)]),
    );
    const r = Bun.spawnSync(args, {
      cwd: "/",
      env: { TMPDIR: d.root, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(r.stdout.toString().trim()).toBe(`ran tick ${d.bare} true`);

    d.run(["uninstall"]);
    expect(existsSync(path)).toBe(false);
  });
});
