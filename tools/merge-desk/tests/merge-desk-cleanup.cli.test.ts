import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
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
  git,
  gitAt,
  HOUR,
  MINUTE,
  NOW,
  one,
  removeDesks,
  removeTemplate,
  REPO,
  type SessionOptions,
  toolUse,
} from "./merge-desk-trees-world";

setDefaultTimeout(120_000);
beforeAll(buildTemplate);
afterAll(() => {
  removeDesks();
  removeTemplate();
});

const DAY = 24 * HOUR;
const TOOL = "cd osn.git/one";
const stands = (d: Desk, name = "one") => existsSync(d.dir(name));
const stub = (d: Desk, name: string, text = "") => writeFileSync(join(d.stubs, name), text);
const archive = (d: Desk, name = "one") => join(d.app, "worktree-archive-2026-12-23", name);
const write = (path: string, text = "x\n") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

describe.concurrent("what holds a merged worktree", () => {
  test("H1 it goes 12 hours after its last use, while that session is busy elsewhere", async () => {
    const d = one();
    const id = d.session({
      opened: 1,
      idleFor: 0,
      status: "busy",
      toolCall: TOOL,
      usedAgo: 13 * HOUR,
    });
    appendFileSync(d.transcript(id), toolUse("cd osn.git/two && ls", NOW));
    await d.pass();
    expect(stands(d)).toBe(false);
  });

  const busy: SessionOptions = { idleFor: 0, status: "busy" };
  const uses: readonly [string, (d: Desk) => string][] = [
    ["by its path", () => toolUse(TOOL, NOW - 11 * HOUR)],
    ["by its name after a variable", () => toolUse("git -C $W/one log", NOW - 11 * HOUR)],
    ["on a line of its own", () => toolUse("ls\none", NOW - 11 * HOUR)],
    ["by the folder it ran in", (d) => toolUse("ls", NOW - 11 * HOUR, join(d.dir("one"), "osn"))],
  ];
  for (const [name, line] of uses)
    test(`H2 a use 11 hours ago ${name} holds it`, async () => {
      const d = one();
      appendFileSync(d.transcript(d.session(busy)), line(d));
      await d.pass();
      expect(stands(d)).toBe(true);
    });

  test("H2 a subagent's use holds it, and so does one from another project's folder", async () => {
    for (const folder of ["p/job1-sid/subagents/agent-x.jsonl", "elsewhere/x.jsonl"]) {
      const d = one();
      d.session(busy);
      write(join(d.home, ".claude/projects", folder), toolUse("ls", NOW - HOUR, d.dir("one")));
      await d.pass();
      expect(stands(d)).toBe(true);
    }
  });

  test("H3 a running session's folder holds it, however old its last use", async () => {
    const d = one();
    d.session({ idleFor: 90 * HOUR, cwd: d.dir("one") });
    await d.pass();
    expect(stands(d)).toBe(true);
  });

  test("H4 a process in it holds it until it ends", async () => {
    const d = one();
    stub(d, "lsof.txt", `p4242\nfcwd\nn${d.dir("one")}/osn/api\n`);
    await d.pass();
    expect(stands(d)).toBe(true);
    expect(await d.pass(MINUTE, {}, "--dry-run")).toContain("process 4242");
    rmSync(join(d.stubs, "lsof.txt"));
    await d.pass(11 * MINUTE);
    expect(stands(d)).toBe(false);
  });

  for (const [name, file] of [
    ["fails", "lsof-fails"],
    ["does not see a live session", "lsof-blind"],
  ] as const)
    test(`H5 nothing goes when lsof ${name}`, async () => {
      const d = one();
      d.session({ idleFor: 90 * HOUR });
      stub(d, file);
      await d.pass();
      expect(stands(d)).toBe(true);
      expect(d.list()).toContain("which folder");
    });

  test("H5 a session file whose pid is another user's blinds nobody", async () => {
    const d = one();
    const id = d.session({ idleFor: 90 * HOUR });
    d.edit(d.sessionFile(id), (o) => void (o.pid = 1));
    await d.pass();
    expect(stands(d)).toBe(process.getuid?.() === 0);
  });

  test("H6 a transcript that cannot be read keeps everything, and is named at once", async () => {
    const d = one();
    const id = d.session({ idleFor: 90 * HOUR });
    chmodSync(d.transcript(id), 0);
    await d.pass();
    if (process.getuid?.() === 0) return;
    expect(stands(d)).toBe(true);
    expect(d.list()).toContain(`${id}-sid.jsonl`);
  });

  test("H7 a use with no usable time counts at the file's own", async () => {
    for (const [ago, stays] of [
      [HOUR, true],
      [13 * HOUR, false],
    ] as const) {
      const d = one();
      const id = d.session({ idleFor: 13 * HOUR });
      const line = JSON.parse(toolUse(TOOL, NOW));
      writeFileSync(d.transcript(id), `${JSON.stringify({ ...line, timestamp: "soon" })}\n`);
      const at = (NOW - ago) / 1000;
      utimesSync(d.transcript(id), at, at);
      await d.pass();
      expect(stands(d)).toBe(stays);
    }
  });

  test("H7 a use dated in the future holds it for 12 hours, no more", async () => {
    const d = one();
    const id = d.session({ idleFor: HOUR });
    appendFileSync(d.transcript(id), toolUse(TOOL, NOW + 90 * DAY));
    await d.pass();
    expect(stands(d)).toBe(true);
    await d.pass(12 * HOUR + MINUTE);
    expect(stands(d)).toBe(false);
  });

  test("H8 a waiting question that names it, or its screenshots, holds it", async () => {
    for (const needs of ["Look at osn.git/one, is it right?", "Is .menu-shots/a.png right?"]) {
      const d = one();
      write(join(d.bare, "info/exclude"), ".*-shots/\n");
      write(join(d.dir("one"), ".menu-shots/a.png"));
      d.session({ idleFor: 90 * HOUR, live: false, outcome: "blocked", needs });
      await d.pass();
      expect(stands(d)).toBe(true);
    }
  });

  test("H8 so does one asked in a terminal, which has no job file", async () => {
    const d = one();
    const id = d.session({ idleFor: 90 * HOUR, status: "waiting" });
    rmSync(dirname(d.jobFile(id)), { recursive: true });
    const asked = JSON.parse(toolUse("x", NOW - 90 * HOUR));
    asked.message.content[0].name = "AskUserQuestion";
    asked.message.content[0].input = { questions: [{ question: "Is osn.git/one right?" }] };
    writeFileSync(d.transcript(id), `${JSON.stringify(asked)}\n`);
    await d.pass();
    expect(stands(d)).toBe(true);
  });

  test("H9 a use made after a hold was noted counts when the hold runs out", async () => {
    const d = one();
    const id = d.session({ idleFor: 11 * HOUR, toolCall: TOOL });
    await d.pass();
    appendFileSync(d.transcript(id), toolUse(TOOL, NOW + 30 * MINUTE));
    await d.pass(2 * HOUR);
    expect(stands(d)).toBe(true);
    await d.pass(13 * HOUR);
    expect(stands(d)).toBe(false);
  });

  test("H9 a session that enters it during the pass holds it", async () => {
    const d = one();
    const id = d.session({ idleFor: 90 * HOUR });
    const line = JSON.stringify(toolUse(TOOL, NOW));
    const log = d.transcript(id);
    stub(
      d,
      "on-lsof",
      `[ -e "$STUBS/once" ] || printf %b ${line} >> "${log}"; touch "$STUBS/once"`,
    );
    await d.pass();
    expect(stands(d)).toBe(true);
  });

  test("H10 a compaction's old-dated record does not hide the uses before it", async () => {
    const d = one();
    const id = d.session({ idleFor: 0, status: "busy", toolCall: TOOL, usedAgo: HOUR });
    const summary = { type: "user", isCompactSummary: true, message: { content: "s" } };
    const timestamp = new Date(NOW - 5 * DAY).toISOString();
    appendFileSync(d.transcript(id), `${JSON.stringify({ ...summary, timestamp })}\n`);
    await d.pass();
    expect(stands(d)).toBe(true);
  });

  test("H11 the desk's own wake of a session about it holds it for 12 hours", async () => {
    const d = one();
    d.session({ opened: 1, idleFor: 20 * HOUR, live: false });
    await d.pass();
    expect(d.log("claude")).toContain("--resume");
    await d.pass(11 * HOUR);
    expect(stands(d)).toBe(true);
    await d.pass(13 * HOUR);
    expect(stands(d)).toBe(false);
  });

  test("H12 a session that waits on the owner keeps its folder after its process ends", async () => {
    const d = one();
    d.session({
      idleFor: 90 * HOUR,
      live: false,
      outcome: "blocked",
      needs: "Blue or green?",
      worktree: d.dir("one"),
    });
    await d.pass();
    expect(stands(d)).toBe(true);
  });

  test("H13 a rebase in progress keeps it, and is listed", async () => {
    const d = one();
    mkdirSync(join(d.bare, "worktrees/one/rebase-merge"));
    await d.pass();
    expect(stands(d)).toBe(true);
    expect(d.list()).toContain("in the middle of");
  });

  for (const name of [
    "rebase-apply",
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "BISECT_LOG",
  ])
    test(`H13 so does ${name}`, async () => {
      const d = one();
      write(join(d.bare, "worktrees/one", name));
      await d.pass();
      expect(stands(d)).toBe(true);
    });

  test("H15 a blind lsof is raised once, however many passes it lasts", async () => {
    const d = one();
    d.session({ idleFor: 90 * HOUR });
    stub(d, "lsof-blind");
    for (let n = 0; n < 7; n += 1) await d.pass(n * 4 * MINUTE);
    expect(d.log("osascript").trim().split("\n")).toHaveLength(1);
  });

  test("H16 a session file torn during the clean-up delays the removal by one pass", async () => {
    const d = one();
    const file = d.sessionFile(d.session({ idleFor: 90 * HOUR }));
    const whole = readFileSync(file, "utf8");
    stub(d, "on-lsof", `printf '{' > "${file}"`);
    await d.pass();
    expect(stands(d)).toBe(true);
    expect(d.list()).not.toContain("could not be removed");
    rmSync(join(d.stubs, "on-lsof"));
    writeFileSync(file, whole);
    await d.pass(2 * MINUTE);
    expect(stands(d)).toBe(false);
  });

  test("H17 an ignored repository inside it keeps it", async () => {
    const d = one();
    git(d.root, "clone", "-q", join(d.root, "origin.git"), join(d.dir("one"), "scratch/clone"));
    await d.pass();
    expect(existsSync(join(d.dir("one"), "scratch/clone/.git"))).toBe(true);
    expect(d.list()).toContain("another repository inside it");
  });

  test("H18 a pass that runs out of time goes on with the next worktree", async () => {
    const d = desk();
    for (const [n, name] of ["one", "two", "three"].entries())
      d.pull(n + 1, name, d.worktree(name));
    const standing = () => ["one", "two", "three"].filter((name) => stands(d, name)).length;
    for (const left of [2, 1, 0]) {
      await d.pass((3 - left) * 2 * MINUTE, { MERGE_DESK_SLICE: "0.000001" });
      expect(standing()).toBe(left);
    }
  });

  test("H19 what the pass found is saved before the clean-up starts", async () => {
    const d = one({ body: "Closes #7" });
    d.issue(REPO, 7, {});
    const state = join(d.app, "state.json");
    stub(d, "on-lsof", `[ -e "$STUBS/saved" ] || cp "${state}" "$STUBS/saved"`);
    await d.pass();
    expect(JSON.parse(readFileSync(join(d.stubs, "saved"), "utf8")).seen).toHaveProperty("1");
  });

  test("H14 a first read cut short removes nothing, and the next pass goes on with it", async () => {
    const d = one();
    d.session({ idleFor: 90 * HOUR });
    d.session({ idleFor: 90 * HOUR });
    await d.pass(0, { MERGE_DESK_SLICE: "0.000001" });
    expect(stands(d)).toBe(true);
    await d.pass(2 * MINUTE);
    expect(stands(d)).toBe(false);
  });

  test("a transcript that was replaced by a shorter one is read again", async () => {
    const d = one();
    const id = d.session({ idleFor: 13 * HOUR, toolCall: `ls ${"x".repeat(500)}` });
    stub(d, "lsof.txt", `p4242\nfcwd\nn${d.dir("one")}\n`);
    await d.pass();
    rmSync(join(d.stubs, "lsof.txt"));
    writeFileSync(d.transcript(id), toolUse(TOOL, NOW));
    await d.pass(11 * MINUTE);
    expect(stands(d)).toBe(true);
  });
});

function agent(
  name = "agent-a0123456789abcdef",
  detached = false,
): Desk & { tree: string; sha: string } {
  const d = desk();
  const tree = join(d.bare, ".claude/worktrees", name);
  const sha = d.worktree(name, tree, name);
  if (detached) git(tree, "checkout", "-q", "--detach");
  d.onMain.push(sha);
  return Object.assign(d, { tree, sha });
}

const offMain = (d: Desk) => void d.onMain.splice(0);

describe.concurrent("a subagent's worktree", () => {
  test("A1 goes with its branch when clean, unused and on main, and keeps its notes", async () => {
    const d = agent();
    await d.pass();
    expect(existsSync(d.tree)).toBe(false);
    expect(d.branch("agent-a0123456789abcdef")).toBe(false);
    expect(
      readFileSync(join(archive(d, "agent-a0123456789abcdef"), "NEW-FEAT.md"), "utf8"),
    ).toContain("notes");
  });

  test("A1 goes when detached", async () => {
    const d = agent("agent-a0123456789abcdef", true);
    await d.pass();
    expect(existsSync(d.tree)).toBe(false);
  });

  test("A2 goes when a branch GitHub holds has its commit", async () => {
    const d = agent();
    offMain(d);
    git(d.tree, "push", "-q", join(d.root, "origin.git"), "HEAD:refs/heads/feat/other");
    await d.pass();
    expect(existsSync(d.tree)).toBe(false);
  });

  test("A2 goes when a merged pull request has its commit", async () => {
    const d = agent();
    offMain(d);
    d.holding[d.sha] = [{ number: 9, state: "closed", merged_at: "2026-12-20T00:00:00Z" }];
    await d.pass();
    expect(existsSync(d.tree)).toBe(false);
  });

  test("A3 stays, and is listed once, when only this Mac has its commit", async () => {
    const d = agent();
    offMain(d);
    d.unknown.push(d.sha);
    git(d.bare, "update-ref", "refs/remotes/origin/feat/other", d.sha);
    for (const later of [0, 2 * MINUTE, 70 * MINUTE]) await d.pass(later);
    expect(existsSync(d.tree)).toBe(true);
    expect(d.list()).toContain("agent-a0123456789abcdef");
    expect(d.log("osascript").trim().split("\n")).toHaveLength(1);
  });

  test("A3 stays when a pull request closed without a merge is all that has its commit", async () => {
    const d = agent();
    offMain(d);
    d.holding[d.sha] = [{ number: 9, state: "closed", merged_at: null }];
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
  });

  for (const [name, file] of [
    ["a change", "agent-a0123456789abcdef.txt"],
    ["a new file", "new.txt"],
    ["a review file", "DELTA-REVIEW.md"],
  ] as const)
    test(`A4 stays with ${name} in it, and is listed`, async () => {
      const d = agent();
      d.onMain.push(unignore(d.tree));
      writeFileSync(join(d.tree, file), "changed\n");
      await d.pass();
      expect(existsSync(d.tree)).toBe(true);
      expect(d.list()).toContain("uncommitted work");
    });

  test("A5 stays when used 11 hours ago", async () => {
    const d = agent();
    d.session({
      idleFor: 11 * HOUR,
      toolCall: "cat .claude/worktrees/agent-a0123456789abcdef/x",
      live: false,
    });
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
  });

  const START = "Wed Dec 23 02:36:28 2026";
  const locks: readonly [string, string, string | null, boolean][] = [
    ["by hand", "keep this", null, true],
    [
      "by a subagent that runs",
      `claude agent agent-a0123456789abcdef (pid 77 start ${START})`,
      START,
      true,
    ],
    [
      "by one that has gone",
      `claude agent agent-a0123456789abcdef (pid 77 start ${START})`,
      null,
      false,
    ],
    [
      "by one whose pid another process has now",
      `claude agent agent-a0123456789abcdef (pid 77 start ${START})`,
      "Wed Dec 23 09:00:00 2026",
      false,
    ],
    [
      "when ps says something else",
      `claude agent agent-a0123456789abcdef (pid 77 start ${START})`,
      "no idea",
      true,
    ],
  ];
  for (const [name, reason, ps, stays] of locks)
    test(`A6 locked ${name} it ${stays ? "stays" : "goes"}`, async () => {
      const d = agent();
      git(d.bare, "worktree", "lock", "--reason", reason, d.tree);
      if (ps) stub(d, "ps.txt", `${ps}\n`);
      await d.pass();
      expect(existsSync(d.tree)).toBe(stays);
    });

  test("A7 stays while an open pull request has its branch, or its commit", async () => {
    const byBranch = agent();
    byBranch.pull(5, "agent-a0123456789abcdef", byBranch.sha, { mergedAgo: null });
    const byCommit = agent("agent-a0123456789abcdef", true);
    byCommit.holding[byCommit.sha] = [{ number: 5, state: "open", merged_at: null }];
    for (const d of [byBranch, byCommit]) {
      await d.pass();
      expect(existsSync(d.tree)).toBe(true);
    }
  });

  for (const path of ["/compare/", "/commits/"])
    test(`A8 stays when GitHub does not answer ${path}`, async () => {
      const d = agent();
      d.refuse(path);
      await d.pass();
      expect(existsSync(d.tree)).toBe(true);
    });

  test("A9 one of another name with no pull request stays", async () => {
    const d = agent("scratch-a1");
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
  });

  test("A9 one a person named agent-something stays", async () => {
    const d = agent("agent-hooks-fix");
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
  });

  test("A11 a new one stays for 12 hours, with no use on record", async () => {
    const d = agent();
    const at = { GIT_COMMITTER_DATE: new Date(NOW - HOUR).toISOString() };
    gitAt(at, d.tree, "checkout", "-q", "--detach");
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
    await d.pass(12 * HOUR);
    expect(existsSync(d.tree)).toBe(false);
  });

  test("A8 stays when GitHub's branches cannot be fetched", async () => {
    const d = agent();
    offMain(d);
    git(d.tree, "push", "-q", join(d.root, "origin.git"), "HEAD:refs/heads/feat/other");
    await d.pass(0, { MERGE_DESK_MIRROR: join(d.root, "nowhere") });
    expect(existsSync(d.tree)).toBe(true);
  });

  test("A10 stays when a reset left a commit that nothing else has", async () => {
    const d = agent();
    git(d.tree, "reset", "-q", "--hard", "HEAD~1");
    d.unknown.push(d.sha);
    await d.pass();
    expect(existsSync(d.tree)).toBe(true);
    expect(d.list()).toContain("agent-a0123456789abcdef");
  });
});

describe.concurrent("review files in a merged worktree", () => {
  test("R1 each kind is archived, and the worktree goes", async () => {
    const d = desk();
    d.worktree("one");
    d.pull(1, "one", unignore(d.dir("one")));
    const kinds = ["DELTA-REVIEW.md", "TASK5-REPORT.md", "PR-BODY-2.md"];
    for (const name of kinds) writeFileSync(join(d.dir("one"), name), `${name}\n`);
    expect(git(d.dir("one"), "status", "--porcelain")).toContain("?? DELTA-REVIEW.md");
    await d.pass();
    expect(stands(d)).toBe(false);
    for (const name of kinds)
      expect(readFileSync(join(archive(d), name), "utf8")).toBe(`${name}\n`);
  });

  const kept: readonly [string, (d: Desk) => void][] = [
    ["one in a folder", (d) => write(join(d.dir("one"), "docs/A-REVIEW.md"))],
    ["another file beside one", (d) => write(join(d.dir("one"), "plan.txt"))],
    ["a tracked change beside one", (d) => write(join(d.dir("one"), "one.txt"), "changed\n")],
    ["a change to a tracked one", (d) => write(join(d.dir("one"), "KEPT-REVIEW.md"), "new\n")],
    ["a link", (d) => symlinkSync("/etc/hosts", join(d.dir("one"), "B-REVIEW.md"))],
  ];
  for (const [name, change] of kept)
    test(`R2 R3 ${name} keeps it`, async () => {
      const d = desk();
      d.worktree("one");
      d.pull(1, "one", unignore(d.dir("one")));
      write(join(d.dir("one"), "A-REVIEW.md"));
      change(d);
      await d.pass();
      expect(stands(d)).toBe(true);
      expect(d.list()).toContain("uncommitted work");
    });

  test("R4 one written while the others are archived keeps it", async () => {
    const d = desk();
    d.worktree("one");
    d.pull(1, "one", unignore(d.dir("one")));
    write(join(d.dir("one"), "A-REVIEW.md"));
    const real = Bun.which("git", { PATH: process.env.PATH ?? "" }) ?? "";
    write(
      join(d.stubs, "bin/git"),
      `#!/bin/sh\ncase "$*" in *"ls-files -z"*) echo late > "${d.dir("one")}/B-REVIEW.md" ;; esac\nexec "${real}" "$@"\n`,
    );
    chmodSync(join(d.stubs, "bin/git"), 0o755);
    await d.pass();
    expect(readFileSync(join(d.dir("one"), "B-REVIEW.md"), "utf8")).toBe("late\n");
    expect(existsSync(archive(d))).toBe(false);
  });
});

function unignore(tree: string): string {
  writeFileSync(join(tree, ".gitignore"), "scratch/\nNEW-FEAT.md\n");
  write(join(tree, "docs/page.md"));
  write(join(tree, "KEPT-REVIEW.md"));
  git(tree, "add", ".gitignore", "docs", "KEPT-REVIEW.md");
  git(tree, "commit", "-q", "--amend", "--no-edit");
  return git(tree, "rev-parse", "HEAD");
}

function onRename(d: Desk, before: string, after = ""): string {
  write(
    join(d.root, "meddle.ts"),
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  ${before}
  real(from, to);
  ${after}
};
syncBuiltinESMExports();
`,
  );
  return `--preload ${join(d.root, "meddle.ts")}`;
}

const later = (days: number) => Date.now() + days * DAY - NOW;
const age = (path: string, days: number) => {
  const at = Date.now() / 1000 + days * 86_400;
  utimesSync(path, at, at);
};

function sweeping(): Desk & { shared: string; tick8: () => Promise<string> } {
  const d = desk();
  const shared = join(d.root, "shared");
  mkdirSync(shared);
  const tick8 = () => d.pass(later(8), { MERGE_DESK_TMP: shared });
  return Object.assign(d, { shared, tick8 });
}

describe.concurrent("run output", () => {
  test("O1 in a merged worktree it is neither archived nor counted", async () => {
    const d = one();
    const folders = [".menu-shots", "e2e-artifacts-attempt-2", "repeat-e2e-artifacts"];
    for (const name of folders)
      write(join(d.dir("one"), "scratch", name, "a.png"), "x".repeat(20 * 1024 * 1024));
    await d.pass();
    expect(stands(d)).toBe(false);
    for (const name of folders) expect(existsSync(join(archive(d), "scratch", name))).toBe(false);
  });

  const shots = (d: Desk) => join(d.dir("main"), ".menu-shots");
  test("O2 a screenshot folder in main goes after 14 days, and not at 13", async () => {
    const d = desk();
    write(join(shots(d), "deep/a.png"));
    await d.pass(later(13));
    expect(existsSync(shots(d))).toBe(true);
    await d.pass(later(14.5));
    expect(existsSync(shots(d))).toBe(false);
    expect(readFileSync(join(d.app, "desk.log"), "utf8")).toContain(".menu-shots");
  });

  const spared: readonly [string, (d: Desk) => void][] = [
    [
      "a tool call named",
      (d) => {
        const id = d.session({ idleFor: 0, live: false });
        appendFileSync(d.transcript(id), toolUse("ls main/.menu-shots", NOW + later(5)));
        age(d.transcript(id), 5);
      },
    ],
    [
      "a waiting question names",
      (d) =>
        void d.session({
          idleFor: 90 * HOUR,
          live: false,
          outcome: "blocked",
          needs: "Is .menu-shots/deep/a.png right?",
        }),
    ],
    ["with a newer file deep in it", (d) => age(join(shots(d), "deep/a.png"), 5)],
    [
      "that git tracks",
      (d) => {
        git(d.dir("main"), "add", "-f", ".menu-shots");
      },
    ],
    ["a process is in", (d) => stub(d, "lsof.txt", `p7\nfcwd\nn${shots(d)}/deep\n`)],
  ];
  for (const [name, change] of spared)
    test(`O2 a screenshot folder ${name} stays`, async () => {
      const d = desk();
      write(join(shots(d), "deep/a.png"));
      change(d);
      await d.pass(later(14.5));
      expect(existsSync(shots(d))).toBe(true);
    });

  test("O2 a link of that name stays", async () => {
    const d = desk();
    write(join(d.root, "real/a.png"));
    symlinkSync(join(d.root, "real"), shots(d));
    await d.pass(later(14.5));
    expect(lstatSync(shots(d)).isSymbolicLink()).toBe(true);
    expect(existsSync(join(d.root, "real/a.png"))).toBe(true);
  });

  test("O3 a temporary entry goes after 7 days, and not at 6", async () => {
    const d = sweeping();
    write(join(d.shared, "old/deep/file"));
    write(join(d.shared, "old.log"));
    await d.pass(later(6), { MERGE_DESK_TMP: d.shared });
    expect(readdirSync(d.shared)).toHaveLength(2);
    await d.tick8();
    expect(readdirSync(d.shared)).toEqual([]);
    expect(readdirSync(join(d.app, "swept"))).toEqual([]);
  });

  test("O3 one that is in use, changed, or Claude Code's own stays", async () => {
    const d = sweeping();
    const cwd = d.dir("main");
    d.session({ idleFor: 0, cwd });
    const scratch = cwd.replaceAll(/[^A-Za-z0-9]/g, "-");
    const names = ["changed", "open", "inside", scratch, "plugin-tool-staging", "bash-edit-diff"];
    for (const name of [...names, "old"]) write(join(d.shared, name, "deep/file"));
    age(join(d.shared, "changed/deep/file"), 5);
    stub(
      d,
      "lsof.txt",
      `p7\nfcwd\nn${d.shared.replace(/^\/private\/tmp\//, "/tmp/")}/inside/deep\nf3\nn${d.shared}/open/deep/file\n`,
    );
    Bun.spawnSync(["mkfifo", join(d.shared, "pipe")]);
    await d.tick8();
    expect(readdirSync(d.shared).toSorted()).toEqual([...names, "pipe"].toSorted());
  });

  test("O3 one a waiting question names stays", async () => {
    const d = sweeping();
    write(join(d.shared, "deck/a.png"));
    d.session({ idleFor: 0, live: false, outcome: "blocked", needs: "Is deck/a.png right?" });
    await d.tick8();
    expect(readdirSync(d.shared)).toEqual(["deck"]);
  });

  test("O4 a link goes as a link, and what it points to stays", async () => {
    const d = sweeping();
    write(join(d.root, "outside/keep"));
    symlinkSync(join(d.root, "outside"), join(d.shared, "link"));
    mkdirSync(join(d.shared, "folder"));
    symlinkSync(join(d.root, "outside"), join(d.shared, "folder/link"));
    await d.tick8();
    expect(readdirSync(d.shared)).toEqual([]);
    expect(existsSync(join(d.root, "outside/keep"))).toBe(true);
  });

  test("O5 nothing is touched when the shared folder is a link", async () => {
    const d = sweeping();
    write(join(d.root, "outside/keep"));
    symlinkSync(join(d.root, "outside"), join(d.root, "linked"));
    await d.pass(later(8), { MERGE_DESK_TMP: join(d.root, "linked") });
    expect(existsSync(join(d.root, "outside/keep"))).toBe(true);
  });

  test("O6 an entry that changes as it is moved goes back where it was", async () => {
    const d = sweeping();
    write(join(d.shared, "old/file"), "before");
    const BUN_OPTIONS = onRename(d, 'if (from === "old") fs.writeFileSync("old/file", "meddled");');
    await d.pass(later(8), { MERGE_DESK_TMP: d.shared, BUN_OPTIONS });
    expect(readFileSync(join(d.shared, "old/file"), "utf8")).toBe("meddled");
    expect(readdirSync(join(d.app, "swept"))).toEqual([]);
  });

  test("O6 one that cannot be looked at after the move goes back too", async () => {
    const d = sweeping();
    write(join(d.shared, "old/deep/file"));
    const close = 'if (from === "old") fs.chmodSync(to + "/deep", 0);';
    await d.pass(later(8), { MERGE_DESK_TMP: d.shared, BUN_OPTIONS: onRename(d, "", close) });
    if (process.getuid?.() === 0) return;
    expect(readdirSync(join(d.app, "swept"))).toEqual([]);
    chmodSync(join(d.shared, "old/deep"), 0o755);
    expect(existsSync(join(d.shared, "old/deep/file"))).toBe(true);
  });

  test("O12 an entry with a read-only folder in it goes", async () => {
    const d = sweeping();
    write(join(d.shared, "old/deep/file"));
    chmodSync(join(d.shared, "old/deep"), 0o555);
    await d.tick8();
    expect(readdirSync(d.shared)).toEqual([]);
    expect(readdirSync(join(d.app, "swept"))).toEqual([]);
  });

  test("O12 one that cannot be deleted is listed, and does not stop the next sweep", async () => {
    const d = sweeping();
    write(join(d.app, "swept/a.checked/old/file"));
    write(join(d.shared, "old"));
    write(
      join(d.root, "stuck.ts"),
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.rmSync;
fs.rmSync = (path, options) => {
  if (String(path).includes("a.checked")) throw new Error("stuck");
  real(path, options);
};
syncBuiltinESMExports();
`,
    );
    const BUN_OPTIONS = `--preload ${join(d.root, "stuck.ts")}`;
    await d.pass(later(8), { MERGE_DESK_TMP: d.shared, BUN_OPTIONS });
    expect(readdirSync(d.shared)).toEqual([]);
    expect(d.list()).toContain("a.checked");
  });

  test("O13 a git worktree or a clone from GitHub in the shared folder stays, and is listed", async () => {
    const d = sweeping();
    git(d.bare, "worktree", "add", "-q", "--detach", join(d.shared, "tree"), "main");
    git(d.bare, "worktree", "add", "-q", "--detach", join(d.shared, "folder/tree"), "main");
    write(join(d.shared, "others/.git"), "gitdir: /elsewhere\n");
    for (const [name, url] of [
      ["clone", `https://github.com/${REPO}`],
      ["fixture", join(d.root, "origin.git")],
    ] as const) {
      git(d.root, "clone", "-q", join(d.root, "origin.git"), join(d.shared, name));
      git(join(d.shared, name), "remote", "set-url", "origin", url);
    }
    await d.tick8();
    expect(readdirSync(d.shared).toSorted()).toEqual(["clone", "folder", "others", "tree"]);
    expect(d.list()).toContain("clone, folder, others, tree");
  });

  test("O14 the scratch folder a session started in stays while it runs or waits", async () => {
    const d = sweeping();
    d.session({ idleFor: 0 });
    d.session({ idleFor: 0, live: false, outcome: "blocked", needs: "Blue?" });
    d.session({ idleFor: 0, live: false });
    for (const n of [1, 2, 3]) write(join(d.shared, `-start-${n}/job${n}-sid/scratchpad/file`));
    await d.tick8();
    expect(readdirSync(d.shared).toSorted()).toEqual(["-start-1", "-start-2"]);
  });

  test("O15 a blind pass in the middle of a sweep does not lose its place", async () => {
    const d = sweeping();
    d.session({ idleFor: 0 });
    for (const name of ["a", "b", "c"]) write(join(d.shared, name));
    const env = { MERGE_DESK_TMP: d.shared, MERGE_DESK_SLICE: "0.000001" };
    await d.pass(later(8), env);
    const { cursor } = d.sweep();
    stub(d, "lsof-blind");
    await d.pass(later(8) + 2 * MINUTE, env);
    expect(d.sweep().cursor).toBe(cursor);
    rmSync(join(d.stubs, "lsof-blind"));
    await d.pass(later(8) + 2 * HOUR, env);
    expect(readdirSync(d.shared)).toEqual(["c"]);
  });

  test("O7 an archive goes at 31 days, and nothing else of the desk's does", async () => {
    const d = desk();
    for (const name of [
      "worktree-archive-2026-11-22",
      "worktree-archive-2026-11-24",
      "worktree-archive-old",
      "evidence",
    ])
      write(join(d.app, name, "x/NEW-FEAT.md"));
    await d.pass();
    expect(readdirSync(d.app)).not.toContain("worktree-archive-2026-11-22");
    for (const name of ["worktree-archive-2026-11-24", "worktree-archive-old", "evidence"])
      expect(readdirSync(d.app)).toContain(name);
  });

  test("O8 what a crash left goes when it was checked, and is listed when it was not", async () => {
    const d = desk();
    write(join(d.app, "swept/a.checked/old/file"));
    write(join(d.app, "swept/b/work/file"));
    await d.pass();
    expect(readdirSync(join(d.app, "swept"))).toEqual(["b"]);
    expect(d.list()).toContain("swept/b");
  });

  test("O9 a sweep that runs out of time goes on where it stopped", async () => {
    const d = sweeping();
    for (const name of ["a", "b", "c", "d"]) write(join(d.shared, name));
    age(join(d.shared, "a"), 5);
    const env = { MERGE_DESK_TMP: d.shared, MERGE_DESK_SLICE: "0.000001" };
    for (const [n, left] of [["a", "b", "c", "d"], ["a", "c", "d"], ["a", "d"], ["a"]].entries()) {
      await d.pass(later(8) + n * 2 * MINUTE, env);
      expect(readdirSync(d.shared).toSorted()).toEqual(left);
    }
    write(join(d.shared, "e"));
    await d.pass(later(8) + HOUR, env);
    expect(readdirSync(d.shared).toSorted()).toEqual(["a", "e"]);
  });

  test("O10 nothing is swept when the session files cannot be read, or lsof is blind", async () => {
    for (const blind of [true, false]) {
      const d = sweeping();
      write(join(d.shared, "old"));
      const id = d.session({ idleFor: 0 });
      if (blind) stub(d, "lsof-blind");
      else writeFileSync(d.sessionFile(id), "{");
      await d.tick8();
      expect(readdirSync(d.shared)).toEqual(["old"]);
    }
  });

  test("O11 a rehearsal without a folder of its own sweeps none", async () => {
    const d = sweeping();
    write(join(d.shared, "old"));
    await d.pass(later(8));
    expect(readdirSync(d.shared)).toEqual(["old"]);
    expect(d.log("lsof")).not.toContain("claude-");
  });
});

describe.concurrent("the dry run", () => {
  test("D1 it says why for every worktree, and writes nothing", async () => {
    const d = agent();
    d.pull(1, "one", d.worktree("one"));
    d.pull(2, "used", d.worktree("used"));
    d.session({ idleFor: HOUR, toolCall: "cd osn.git/used" });
    d.pull(3, "dirty", d.worktree("dirty"));
    write(join(d.dir("dirty"), "new.txt"));
    d.worktree("open");
    d.worktree("locked");
    git(d.bare, "worktree", "lock", d.dir("locked"));
    d.worktree("loose");
    git(d.dir("loose"), "checkout", "-q", "--detach");
    const shared = join(d.root, "shared");
    write(join(shared, "old"));
    const out = await d.pass(0, { MERGE_DESK_TMP: shared }, "--dry-run");
    const line = (name: string) =>
      out.split("\n").find((text) => text.startsWith("would") && text.includes(`/${name}`)) ?? "";
    expect(line("one")).toStartWith("would remove");
    expect(line("agent-a0123456789abcdef")).toStartWith("would remove");
    for (const [name, why] of [
      ["used", "session job1"],
      ["dirty", "uncommitted"],
      ["open", "no merged pull request"],
      ["locked", "locked"],
      ["loose", "detached"],
      ["main", "main"],
    ] as const) {
      expect(line(name)).toStartWith("would keep");
      expect(line(name)).toContain(why);
    }
    expect(existsSync(d.app)).toBe(false);
    expect(stands(d)).toBe(true);
    expect(existsSync(d.tree)).toBe(true);
    expect(d.log("gh")).toContain(REPO);
  });
});
