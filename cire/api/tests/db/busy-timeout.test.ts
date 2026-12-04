import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDb } from "../../src/db/setup";

// The local server opens its database file with `createDb`, and the E2E stack's
// fixtures read and write that file from other processes. Local files use the
// rollback journal, so a reader's lock refuses a commit; a write sent while
// another process holds a read transaction must wait for it rather than fail
// with `database is locked`. The holder keeps its lock for a second and the
// write is sent inside that second. A write sent after the second passes either
// way, so a slow machine can only make this test weaker for one run, never red.

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cire-busy-timeout-"));
  dbPath = join(dir, "cire.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("createDb on a file", () => {
  it("waits out another process's read lock instead of failing at once", async () => {
    const db = createDb(dbPath);
    db.$client.run("CREATE TABLE probe (id TEXT PRIMARY KEY)");
    const lock = await holdReadLock(dbPath, 1_000);

    db.$client.run("INSERT INTO probe (id) VALUES ('p1')");
    await lock.released;

    const reader = new Database(dbPath, { readonly: true });
    const rows = reader.query("SELECT id FROM probe").all();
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
    'db.query("SELECT count(*) FROM probe").get();',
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
