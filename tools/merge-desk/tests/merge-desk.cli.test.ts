import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  buildTemplate,
  type Desk,
  desk,
  type Edit,
  git,
  HOUR,
  MINUTE,
  NOW,
  one,
  removeDesks,
  removeTemplate,
  REPO,
  SCRIPT,
  type SessionOptions,
} from "./merge-desk-trees-world";

setDefaultTimeout(60_000);

beforeAll(buildTemplate);
afterEach(removeDesks);
afterAll(removeTemplate);

const stands = (d: Desk) => existsSync(d.dir("one"));
const TOOL = "cd osn.git/one";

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
      readFileSync(join(d.app, "worktree-archive-2026-12-23/one/NEW-FEAT.md"), "utf8"),
    ).toContain("notes for one");
  });

  test("one beside the bare folder goes the same way, and keeps its notes apart from a namesake's", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.pull(2, "two", d.worktree("one", d.outside("one"), "two"));
    d.tick();

    expect(existsSync(d.dir("one"))).toBe(false);
    expect(existsSync(d.outside("one"))).toBe(false);
    expect(d.branch("two")).toBe(false);
    for (const folder of ["one", "one-2"])
      expect(existsSync(join(d.app, "worktree-archive-2026-12-23", folder, "NEW-FEAT.md"))).toBe(
        true,
      );
  });

  for (const [toolCall, stays] of [
    ["cd ~/.work/osn/one && ls", true],
    ["cd ../one && ls", true],
    ["git -C ../../osn/one status", true],
    ["cd ~/.work/osn/one-two && ls", false],
  ] as const)
    test(`"${toolCall}" ${stays ? "holds" : "does not hold"} the worktree beside the bare folder`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one", d.outside("one")));
      d.session({ idleFor: HOUR, toolCall });
      d.tick();
      expect(existsSync(d.outside("one"))).toBe(stays);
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
    expect(d.list()).toContain("#1 merged, but one has uncommitted work");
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
    ["idle for an hour", { idleFor: HOUR, toolCall: TOOL }],
    ["retired an hour ago", { idleFor: HOUR, toolCall: TOOL, live: false }],
    ["linked only by a tool call", { idleFor: HOUR, toolCall: "cd ~/.work/osn.git/one && ls" }],
    ["in another account", { idleFor: HOUR, toolCall: TOOL, account: ".claude-two" }],
  ];
  for (const [name, options] of holders)
    test(`a session ${name} holds it`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"));
      d.session(options);
      d.tick();
      expect(existsSync(d.dir("one"))).toBe(true);
    });

  test("a recent session whose transcript is gone holds it", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ idleFor: HOUR });
    rmSync(join(d.home, ".claude/projects"), { recursive: true });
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
    ["idle for 13 hours", { opened: 1, idleFor: 13 * HOUR, toolCall: TOOL }],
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

  const linked: readonly [string, SessionOptions, (d: Desk, id: string) => void][] = [
    [
      "inside a folder of it",
      { idleFor: HOUR },
      (d, id) => {
        d.edit(d.sessionFile(id), (o) => void (o.cwd = join(d.dir("one"), "osn/api")));
      },
    ],
    [
      "named by its job's worktreePath",
      { idleFor: HOUR },
      (d, id) => {
        d.edit(d.jobFile(id), (o) => void (o.worktreePath = d.dir("one")));
      },
    ],
    [
      "whose tool call used a relative path",
      { idleFor: HOUR, toolCall: "cd ../one && ls" },
      () => {},
    ],
    ["idle for 11 hours", { idleFor: 11 * HOUR, toolCall: TOOL, live: false }, () => {}],
    [
      "in a terminal, by its folder",
      { idleFor: HOUR },
      (d, id) => {
        d.edit(d.sessionFile(id), (o) => void (o.cwd = d.dir("one")));
        rmSync(dirname(d.jobFile(id)), { recursive: true });
      },
    ],
    [
      "in a terminal, by a tool call",
      { idleFor: HOUR, toolCall: TOOL },
      (d, id) => {
        rmSync(dirname(d.jobFile(id)), { recursive: true });
      },
    ],
    [
      "whose job names no transcript",
      { idleFor: HOUR },
      (d, id) => {
        d.edit(d.jobFile(id), (o) => void delete o.linkScanPath);
        rmSync(d.transcript(id));
      },
    ],
  ];
  for (const [name, options, change] of linked)
    test(`a session ${name} holds it`, () => {
      const d = one();
      change(d, d.session(options));
      d.tick();
      expect(stands(d)).toBe(true);
    });

  test("a process that has exited does not hold it, whatever its status says", () => {
    const d = one({ mergedAgo: 24.5 * HOUR });
    const id = d.session({ toolCall: TOOL, idleFor: 25 * HOUR, status: "busy" });
    d.edit(d.sessionFile(id), (o) => void (o.pid = 2 ** 30));
    d.tick();
    expect(stands(d)).toBe(false);
  });

  test("a hold ends 12 hours after the last use, and is not listed before", () => {
    const d = one();
    d.session({ toolCall: TOOL, idleFor: 11.5 * HOUR, live: false });
    d.tick();
    expect(stands(d)).toBe(true);
    expect(d.list()).toContain("nothing needs you");
    d.tick(HOUR);
    expect(stands(d)).toBe(false);
  });

  for (const setting of ["normal", "no"])
    test(`an untracked file keeps it with status.showUntrackedFiles=${setting}`, () => {
      const d = one();
      git(d.bare, "config", "status.showUntrackedFiles", setting);
      writeFileSync(join(d.dir("one"), "new.txt"), "x\n");
      d.tick();
      expect(existsSync(join(d.dir("one"), "new.txt"))).toBe(true);
      expect(d.list()).toContain("uncommitted work");
    });

  test("a branch that moved during the pass is kept", () => {
    const d = one();
    const real = Bun.which("git", { PATH: process.env.PATH ?? "" }) ?? "";
    mkdirSync(join(d.stubs, "bin"));
    writeFileSync(
      join(d.stubs, "bin/git"),
      `#!/bin/sh
"${real}" "$@"; code=$?
case "$*" in *"worktree remove"*) "${real}" -C "${d.bare}" update-ref refs/heads/feat/one main ;; esac
exit $code
`,
      { mode: 0o755 },
    );
    d.tick();
    expect(stands(d)).toBe(false);
    expect(d.branch("one")).toBe(true);
  });

  test("the log keeps the sha of a deleted branch", () => {
    const d = desk();
    const sha = d.worktree("one");
    d.pull(1, "one", sha);
    d.tick();
    expect(readFileSync(join(d.app, "desk.log"), "utf8")).toContain(sha);
  });

  test("a worktree whose folder is already gone does not stop the pass", () => {
    const d = one();
    d.pull(2, "two", d.worktree("two"));
    rmSync(d.dir("two"), { recursive: true });
    d.tick();
    expect(stands(d)).toBe(false);
  });

  test("a child merged into its parent an hour after the parent landed stays", () => {
    const d = one({ base: "feat/parent" });
    d.pull(2, "parent", "0".repeat(40), { mergedAgo: HOUR + 10 * MINUTE });
    d.tick();
    expect(stands(d)).toBe(true);
  });

  test("one still held 48 hours after the merge is listed", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { mergedAgo: 49 * HOUR });
    d.session({ opened: 1, idleFor: HOUR, status: "shell", toolCall: TOOL });
    d.tick();
    expect(d.list()).toContain("#1");
  });

  test("main, detached, locked, open, unmerged and fork worktrees stay", () => {
    const d = desk();
    d.worktree("open");
    d.pull(1, "closed", d.worktree("closed"), { mergedAgo: null });
    d.pull(2, "fork", d.worktree("fork"), { repo: "someone/osn" });
    d.pull(5, "outsider", d.worktree("outsider"), { author: "NONE" });
    d.pull(3, "locked", d.worktree("locked"));
    git(d.bare, "worktree", "lock", d.dir("locked"));
    const detached = d.worktree("detached");
    d.pull(4, "detached", detached);
    git(d.dir("detached"), "checkout", "-q", "--detach");
    d.pull(6, "main", git(d.dir("main"), "rev-parse", "HEAD"), { ref: "main" });
    d.tick();
    for (const name of ["main", "open", "closed", "fork", "outsider", "locked", "detached"])
      expect(existsSync(d.dir(name))).toBe(true);
    expect(d.list()).toContain("nothing needs you");
  });

  test("a stacked child goes once its parent has landed, and not before", () => {
    const d = desk();
    d.pull(2, "child", d.worktree("child"), { base: "feat/parent", mergedAgo: 20 * MINUTE });
    d.tick();
    expect(existsSync(d.dir("child"))).toBe(true);
    d.pull(1, "parent", d.worktree("parent"));
    d.tick(2 * MINUTE);
    expect(d.log("gh").match(/compare/g)).toHaveLength(1);
    d.tick(61 * MINUTE);
    expect(existsSync(d.dir("child"))).toBe(false);
  });

  test("a stacked child on main goes, whatever order the queue stamped the group in", () => {
    const d = desk();
    const sha = "a".repeat(40);
    d.pull(2, "child", d.worktree("child"), { base: "feat/parent", sha });
    d.pull(1, "parent", "0".repeat(40), { mergedAgo: 10 * MINUTE + 1000 });
    d.onMain.push(sha);
    d.tick();
    expect(existsSync(d.dir("child"))).toBe(false);
  });

  test("a pass that fails halfway loses nothing it read", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { mergedAgo: 90 * HOUR, unlisted: true });
    d.pull(2, "child", d.worktree("child"), { base: "feat/parent" });
    d.refuse("/compare/");
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(true);
    d.refuse("");
    d.tick(2 * MINUTE);
    expect(existsSync(d.dir("one"))).toBe(false);
  });

  test("other ignored files are archived too, and generated ones are not", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    for (const dir of ["scratch/deep", "scratch/node_modules", "scratch/.local-support/d1"])
      mkdirSync(join(d.dir("one"), dir), { recursive: true });
    writeFileSync(join(d.dir("one"), "scratch/deep/plan.txt"), "plan\n");
    writeFileSync(join(d.dir("one"), "scratch/node_modules/x.js"), "x\n");
    writeFileSync(join(d.dir("one"), "scratch/.local-support/d1/tickets.sqlite"), "x\n");
    d.tick();
    const archive = join(d.app, "worktree-archive-2026-12-23/one");
    expect(readFileSync(join(archive, "scratch/deep/plan.txt"), "utf8")).toBe("plan\n");
    expect(existsSync(join(archive, "scratch/node_modules"))).toBe(false);
    expect(existsSync(join(archive, "scratch/.local-support"))).toBe(false);
  });

  test("one with a worktree inside it stays", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    git(d.bare, "worktree", "add", "-q", join(d.dir("one"), "scratch/in"), "-b", "feat/in", "main");
    d.tick();
    expect(existsSync(d.dir("one"))).toBe(true);
    expect(d.list()).toContain("inside it");
  });

  test("one whose .git points at another repository stays, and that one's config never runs", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const trap = join(d.root, "trap");
    const ran = join(d.root, "ran");
    git(d.root, "clone", "-q", "--no-checkout", join(d.root, "origin.git"), trap);
    writeFileSync(join(d.root, "hook"), `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });
    git(trap, "config", "core.fsmonitor", join(d.root, "hook"));
    git(trap, "config", "filter.x.clean", join(d.root, "hook"));
    writeFileSync(join(d.dir("one"), ".git"), `gitdir: ${trap}/.git\n`);
    d.tick();
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(d.dir("one"), "one.txt"))).toBe(true);
    expect(d.list()).toContain("does not point at this repository");
  });

  test("a removal that stops halfway is listed until the folder is gone", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const stuck = join(d.dir("one"), "scratch");
    mkdirSync(stuck);
    writeFileSync(join(stuck, "file"), "x\n");
    chmodSync(stuck, 0o555);
    d.tick();
    d.tick(2 * MINUTE);
    expect(existsSync(stuck)).toBe(true);
    expect(d.list()).toContain("only part of");
    expect(d.branch("one")).toBe(true);
    chmodSync(stuck, 0o755);
    rmSync(d.dir("one"), { recursive: true });
    d.tick(4 * MINUTE);
    expect(d.list()).toContain("nothing needs you");
  });

  test("a failed archive keeps it", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    mkdirSync(d.app, { recursive: true });
    writeFileSync(join(d.app, "worktree-archive-2026-12-23"), "a file, not a folder");
    d.tick();
    expect(existsSync(join(d.dir("one"), "NEW-FEAT.md"))).toBe(true);
    expect(d.list()).toContain("#1");
  });

  test("a link among the ignored files is neither copied nor followed", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const secret = join(d.root, "secret");
    mkdirSync(secret);
    writeFileSync(join(secret, "key"), "secret\n");
    mkdirSync(join(d.dir("one"), "scratch"));
    symlinkSync(join(secret, "key"), join(d.dir("one"), "scratch/key"));
    symlinkSync(secret, join(d.dir("one"), "scratch/folder"));
    d.tick();
    const copies = Bun.spawnSync(["grep", "-rl", "secret", d.app]);
    expect(copies.stdout.toString()).toBe("");
    expect(existsSync(d.dir("one"))).toBe(false);
    expect(existsSync(join(secret, "key"))).toBe(true);
  });

  test("one with another repository committed inside it stays, and that one's config never runs", () => {
    const d = desk();
    d.worktree("one");
    const inner = join(d.dir("one"), "inner");
    const ran = join(d.root, "ran");
    writeFileSync(join(d.root, "hook"), `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });
    git(d.root, "clone", "-q", join(d.root, "origin.git"), inner);
    git(d.dir("one"), "add", "inner");
    git(d.dir("one"), "commit", "-q", "-m", "inner");
    git(inner, "config", "core.fsmonitor", join(d.root, "hook"));
    d.pull(1, "one", git(d.dir("one"), "rev-parse", "HEAD"));
    d.tick();
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(inner)).toBe(true);
    expect(d.list()).toContain("another repository committed inside it");
  });

  test("a removal that failed is tried again hours later, not every pass", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const blocked = join(d.app, "worktree-archive-2026-12-23");
    mkdirSync(d.app, { recursive: true });
    writeFileSync(blocked, "a file, not a folder");
    d.tick();
    rmSync(blocked);
    d.tick(5 * HOUR);
    expect(existsSync(d.dir("one"))).toBe(true);
    expect(d.list()).toContain("could not be removed");
    d.tick(7 * HOUR);
    expect(existsSync(d.dir("one"))).toBe(false);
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
    expect(existsSync(d.app)).toBe(false);
    expect(d.log("gh")).not.toContain("PATCH");
    expect(d.log("claude")).toBe("");
    expect(d.log("osascript")).toBe("");
  });
});

describe("fails closed", () => {
  const broken: readonly [string, (d: Desk, id: string) => void][] = [
    ["is not JSON", (d, id) => writeFileSync(join(d.home, ".claude/sessions", `${id}.json`), "{")],
    [
      "has a status it does not know",
      (d, id) => {
        const path = join(d.home, ".claude/sessions", `${id}.json`);
        writeFileSync(path, readFileSync(path, "utf8").replace('"idle"', '"resting"'));
      },
    ],
    [
      "is missing with its folder",
      (d) => rmSync(join(d.home, ".claude/jobs"), { recursive: true }),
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

  const drop =
    (key: string): Edit =>
    (o) =>
      void delete o[key];
  const put =
    (key: string, value: unknown): Edit =>
    (o) =>
      void (o[key] = value);
  const shapes: readonly [string, "session" | "job", Edit][] = [
    ["has no pid", "session", drop("pid")],
    ["has a pid that is a string", "session", put("pid", "12")],
    ["has no sessionId", "session", drop("sessionId")],
    ["has no status", "session", drop("status")],
    ["has no updatedAt", "session", drop("updatedAt")],
    ["has no sessionId", "job", drop("sessionId")],
    ["has no state", "job", drop("state")],
    ["has a bad updatedAt", "job", put("updatedAt", "soon")],
    ["has children that are not a list", "job", put("children", {})],
    ["has a pull request with no href", "job", put("children", [{ kind: "pr", url: "x" }])],
  ];
  for (const [name, kind, change] of shapes)
    test(`nothing is removed or woken when a ${kind} file ${name}`, () => {
      const d = one();
      d.session({ opened: 1, idleFor: 30 * HOUR, live: false });
      const id = d.session({ idleFor: 90 * HOUR });
      d.edit(kind === "job" ? d.jobFile(id) : d.sessionFile(id), change);
      d.tick();
      expect(stands(d)).toBe(true);
      expect(d.log("claude")).toBe("");
      expect(d.list()).toContain("session files");
    });

  test("nothing is removed when a session file cannot be opened", () => {
    const d = one();
    chmodSync(d.sessionFile(d.session({ idleFor: 90 * HOUR })), 0);
    d.tick();
    expect(stands(d) || process.getuid?.() === 0).toBe(true);
  });

  test("the list outlives a pass that fails", () => {
    const d = one();
    writeFileSync(join(d.dir("one"), "one.txt"), "changed\n");
    d.tick();
    d.setDown(true);
    d.tick(2 * MINUTE);
    expect(d.list()).toContain("#1");
  });

  test("a mistyped flag starts no pass", () => {
    const d = one();
    for (const args of [["tick", "--dryrun"], ["tick", "--dry-run", "x"], ["install", "x"], []])
      expect(d.run(args, 0, 1)).toContain("usage");
    expect(existsSync(d.app)).toBe(false);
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
    mkdirSync(d.app, { recursive: true });
    const lock = join(d.app, "lock");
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
  const patched = (d: Desk) =>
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

  const history: readonly [string, readonly [string, number][], number][] = [
    [
      "closed before the merge and reopened after it is left",
      [
        ["closed", HOUR],
        ["reopened", 8 * MINUTE],
      ],
      0,
    ],
    [
      "closed and reopened before the merge is closed",
      [
        ["closed", 2 * HOUR],
        ["reopened", HOUR],
      ],
      1,
    ],
  ];
  for (const [name, events, count] of history)
    test(`one ${name}`, () => {
      const d = desk();
      d.pull(1, "one", "0".repeat(40), { body: "Closes #7" });
      d.issue(REPO, 7, {}, events);
      d.tick();
      expect(patched(d)).toHaveLength(count);
    });

  test("one in another repository, and one named by an old merge, are left", () => {
    const d = desk();
    d.pull(1, "one", "0".repeat(40), { body: "Closes someone/else#7" });
    d.pull(2, "two", "0".repeat(40), { body: "Closes #8", mergedAgo: 90 * HOUR, updatedAgo: 1 });
    d.issue("someone/else", 7, {});
    d.issue(REPO, 8, {});
    d.tick();
    expect(patched(d)).toHaveLength(0);
  });

  test("one named by a merge during a long outage is closed", () => {
    const d = desk();
    d.tick();
    d.setDown(true);
    d.tick(29 * HOUR);
    d.setDown(false);
    d.pull(1, "one", "0".repeat(40), { body: "Closes #7", mergedAgo: -HOUR });
    d.issue(REPO, 7, {});
    d.tick(30 * HOUR);
    expect(patched(d)).toHaveLength(1);
  });

  test("a refused close is listed and does not stop the pass", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"), { body: "Closes #7" });
    d.issue(REPO, 7, {});
    d.refusePatch();
    d.tick();
    expect(d.list()).toContain("osn#7");
    expect(existsSync(d.dir("one"))).toBe(false);
    for (const n of [1, 2, 3]) d.tick(n * 2 * MINUTE);
    expect(patched(d)).toHaveLength(1);
    expect(d.list()).toContain("osn#7");
    d.tick(61 * MINUTE);
    expect(patched(d)).toHaveLength(2);
  });

  test("a stacked child whose parent lands days later still has its issue closed", () => {
    const d = desk();
    d.pull(2, "child", "0".repeat(40), { base: "feat/parent", body: "Closes #7" });
    d.issue(REPO, 7, {});
    d.tick();
    d.pull(1, "parent", "1".repeat(40), { mergedAgo: -50 * HOUR });
    d.tick(51 * HOUR);
    d.tick(51 * HOUR + 6 * MINUTE);
    expect(patched(d)).toHaveLength(1);
  });
});

describe("waking", () => {
  const woken = (d: Desk) =>
    d
      .log("claude")
      .split("\n")
      .filter((line) => /^\S+ (stop|--bg)/.test(line));
  const offered = (d: Desk): readonly unknown[] =>
    JSON.parse(
      readFileSync(join(d.home, "Library/Application Support/osn-merge-desk/board.json"), "utf8"),
    ).mail;
  const hearNothing = (d: Desk) => {
    d.tick();
    d.tick(2 * MINUTE);
    expect(woken(d)).toEqual([]);
    expect(offered(d)).toHaveLength(1);
    d.tick(4 * MINUTE);
  };

  test("a live idle opener is stopped and resumed once, in its own account", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const id = d.session({ opened: 1, idleFor: HOUR, account: ".claude-two" });
    hearNothing(d);
    d.tick(2 * MINUTE);
    const calls = woken(d);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe(`.claude-two stop ${id}`);
    expect(calls[1]).toContain(`.claude-two --bg --resume ${id}-sid Notice from the merge desk`);
    expect(calls[1]).toContain("#1");
    expect(existsSync(d.dir("one"))).toBe(true);
  });

  test("an opener is not woken in main/ while a file there is not what GitHub holds", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ opened: 1, idleFor: HOUR, live: false });
    const extra = join(d.dir("main"), "scripts/extra.sh");
    mkdirSync(dirname(extra), { recursive: true });
    writeFileSync(extra, "");
    d.tick();
    expect(woken(d)).toEqual([]);
    rmSync(extra);
    d.tick(2 * MINUTE);
    expect(woken(d)).not.toEqual([]);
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
    ["was stopped", { opened: 1, idleFor: HOUR, live: false, outcome: "stopped" }],
    [
      "was retired waiting on the owner",
      { opened: 1, idleFor: HOUR, live: false, outcome: "blocked" },
    ],
    ["did not open it", { idleFor: HOUR }],
  ];
  for (const [name, options] of quiet)
    test(`a session that ${name} is left alone`, () => {
      const d = desk();
      d.pull(1, "one", d.worktree("one"));
      d.session(options);
      d.tick();
      expect(woken(d)).toHaveLength(0);
      expect(offered(d)).toHaveLength(options.watched ? 1 : 0);
    });

  test("a session with two merges at once hears of both, once", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const id = d.session({ opened: 1, idleFor: HOUR, live: false });
    const path = join(d.home, ".claude/jobs", id, "state.json");
    const job = JSON.parse(readFileSync(path, "utf8"));
    job.children.push({ kind: "pr", href: `https://github.com/${REPO}/pull/2` });
    writeFileSync(path, JSON.stringify(job));
    d.pull(2, "two", d.worktree("two"));
    d.tick();
    d.tick(2 * MINUTE);
    expect(woken(d)).toHaveLength(1);
    expect(woken(d)[0]).toContain("#1 as ");
    expect(woken(d)[0]).toContain("#2 as ");
  });

  test("a busy opener is woken on a later pass, once it is idle", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    const id = d.session({ opened: 1, idleFor: HOUR, status: "busy" });
    d.tick();
    expect(offered(d)).toEqual([]);
    const path = join(d.home, ".claude/sessions", `${id}.json`);
    writeFileSync(path, readFileSync(path, "utf8").replace('"busy"', '"idle"'));
    d.tick(2 * MINUTE);
    expect(offered(d)).toHaveLength(1);
    d.tick(4 * MINUTE);
    d.tick(6 * MINUTE);
    expect(woken(d)).toHaveLength(2);
  });

  test("a resume that fails is listed and not tried again", () => {
    const d = desk();
    d.pull(1, "one", d.worktree("one"));
    d.session({ opened: 1, idleFor: HOUR });
    writeFileSync(join(d.stubs, "refuse-resume"), "");
    hearNothing(d);
    d.tick(2 * MINUTE);
    expect(woken(d)).toHaveLength(2);
    expect(d.list()).toContain("claude --resume");
  });

  const turns: readonly [string, Edit][] = [
    ["busy", (o) => void (o.status = "busy")],
    ["active", (o) => void (o.updatedAt = NOW)],
    ["watched", (o) => void delete o.unwatched],
    ["dead", (o) => void (o.pid = 2 ** 30)],
  ];
  for (const [name, change] of turns)
    test(`a session that turns ${name} during the pass is left alone`, () => {
      const d = one({ body: "Closes #7" });
      d.issue(REPO, 7, {});
      const path = d.sessionFile(d.session({ opened: 1, idleFor: HOUR }));
      const value = JSON.parse(readFileSync(path, "utf8"));
      change(value);
      writeFileSync(
        join(d.stubs, "on-patch"),
        JSON.stringify({ path, text: JSON.stringify(value) }),
      );
      d.tick();
      expect(d.log("gh")).toContain("PATCH");
      expect(woken(d)).toHaveLength(0);
      expect(offered(d)).toHaveLength(name === "watched" ? 1 : 0);
    });

  test("a session that could not be stopped is listed and never resumed", () => {
    const d = one();
    d.session({ opened: 1, idleFor: HOUR });
    writeFileSync(join(d.stubs, "refuse-stop"), "");
    hearNothing(d);
    expect(woken(d)).toHaveLength(1);
    expect(d.list()).toContain("claude --resume");
  });

  test("the wake is on record before it is sent, and holds nothing the author wrote", () => {
    const d = one({ body: "AUTHORTEXT" });
    d.session({ opened: 1, idleFor: HOUR });
    hearNothing(d);
    const state = JSON.parse(readFileSync(join(d.stubs, "state-at-wake.json"), "utf8"));
    expect(state.pending[0].wake).toBe(true);
    expect(d.log("claude")).not.toContain("AUTHORTEXT");
    expect(d.log("claude")).not.toContain("feat/one");
  });

  test("a wake put off for a day is dropped", () => {
    const d = one();
    const id = d.session({ opened: 1, idleFor: HOUR, watched: true });
    d.tick();
    d.edit(d.sessionFile(id), (o) => void (o.unwatched = true));
    d.tick(25 * HOUR);
    expect(woken(d)).toHaveLength(0);
    expect(offered(d)).toEqual([]);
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
  const plistOf = (d: Desk) => join(d.home, "Library/LaunchAgents/social.osn.merge-desk.plist");

  test("is refused while main lacks the script", () => {
    const d = desk();
    expect(d.run(["install"], 0, 1)).toContain("could not read the desk on GitHub's main");
    expect(d.log("launchctl")).toBe("");
    expect(existsSync(plistOf(d))).toBe(false);
  });

  test("the job runs the copy GitHub's main held at install, with an empty environment", () => {
    const d = desk();
    d.script(
      `console.log("ran", process.argv.slice(2).join(" "), process.env.MERGE_DESK_BARE, Bun.which("bun") !== null);`,
      "1",
    );
    d.run(["install"]);
    d.script("console.log('a later main');", "2");

    const plist = readFileSync(plistOf(d), "utf8");
    expect(d.log("launchctl")).toContain(`bootstrap gui/${process.getuid?.()} ${plistOf(d)}`);
    expect(plist).toMatch(/<key>StartInterval<\/key>\s*<integer>120<\/integer>/);

    const text = (raw: string) =>
      raw.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    const block = (key: string, tag: string) =>
      new RegExp(`<key>${key}</key>\\s*<${tag}>([\\s\\S]*?)</${tag}>`).exec(plist)?.[1] ?? "";
    const args = [
      ...block("ProgramArguments", "array").matchAll(/<string>([\s\S]*?)<\/string>/g),
    ].map((m) => text(m[1] ?? ""));
    const env = Object.fromEntries(
      [
        ...block("EnvironmentVariables", "dict").matchAll(
          /<key>(.*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g,
        ),
      ].map((m) => [m[1] ?? "", text(m[2] ?? "")]),
    );
    const r = Bun.spawnSync(args, { cwd: "/", env, stdout: "pipe", stderr: "pipe" });
    expect(r.stdout.toString().trim()).toBe(`ran tick ${d.bare} true`);

    d.run(["uninstall"]);
    expect(existsSync(plistOf(d))).toBe(false);
  });

  test("install clears a dead pass's lock, waits out a live one, and leaves none", () => {
    const d = desk();
    d.script(readFileSync(SCRIPT, "utf8"), "x");
    d.tick();
    const lock = join(d.app, "lock");
    const file = join(d.app, "state.json");
    writeFileSync(
      file,
      JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), versionAt: NOW }),
    );
    writeFileSync(lock, `${Bun.spawnSync(["true"]).pid} x`);
    d.run(["install"]);
    expect(existsSync(lock)).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf8")).versionAt).toBe(0);

    writeFileSync(lock, `${process.pid} x`);
    const released = Bun.spawn(["sh", "-c", 'sleep 2; rm "$1"', "sh", lock]);
    const start = performance.now();
    d.run(["install"]);
    released.kill();
    expect(performance.now() - start).toBeGreaterThan(1000);
  });
});
