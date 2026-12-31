import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { listMigrations } from "../../../../scripts/migration-files";
import { applyMigration, fileNamed, MIGRATIONS_DIR } from "../test-helpers/live-migrations";

const DROP = fileNamed("drop_task_assigned_host");

// WARNING: keep the transaction; outside one bun:sqlite obeys PRAGMA foreign_keys=OFF, D1 does not.
const applyDrop = (db: Database) => db.transaction(() => applyMigration(db, DROP))();

function seeded(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const earlier of listMigrations(MIGRATIONS_DIR)) {
    if (earlier === DROP) break;
    applyMigration(db, earlier);
  }
  db.exec(`
    INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_1', 'w', 'W', 1, 1);
    INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES
      ('whost_owner', 'wed_1', 'usr_a', 'usr_a', 'owner', 1),
      ('whost_ed', 'wed_1', 'usr_ed', 'usr_a', 'editor', 1);
    INSERT INTO tasks (id, wedding_id, title, notes, timeframe_bucket, due_at, sort_order, created_at, assigned_host_id) VALUES
      ('tsk_ed', 'wed_1', 'Book the venue', 'Call first', '12m', '2027-01-01', 3, 1, 'whost_ed'),
      ('tsk_none', 'wed_1', 'Send thanks', NULL, 'after', NULL, 0, 1, NULL);
    INSERT INTO task_assignees (task_id, host_id, wedding_id, assigned_at) VALUES
      ('tsk_ed', 'whost_ed', 'wed_1', 7);
  `);
  return db;
}

type Row = Record<string, unknown>;

const tasks = (db: Database) => db.query<Row, []>("SELECT * FROM tasks ORDER BY id").all();
const holders = (db: Database) =>
  db.query("SELECT * FROM task_assignees ORDER BY task_id, host_id").all();
const objects = (db: Database) =>
  db.query<{ name: string }, []>("SELECT name FROM sqlite_master ORDER BY name").values().flat();
const columns = (db: Database) =>
  db.query("SELECT name FROM pragma_table_info('tasks')").values().flat();

describe("the migration that drops a task's single assignee", () => {
  it("takes the column and its index, and no other schema object", () => {
    const db = seeded();
    const before = objects(db);
    applyDrop(db);
    expect(columns(db)).not.toContain("assigned_host_id");
    expect(objects(db)).toEqual(before.filter((name) => name !== "tasks_assigned_host_idx"));
  });

  it("keeps every task and holder row but for the dropped column", () => {
    const db = seeded();
    const tasksBefore = tasks(db).map(({ assigned_host_id: _dropped, ...rest }) => rest);
    const holdersBefore = holders(db);
    applyDrop(db);
    expect(tasks(db)).toEqual(tasksBefore);
    expect(holders(db)).toEqual(holdersBefore);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
