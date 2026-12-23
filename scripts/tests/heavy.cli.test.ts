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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(30_000);

const HEAVY = join(import.meta.dir, "../heavy.ts");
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
  const { CI: _ci, OSN_HEAVY_SLOT: _slot, ...rest } = Bun.env;
  return { ...rest, OSN_HEAVY_DIR: queue, OSN_HEAVY_POLL_MS: "40", ...extra };
};

function start(command: readonly string[], extra: Readonly<Record<string, string>> = {}) {
  const proc = Bun.spawn([...command], {
    cwd: dir,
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

const mark = (name: string, seconds = 0.3) =>
  `echo "+${name}" >> '${log}'; sleep ${seconds}; echo "-${name}" >> '${log}'`;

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

describe("the slot", () => {
  test("F1 F2: commands run one at a time, in the order they came", async () => {
    const a = heavy(mark("a", 0.6));
    await logged("+a");
    const b = heavy(mark("b"));
    await waiting(1);
    const c = heavy(mark("c"));
    await waiting(2);
    const results = await Promise.all([a.done(), b.done(), c.done()]);
    expect(results.map((r) => r.code)).toEqual([0, 0, 0]);
    expect(lines()).toEqual(["+a", "-a", "+b", "-b", "+c", "-c"]);
    expect(results[1]?.err).toContain("sh -c");
    expect(results[1]?.err).toContain(dir);
  });

  test("F3 F4: a killed wrapper keeps the slot until its command ends, and no longer", async () => {
    const a = heavy(mark("a", 1));
    await logged("+a");
    a.proc.kill("SIGKILL");
    await a.proc.exited;
    const b = await heavy(mark("b")).done();
    expect(b.code).toBe(0);
    expect(lines()).toEqual(["+a", "-a", "+b", "-b"]);
  });

  test("F5: a process a finished command left behind does not keep the slot", async () => {
    await heavy("sleep 8 >/dev/null 2>&1 & true").done();
    const from = Date.now();
    expect((await heavy("true").done()).code).toBe(0);
    expect(Date.now() - from).toBeLessThan(5000);
  });

  test("F6: a waiter killed outright does not block the ones behind it", async () => {
    const a = heavy(mark("a", 0.8));
    await logged("+a");
    const b = heavy(mark("b"));
    await waiting(1);
    const c = heavy(mark("c"));
    await waiting(2);
    b.proc.kill("SIGKILL");
    await Promise.all([a.done(), c.done()]);
    expect(lines()).toEqual(["+a", "-a", "+c", "-c"]);
    expect(tickets()).toEqual([]);
  });

  test("F7: a waiter told to stop leaves the queue and never runs its command", async () => {
    const a = heavy(mark("a", 0.6));
    await logged("+a");
    const b = heavy(mark("b"));
    await waiting(1);
    b.proc.kill("SIGTERM");
    expect((await b.done()).code).toBe(143);
    expect(tickets()).toEqual([]);
    await a.done();
    expect(lines()).toEqual(["+a", "-a"]);
  });

  test("F8: a signal to the holder reaches its command", async () => {
    const a = heavy(
      `trap 'echo stopped >> "${log}"; exit 7' TERM; echo up >> '${log}'; while :; do sleep 0.05; done`,
    );
    await logged("up");
    a.proc.kill("SIGTERM");
    expect((await a.done()).code).toBe(7);
    expect(lines()).toContain("stopped");
  });

  test("F9 F14: the command's exit code comes back, and a missing command fails", async () => {
    expect((await heavy("exit 23").done()).code).toBe(23);
    const missing = await start([process.execPath, HEAVY, "run", "no-such-command-here"]).done();
    expect(missing.code).toBe(127);
    expect((await start([process.execPath, HEAVY, "run"]).done()).code).toBe(2);
    expect((await heavy("true").done()).code).toBe(0);
  });

  test("F12: a folder it cannot use runs the command and says so", async () => {
    writeFileSync(queue, "a file, not a folder");
    const run = await heavy(mark("a", 0)).done();
    expect(run.code).toBe(0);
    expect(run.err).toContain("without a turn");
    expect(lines()).toEqual(["+a", "-a"]);
  });

  test("F17: a waiter whose parent has gone leaves the queue", async () => {
    const a = heavy(mark("a", 1.2));
    await logged("+a");
    const parent = start([
      "sh",
      "-c",
      `'${process.execPath}' '${HEAVY}' run sh -c 'echo orphan >> "${log}"' & wait`,
    ]);
    await waiting(1);
    parent.proc.kill("SIGKILL");
    await waiting(0);
    await a.done();
    expect(lines()).toEqual(["+a", "-a"]);
  });

  test("F18: a waiter follows the slot file when it is replaced", async () => {
    const a = heavy(mark("a", 0.8));
    await logged("+a");
    const b = heavy(mark("b", 0.6));
    await waiting(1);
    rmSync(join(queue, "slot"));
    await logged("+b");
    const c = heavy(mark("c", 0));
    await Promise.all([a.done(), b.done(), c.done()]);
    expect(lines().indexOf("+c")).toBeGreaterThan(lines().indexOf("-b"));
  });
});

test("F13: status names the holder and the waiters in order, and hides assigned values", async () => {
  expect(await status()).toContain("free");
  const a = start([
    process.execPath,
    HEAVY,
    "run",
    "env",
    "API_KEY=hunter2",
    "sh",
    "-c",
    `${mark("a", 1.2)} # first`,
  ]);
  await logged("+a");
  const b = heavy(`${mark("b", 0)} # second`);
  await waiting(1);
  const c = heavy(`${mark("c", 0)} # third`);
  await waiting(2);
  writeFileSync(join(queue, "0-0.ticket"), "{ half a rec");
  const text = await status();
  expect(text).toContain("API_KEY=…");
  expect(text).not.toContain("hunter2");
  expect(text.indexOf("# first")).toBeGreaterThan(-1);
  expect(text.indexOf("# second")).toBeGreaterThan(text.indexOf("# first"));
  expect(text.indexOf("# third")).toBeGreaterThan(text.indexOf("# second"));
  await Promise.all([a.done(), b.done(), c.done()]);
  expect(await status()).toContain("free");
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
      {
        cwd: dir,
        env: { ...Bun.env, GIT_CONFIG_GLOBAL: "/dev/null" },
      },
    );
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "one");
  const a = heavy(mark("a", 0.8));
  await logged("+a");
  const b = heavy("true");
  await waiting(1);
  git("commit", "-q", "--allow-empty", "-m", "two");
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
    for (const extra of [
      { PATH: mac, CI: "true" },
      { PATH: onSystem("Linux") },
      { PATH: mac, OSN_HEAVY_SLOT: "1" },
    ]) {
      const run = await shim(extra, "two words", "--", "$x");
      expect(run).toEqual({ code: 0, out: "[two words][--][$x]", err: "" });
      expect(existsSync(queue)).toBe(false);
    }
  });

  test("on a Mac it queues, with the arguments unchanged", async () => {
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

  test("F15: turbo hands the turn marker to the tasks it runs", async () => {
    const turbo = Bun.JSONC.parse(
      readFileSync(join(import.meta.dir, "../../turbo.json"), "utf8"),
    ) as { readonly globalPassThroughEnv: readonly string[] };
    expect(turbo.globalPassThroughEnv).toContain("OSN_HEAVY_SLOT");
  });
});
