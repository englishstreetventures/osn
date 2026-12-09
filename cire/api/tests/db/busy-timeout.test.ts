import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDb } from "../../src/db/setup";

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
