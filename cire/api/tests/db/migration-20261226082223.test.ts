import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "db",
  "migrations-archive",
  "long-lived",
);
const MIG = "20261226082223_task_status_values.sql";
const REFUSED = "task status is not a known value";

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): Database {
  const db = new Database(":memory:");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(MIG);
  expect(cut).toBeGreaterThan(0);
  for (const file of chain.slice(0, cut)) apply(db, file);
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('w', 'w', 'W', 1, 1)",
  );
  return db;
}

const task = (db: Database, id: string, status: string) =>
  db
    .query(
      "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, status, created_at) VALUES (?1, 'w', 'T', '6m', ?2, 1)",
    )
    .run(id, status);
const setStatus = (db: Database, status: string) =>
  db.query("UPDATE tasks SET status = ?1").run(status);
const statuses = (db: Database) => db.query("SELECT status FROM tasks ORDER BY id").values().flat();

it("migration 20261226082223_task_status_values keeps a task from before it writable, and takes only open or done after", () => {
  const db = databaseBefore();
  task(db, "t1", "skipped");
  apply(db, MIG);
  setStatus(db, "skipped");
  expect(statuses(db)).toEqual(["skipped"]);
  expect(() => setStatus(db, "other")).toThrow(REFUSED);
  expect(() => task(db, "t2", "skipped")).toThrow(REFUSED);
  setStatus(db, "done");
  task(db, "t3", "open");
  expect(statuses(db)).toEqual(["done", "open"]);
});
