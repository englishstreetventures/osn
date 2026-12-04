import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { errorClasses } from "../../src/lib/error-classes";
import { makeAppRunner } from "../../src/lib/route-runtime";

// `errorClasses` names a failure in a log line without its text: the class of
// each error on the chain and the first code-shaped `code`. The failures here
// are real bun:sqlite ones, raised by a trigger that refuses every insert.

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "error-classes-"));
  dbPath = join(dir, "test.db");
  const setup = new Database(dbPath);
  setup.run("CREATE TABLE t (id TEXT PRIMARY KEY)");
  setup.run(
    "CREATE TRIGGER refuse BEFORE INSERT ON t BEGIN SELECT RAISE(ABORT, 'refused by test'); END",
  );
  setup.close();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The error a drizzle write throws when the trigger refuses it. */
async function refusedWriteError(): Promise<unknown> {
  const db = drizzle({ client: new Database(dbPath) });
  try {
    await db.run(sql`INSERT INTO t (id) VALUES ('a')`);
    return undefined;
  } catch (error) {
    return error;
  } finally {
    db.$client.close();
  }
}

describe("errorClasses", () => {
  it("names each class on a driver failure's chain and its SQLite code, not its text", async () => {
    const driverError = await refusedWriteError();
    const routeError = new Error("DB error upserting service_account_keys", {
      cause: driverError,
    });

    const named = errorClasses(routeError);

    expect(named).toEqual({
      error_class: "Error > DrizzleQueryError > SQLiteError",
      error_code: "SQLITE_CONSTRAINT_TRIGGER",
    });
    expect(JSON.stringify(named)).not.toMatch(/refused|upserting|INSERT/);
  });

  it("ends on a cause chain that loops back on itself", () => {
    const outer = new Error("outer");
    const inner = new TypeError("inner");
    outer.cause = inner;
    inner.cause = outer;

    expect(errorClasses(outer)).toEqual({ error_class: "Error > TypeError" });
  });

  it("writes `?` for a name and skips a code that could carry text, and names a thrown value by its type", () => {
    const outer = Object.assign(new Error("outer"), { code: "refused by test" });
    outer.name = "refused for user@example.com";
    const middle = Object.assign(new Error("middle"), { code: 42 });
    const inner = Object.assign(new Error("inner"), { code: "SQLITE_BUSY" });
    outer.cause = middle;
    middle.cause = inner;

    const named = errorClasses(outer);

    expect(named).toEqual({ error_class: "? > Error > Error", error_code: "SQLITE_BUSY" });
    expect(JSON.stringify(named)).not.toMatch(/refused|example\.com/);
    expect(errorClasses("refused by test")).toEqual({ error_class: "string" });
  });

  it("names a defect's classes through the request runner's opaque wrapper", async () => {
    const driverError = await refusedWriteError();
    const { run } = makeAppRunner(undefined, Layer.empty);

    const thrown = await run(Effect.die(driverError)).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(errorClasses(thrown)).toEqual({
      error_class: "OpaqueDefect > DrizzleQueryError > SQLiteError",
      error_code: "SQLITE_CONSTRAINT_TRIGGER",
    });
  });
});
