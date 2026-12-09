#!/usr/bin/env bun

import { posix } from "node:path";

type Members = readonly (readonly [string, unknown])[];

const membersOf = (value: unknown): Members | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : undefined;

const workspacesOf = (lockfile: Members): Members | undefined =>
  membersOf(lockfile.find(([key]) => key === "workspaces")?.[1]);

const VERSION_LINE = /^([ \t]*"version": )"[^"\n]*"(,?)$/gm;

const masked = (text: string): string => text.replace(VERSION_LINE, '$1"*"$2');

const withoutVersion = (members: Members): Members => members.filter(([key]) => key !== "version");

function manifestForm(text: string): string {
  const manifest = membersOf(JSON.parse(text));
  if (manifest === undefined) throw new TypeError("a package.json that is not an object");
  return JSON.stringify(withoutVersion(manifest));
}

function lockfileForm(text: string): string {
  const lockfile = membersOf(Bun.JSONC.parse(text));
  const workspaces = lockfile === undefined ? undefined : workspacesOf(lockfile);
  if (lockfile === undefined || workspaces === undefined) {
    throw new TypeError("a bun.lock with no workspaces object");
  }
  const entries = workspaces.map(([dir, entry]) => {
    const members = membersOf(entry);
    return [dir, members === undefined ? entry : withoutVersion(members)];
  });
  return JSON.stringify(
    lockfile.map(([key, value]) => [key, key === "workspaces" ? entries : value]),
  );
}

/** The workspace directories a bun.lock names; none when it is missing or does not parse. */
export function workspaceDirs(lockfile: string | undefined): ReadonlySet<string> {
  if (lockfile === undefined) return new Set();
  try {
    const parsed = membersOf(Bun.JSONC.parse(lockfile));
    const workspaces = parsed === undefined ? undefined : workspacesOf(parsed);
    return new Set((workspaces ?? []).map(([dir]) => dir));
  } catch {
    return new Set();
  }
}

/**
 * Whether the change to `path` from `before` to `after` (undefined where the
 * file does not exist) is one a release writes and no surface builds from.
 * `workspaces` holds the workspace directories at the later commit.
 */
export function versionOnly(
  path: string,
  before: string | undefined,
  after: string | undefined,
  workspaces: ReadonlySet<string>,
): boolean {
  const name = posix.basename(path);
  if (name === "CHANGELOG.md") {
    const dir = posix.dirname(path);
    return workspaces.has(dir === "." ? "" : dir);
  }
  const form = name === "package.json" ? manifestForm : path === "bun.lock" ? lockfileForm : null;
  if (form === null || before === undefined || after === undefined) return false;
  try {
    return masked(before) === masked(after) && form(before) === form(after);
  } catch {
    return false;
  }
}

/** One changed path, with the object each side holds; undefined where the side has none. */
export interface Change {
  readonly path: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
  /** False when either side is not a plain file's blob (a submodule). */
  readonly blobs: boolean;
}

const RAW_HEADER = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) [A-Z]\d*$/;
const GITLINK = "160000";
const absent = (oid: string): boolean => /^0+$/.test(oid);

function rawDiff(from: string, to: string, cwd: string): readonly Change[] | undefined {
  if (!/^[0-9a-f]{4,40}$/i.test(from) || !/^([0-9a-f]{4,40}|HEAD)$/i.test(to)) return undefined;
  const proc = Bun.spawnSync(
    ["git", "diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to, "--"],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  return proc.exitCode === 0 ? parseRawDiff(proc.stdout.toString()) : undefined;
}

/**
 * `git diff --raw -z` output as changes, in its order; undefined when any
 * part of it is not the shape git writes.
 */
export function parseRawDiff(output: string): readonly Change[] | undefined {
  const fields = output.split("\0");
  if (fields.at(-1) === "") fields.pop();
  if (fields.length % 2 !== 0) return undefined;
  const changes: Change[] = [];
  for (let at = 0; at < fields.length; at += 2) {
    const header = RAW_HEADER.exec(fields[at] ?? "");
    const path = fields[at + 1];
    if (header === null || path === undefined || path === "") return undefined;
    const [, beforeMode, afterMode, beforeOid = "", afterOid = ""] = header;
    changes.push({
      path,
      before: absent(beforeOid) ? undefined : beforeOid,
      after: absent(afterOid) ? undefined : afterOid,
      blobs: beforeMode !== GITLINK && afterMode !== GITLINK,
    });
  }
  return changes;
}

function readBlobs(names: readonly string[], cwd: string): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  if (names.length === 0) return texts;
  const proc = Bun.spawnSync(["git", "cat-file", "--batch"], {
    cwd,
    stdin: new TextEncoder().encode(`${names.join("\n")}\n`),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) return texts;
  const out = proc.stdout;
  let at = 0;
  for (const name of names) {
    const end = out.indexOf(10, at);
    if (end === -1) break;
    const header = /^[0-9a-f]{40,64} (\S+) (\d+)$/.exec(out.subarray(at, end).toString());
    if (header === null) {
      at = end + 1;
      continue;
    }
    const size = Number(header[2]);
    if (header[1] === "blob") texts.set(name, out.subarray(end + 1, end + 1 + size).toString());
    at = end + 1 + size + 1;
  }
  return texts;
}

/** What differs between a commit and `head`: the files kept, and those set aside. */
export interface Split {
  readonly kept: readonly string[];
  readonly setAside: readonly string[];
}

/**
 * The files that differ between a commit and `head`, split by `versionOnly`;
 * undefined when git cannot compare the two. Answers are kept per commit,
 * and file contents per object, across calls.
 */
export function splitDiff(head: string, cwd: string): (from: string) => Split | undefined {
  const answers = new Map<string, Split | undefined>();
  const texts = new Map<string, string | undefined>();
  const read = (names: readonly string[]): void => {
    const unread = [...new Set(names)].filter((name) => !texts.has(name));
    const found = readBlobs(unread, cwd);
    for (const name of unread) texts.set(name, found.get(name));
  };
  const headLockfile = `${head}:bun.lock`;
  let workspaces: ReadonlySet<string> | undefined;

  const split = (from: string): Split | undefined => {
    const changes = rawDiff(from, head, cwd);
    if (changes === undefined) return undefined;
    const compared = new Set(
      changes.filter(
        (c) => c.blobs && (posix.basename(c.path) === "package.json" || c.path === "bun.lock"),
      ),
    );
    read([
      ...[...compared].flatMap((c) => [c.before, c.after].filter((oid) => oid !== undefined)),
      ...(workspaces === undefined ? [headLockfile] : []),
    ]);
    workspaces ??= workspaceDirs(texts.get(headLockfile));
    const known = workspaces;
    const text = (oid: string | undefined): string | undefined | null =>
      oid === undefined ? undefined : (texts.get(oid) ?? null);
    const aside = (c: Change): boolean => {
      if (!c.blobs) return false;
      if (!compared.has(c)) return versionOnly(c.path, undefined, undefined, known);
      const before = text(c.before);
      const after = text(c.after);
      return before !== null && after !== null && versionOnly(c.path, before, after, known);
    };
    const kept: string[] = [];
    const setAside: string[] = [];
    for (const c of changes) (aside(c) ? setAside : kept).push(c.path);
    return { kept, setAside };
  };

  return (from) => {
    if (!answers.has(from)) answers.set(from, split(from));
    return answers.get(from);
  };
}

/** The files that differ between a commit and `head`, less those `versionOnly` sets aside. */
export function contentDiff(
  head: string,
  cwd: string,
): (from: string) => readonly string[] | undefined {
  const split = splitDiff(head, cwd);
  return (from) => split(from)?.kept;
}

if (import.meta.main) {
  const [from, to] = process.argv.slice(2);
  if (from === undefined || to === undefined) {
    process.stderr.write("usage: bun scripts/version-bump.ts <from-sha> <to-sha>\n");
    process.exit(2);
  }
  const split = splitDiff(to, process.cwd())(from);
  if (split === undefined) {
    process.stderr.write(`git cannot compare ${from} with ${to}\n`);
    process.exit(1);
  }
  const list = (files: readonly string[]) => files.map((file) => `  ${file}\n`).join("");
  process.stdout.write(
    `kept, for the surface map to judge (${split.kept.length}):\n${list(split.kept)}` +
      `set aside, a release's version bump (${split.setAside.length}):\n${list(split.setAside)}`,
  );
}
