#!/usr/bin/env bun
import { dlopen } from "bun:ffi";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  ftruncateSync,
  futimesSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { constants, homedir } from "node:os";
import { join } from "node:path";

const { O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_RDWR } = fsConstants;
const LOCK_EX_NB = 2 | 4;
const LOCK_UN = 8;
const POLL_MS = Number(Bun.env.OSN_HEAVY_POLL_MS) || 1000;
const PAUSED_MS = Math.max(30 * POLL_MS, 3000);
const OLD_DRAFT_MS = 60_000;
const LONGEST_COMMAND = 240;
const OLD_BOARD_MS = 15 * 60_000;
const BOARD = join(homedir(), "Library/Application Support/osn-merge-desk/board.json");
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const TICKET = /^\d{15}-\d+\.ticket$/;
const DRAFT = /^\d{15}-\d+\.draft$/;
const MAC = process.platform === "darwin";

const flock = (() => {
  const { symbols } = dlopen(MAC ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    flock: { args: ["i32", "i32"], returns: "i32" },
  });
  return (fd: number, operation: number) => symbols.flock(fd, operation) === 0;
})();

const parentOf: (pid: number) => number | null = (() => {
  if (!MAC) {
    return (pid) => {
      try {
        return Number(/^PPid:\s*(\d+)$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]);
      } catch {
        return null;
      }
    };
  }
  const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
    proc_pidinfo: { args: ["i32", "i32", "u64", "ptr", "i32"], returns: "i32" },
  });
  const PROC_PIDT_SHORTBSDINFO = 13;
  return (pid) => {
    const info = new Uint32Array(16);
    const size = symbols.proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 0, info, info.byteLength);
    return size === info.byteLength ? (info[1] ?? null) : null;
  };
})();

interface Entry {
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
  readonly since: number;
  readonly session: string;
  readonly ranks: boolean;
  readonly ranksFlaky: boolean;
}

const say = (line: string) => void process.stderr.write(`heavy: ${line}\n`);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function gitOutput(...args: readonly string[]): string | null {
  const result = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "ignore" });
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

function queueFolder(): string {
  if (Bun.env.OSN_HEAVY_DIR) return Bun.env.OSN_HEAVY_DIR;
  const common = gitOutput("rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common === null) throw new Error("not inside a git repository");
  return join(common, "heavy-tests");
}

function checkFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) {
    throw new Error(`${folder} is not a folder of this user's own`);
  }
}

const plain = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").slice(0, LONGEST_COMMAND);

const withoutSecrets = (command: readonly string[]) =>
  command
    .join(" ")
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*)=\S+/g, "$1=…")
    .replace(/(-[\w-]*(?:key|token|secret|password|auth)[\w-]*)[= ]\S+/gi, "$1 …")
    .replace(/((?:authorization|cookie|[\w-]*key|[\w-]*token):).*/gi, "$1 …")
    .replace(/:\/\/[^/@\s]+@/g, "://…@");

const entryFor = (command: readonly string[], pid: number): Entry => ({
  pid,
  command: plain(withoutSecrets(command)),
  cwd: process.cwd(),
  since: Date.now(),
  session: plain(Bun.env.CLAUDE_CODE_SESSION_ID ?? ""),
  ranks: true,
  ranksFlaky: true,
});

function record(fd: number, entry: Entry): void {
  try {
    ftruncateSync(fd, 0);
    writeSync(fd, JSON.stringify(entry), 0);
  } catch (error) {
    say(`could not write what is running (${messageOf(error)}); the turn still holds`);
  }
}

interface StoredEntry {
  readonly pid?: unknown;
  readonly command?: unknown;
  readonly cwd?: unknown;
  readonly since?: unknown;
  readonly session?: unknown;
  readonly ranks?: unknown;
  readonly ranksFlaky?: unknown;
}

function readRecord(path: string): string {
  const fd = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("not a file");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function readEntry(path: string): Entry | null {
  try {
    const value: StoredEntry = JSON.parse(readRecord(path));
    const pid = Number(value.pid);
    const since = Number(value.since);
    if (!Number.isInteger(pid) || pid < 2 || !Number.isFinite(since)) return null;
    return {
      pid,
      since,
      command: plain(String(value.command)),
      cwd: plain(String(value.cwd)),
      session: plain(String(value.session ?? "")),
      ranks: value.ranks === true,
      ranksFlaky: value.ranksFlaky === true,
    };
  } catch {
    return null;
  }
}

interface Named {
  readonly sessions: readonly string[];
  readonly folders: readonly string[];
}

interface Ahead extends Named {
  readonly flaky: Named;
}

const listOf = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((one): one is string => typeof one === "string" && one !== "")
    : [];

const NOBODY: Named = { sessions: [], folders: [] };

type Listed = { readonly sessions?: unknown; readonly folders?: unknown } | null;

const namedIn = (value: Listed | undefined): Named => ({
  sessions: listOf(value?.sessions),
  folders: listOf(value?.folders),
});

function whoGoesAhead(): Ahead {
  const nobody = { ...NOBODY, flaky: NOBODY };
  try {
    const board: { lastOk?: unknown; first?: Listed; flaky?: Listed } = JSON.parse(
      readFileSync(BOARD, "utf8"),
    );
    if (Date.now() - Number(board.lastOk ?? 0) > OLD_BOARD_MS) return nobody;
    return { ...namedIn(board.first), flaky: namedIn(board.flaky) };
  } catch {
    return nobody;
  }
}

const RED = 0;
const TURN = 1;
const FLAKY = 2;
const ROUTINE = 3;
const WHY = new Map([
  [RED, "fixes a red main, goes first: "],
  [TURN, "has the merge turn, goes first: "],
  [FLAKY, "fixes a flaky test, goes before ordinary runs: "],
]);

const isInside = (entry: Entry, folders: readonly string[]) =>
  folders.some((path) => `${entry.cwd}/`.startsWith(`${path}/`));

function rankOf(entry: Entry | null, { flaky, ...first }: Ahead): number {
  if (!entry?.ranks) return ROUTINE;
  if (first.sessions.includes(entry.session)) return RED;
  if (isInside(entry, first.folders)) return TURN;
  const isFix = flaky.sessions.includes(entry.session) || isInside(entry, flaky.folders);
  return entry.ranksFlaky && isFix ? FLAKY : ROUTINE;
}

const tickets = new Map<string, Entry>();

function ranker(folder: string): (name: string) => number {
  const ahead = whoGoesAhead();
  const lists = [ahead, ahead.flaky].flatMap(({ sessions, folders }) => [sessions, folders]);
  if (lists.every((list) => list.length === 0)) return () => ROUTINE;
  return (name) => {
    const known = tickets.get(name) ?? readEntry(join(folder, name));
    if (known) tickets.set(name, known);
    return rankOf(known, ahead);
  };
}

function show(entry: Entry | null): string {
  if (entry === null) return "a command that left no record";
  const seconds = Math.max(0, Math.round((Date.now() - entry.since) / 1000));
  const time = seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
  return `${entry.command} (in ${entry.cwd}, pid ${entry.pid}, for ${time})`;
}

const inodeAt = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.ino;

function openIfThere(path: string): number | null {
  try {
    return openSync(path, O_RDWR | O_NOFOLLOW);
  } catch {
    return null;
  }
}

function remove(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    if (inodeAt(path) !== undefined) say(`could not remove ${path}`);
  }
}

function isHeld(path: string, ifFree?: () => void): boolean {
  const fd = openIfThere(path);
  if (fd === null) return false;
  try {
    if (!flock(fd, LOCK_EX_NB)) return true;
    ifFree?.();
    return false;
  } finally {
    closeSync(fd);
  }
}

const isOlderThan = (path: string, age: number) =>
  Date.now() - (lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > age;

const ticketsIn = (folder: string) =>
  readdirSync(folder)
    .filter((name) => TICKET.test(name))
    .toSorted();

class Ticket {
  private fd: number | null = null;
  private readonly name: string;
  readonly path: string;

  constructor(
    private readonly folder: string,
    private readonly entry: Entry,
  ) {
    this.name = `${String(entry.since).padStart(15, "0")}-${entry.pid}.ticket`;
    this.path = join(folder, this.name);
    this.take();
  }

  private take(): void {
    checkFolder(this.folder);
    const draft = this.path.replace(/ticket$/, "draft");
    remove(draft);
    const fd = openSync(draft, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
    if (!flock(fd, LOCK_EX_NB)) {
      closeSync(fd);
      throw new Error("a ticket cannot be locked");
    }
    record(fd, this.entry);
    renameSync(draft, this.path);
    if (this.fd !== null) closeSync(this.fd);
    this.fd = fd;
  }

  ahead(): number {
    if (inodeAt(this.path) === undefined) this.take();
    const now = new Date();
    if (this.fd !== null) futimesSync(this.fd, now, now);
    for (const name of readdirSync(this.folder)) {
      const path = join(this.folder, name);
      if (DRAFT.test(name) && isOlderThan(path, OLD_DRAFT_MS)) remove(path);
    }
    let count = 0;
    const rank = ranker(this.folder);
    const own = rank(this.name);
    for (const name of ticketsIn(this.folder)) {
      if (name === this.name) continue;
      const theirs = rank(name);
      if (theirs > own || (theirs === own && name > this.name)) continue;
      const path = join(this.folder, name);
      if (isHeld(path, () => remove(path)) && !isOlderThan(path, PAUSED_MS)) count += 1;
    }
    return count;
  }

  drop(): void {
    if (this.fd === null) return;
    remove(this.path);
    closeSync(this.fd);
    this.fd = null;
  }
}

function takeTurn(path: string): number | null {
  const fd = openSync(path, O_RDWR | O_CREAT | O_NOFOLLOW, 0o600);
  if (flock(fd, LOCK_EX_NB)) return fd;
  closeSync(fd);
  return null;
}

type Link = readonly [pid: number, parent: number];

function ancestors(): Link[] {
  const links: Link[] = [];
  let pid = process.pid;
  for (;;) {
    const parent = parentOf(pid);
    if (parent === null || parent < 2) return links;
    links.push([pid, parent]);
    pid = parent;
  }
}

const isOrphaned = (links: readonly Link[]) =>
  links.some(([pid, parent]) => {
    const now = parentOf(pid);
    return now !== null && now !== parent;
  });

class Run {
  private ticket: Ticket | null = null;
  private child: Bun.Subprocess | null = null;
  private readonly family = ancestors();
  private readonly head = gitOutput("rev-parse", "HEAD");

  constructor(
    private readonly command: readonly string[],
    private readonly low: boolean,
  ) {
    for (const signal of SIGNALS) {
      process.on(signal, () => {
        if (this.child !== null) {
          this.child.kill(signal);
          return;
        }
        this.ticket?.drop();
        process.exit(128 + constants.signals[signal]);
      });
    }
  }

  async start(): Promise<number> {
    let turn: number | null = null;
    try {
      turn = await this.waitForTurn(queueFolder());
    } catch (error) {
      say(`running without a turn: ${messageOf(error)}`);
    } finally {
      this.ticket?.drop();
    }
    try {
      return await this.runCommand(turn);
    } finally {
      if (turn === null) {
        say("this ran without a turn, so another heavy command may have run beside it");
      } else {
        ftruncateSync(turn, 0);
        flock(turn, LOCK_UN);
      }
    }
  }

  private async waitForTurn(folder: string): Promise<number> {
    this.ticket = new Ticket(folder, entryFor(this.command, process.pid));
    const path = join(folder, "turn");
    let told: number | null = null;
    for (;;) {
      const ahead = this.ticket.ahead();
      const turn = ahead === 0 ? takeTurn(path) : null;
      if (turn !== null) {
        if (told !== null) this.sayStarting();
        return turn;
      }
      if (ahead !== told) {
        const before = ahead === 0 ? "" : `, with ${ahead} more before this`;
        say(`waiting for ${show(readEntry(path))}${before}`);
        if (told === null) say("this can take a while: do not start it a second time");
        told = ahead;
      }
      // oxlint-disable-next-line no-await-in-loop -- the wait between two looks at the queue
      await Bun.sleep(POLL_MS);
      if (isOrphaned(this.family)) {
        say("the session that started this has gone; leaving the queue");
        this.ticket.drop();
        process.exit(1);
      }
    }
  }

  private sayStarting(): void {
    say("starting");
    const now = gitOutput("rev-parse", "HEAD");
    if (now !== this.head) {
      say(`the checkout moved from ${this.head} to ${now} while this waited`);
    }
  }

  private runCommand(turn: number | null): Promise<number> | number {
    const [program = ""] = this.command;
    if (Bun.which(program) === null) {
      say(`${plain(program)}: command not found`);
      return 127;
    }
    const taskpolicy = this.low
      ? (Bun.which("taskpolicy") ?? Bun.which("/usr/sbin/taskpolicy"))
      : null;
    const prefix = taskpolicy === null ? [] : [taskpolicy, "-c", "utility"];
    if (turn !== null) record(turn, entryFor(this.command, process.pid));
    const child = Bun.spawn([...prefix, ...this.command], {
      env: { ...Bun.env, OSN_HEAVY_TURN: "1" },
      stdio: ["inherit", "inherit", "inherit", ...(turn === null ? [] : [turn])],
    });
    this.child = child;
    if (turn !== null) record(turn, entryFor(this.command, child.pid));
    return child.exited;
  }
}

function status(): number {
  const folder = queueFolder();
  const turn = join(folder, "turn");
  const rank = ranker(folder);
  const waiting =
    inodeAt(folder) === undefined
      ? []
      : ticketsIn(folder)
          .filter((name) => isHeld(join(folder, name)))
          .map((name) => ({ name, rank: rank(name) }))
          .toSorted((a, b) => a.rank - b.rank)
          .map(({ name, rank: at }, n) => {
            return `  ${n + 1}. ${WHY.get(at) ?? ""}${show(readEntry(join(folder, name)))}\n`;
          });
  const running = isHeld(turn) ? show(readEntry(turn)) : "free";
  process.stdout.write(`turn: ${running}\nwaiting: ${waiting.length}\n${waiting.join("")}`);
  return 0;
}

async function main(args: readonly string[]): Promise<number> {
  const [verb, ...rest] = args;
  const low = rest[0] === "--low";
  const command = low ? rest.slice(1) : rest;
  if (verb === "run" && command.length > 0) return new Run(command, low).start();
  if (verb === "status") {
    try {
      return status();
    } catch (error) {
      say(`no queue to read: ${messageOf(error)}`);
      return 1;
    }
  }
  say("usage: heavy.ts run [--low] <command> [args...] | status");
  return 2;
}

process.exit(await main(process.argv.slice(2)));
