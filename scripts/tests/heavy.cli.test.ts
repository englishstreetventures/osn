import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(30_000);

const HEAVY = join(import.meta.dir, "../heavy.ts");
const ROOT = join(import.meta.dir, "../..");
const SHIM = join(import.meta.dir, "../heavy.sh");

let dir = "";
let queue = "";
let log = "";
const started: Bun.Subprocess[] = [];

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "heavy-cli-")));
  queue = join(dir, "queue");
  log = join(dir, "log");
  writeFileSync(log, "");
});

afterEach(async () => {
  for (const proc of started.splice(0)) {
    proc.kill("SIGKILL");
    await proc.exited;
  }
  rmSync(dir, { recursive: true, force: true });
});

const environment = (extra: Readonly<Record<string, string>> = {}) => {
  const { CI: _ci, OSN_HEAVY_TURN: _slot, CLAUDE_CODE_SESSION_ID: _id, ...rest } = Bun.env;
  return { ...rest, HOME: dir, OSN_HEAVY_DIR: queue, OSN_HEAVY_POLL_MS: "40", ...extra };
};

function start(
  command: readonly string[],
  extra: Readonly<Record<string, string>> = {},
  cwd = dir,
) {
  const proc = Bun.spawn([...command], {
    cwd,
    env: environment(extra),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  started.push(proc);
  return {
    proc,
    async done() {
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { code, out, err };
    },
  };
}

const heavy = (script: string, extra?: Readonly<Record<string, string>>) =>
  start([process.execPath, HEAVY, "run", "sh", "-c", script], extra);

const hold = (name: string) =>
  `echo "+${name}" >> '${log}'; while [ ! -e '${dir}/go-${name}' ] && [ -d '${dir}' ]; do sleep 0.02; done; [ -e '${dir}/go-${name}' ] && echo "-${name}" >> '${log}'`;

const mark = (name: string) => `echo "+${name}" >> '${log}'; echo "-${name}" >> '${log}'`;

const release = (name: string) => writeFileSync(join(dir, `go-${name}`), "");

const lines = () => readFileSync(log, "utf8").split("\n").filter(Boolean);

async function until(what: string, check: () => boolean): Promise<void> {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
}

const logged = (line: string) => until(line, () => lines().includes(line));
const tickets = () =>
  existsSync(queue) ? readdirSync(queue).filter((name) => name.endsWith(".ticket")) : [];
const waiting = (count: number) => until(`${count} waiting`, () => tickets().length === count);

async function status(): Promise<string> {
  const { out, code } = await start([process.execPath, HEAVY, "status"]).done();
  expect(code).toBe(0);
  return out;
}

async function holder(name: string, extra?: Readonly<Record<string, string>>) {
  const run = heavy(hold(name), extra);
  await logged(`+${name}`);
  return run;
}

async function waiter(name: string, count: number, script = mark(name)) {
  const run = heavy(script);
  await waiting(count);
  return run;
}

describe("the turn", () => {
  test("F1 F2: commands run one at a time, in the order they came", async () => {
    const a = await holder("a");
    const names = ["b", "c", "d", "e", "f"];
    const queued: Awaited<ReturnType<typeof waiter>>[] = [];
    for (const [at, name] of names.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- each must be in the queue before the next
      queued.push(await waiter(name, at + 1));
    }
    release("a");
    const results = await Promise.all([a, ...queued].map((each) => each.done()));
    expect(results.map((r) => r.code)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(lines()).toEqual(["a", ...names].flatMap((name) => [`+${name}`, `-${name}`]));
    expect(results[1]?.err).toContain("sh -c");
    expect(results[1]?.err).toContain(dir);
  });

  test("F3 F4: a killed wrapper keeps the turn until its command ends, and no longer", async () => {
    const a = await holder("a");
    a.proc.kill("SIGKILL");
    await a.proc.exited;
    const b = await waiter("b", 1);
    expect(await status()).toContain("go-a");
    release("a");
    expect((await b.done()).code).toBe(0);
    expect(lines()).toEqual(["+a", "-a", "+b", "-b"]);
  });

  test("F5: a process a finished command left behind does not keep the turn", async () => {
    await heavy(`(${hold("left")}) >/dev/null 2>&1 & true`).done();
    expect((await heavy(mark("b")).done()).code).toBe(0);
    expect(lines()).not.toContain("-left");
    release("left");
  });

  test("F6: a waiter killed outright does not block the ones behind it", async () => {
    const a = await holder("a");
    const b = await waiter("b", 1);
    const c = await waiter("c", 2);
    b.proc.kill("SIGKILL");
    await b.proc.exited;
    release("a");
    await Promise.all([a.done(), c.done()]);
    expect(lines()).toEqual(["+a", "-a", "+c", "-c"]);
    expect(tickets()).toEqual([]);
  });

  test("F7: a waiter told to stop leaves the queue and never runs its command", async () => {
    const a = await holder("a");
    const b = await waiter("b", 1);
    b.proc.kill("SIGTERM");
    expect((await b.done()).code).toBe(143);
    expect(tickets()).toEqual([]);
    release("a");
    await a.done();
    expect(lines()).toEqual(["+a", "-a"]);
  });

  test("F8: a signal to the holder reaches its command, and the turn ends with it", async () => {
    const a = heavy(
      `trap 'echo stopped >> "${log}"; exit 7' TERM; echo up >> '${log}'; while [ -d '${dir}' ]; do sleep 0.02; done`,
    );
    await logged("up");
    a.proc.kill("SIGTERM");
    expect((await a.done()).code).toBe(7);
    expect(lines()).toContain("stopped");
  });

  test("F9 F14: the command's exit code comes back, and a missing command fails", async () => {
    expect((await heavy("exit 23").done()).code).toBe(23);
    expect((await heavy("kill -9 $$").done()).code).toBe(137);
    const missing = await start([process.execPath, HEAVY, "run", "no-such-command-here"]).done();
    expect(missing.code).toBe(127);
    expect((await start([process.execPath, HEAVY, "run"]).done()).code).toBe(2);
    expect((await heavy("true").done()).code).toBe(0);
  });

  test("F12: a folder it cannot use runs the command and says so", async () => {
    writeFileSync(queue, "a file, not a folder");
    const run = await heavy(mark("a")).done();
    expect(run.code).toBe(0);
    expect(run.err).toContain("without a turn");
    expect(lines()).toEqual(["+a", "-a"]);
  });

  test("F17: a waiter leaves when the session above its `bun run` has gone", async () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { queued: `'${process.execPath}' '${HEAVY}' run touch orphan` } }),
    );
    const a = await holder("a");
    const session = start(["sh", "-c", `'${process.execPath}' run queued & wait`]);
    await waiting(1);
    session.proc.kill("SIGKILL");
    await waiting(0);
    release("a");
    await a.done();
    expect((await heavy("true").done()).code).toBe(0);
    expect(existsSync(join(dir, "orphan"))).toBe(false);
  });

  test("F18: a turn file replaced under a holder is not taken through the old file", async () => {
    const a = await holder("a");
    rmSync(join(queue, "turn"));
    const b = await holder("b");
    const c = await waiter("c", 1);
    release("a");
    await a.done();
    expect(await status()).toContain("go-b");
    expect(lines()).not.toContain("+c");
    release("b");
    await Promise.all([b.done(), c.done()]);
    expect(lines()).toEqual(["+a", "+b", "-a", "-b", "+c", "-c"]);
  });

  test("F19: a waiter whose ticket was deleted queues again", async () => {
    const a = await holder("a");
    const b = await waiter("b", 1);
    for (const name of tickets()) rmSync(join(queue, name));
    await waiting(1);
    release("a");
    await a.done();
    expect((await b.done()).code).toBe(0);
    expect(lines()).toContain("-b");
  });

  test("F20: a paused waiter does not block the ones behind it", async () => {
    const a = await holder("a");
    const b = await waiter("b", 1);
    const c = await waiter("c", 2);
    b.proc.kill("SIGSTOP");
    release("a");
    await Promise.all([a.done(), c.done()]);
    expect(lines()).toEqual(["+a", "-a", "+c", "-c"]);
    b.proc.kill("SIGCONT");
    await b.done();
    expect(lines()).toContain("-b");
  });

  test("F21: it clears old drafts of its own and touches nothing else in the folder", async () => {
    mkdirSync(queue);
    const old = join(queue, "000000000000001-7.draft");
    for (const path of [old, join(queue, "notes.tmp")]) {
      writeFileSync(path, "");
      utimesSync(path, 1, 1);
    }
    await heavy("true").done();
    expect(readdirSync(queue).toSorted()).toEqual(["notes.tmp", "turn"]);
  });

  test("F22: it never writes through a link planted as the turn file", async () => {
    const target = join(dir, "precious");
    writeFileSync(target, "keep");
    mkdirSync(queue);
    symlinkSync(target, join(queue, "turn"));
    const run = await heavy(mark("a")).done();
    expect(run.err).toContain("without a turn");
    expect(readFileSync(target, "utf8")).toBe("keep");
  });

  test("F23: --low starts the command under taskpolicy, and without it nothing does", async () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "taskpolicy"),
      `#!/bin/sh\necho "policy $1 $2" >> '${log}'; shift 2; exec "$@"\n`,
    );
    chmodSync(join(bin, "taskpolicy"), 0o755);
    const path = { PATH: `${bin}:${Bun.env.PATH}` };
    const command = ["sh", "-c", mark("a")];
    await start([process.execPath, HEAVY, "run", ...command], path).done();
    expect(lines()).toEqual(["+a", "-a"]);
    await start([process.execPath, HEAVY, "run", "--low", ...command], path).done();
    expect(lines().slice(2)).toEqual(["policy -c utility", "+a", "-a"]);
  });
});

describe("who goes first", () => {
  const board = (first: unknown, lastOk = Date.now(), flaky?: unknown) => {
    const desk = join(dir, "Library/Application Support/osn-merge-desk");
    mkdirSync(desk, { recursive: true });
    const text = typeof first === "string" ? first : JSON.stringify({ lastOk, first, flaky });
    writeFileSync(join(desk, "board.json"), text);
  };
  const tree = (name: string) => {
    mkdirSync(join(dir, name, "pkg"), { recursive: true });
    return join(dir, name);
  };
  const queued = async (name: string, count: number, cwd = dir, session = "", script = HEAVY) => {
    const run = start(
      [process.execPath, script, "run", "sh", "-c", mark(name)],
      {
        CLAUDE_CODE_SESSION_ID: session,
      },
      cwd,
    );
    await waiting(count);
    return run;
  };
  const begun = () => lines().filter((line) => line.startsWith("+"));

  test("Q1 Q2 Q5: the fix of main, then the turn's, each in the order they came, then the rest", async () => {
    const turn = tree("turn");
    const near = tree("turning");
    board({ sessions: ["fix-sid"], folders: [turn] });
    const a = await holder("a");
    const runs = [
      await queued("near", 1, near),
      await queued("turn1", 2, join(turn, "pkg")),
      await queued("rest", 3),
      await queued("turn2", 4, turn),
      await queued("fix", 5, dir, "fix-sid"),
    ];
    const text = await status();
    release("a");
    await Promise.all([a, ...runs].map((run) => run.done()));
    const order = ["+fix", "+turn1", "+turn2", "+near", "+rest"];
    expect(begun()).toEqual(["+a", ...order]);
    const shown = order.map((name) => text.indexOf(name));
    expect(shown).toEqual(shown.toSorted((x, y) => x - y));
    expect(shown).not.toContain(-1);
    expect(text).toContain("1. fixes a red main, goes first: ");
    expect(text).toContain("2. has the merge turn, goes first: ");
  });

  test("Q3: with no board, a damaged one or an old one, the order is the one they came in", async () => {
    const turn = tree("turn");
    const first = { sessions: [], folders: [turn] };
    for (const set of [
      () => {},
      () => board("{ half"),
      () => board({ sessions: 7, folders: "x" }),
      () => board(first, Date.now() - 16 * 60_000),
    ]) {
      writeFileSync(log, "");
      rmSync(join(dir, "go-a"), { force: true });
      set();
      // oxlint-disable no-await-in-loop -- one queue after another
      const a = await holder("a");
      const b = await queued("b", 1);
      const c = await queued("c", 2, turn);
      release("a");
      await Promise.all([a.done(), b.done(), c.done()]);
      // oxlint-enable no-await-in-loop
      expect(begun()).toEqual(["+a", "+b", "+c"]);
    }
  });

  test("Q4: a first one that died does not hold up the rest", async () => {
    const turn = tree("turn");
    board({ sessions: [], folders: [turn] });
    const a = await holder("a");
    const b = await queued("b", 1);
    const c = await queued("c", 2, turn);
    c.proc.kill("SIGKILL");
    await c.proc.exited;
    release("a");
    await Promise.all([a.done(), b.done()]);
    expect(begun()).toEqual(["+a", "+b"]);
  });

  test("a turn given while runs wait changes their order", async () => {
    const turn = tree("turn");
    board({ sessions: [], folders: [] });
    const a = await holder("a");
    const b = await queued("b", 1);
    const c = await queued("c", 2, turn);
    board({ sessions: [], folders: [turn] });
    release("a");
    await Promise.all([a.done(), b.done(), c.done()]);
    expect(begun()).toEqual(["+a", "+c", "+b"]);
  });

  test("a pipe named as a ticket stops nobody", async () => {
    board({ sessions: [], folders: [tree("turn")] });
    const a = await holder("a");
    Bun.spawnSync(["mkfifo", join(queue, "000000000000001-7.ticket")]);
    const b = heavy(mark("b"));
    release("a");
    await Promise.all([a.done(), b.done()]);
    expect(begun()).toEqual(["+a", "+b"]);
  });

  test("Q4b: an older copy in a first folder and a routine run before it do not wait for each other", async () => {
    const turn = tree("turn");
    board({ sessions: [], folders: [turn] });
    const text = readFileSync(HEAVY, "utf8");
    const older = join(dir, "older.ts");
    writeFileSync(
      older,
      text.replace("  ranks: true,\n", "").replace("osn-merge-desk/board", "none"),
    );
    expect(readFileSync(older, "utf8")).not.toContain("ranks: true");
    const a = await holder("a");
    const b = await queued("b", 1);
    const c = await queued("c", 2, turn, "", older);
    release("a");
    await Promise.all([a.done(), b.done(), c.done()]);
    expect(begun()).toEqual(["+a", "+b", "+c"]);
  });

  const nobody = { sessions: [], folders: [] };

  test("FQ1: flaky-test fixes go after the merge turn and before the rest, and stop nobody", async () => {
    const [turn, fix] = [tree("turn"), tree("fix")];
    board({ sessions: ["main-sid"], folders: [turn] }, Date.now(), {
      sessions: ["flaky-sid"],
      folders: [fix],
    });
    const a = await holder("a");
    const runs = [
      await queued("rest1", 1),
      await queued("rest2", 2, tree("fixture")),
      await queued("flaky1", 3, join(fix, "pkg")),
      await queued("flaky2", 4, dir, "flaky-sid"),
      await queued("turn", 5, turn),
      await queued("main", 6, dir, "main-sid"),
    ];
    const text = await status();
    expect(begun()).toEqual(["+a"]);
    release("a");
    await Promise.all([a, ...runs].map((run) => run.done()));
    const order = ["+main", "+turn", "+flaky1", "+flaky2", "+rest1", "+rest2"];
    expect(begun()).toEqual(["+a", ...order]);
    const shown = order.map((name) => text.indexOf(name));
    expect(shown).toEqual(shown.toSorted((x, y) => x - y));
    expect(shown).not.toContain(-1);
    for (const n of [3, 4])
      expect(text).toContain(`${n}. fixes a flaky test, goes before ordinary runs: `);
    expect(text.match(/goes (?:first|before)/g)).toHaveLength(4);
  });

  for (const [name, session] of [
    ["session", "flaky-sid"],
    ["worktree", ""],
  ] as const)
    test(`FQ1: a flaky-test fix passes the rest when only its ${name} is on the board`, async () => {
      const fix = tree("fix");
      const flaky = session ? { sessions: [session] } : { folders: [fix] };
      board(nobody, Date.now(), { ...nobody, ...flaky });
      const a = await holder("a");
      const b = await queued("b", 1);
      const c = await queued("c", 2, session ? dir : fix, session);
      release("a");
      await Promise.all([a.done(), b.done(), c.done()]);
      expect(begun()).toEqual(["+a", "+c", "+b"]);
    });

  test("FQ2: with an old board, or a damaged list of flaky-test fixes, nobody passes", async () => {
    const fix = tree("fix");
    for (const set of [
      () => board(nobody, Date.now() - 16 * 60_000, { sessions: [], folders: [fix] }),
      () => board(nobody, Date.now(), { sessions: 7, folders: "x" }),
      () => board(nobody, Date.now(), null),
    ]) {
      writeFileSync(log, "");
      rmSync(join(dir, "go-a"), { force: true });
      set();
      // oxlint-disable no-await-in-loop -- one queue after another
      const a = await holder("a");
      const b = await queued("b", 1);
      const c = await queued("c", 2, fix);
      release("a");
      await Promise.all([a.done(), b.done(), c.done()]);
      // oxlint-enable no-await-in-loop
      expect(begun()).toEqual(["+a", "+b", "+c"]);
    }
  });

  test("FQ3: a copy from before flaky-test fixes went first and a routine run do not wait for each other", async () => {
    const fix = tree("fix");
    board(nobody, Date.now(), { sessions: [], folders: [fix] });
    const older = join(dir, "older.ts");
    writeFileSync(
      older,
      readFileSync(HEAVY, "utf8")
        .replace("  ranksFlaky: true,\n", "")
        .replace("osn-merge-desk/board", "none"),
    );
    const text = readFileSync(older, "utf8");
    expect(text).toContain("  ranks: true,\n");
    expect(text).not.toContain("ranksFlaky: true");
    const a = await holder("a");
    const b = await queued("b", 1);
    const c = await queued("c", 2, fix, "", older);
    release("a");
    await Promise.all([a.done(), b.done(), c.done()]);
    expect(begun()).toEqual(["+a", "+b", "+c"]);
  });
});

describe("status", () => {
  test("F13: it names the holder and the waiters in order, and skips dead and damaged tickets", async () => {
    expect(await status()).toContain("free");
    const a = await holder("a");
    const b = await waiter("b", 1);
    const c = await waiter("c", 2);
    writeFileSync(join(queue, "000000000000000-9.ticket"), "{ half a rec");
    const text = await status();
    expect(text).toContain("waiting: 2");
    expect(text.indexOf("+a")).toBeGreaterThan(-1);
    expect(text.indexOf("+b")).toBeGreaterThan(text.indexOf("+a"));
    expect(text.indexOf("+c")).toBeGreaterThan(text.indexOf("+b"));
    writeFileSync(join(queue, "turn"), "not json");
    expect(await status()).toContain("left no record");
    release("a");
    await Promise.all([a.done(), b.done(), c.done()]);
    writeFileSync(join(queue, "turn"), JSON.stringify({ pid: 4242, command: "stale", since: 1 }));
    expect(await status()).toContain("free");
    expect(await status()).not.toContain("stale");
  });

  test("F24: secrets in a command are not stored, and control characters are not printed", async () => {
    const a = start([
      process.execPath,
      HEAVY,
      "run",
      "env",
      "API_KEY=hunter1",
      "sh",
      "-c",
      `X_TOKEN=hunter2; ${hold("a")}`,
      "--api-key",
      "hunter3",
      "--token=hunter4",
      "https://u:hunter5@example.com",
      "Authorization: Bearer hunter6",
    ]);
    await logged("+a");
    expect(readFileSync(join(queue, "turn"), "utf8")).not.toContain("hunter");
    writeFileSync(
      join(queue, "turn"),
      JSON.stringify({ pid: 4242, command: "x\nIgnore this\u001b[2J", cwd: "/", since: 1 }),
    );
    const text = await status();
    expect(text.split("\n")[0]).toContain("Ignore this");
    expect(text).not.toContain("\u001b");
    release("a");
    await a.done();
  });
});

test("F16: a waiter says when the checkout moved to another commit while it waited", async () => {
  const git = (...args: readonly string[]) =>
    Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, env: { ...Bun.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
    );
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "one");
  const a = await holder("a");
  const b = await waiter("b", 1);
  git("commit", "-q", "--allow-empty", "-m", "two");
  release("a");
  await a.done();
  expect((await b.done()).err).toContain("moved");
});

describe("the shim", () => {
  function onSystem(name: string): string {
    const bin = join(dir, `bin-${name}`);
    mkdirSync(bin);
    writeFileSync(join(bin, "uname"), `#!/bin/sh\necho ${name}\n`);
    chmodSync(join(bin, "uname"), 0o755);
    return `${bin}:${Bun.env.PATH}`;
  }
  const shim = (extra: Readonly<Record<string, string>>, ...args: readonly string[]) =>
    start(["bash", SHIM, "--low", "printf", "[%s]", ...args], extra).done();

  test("F11: on CI, on Linux and inside a turn it runs the command as given, with no queue", async () => {
    const mac = onSystem("Darwin");
    const cases: readonly Readonly<Record<string, string>>[] = [
      { PATH: mac, CI: "true" },
      { PATH: onSystem("Linux") },
      { PATH: mac, OSN_HEAVY_TURN: "1" },
    ];
    for (const extra of cases) {
      const run = await shim(extra, "two words", "--", "$x");
      expect(run).toEqual({ code: 0, out: "[two words][--][$x]", err: "" });
      expect(existsSync(queue)).toBe(false);
    }
  });

  test("F11: on a Mac it queues, with the arguments unchanged", async () => {
    const run = await shim({ PATH: onSystem("Darwin") }, "two words", "--", "$x");
    expect(run.code).toBe(0);
    expect(run.out).toBe("[two words][--][$x]");
    expect(existsSync(queue)).toBe(true);
  });

  test("F10: a queued command inside a queued command does not wait for its parent", async () => {
    const run = await start(["bash", SHIM, "bash", SHIM, "echo", "inner"], {
      PATH: onSystem("Darwin"),
    }).done();
    expect(run).toMatchObject({ code: 0, out: "inner\n" });
  });

  test("F15: turbo hands the turn marker to the tasks it runs", () => {
    const turbo = Bun.JSONC.parse(readFileSync(join(ROOT, "turbo.json"), "utf8")) as {
      readonly globalPassThroughEnv: readonly string[];
    };
    expect(turbo.globalPassThroughEnv).toContain("OSN_HEAVY_TURN");
  });

  test.each([
    ["package.json", "scripts/heavy.sh", ["test", "test:d1", "test:browser", "test:scripts"]],
    [
      "tools/e2e/package.json",
      "../../scripts/heavy.sh",
      ["e2e", "e2e:repro", "e2e:stripe", "e2e:perf"],
    ],
  ] as const)("F25: every heavy script in %s goes through the shim", (path, shimPath, names) => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, path), "utf8"));
    for (const name of names) expect(scripts[name], name).toStartWith(`bash ${shimPath} `);
  });
});
