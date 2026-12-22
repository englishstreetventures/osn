import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { listMigrations, migrationStatements } from "../../../scripts/migration-files";

const MIGRATIONS_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "drizzle");
const NAME_END = "_users_main_is_oldest.sql";

function apply(db: Database, file: string) {
  for (const stmt of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.run(stmt);
  }
}

function before(): { db: Database; file: string } {
  const db = new Database(":memory:");
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    if (file.endsWith(NAME_END)) return { db, file };
    apply(db, file);
  }
  throw new Error(`no migration ends in ${NAME_END}`);
}

function account(db: Database, id: string, profiles: [id: string, isDefault: 0 | 1, at: number][]) {
  db.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
    [id, `${id}@example.com`, `pk_${id}`],
  );
  for (const [profileId, isDefault, at] of profiles) {
    db.run(
      "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [profileId, id, profileId, isDefault, at, at],
    );
  }
}

function defaults(db: Database, accountId: string) {
  const rows = db
    .query("SELECT id, is_default FROM users WHERE account_id = ? ORDER BY id")
    .all(accountId) as { id: string; is_default: number }[];
  return Object.fromEntries(rows.map((r) => [r.id, r.is_default]));
}

const rowsOf = (db: Database, accountId: string) =>
  db.query("SELECT * FROM users WHERE account_id = ? ORDER BY id").all(accountId);

describe("the main-is-oldest migration", () => {
  it("moves the main mark to the account's oldest profile, and to the lowest id of two as old", () => {
    const { db, file } = before();
    account(db, "acc_newer", [
      ["usr_newer_main", 1, 20],
      ["usr_newer_oldest", 0, 10],
      ["usr_newer_middle", 0, 15],
    ]);
    account(db, "acc_tie", [
      ["usr_tie_b", 1, 10],
      ["usr_tie_a", 0, 10],
    ]);

    apply(db, file);

    expect(defaults(db, "acc_newer")).toEqual({
      usr_newer_main: 0,
      usr_newer_middle: 0,
      usr_newer_oldest: 1,
    });
    expect(defaults(db, "acc_tie")).toEqual({ usr_tie_a: 1, usr_tie_b: 0 });
  });

  it("changes nothing on an account whose main profile is its oldest", () => {
    const { db, file } = before();
    account(db, "acc_right", [
      ["usr_right_z", 1, 10],
      ["usr_right_a", 0, 30],
    ]);
    account(db, "acc_one", [["usr_one", 1, 40]]);
    const right = rowsOf(db, "acc_right");
    const one = rowsOf(db, "acc_one");

    apply(db, file);

    expect(rowsOf(db, "acc_right")).toEqual(right);
    expect(rowsOf(db, "acc_one")).toEqual(one);
  });
});
