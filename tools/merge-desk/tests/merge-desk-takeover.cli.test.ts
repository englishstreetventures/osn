import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  utimesSync,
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
    await d.tick(12 * MINUTE);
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
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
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
    const folder = join(d.bare, "heavy-tests/000000000000002-78.ticket");
    mkdirSync(folder);
    const at = (d.now() + 2 * MINUTE) / 1000;
    utimesSync(folder, at, at);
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

describe.concurrent("what the reviews found", () => {
  const lostLine = async (count: number) => {
    const d = await desk();
    d.claude();
    for (let n = 1; n <= count; n += 1) {
      d.pull(n, { "a.txt": `${n}\n` });
      d.worktree(n);
      d.session(n);
    }
    d.main({ "a.txt": "main\n" });
    // oxlint-disable-next-line no-await-in-loop -- the line keeps the order they join in
    for (let n = 1; n <= count; n += 1) await d.join(n);
    await d.tick();
    return d;
  };
  const taken = async () => {
    const d = await orphan();
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    return d;
  };

  test("R1 two lost ones in the line get one session, until it has joined and waits", async () => {
    const d = await lostLine(2);
    for (const n of [1, 2]) d.over(`job${n}`, "failed");
    await ticks(d, 3);
    expect(d.starts()).toHaveLength(1);
    d.record("new1", { status: "idle" });
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    d.setState((state) => (state.turns.turn = null));
    await ticks(d, 2);
    const joined = d.state().turns.entries.find((one: any) => one.id === 1);
    expect(joined.session).toBe("new1-sid");
  });

  test("R2 a pass killed just after the start leaves the line to the new session", async () => {
    const d = await lostLine(2);
    d.over("job1", "blocked", { needs: `${LIMIT} x`, idleFor: 20 * MINUTE });
    d.session(8, { id: "eight", live: false, account: TWO });
    await d.tick();
    const [start] = d.starts();
    expect(start?.state.turns.entries.find((one: any) => one.id === 1).session).toBe("");
    d.setState((state) => Object.assign(state, start?.state));
    const r = await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await d.tick();
    expect(r.code).toBe(0);
    const entry = d.state().turns.entries.find((one: any) => one.id === 1);
    expect(entry.session).toBe("new1-sid");
    d.setState((state) => (state.turns.turn = null));
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    await d.run(["bump", 1, "--why", "x"], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await d.tick();
    expect(await turnOf(d)).toBe("#2");
  });

  test("R3 work that moved gives a later failure two tries of its own", async () => {
    const d = await taken();
    d.push(1, { "a.txt": "fixed\n" });
    d.over("new1", "failed");
    await d.tick(HOUR);
    d.fail(1);
    await d.tick();
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
    d.over("new3", "failed");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
    expect(await d.status()).toContain("#1");
  });

  test("R4 a try that ended at a limit costs nothing after the desk has stopped it", async () => {
    const d = await orphan();
    for (const [id, account] of [
      ["eight", TWO],
      ["nine", ".claude-three"],
    ] as const)
      d.session(8, { id, live: false, account });
    await d.tick();
    const limited = { id: "new1", outcome: "blocked", needs: LIMIT, name: "take-over-1-1" };
    d.session(0, { ...limited, idleFor: 0, cwd: join(d.bare, "p1") });
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "failed", { account: ".claude-three" });
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
  });

  test("R5 an idle new session in the line is given an hour to answer a later failure", async () => {
    const d = await taken();
    d.push(1, { "a.txt": "one more\n" });
    d.session(1, { id: "new1", name: "take-over-1-1", idleFor: 3 * HOUR, cwd: join(d.bare, "p1") });
    await d.join(1);
    await d.tick();
    d.fail(1);
    await ticks(d, 4);
    expect(d.starts()).toHaveLength(1);
    expect(d.calls().filter((line) => line.includes('"stop"')).length).toBeLessThan(2);
  });

  test("R6 a new session's folder gone: the turn is not given and taken back every pass", async () => {
    const d = await lostLine(2);
    d.setState((state) => {
      state.turns.entries[0].session = "";
      state.takeovers["1"] = {
        tries: [{ at: state.lastOk - 7_200_000, name: "take-over-1-1", job: "away" }],
        waiting: null,
        at: state.lastOk,
      };
    });
    await d.tick();
    const { at } = d.state().turns.turn;
    await ticks(d, 3);
    expect(d.state().turns.turn.at).toBe(at);
  });

  test("R7 a holder lost with nobody waiting: the new session gets a turn of its own", async () => {
    const d = await lostLine(1);
    expect(await turnOf(d)).toBe("#1");
    d.over("job1", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    expect(d.state().turns.turn).toBeNull();
    expect(d.state().turns.entries[0]).toMatchObject({ unused: 0, session: "" });
  });

  test("R8 news the lost session never read does not wake it later", async () => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: false, idleFor: 20 * MINUTE });
    d.session(8, { id: "eight", live: false, account: TWO });
    await d.join(1);
    d.setState((state) => {
      const red = { id: 1, kind: "red", text: "x", at: state.lastOk, wokenAt: null };
      state.turns.news["1"] = [{ ...red, session: "job1-sid", head: "" }];
    });
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.push(1, { "a.txt": "fixed\n" }, "PENDING");
    await ticks(d, 4, HOUR);
    expect(d.wakes().filter((args) => args[2] === "job1-sid")).toEqual([]);
  });

  test("R9 an old session that cannot be stopped is no try, and is stopped later", async () => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: true });
    d.session(8, { id: "eight", live: false, account: TWO });
    d.claude({ stopFails: true });
    await d.tick();
    expect(d.starts()).toEqual([]);
    expect(d.state().takeovers["1"].tries).toEqual([]);
    d.claude();
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("R10 a file changed while the old session was stopped stops the start", async () => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: true });
    d.session(8, { id: "eight", live: false, account: TWO });
    d.claude({ onStop: join(d.bare, "p1", ".mcp.json") });
    await d.tick();
    expect(d.calls().filter((line) => line.includes('"stop"'))).toHaveLength(1);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain(".mcp.json");
  });

  test("R11 the same failure on a pass that cannot read the sessions is not dropped", async () => {
    const d = await orphan({ outcome: "done", account: TWO });
    await d.tick(12 * MINUTE);
    expect(d.wakes()).toHaveLength(1);
    d.fail(1);
    renameSync(join(d.home, TWO), join(d.home, "away"));
    await d.tick(12 * MINUTE);
    renameSync(join(d.home, "away"), join(d.home, TWO));
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  for (const outcome of ["failed", "stopped"])
    test(`R12 a ${outcome} session open in a terminal is not stopped`, async () => {
      const d = await orphan({ outcome, live: true, unwatched: false });
      await ticks(d, 3);
      expect(d.calls()).toEqual([]);
      expect(await d.status()).not.toContain("#1");
    });

  test("R13 a live session that only a request names is not stopped", async () => {
    const d = await lostLine(1);
    d.over("job1", "failed", { idleFor: 2 * HOUR });
    d.session(9, { id: "limited", outcome: "blocked", needs: LIMIT, live: true });
    d.session(8, { id: "eight", live: false, account: TWO });
    d.setState((state) => (state.turns.entries[0].session = "limited-sid"));
    await ticks(d, 2);
    expect(d.calls()).toEqual([]);
  });

  test("R14 a stack with an outsider's closed pull request gets no session", async () => {
    const d = await lostLine(2);
    d.set(2, { state: "CLOSED", authorAssociation: "NONE", isCrossRepository: true });
    d.setState((state) => {
      state.turns.entries = [{ ...state.turns.entries[0], pulls: [1, 2] }];
    });
    d.over("job1", "failed");
    d.fail(1);
    await d.tick();
    expect(d.starts()).toEqual([]);
  });

  test("R15 a question that begins like a limit is still the owner's", async () => {
    const d = await orphan({ outcome: "blocked", needs: "rate limited routes: raise the cap?" });
    d.session(8, { id: "eight", live: false, account: TWO });
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
  });

  test("R16 a new session the owner stopped and removed is not followed", async () => {
    const d = await taken();
    d.over("new1", "stopped", { idleFor: -10 * MINUTE });
    d.setState((state) => (state.deskStops = {}));
    await d.tick();
    d.gone("new1");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    expect(await d.status()).toContain("#1");
  });

  test("R17 the message says that notes approve nothing", async () => {
    const d = await taken();
    expect(d.starts()[0]?.text).toContain("approve nothing");
  });

  test("R18 a refused worktree is not checked again for ten minutes", async () => {
    const d = await orphan();
    writeFileSync(join(d.bare, "p1", ".mcp.json"), "{}");
    await d.tick();
    rmSync(join(d.bare, "p1", ".mcp.json"));
    await d.tick();
    expect(d.starts()).toEqual([]);
    await d.tick(9 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("R19 a session told and then left with a question is listed after a day", async () => {
    const d = await orphan({ outcome: "done" });
    await d.tick(12 * MINUTE);
    d.over("job1", "blocked", { needs: "Shall I merge?" });
    await d.tick();
    expect(await d.status()).not.toContain("#1");
    await d.tick(25 * HOUR);
    expect(await d.status()).toContain("#1");
  });

  test("R20 tries made apart count together, and one at work is seen, once they are a stack", async () => {
    const d = await lostLine(2);
    d.setState((state) => {
      const hours = (n: number) => state.lastOk - n * 3_600_000;
      const start = (n: number, job: string, at: number) => ({
        tries: [{ at, name: `take-over-${n}-1`, job }],
        waiting: null,
        at: state.lastOk,
      });
      state.takeovers = { 1: start(1, "a", hours(2)), 2: start(2, "b", hours(3)) };
      state.turns.entries = [{ ...state.turns.entries[0], pulls: [1, 2], session: "" }];
      state.turns.turn = null;
    });
    d.set(2, { baseRefName: "feat/p1" });
    d.session(9, { id: "b", name: "take-over-2-1", status: "busy", idleFor: 0 });
    d.over("job1", "failed");
    d.over("job2", "failed");
    d.fail(2);
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    d.over("b", "failed");
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toMatch(/a and b|b and a/);
  });
});

describe.concurrent("what the test review found", () => {
  const entryFor = (d: Desk, number: number) =>
    d.state().turns.entries.find((one: any) => one.pulls.includes(number));

  test("E1 red CI in the line: the new session may join though the old one is at its limit", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.setState((state) => (state.turns.entries[0].session = "job1-sid"));
    d.over("job1", "blocked", { needs: LIMIT });
    d.session(8, { id: "eight", live: false, account: TWO });
    d.fail(1);
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await d.tick();
    expect(entryFor(d, 1).session).toBe("new1-sid");
  });

  test("E3 a session that ended in the worktree within the hour is waited for", async () => {
    const d = await orphan();
    const cwd = join(d.bare, "p1");
    d.session(9, { id: "other", live: false, idleFor: 20 * MINUTE, cwd });
    await d.tick();
    expect(d.starts()).toEqual([]);
    await d.tick(HOUR);
    expect(d.starts()).toHaveLength(1);
  });

  test("E3 an older live session that opened the pull request is waited for", async () => {
    const d = await orphan({ idleFor: 0 });
    d.session(7, { id: "seven", idleFor: 3 * HOUR });
    d.open("seven", 1);
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
  });

  for (const [name, progress] of [
    ["auto-merge back on", { autoMergeRequest: { enabledAt: "x" } }],
    [
      "a later queue event",
      { last: { __typename: "RemovedFromMergeQueueEvent", createdAt: "2026-12-23T13:00:00Z" } },
    ],
  ] as const)
    test(`E4 after a queue failure, ${name} is progress`, async () => {
      const d = await desk();
      d.claude();
      d.pull(1, { "a.txt": "one\n" });
      d.worktree(1);
      d.session(1, { live: false, outcome: "failed" });
      await d.tick();
      d.fail(1, "merge_group");
      await d.tick();
      expect(d.starts()).toHaveLength(1);
      d.set(1, progress);
      d.over("new1", "done");
      await ticks(d, 2, 65 * MINUTE);
      expect(d.starts()).toHaveLength(1);
    });

  test("E5 a holder that has pushed keeps its turn though its session ends", async () => {
    const d = await contested(0);
    d.push(1, { "a.txt": "main\nand one\n" }, "PENDING");
    await d.tick();
    d.over("job1", "failed");
    await ticks(d, 2);
    expect(await turnOf(d)).toBe("#1");
  });

  test("E6 a new session that holds the turn is at work", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.over("job1", "failed");
    d.setState((state) => (state.turns.entries = [state.turns.entries[0]]));
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.session(1, { id: "new1", tasks: 1, idleFor: 0, cwd: join(d.bare, "p1") });
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await d.tick();
    expect(await turnOf(d)).toBe("#1");
    d.pull(3, { "b.txt": "three\n" });
    d.worktree(3);
    d.session(3, { live: false, outcome: "failed" });
    await d.tick();
    d.fail(3);
    await ticks(d, 2);
    expect(d.starts()).toHaveLength(1);
  });

  test("E7 main's own fix waits for no other session, and goes first at the test queue", async () => {
    const d = await orphan();
    await d.tick();
    d.pull(2, { "b.txt": "two\n" });
    d.worktree(2);
    d.session(2, { live: false, outcome: "failed" });
    await d.tick();
    d.setState((state) => {
      const cause = { kind: "test", key: "K9", job: "Build & Test", folders: [], repeated: false };
      state.red.main = {
        run: 5,
        since: state.lastOk,
        causes: [{ cause, at: state.lastOk }],
        checked: [],
        fix: { at: state.lastOk, job: "job2", name: "fix-ci-5-1" },
        pulls: [2],
      };
    });
    await d.tick();
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p1"), join(d.bare, "p2")]);
    await d.tick();
    expect(d.board().first.sessions).toContain("new2-sid");
  });

  test("E8 eight sessions that died at a limit are enough", async () => {
    const d = await orphan({ idleFor: 2 * HOUR });
    d.session(8, { id: "eight", live: false, account: TWO, idleFor: 2 * HOUR });
    d.setState((state) => {
      const at = state.lastOk - 3 * HOUR;
      const names = Array.from({ length: 8 }, (_, n) => `take-over-1-${n + 1}`);
      const tries = names.map((name) => ({ at, name, job: `gone-${name}` }));
      state.takeovers["1"] = { tries, waiting: null, at: state.lastOk };
      for (const name of names)
        state.starts[name] = { at, isLimited: true, isStopped: false, isDone: false };
    });
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
    expect(await d.status()).toContain("#1");
  });

  test("E10 one the desk stopped, whose folder then goes, is not the owner's", async () => {
    const d = await orphan({ outcome: "done", live: true });
    d.claude({ fails: true });
    await d.tick(12 * MINUTE);
    await ticks(d, 2);
    expect(d.wakes()).toHaveLength(1);
    d.claude();
    d.ticket(-2 * MINUTE);
    await d.tick();
    expect(d.starts()).toEqual([]);
    d.gone("job1");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });

  test("E11 a pass killed after it stopped a session about the line: it is replaced", async () => {
    const d = await contested(0);
    d.claude({ dies: true });
    d.worktree(1);
    for (let n = 0; n < 6 && d.calls().length === 0; n += 1)
      // oxlint-disable-next-line no-await-in-loop -- the passes follow one another
      await d.tick().catch(() => "");
    expect(JSON.parse(d.calls()[0] ?? "[]")).toEqual(["stop", "job1"]);
    d.claude();
    await ticks(d, 2);
    expect(d.starts().map((one) => one.cwd)).toEqual([join(d.bare, "p1")]);
  });

  test("E12 the desk knows a ticket the test queue itself wrote", async () => {
    const d = await orphan();
    const folder = join(d.bare, "heavy-tests");
    const env = { ...process.env, OSN_HEAVY_DIR: folder, OSN_HEAVY_POLL_MS: "60000" };
    const heavy = new URL("../../../scripts/heavy.ts", import.meta.url).pathname;
    const start = () =>
      Bun.spawn([process.execPath, heavy, "run", "sleep", "60"], {
        env,
        stdout: "ignore",
        stderr: "ignore",
      });
    const until = async (isThere: () => boolean) => {
      for (let n = 0; n < 200 && !isThere(); n += 1)
        // oxlint-disable-next-line no-await-in-loop -- it looks again until the file is there
        await Bun.sleep(50);
    };
    const tickets = () =>
      existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".ticket")) : [];
    const holder = start();
    await until(() => existsSync(join(folder, "turn")) && tickets().length === 0);
    const waiter = start();
    try {
      await until(() => tickets().length > 0);
      const at = (d.now() + 2 * MINUTE) / 1000;
      for (const name of tickets()) utimesSync(join(folder, name), at, at);
      await d.tick();
      expect(d.starts()).toEqual([]);
    } finally {
      waiter.kill();
      holder.kill();
      await Promise.all([waiter.exited, holder.exited]);
    }
    await d.tick();
    expect(d.starts()).toHaveLength(1);
  });
});

describe.concurrent("what the last review found", () => {
  const limited = async (how: Parameters<Desk["claude"]>[0]) => {
    const d = await orphan({ outcome: "blocked", needs: LIMIT, live: true });
    d.session(8, { id: "eight", live: false, account: TWO });
    d.claude(how);
    await d.tick();
    return d;
  };

  test("D1 a session that started in a changed worktree and cannot be stopped is listed", async () => {
    const d = await orphan();
    d.claude({ onStart: join(d.bare, "p1", ".mcp.json"), stopFails: true });
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    expect(await d.status()).toMatch(/new1 .*could not stop it/);
  });

  test("D2 one the desk stopped for that names the file, and is followed once it has gone", async () => {
    const d = await orphan();
    d.claude({ onStart: join(d.bare, "p1", ".mcp.json") });
    await d.tick();
    expect(d.calls().at(-1)).toContain('"stop","new1"');
    d.claude();
    await ticks(d, 2);
    expect(await d.status()).toContain(".mcp.json");
    expect(d.starts()).toHaveLength(1);
    rmSync(join(d.bare, "p1", ".mcp.json"));
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(2);
  });

  test("D3 a new session stopped by the owner and removed: listed, though a failed opener is left", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.over("job1", "failed");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.over("new1", "stopped", { idleFor: -10 * MINUTE });
    await d.tick();
    d.gone("new1");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    expect(await d.status()).toMatch(/- .*#1/);
  });

  test("D4 a GitHub error after the old session was stopped costs no try", async () => {
    const d = await limited({ hubFails: true });
    expect(d.starts()).toEqual([]);
    expect(d.state().takeovers["1"].tries).toEqual([]);
    d.change((fix) => (fix.contentsDown = false));
    d.claude();
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("D5 a try saved by a pass that was killed as it started is settled like any other", async () => {
    const d = await orphan();
    await d.tick();
    d.setState((state) => Object.assign(state, d.starts()[0]?.state));
    d.push(1, { "a.txt": "fixed\n" });
    d.over("new1", "failed");
    await d.tick(HOUR);
    d.fail(1);
    await d.tick();
    d.over("new2", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
  });

  test("D6 an earlier session still at work after a day holds a new one back", async () => {
    const d = await orphan();
    d.setState((state) => {
      const old = state.lastOk - 25 * HOUR;
      const tries = [
        { at: old, name: "take-over-1-1", job: "a" },
        { at: state.lastOk - 2 * HOUR, name: "take-over-1-2", job: "b" },
      ];
      state.takeovers["1"] = { tries, waiting: null, at: state.lastOk };
      const start = { at: old, isLimited: false, isStopped: false, stoppedAt: null };
      state.starts["take-over-1-1"] = { ...start, job: "a", isDone: true };
      state.starts["take-over-1-2"] = { ...start, job: "b", isDone: false };
    });
    d.session(9, { id: "a", name: "take-over-1-1", status: "busy", idleFor: 0 });
    await ticks(d, 2);
    expect(d.starts()).toEqual([]);
  });

  test("D7 red CI in the line reaches a session open in a terminal at once", async () => {
    const d = await contested(0);
    d.session(9, { id: "term", unwatched: false });
    rmSync(join(d.home, ".claude/jobs/term"), { recursive: true });
    d.setState((state) => (state.turns.entries[0].session = "term-sid"));
    d.fail(1);
    await d.tick();
    expect(d.state().turns.news["1"].at(-1).kind).toBe("red");
  });

  test("D8 a stop that worked and said it did not is still the desk's", async () => {
    const d = await limited({ stopSaysNo: true });
    expect(d.starts()).toEqual([]);
    d.claude();
    await d.tick(12 * MINUTE);
    expect(d.starts()).toHaveLength(1);
  });

  test("D9 a push that fails again within minutes is progress", async () => {
    const d = await spent();
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    await d.tick();
    d.push(1, { "a.txt": "fixed\n" });
    d.fail(1);
    d.over("new2", "failed");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
  });
});

describe.concurrent("what taking the guards out found", () => {
  test("M2 a pull request told of a failure still gets its go", async () => {
    const d = await orphan({ outcome: "done" });
    await d.tick(12 * MINUTE);
    expect(d.state().red.entries[0].stage).toBe("told");
    await d.join(1);
    await d.tick();
    expect(d.state().turns.news["1"].at(-1).kind).toBe("go");
  });

  test("M3 a new session is not told again of the failure it was started for", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.over("job1", "failed");
    d.fail(1);
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.over("new1", "done", { idleFor: 20 * MINUTE });
    await ticks(d, 4);
    expect(d.wakes().filter((args) => args[2] === "new1-sid")).toEqual([]);
  });

  test("M4 a stack that leaves the line keeps its count of tries", async () => {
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
    await ticks(d, 2);
    expect(d.starts()).toHaveLength(1);
    d.setState((state) => (state.turns.entries = []));
    d.over("new1", "failed");
    d.fail(2);
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "failed");
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
  });

  const redMain = (state: any) => {
    const cause = { kind: "test", key: "K9", job: "Build & Test", folders: [], repeated: false };
    const causes = [{ cause, at: state.lastOk }];
    const fix = { at: state.lastOk, job: null, name: "fix-ci-5-1" };
    state.red.main = { run: 5, since: state.lastOk, causes, checked: [], fix, pulls: [] };
    state.red.mainFixes = [];
  };
  const another = async (d: Desk) => {
    d.pull(3, { "b.txt": "three\n" });
    d.worktree(3);
    d.session(3, { live: false, outcome: "failed" });
    await d.tick();
    d.fail(3);
    await ticks(d, 2);
  };

  test("M6 a new session is at work until it has joined, though it is idle and has no turn", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.over("job1", "failed");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.record("new1", { status: "idle" });
    d.setState(redMain);
    await another(d);
    expect(d.starts()).toHaveLength(1);
  });

  test("M11 a session whose start was not answered is still at work after an hour", async () => {
    const d = await orphan();
    d.claude({ silent: true });
    await d.tick();
    d.claude();
    await d.tick(2 * HOUR);
    await another(d);
    expect(d.starts()).toHaveLength(1);
  });

  test("M12 a push that fails at once in the line is progress", async () => {
    const d = await orphan();
    await d.tick();
    const cwd = join(d.bare, "p1");
    d.session(1, { id: "new1", name: "take-over-1-1", idleFor: 0, cwd });
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await d.tick();
    d.push(1, { "a.txt": "fixed\n" });
    d.fail(1);
    await d.tick();
    d.over("new1", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(2);
    d.over("new2", "failed");
    await d.tick(65 * MINUTE);
    expect(d.starts()).toHaveLength(3);
  });

  const atLimit = async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.setState((state) => (state.turns.entries[0].session = "job1-sid"));
    d.over("job1", "blocked", { needs: LIMIT, idleFor: 20 * MINUTE });
    d.session(8, { id: "eight", live: false, account: TWO });
    return d;
  };
  const toOld = (d: Desk) => d.wakes().filter((args) => args[2] === "job1-sid");

  test("M7 the old session is told nothing about the line once its limit has passed", async () => {
    const d = await atLimit();
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.setState((state) => {
      state.turns.entries = state.turns.entries.filter((one: any) => one.id === 1);
      state.turns.turn = null;
    });
    await ticks(d, 5, HOUR);
    expect(toOld(d)).toEqual([]);
  });

  test("M8 one that lost its turn unused is taken up again without a new commit", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    await d.tick(46 * MINUTE);
    d.over("job1", "failed");
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    await d.run(["join", 1], { CLAUDE_CODE_SESSION_ID: "new1-sid" });
    await ticks(d, 2);
    expect(await lineOf(d, 1)).toContain("needs");
  });

  test("M9 news the old session had not read is not sent to it later", async () => {
    const d = await atLimit();
    d.setState((state) => {
      const red = { id: 90, kind: "red", text: "x", at: state.lastOk, wokenAt: null };
      state.turns.news["1"] = [{ ...red, session: "job1-sid", head: "" }];
    });
    await d.tick();
    expect(d.starts()).toHaveLength(1);
    d.setState(redMain);
    await ticks(d, 5, HOUR);
    expect(toOld(d)).toEqual([]);
  });

  test("M10 a new session idle since yesterday has an hour to answer a later failure", async () => {
    const d = await orphan();
    await d.tick();
    d.push(1, { "a.txt": "one more\n" });
    const cwd = join(d.bare, "p1");
    await d.tick(5 * HOUR);
    d.session(1, { id: "new1", name: "take-over-1-1", idleFor: 3 * HOUR, cwd });
    await d.join(1);
    await d.tick();
    d.fail(1);
    await ticks(d, 4);
    expect(d.starts()).toHaveLength(1);
  });

  test("M5 a stack with a closed pull request in it gets no session", async () => {
    const d = await contested(0);
    d.claude();
    d.worktree(1);
    d.set(2, { state: "CLOSED" });
    d.setState((state) => {
      state.turns.entries = [{ ...state.turns.entries[0], pulls: [1, 2] }];
    });
    for (const n of [1, 2]) d.over(`job${n}`, "failed", { idleFor: 2 * HOUR });
    d.fail(1);
    await d.tick();
    expect(d.starts()).toEqual([]);
  });

  test("M1 a session whose start was not answered, and which the owner stopped, is not followed", async () => {
    const d = await orphan();
    d.claude({ silent: true });
    await d.tick();
    d.claude();
    d.over("new1", "stopped", { idleFor: -10 * MINUTE });
    await ticks(d, 2, 65 * MINUTE);
    expect(d.starts()).toHaveLength(1);
    expect(await d.status()).toContain("#1");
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
