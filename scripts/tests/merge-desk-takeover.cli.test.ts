import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  buildTemplate,
  contested,
  type Desk,
  desk,
  git,
  HOUR,
  lineOf,
  MINUTE,
  removeTemplate,
  standIns,
  turnOf,
} from "./merge-desk-world";

setDefaultTimeout(120_000);
beforeAll(buildTemplate);
afterAll(removeTemplate);

const LIMIT = "rate limited — wait and retry · You've hit your weekly limit";
const TWO = ".claude-two";

async function ticks(d: Desk, count: number, later = 2 * MINUTE): Promise<void> {
  for (let n = 0; n < count; n += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the passes follow one another
    await d.tick(later);
  }
}

async function orphan(
  session: Parameters<Desk["session"]>[1] = {},
  more: Record<string, unknown> = {},
) {
  const d = await desk();
  d.claude();
  d.pull(1, { "a.txt": "one\n" }, more);
  d.worktree(1);
  d.session(1, { live: false, outcome: "failed", ...session });
  await d.tick();
  d.fail(1);
  return d;
}

async function spent() {
  const d = await orphan();
  await d.tick();
  d.over("new1", "failed");
  return d;
}

describe.concurrent("starting", () => {
  test("T1 a failed session's pull request gets one new session, on its account, in its worktree", async () => {
    const d = await orphan({ account: TWO });
    await d.tick();
    await ticks(d, 3);
    expect(d.starts()).toHaveLength(1);
    const [start] = d.starts();
    expect(start?.account).toBe(join(d.home, TWO));
    expect(start?.cwd).toBe(join(d.bare, "p1"));
    expect(start?.text).toContain("#1");
    expect(start?.text).toContain("not the owner");
    expect(start?.text).not.toContain("SECRET-LOG-WORDS");
    const path = / are in (\/.+?\/evidence\/[\d-]+\.txt)/.exec(start?.text ?? "")?.[1] ?? "";
    expect(readFileSync(path, "utf8")).toContain("SECRET-LOG-WORDS");
    expect(start?.state.takeovers["1"].tries).toHaveLength(1);
    expect(d.state().takeovers["1"].tries[0].job).toBe("new1");
    expect(await d.status()).not.toContain("#1");
  });

  test("T1 a session whose job folder has gone is replaced on the account the desk remembers", async () => {
    const d = await orphan({ outcome: "done", account: TWO });
    d.gone("job1", TWO);
    await d.tick();
    expect(d.starts().map((one) => one.account)).toEqual([join(d.home, TWO)]);
  });

  test("T2 told, then failed", async () => {
    const d = await orphan({ outcome: "done" });
    await d.tick(12 * MINUTE);
    expect(d.wakes()).toHaveLength(1);
    await d.tick();
    expect(d.starts()).toEqual([]);
    d.over("job1", "failed");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("T2 told, then its job folder goes", async () => {
    const d = await orphan({ outcome: "done" });
    await d.tick(12 * MINUTE);
    d.gone("job1");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("T2 stopped by the desk, and its resume failed", async () => {
    const d = await orphan({ outcome: "done", live: true });
    d.claude({ fails: true });
    await d.tick(12 * MINUTE);
    await ticks(d, 2);
    expect(d.wakes()).toHaveLength(1);
    d.claude();
    await ticks(d, 2);
    expect(d.starts()).toHaveLength(1);
  });

  for (const [name, session] of [
    ["stopped", { outcome: "stopped" }],
    ["that will wake itself", { outcome: "done", selfWake: true }],
    ["that waits on the owner's answer", { outcome: "blocked", needs: "Shall I merge?" }],
  ] as const)
    test(`T3 a session ${name} is not replaced, and is listed`, async () => {
      const d = await orphan(session);
      await d.tick();
      await d.tick(25 * HOUR);
      expect(d.calls()).toEqual([]);
      expect(await d.status()).toContain("#1");
    });

  test("T3 one that was stopped and then removed stays the owner's", async () => {
    const d = await orphan({ outcome: "stopped" });
    d.gone("job1");
    await d.tick();
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain("#1");
  });

  test("T3 one the owner stopped long after the desk did is the owner's", async () => {
    const d = await orphan({ outcome: "done", live: true });
    d.claude({ fails: true });
    await d.tick(12 * MINUTE);
    await ticks(d, 2);
    d.over("job1", "stopped", { idleFor: -10 * MINUTE });
    d.claude();
    await d.tick(10 * MINUTE);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain("#1");
  });

  test("T3 the session that joined was stopped: the failed one that opened it changes nothing", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.session(9, { id: "late", live: false, outcome: "stopped" });
    d.setState((state) => (state.turns.entries[0].session = "late-sid"));
    d.over("job1", "failed");
    await ticks(d, 3);
    expect(d.starts()).toEqual([]);
  });

  test("T4 the same failure after it was told goes to a new session, the old one stopped first", async () => {
    const d = await orphan({ outcome: "done", live: true });
    await d.tick(12 * MINUTE);
    const [mail] = d.mail();
    d.hear("job1", mail?.text ?? "");
    d.session(1, { live: true, transcript: true });
    await ticks(d, 2);
    expect(d.calls()).toEqual([]);
    d.fail(1);
    await d.tick(12 * MINUTE);
    expect(d.calls().map((line) => JSON.parse(line)[0])).toEqual(["stop", "--bg"]);
    expect(d.starts()).toHaveLength(1);
  });

  for (const [name, session] of [
    ["busy", { status: "busy" }],
    ["watched", { unwatched: false }],
  ] as const)
    test(`T4 a session that is ${name} is not stopped for it`, async () => {
      const d = await orphan({ outcome: "done" });
      await d.tick(12 * MINUTE);
      d.session(1, { live: true, ...session });
      d.fail(1);
      await d.tick(12 * MINUTE);
      await ticks(d, 3);
      expect(d.calls().filter((line) => !line.includes("--resume"))).toEqual([]);
    });

  test("T5 a start that fails after the old session was stopped is tried again", async () => {
    const d = await orphan({ outcome: "done", live: false });
    await d.tick(12 * MINUTE);
    d.session(1, { live: true });
    d.fail(1);
    d.claude({ fails: true });
    await d.tick(12 * MINUTE);
    expect(d.starts()).toEqual([]);
    d.claude();
    await d.tick(30 * MINUTE);
    expect(d.starts()).toEqual([]);
    await d.tick(35 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("T6 no worktree, or one in the middle of a rebase: listed with the reason", async () => {
    const none = await orphan();
    git(none.bare, "worktree", "remove", join(none.bare, "p1"));
    await none.tick();
    expect(none.starts()).toEqual([]);
    expect(await none.status()).toMatch(/#1 .*no worktree/);
    const detached = await orphan();
    git(join(detached.bare, "p1"), "checkout", "-q", "--detach");
    await detached.tick();
    expect(detached.starts()).toEqual([]);
    expect(await detached.status()).toMatch(/#1 .*rebase/);
  });

  test("T6 a pull request no session on this Mac was seen to open is listed", async () => {
    const d = await desk();
    d.claude();
    d.pull(1, { "a.txt": "one\n" });
    d.worktree(1);
    d.fail(1);
    await d.tick();
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain("#1");
  });

  for (const [name, more] of [
    ["a draft", { isDraft: true }],
    ["held by its body", { body: "**Do not merge until** x" }],
    ["one a review asked to change", { reviewDecision: "CHANGES_REQUESTED" }],
  ] as const)
    test(`T7 ${name} gets no session`, async () => {
      const d = await orphan({}, more);
      await ticks(d, 2);
      expect(d.starts()).toEqual([]);
      expect(await d.status()).toContain("#1");
    });

  test("T8 a changed file that a session loads stops it, and the list names the file", async () => {
    const d = await orphan();
    writeFileSync(join(d.bare, "p1", ".mcp.json"), "{}");
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain(".mcp.json");
    rmSync(join(d.bare, "p1", ".mcp.json"));
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("T9 a live session in the worktree, however long idle, is left alone, and listed after six hours", async () => {
    const d = await orphan();
    d.session(9, { id: "other", idleFor: 5 * HOUR, cwd: join(d.bare, "p1") });
    await ticks(d, 3);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).not.toContain("#1");
    await d.tick(6 * HOUR);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toMatch(/#1 .*session other/);
    d.end("other");
    d.gone("other");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("T9 so is one that sits in main/ and works in the worktree", async () => {
    const d = await orphan();
    d.session(9, { id: "other", idleFor: 5 * HOUR, transcript: true });
    const input = { command: `cd ${join(d.bare, "p1")} && git status` };
    d.write("other", { message: { content: [{ type: "tool_use", input }] } });
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    d.end("other");
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("T9 a session in a terminal that joined it is left alone", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.session(9, { id: "term", idleFor: 3 * HOUR });
    rmSync(join(d.home, ".claude/jobs/term"), { recursive: true });
    d.setState((state) => (state.turns.entries[0].session = "term-sid"));
    d.over("job1", "failed");
    await ticks(d, 3);
    expect(d.starts()).toEqual([]);
  });

  test("T10 one that died at work is replaced after an hour", async () => {
    const d = await orphan({ outcome: "working", idleFor: 10 * MINUTE });
    await d.tick();
    expect(d.starts()).toEqual([]);
    await d.tick(HOUR);
    expect(d.starts()).toHaveLength(1);
  });

  test("T11 nothing starts while the session files cannot be read", async () => {
    const d = await orphan({ account: TWO });
    renameSync(join(d.home, TWO), join(d.home, "away"));
    await ticks(d, 2, HOUR);
    expect(d.starts()).toEqual([]);
    renameSync(join(d.home, "away"), join(d.home, TWO));
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });
});

describe.concurrent("usage limits", () => {
  test("T12 at its limit, whatever tasks it left: a session on another account", async () => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: true, tasks: 5 });
    d.session(8, { id: "eight", live: false, account: TWO });
    await d.tick();
    expect(d.starts().map((one) => one.account)).toEqual([join(d.home, TWO)]);
    expect(JSON.parse(d.calls()[0] ?? "[]")).toEqual(["stop", "job1"]);
  });

  test("T12 one at its limit in a terminal somebody reads is not stopped", async () => {
    const d = await orphan({
      outcome: "blocked",
      needs: LIMIT,
      live: true,
      idleFor: 20 * MINUTE,
      unwatched: false,
    });
    d.session(8, { id: "eight", live: false, account: TWO });
    await ticks(d, 4);
    expect(d.calls()).toEqual([]);
    expect(d.mail()).toEqual([]);
  });

  test("T12 every account at its limit waits, and the old session is told once three hours have passed", async () => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: false, idleFor: 20 * MINUTE });
    await ticks(d, 3, 30 * MINUTE);
    expect(d.calls()).toEqual([]);
    await d.tick(2 * HOUR);
    expect(d.starts()).toEqual([]);
    expect(d.wakes().map((args) => args[2])).toEqual(["job1-sid"]);
  });

  test("T13 one that dies at its limit costs no try, and the next account is asked", async () => {
    const d = await orphan();
    d.session(8, { id: "eight", live: false, account: TWO });
    await d.tick();
    d.over("new1", "blocked", { needs: LIMIT });
    await d.tick(12 * MINUTE);
    expect(d.starts().map((one) => one.account)).toEqual([
      join(d.home, ".claude"),
      join(d.home, TWO),
    ]);
    d.over("new2", "failed", { account: TWO });
    await d.tick(61 * MINUTE);
    expect(d.starts()).toHaveLength(3);
    d.over("new3", "failed", { account: TWO });
    await ticks(d, 3, 61 * MINUTE);
    expect(d.starts()).toHaveLength(3);
    expect(await d.status()).toContain("#1");
  });
});

describe.concurrent("limits", () => {
  const second = (d: Desk) => {
    d.pull(2, { "b.txt": "two\n" });
    d.worktree(2);
    d.session(2, { live: false, outcome: "failed" });
  };

  test("T14 one session at a time", async () => {
    const d = await orphan();
    second(d);
    await d.tick();
    d.fail(2);
    await ticks(d, 4);
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p1")]);
    d.push(1, { "a.txt": "fixed\n" });
    d.over("new1", "done");
    await d.tick();
    expect(d.starts()).toHaveLength(2);
  });

  test("T14 one that only waits in the line holds nobody up", async () => {
    const d = await orphan();
    second(d);
    await d.tick();
    d.push(1, { "a.txt": "one\n" });
    d.session(1, { id: "new1", tasks: 1, idleFor: 0 });
    await d.join(1);
    await d.tick();
    d.fail(2);
    await d.tick();
    expect(d.starts()).toHaveLength(2);
  });

  test("T15 two tries, an hour apart, then the owner", async () => {
    const d = await spent();
    await d.tick(30 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    await d.tick(35 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "done");
    await d.tick(30 * MINUTE);
    expect(await d.status()).not.toContain("#1");
    await ticks(d, 3, 35 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    expect(await d.status()).toMatch(/#1 .*new1.*new2/);
  });

  test("T15 the same for a failure in the queue, though the head passed its own CI", async () => {
    const d = await desk();
    d.claude();
    d.pull(1, { "a.txt": "one\n" });
    d.worktree(1);
    d.session(1, { live: false, outcome: "failed" });
    await d.tick();
    d.fail(1, "merge_group");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.over("new1", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
  });

  for (const [name, progress] of [
    ["a new head", (d: Desk) => d.push(1, { "a.txt": "fixed\n" }, "PENDING")],
    ["green checks and no new run", (d: Desk) => d.set(1, { checks: "SUCCESS" })],
    ["a merge", (d: Desk) => d.set(1, { state: "MERGED" })],
  ] as const)
    test(`T16 ${name} is progress: no second session`, async () => {
      const d = await spent();
      progress(d);
      await ticks(d, 3, 65 * MINUTE);
      expect(d.starts()).toHaveLength(1);
      expect(await d.status()).not.toContain("#1");
    });

  test("T17 a start whose answer was lost is found by its name", async () => {
    const d = await orphan();
    d.claude({ silent: true });
    await d.tick();
    d.claude();
    await ticks(d, 3, HOUR);
    expect(d.starts()).toHaveLength(1);
  });

  test("T18 nothing starts while a test run waits; after six hours it is listed", async () => {
    const d = await orphan();
    d.ticket(-2 * MINUTE);
    await d.tick();
    expect(d.starts()).toEqual([]);
    expect(await d.status()).not.toContain("#1");
    d.ticket(-7 * HOUR);
    await d.tick(7 * HOUR);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toMatch(/#1 .*test/);
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("T18 a wait counts from its own start, not from one days ago", async () => {
    const d = await orphan();
    d.ticket(-2 * MINUTE);
    await d.tick();
    d.push(1, { "a.txt": "fixed\n" });
    await d.tick();
    await d.tick(50 * HOUR);
    d.fail(1);
    d.ticket(-2 * MINUTE);
    await d.tick();
    expect(d.starts()).toEqual([]);
    expect(await d.status()).not.toContain("#1");
  });

  test("T18 a stale ticket, another file or a folder of that name holds nothing up", async () => {
    const d = await orphan();
    d.ticket(0);
    d.ticket(-2 * MINUTE, "turn");
    mkdirSync(join(d.bare, "heavy-tests/000000000000002-78.ticket"));
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });
});

describe.concurrent("the line", () => {
  const lost = async (number: number) => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.worktree(2);
    d.over(`job${number}`, "failed");
    return d;
  };

  test("T19 one that needs a restack gets a session, which joins and is given the turn", async () => {
    const d = await lost(2);
    await d.tick();
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p2")]);
    expect(d.starts()[0]?.text).toContain("join 2");
    d.push(1, { "a.txt": "main\n" });
    d.merge(1, { "a.txt": "one more\n" });
    await d.join(2);
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
    expect(d.wakes().filter((args) => args[2] === "job2-sid")).toEqual([]);
  });

  test("T20 a holder that fails passes the turn on, uncounted, and is taken over", async () => {
    const d = await lost(1);
    await ticks(d, 2);
    expect(await turnOf(d)).toBe("#2");
    expect(d.state().turns.entries.find((one: any) => one.id === 1)).toMatchObject({
      unused: 0,
      bumps: 0,
    });
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p1")]);
  });

  test("T20 one that was bumped already is taken over", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    await d.tick(46 * MINUTE);
    expect(await lineOf(d, 1)).toContain("passed");
    d.over("job1", "failed");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    expect(await lineOf(d, 1)).not.toContain("passed");
  });

  test("T21 one that may merge with nobody to queue it is listed, and one on its way is not", async () => {
    const d = await desk();
    d.claude();
    for (const n of [1, 2]) {
      d.pull(n, { [n === 1 ? "a.txt" : "b.txt"]: "x\n" });
      d.worktree(n);
      d.session(n);
    }
    await d.join(1);
    await d.join(2);
    for (const n of [1, 2]) d.over(`job${n}`, "failed");
    d.set(2, { autoMergeRequest: { enabledAt: "x" } });
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toMatch(/- .*#1/);
    expect(await d.status()).not.toMatch(/- .*#2/);
  });

  const breakMain = (d: Desk, job: string | null = null, pulls: number[] = []) =>
    d.setState((state) => {
      const cause = { kind: "test", key: "K9", job: "Build & Test", folders: [], repeated: false };
      state.red.main = {
        run: 5,
        since: state.lastOk,
        causes: [{ cause, at: state.lastOk }],
        checked: [],
        fix: { at: state.lastOk, job, name: "fix-ci-5-1" },
        tried: [],
        pulls,
      };
    });

  test("T22 while main is red nothing starts for the line but main's own fix, at once", async () => {
    const other = await lost(2);
    breakMain(other);
    await ticks(other, 2);
    expect(other.starts()).toEqual([]);
    const fix = await lost(1);
    breakMain(fix, "job1", [1]);
    fix.ticket(-2 * MINUTE);
    await fix.tick();
    expect(fix.starts().map((one) => one.cwd)).toEqual([join(fix.bare, "p1")]);
  });

  test("T22 main's fix that died before it joined the line is taken over at once", async () => {
    const d = await desk();
    d.claude();
    d.pull(1, { "a.txt": "one\n" });
    d.worktree(1);
    d.session(1, { live: false, outcome: "failed" });
    await d.tick();
    breakMain(d, "job1", [1]);
    d.ticket(-2 * MINUTE);
    await d.tick();
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p1")]);
  });

  test("T23 red CI in the line: replaced, asked nothing, and passed over", async () => {
    const d = await lost(1);
    d.push(1, { "a.txt": "one again\n" }, "PENDING");
    d.setState((state) => {
      state.turns.turn = { ...state.turns.turn, id: 1, pushedAt: state.lastOk };
    });
    d.fail(1);
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    expect(d.starts()[0]?.text).not.toContain("hold 1");
    expect(d.state().turns.turn?.question ?? null).toBeNull();
    await ticks(d, 3);
    expect(d.starts()).toHaveLength(1);
    expect(d.wakes()).toEqual([]);
  });

  test("T24 a stack shares one session and two tries", async () => {
    const d = await desk();
    d.claude();
    d.pull(1, { "a.txt": "one\n" });
    d.pull(2, { "b.txt": "two\n" }, { baseRefName: "feat/p1" }, "refs/hub/pull/1/head");
    d.main({ "a.txt": "main\n" });
    for (const n of [1, 2]) d.worktree(n);
    d.session(1);
    d.open("job1", 2);
    await d.join(1, 2);
    d.over("job1", "failed");
    d.fail(2);
    await ticks(d, 3);
    expect(d.starts()).toHaveLength(1);
    d.over("new1", "failed");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "failed");
    await ticks(d, 3, 65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
  });

  test("T25 the new session may bump, and one that joins later speaks before it", async () => {
    const d = await lost(1);
    await d.tick();
    d.session(9, { id: "late", idleFor: 0 });
    const r = await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "late-sid" });
    expect(r.code).toBe(0);
    await d.tick();
    const entry = d.state().turns.entries.find((one: any) => one.id === 1);
    expect(entry.session).toBe("late-sid");
  });
});

describe.concurrent("everywhere", () => {
  test("T31 --dry-run says what it would start and changes nothing", async () => {
    const d = await orphan();
    const before = JSON.stringify(d.state());
    expect(await d.rehearse()).toMatch(/would start a session .*#1/);
    expect(d.calls()).toEqual([]);
    expect(JSON.stringify(d.state())).toBe(before);
  });

  test("T32 a claude outside the temporary folder is never run", async () => {
    const d = await orphan();
    const root = join(d.home, "..");
    const outside = realpathSync(mkdtempSync(join(standIns(), "../outside-")));
    const ran = join(outside, "ran");
    writeFileSync(join(outside, "claude"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    await d.tick(2 * MINUTE, {
      TMPDIR: root,
      PATH: `${outside}:${standIns()}:/usr/bin:/bin`,
    });
    expect(existsSync(ran)).toBe(false);
    expect(d.log()).toContain("stand-in");
  });
});
