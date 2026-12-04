/**
 * `createDrizzleClient` is the bun:sqlite constructor behind every `DbLive`
 * layer (`makeDbLive`), which the dev servers and seeds build. No test layer
 * goes through it — they open `:memory:` databases themselves — so these are
 * its only tests.
 *
 * What they pin: the handle writes to the file it was given, foreign keys are
 * enforced on it, and a write waits out another process's read lock. SQLite
 * leaves `foreign_keys` off by default while D1 enforces it, and a handle that
 * silently skips it lets an orphaning write pass locally and fail on deploy.
 */

import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { Context, Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDrizzleClient, driverErrorText, makeDbLive, type Db } from "../src/index";

const parents = sqliteTable("parents", {
  id: text("id").primaryKey(),
});

const children = sqliteTable("children", {
  id: text("id").primaryKey(),
  parentId: text("parent_id")
    .notNull()
    .references(() => parents.id),
});

const DDL = [
  "CREATE TABLE parents (id TEXT PRIMARY KEY)",
  "CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id))",
];

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "db-utils-client-"));
  dbPath = join(dir, "test.db");
  const setup = new Database(dbPath);
  for (const statement of DDL) setup.run(statement);
  setup.close();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("createDrizzleClient", () => {
  it("rejects a write that orphans a row", async () => {
    const db = await createDrizzleClient(dbPath);

    let thrown: unknown;
    try {
      db.insert(children).values({ id: "c1", parentId: "missing" }).run();
    } catch (error) {
      thrown = error;
    }

    expect(driverErrorText(thrown)).toMatch(/FOREIGN KEY constraint failed/);
  });

  it("creates the database file when none exists at the path", async () => {
    const freshPath = join(dir, "fresh.db");
    expect(existsSync(freshPath)).toBe(false);

    const db = await createDrizzleClient(freshPath);
    await db.run(sql`CREATE TABLE parents (id TEXT PRIMARY KEY)`);

    expect(existsSync(freshPath)).toBe(true);
  });

  it("writes to the file at the path it was given", async () => {
    const db = await createDrizzleClient(dbPath);
    await db.insert(parents).values({ id: "p1" }).run();

    const reader = new Database(dbPath, { readonly: true });
    const rows = reader.query("SELECT id FROM parents").all();
    reader.close();

    expect(rows).toEqual([{ id: "p1" }]);
  });

  // The stack's databases use the rollback journal, so a reader's lock refuses
  // a commit. Another process holds a read transaction for a second; a write
  // sent inside that second must wait for it rather than fail with `database is
  // locked`. A write sent after the second passes either way, so a slow machine
  // can only make this test weaker for one run, never red.
  it("waits out another process's read lock instead of failing at once", async () => {
    const db = await createDrizzleClient(dbPath);
    const lock = await holdReadLock(dbPath, 1_000);

    await db.insert(parents).values({ id: "p1" }).run();
    await lock.released;

    const reader = new Database(dbPath, { readonly: true });
    const rows = reader.query("SELECT id FROM parents").all();
    reader.close();
    expect(rows).toEqual([{ id: "p1" }]);
  });
});

/**
 * Starts a second process that opens `path`, begins a read transaction and
 * holds its lock for `holdMs`. Resolves once the lock is held; `released`
 * settles when the process has let it go and exited. The promise sits inside an
 * object because an async function that returns a promise waits for it.
 */
async function holdReadLock(
  path: string,
  holdMs: number,
): Promise<{ readonly released: Promise<void> }> {
  const script = [
    'const { Database } = require("bun:sqlite");',
    "const db = new Database(process.argv[1], { readonly: true });",
    'db.run("BEGIN");',
    'db.query("SELECT count(*) FROM parents").get();',
    'process.stdout.write("locked\\n");',
    `Bun.sleepSync(${holdMs});`,
    'db.run("COMMIT");',
    "db.close();",
  ].join(" ");
  const child = spawn(process.execPath, ["-e", script, path], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<void>((done, fail) => {
    child.once("exit", (code) =>
      code === 0 ? done() : fail(new Error(`lock holder exited ${code}`)),
    );
  });
  await new Promise<void>((locked, fail) => {
    child.stdout.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("locked")) locked();
    });
    exited.then(() => fail(new Error("lock holder exited before it held the lock")), fail);
  });
  return { released: exited };
}

describe("makeDbLive", () => {
  class TestDb extends Context.Service<TestDb, { readonly db: Db }>()("db-utils/tests/TestDb") {}

  it("builds a layer whose handle enforces foreign keys", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* TestDb;
      return yield* Effect.promise(async () =>
        db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`),
      );
    });

    const pragma = await Effect.runPromise(
      program.pipe(Effect.provide(makeDbLive(TestDb, () => dbPath))),
    );

    expect(pragma).toEqual([{ foreign_keys: 1 }]);
  });
});
