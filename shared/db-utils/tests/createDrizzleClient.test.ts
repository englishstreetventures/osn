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
