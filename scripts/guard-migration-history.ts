#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { rebuildReason } from "./db-generate";
import { migrationStatements } from "./migration-files";

/**
 * Every directory a database is migrated from (Alchemy on dev and production,
 * Wrangler on local and staging databases), plus cire's archive, whose names
 * production's ledger holds; its `long-lived/` chain, which dev's and
 * production's ledgers hold by hash, sits under it and is guarded with it.
 */
export const MIGRATION_DIRS = [
  "cire/db/migrations",
  "cire/db/migrations-archive",
  "musubi/ai/migrations",
  "osn/db/drizzle",
  "pulse/db/drizzle",
  "shared/billing-worker/migrations",
  "zap/db/drizzle",
] as const;

const LIVE = "cire/db/migrations/";
const CHAIN = "cire/db/migrations-archive/long-lived/";

const NEW_MIGRATION = /^\d{14}_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

export type Change =
  | { readonly status: "A" | "M" | "D" | "T"; readonly path: string }
  | { readonly status: "R" | "C"; readonly from: string; readonly path: string };

/**
 * `git diff -z --name-status` output, renames and copies included. NUL-separated
 * because the default output quotes a path holding a tab, a quote or a byte
 * above 0x7F, and a quoted path would match no migration directory.
 */
export function parseNameStatus(output: string): Change[] {
  const fields = output.split("\0").filter((field) => field !== "");
  const lines: string[] = [];
  for (let i = 0; i < fields.length;) {
    const code = fields[i]!;
    const paths = code.startsWith("R") || code.startsWith("C") ? 2 : 1;
    lines.push([code, ...fields.slice(i + 1, i + 1 + paths)].join("\t"));
    i += 1 + paths;
  }
  return lines.map((line): Change => {
    const [code = "", first = "", second] = line.split("\t");
    const status = code[0];
    if ((status === "R" || status === "C") && second !== undefined) {
      return { status, from: first, path: second };
    }
    if (status === "A" || status === "M" || status === "D" || status === "T") {
      return { status, path: first };
    }
    throw new Error(`unreadable git diff line: ${line}`);
  });
}

function locate(path: string): { readonly dir: string; readonly rest: string } | null {
  for (const dir of MIGRATION_DIRS) {
    if (path.startsWith(`${dir}/`)) return { dir, rest: path.slice(dir.length + 1) };
  }
  return null;
}

const isHistory = (rest: string): boolean => rest.endsWith(".sql");

/** `git ls-tree -r` output: each path's mode, type and blob hash. */
export type Tree = ReadonlyMap<string, string>;

function parseTree(output: string): Tree {
  return new Map(
    output
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const tab = entry.indexOf("\t");
        return [entry.slice(tab + 1), entry.slice(0, tab)];
      }),
  );
}

export interface Options {
  readonly allowRewrite: boolean;
  /** The migration files the change merges into. */
  readonly base: Tree;
  /** The migration files after it. */
  readonly head: Tree;
}

function movedIntoChain(path: string, { base, head }: Options): boolean {
  const from = `${LIVE}${path.slice(CHAIN.length)}`;
  return !head.has(from) && base.has(from) && base.get(from) === head.get(path);
}

/** Why the changes cannot merge, one line each; empty when they can. */
export function refusals(
  changes: readonly Change[],
  read: (path: string) => string,
  options: Options,
): string[] {
  const reasons: string[] = [];
  const rewrite = (reason: string) => {
    if (!options.allowRewrite) reasons.push(`${reason} (only with the migrations:rewrite label)`);
  };
  const breakChain = (reason: string) => {
    reasons.push(
      `${reason}; dev's and production's ledgers hold the long-lived chain by name and hash, so no label allows this`,
    );
  };
  const inChain = (path: string) => path.startsWith(CHAIN) && isHistory(path);

  for (const change of changes) {
    if (change.status === "R" || change.status === "C") {
      const from = locate(change.from);
      const renamed = `${change.from} was renamed to ${change.path}`;
      if (change.status === "R" && inChain(change.from)) breakChain(renamed);
      else if (from && isHistory(from.rest)) rewrite(renamed);
    }
    const at = locate(change.path);
    if (!at) continue;
    const added = change.status === "A" || change.status === "R" || change.status === "C";
    if (!added && !isHistory(at.rest)) continue;
    if (added && !at.rest.includes("/") && !at.rest.endsWith(".sql")) continue;

    if (change.status === "M" || change.status === "T" || change.status === "D") {
      const done = change.status === "D" ? "deleted" : "edited";
      const refuse = inChain(change.path) ? breakChain : rewrite;
      refuse(`${change.path} was ${done} after it merged`);
      continue;
    }

    if (inChain(change.path) && !movedIntoChain(change.path, options)) {
      reasons.push(
        `${change.path} does not hold the bytes of a file this change moved out of ${LIVE} under the same name`,
      );
      continue;
    }

    if (at.dir === "cire/db/migrations-archive") {
      rewrite(`${change.path} was added to the archive, which only a squash does`);
      continue;
    }
    if (at.rest.includes("/")) {
      rewrite(
        `${change.path} is inside a directory; wrangler applies only files directly in ${at.dir}`,
      );
      continue;
    }
    if (!NEW_MIGRATION.test(at.rest)) {
      rewrite(`${change.path} is not named <YYYYMMDDHHMMSS>_<snake_name>.sql; use db:generate`);
      continue;
    }
    const sql = read(change.path);
    if (migrationStatements(sql).length === 0) {
      reasons.push(`${change.path} holds no statement for wrangler to run`);
      continue;
    }
    const rebuild = rebuildReason(sql);
    if (rebuild) rewrite(`${change.path}: ${rebuild}`);
  }
  return reasons;
}

function git(...args: string[]): string {
  const run = spawnSync("git", args, { encoding: "utf8" });
  if (run.status !== 0) {
    process.stderr.write(
      `::error::guard-migration-history: git ${args[0]} failed on HEAD^1 or HEAD; the checkout needs fetch-depth: 2. ${run.stderr.trim()}\n`,
    );
    process.exit(1);
  }
  return run.stdout;
}

const treeAt = (rev: string): Tree =>
  parseTree(git("ls-tree", "-r", "-z", "--full-tree", rev, "--", LIVE, CHAIN));

if (import.meta.main) {
  const allowRewrite = Bun.argv.slice(2).includes("--allow-rewrite");
  const changes = parseNameStatus(
    git("diff", "-z", "--name-status", "--find-renames", "HEAD^1", "HEAD"),
  );
  const reasons = refusals(changes, (path) => readFileSync(path, "utf8"), {
    allowRewrite,
    base: treeAt("HEAD^1"),
    head: treeAt("HEAD"),
  });
  for (const reason of reasons) {
    process.stderr.write(`::error::guard-migration-history: ${reason}\n`);
  }
  if (reasons.length === 0)
    process.stdout.write("guard-migration-history: no migration history rewritten\n");
  process.exit(reasons.length === 0 ? 0 : 1);
}
