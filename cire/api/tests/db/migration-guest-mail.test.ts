import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { GUEST_MAIL_KINDS } from "@cire/db";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");

const fileNamed = (name: string): string => {
  const file = listMigrations(MIGRATIONS_DIR).find((f) => f.endsWith(`_${name}.sql`));
  if (file === undefined) throw new Error(`no migration ${name}`);
  return file;
};

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(file: string): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const earlier of listMigrations(MIGRATIONS_DIR)) {
    if (earlier === file) break;
    apply(db, earlier);
  }
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_1', 'w', 'W', 1, 1)",
  );
  db.exec(
    "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_1', 'wed_1', 'P', 'F', 1, 1)",
  );
  db.exec(
    "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('gst_1', 'fam_1', 'A', 1, 1)",
  );
  return db;
}

const logRow = (db: Database, id: string, kind: string) =>
  db.exec(
    `INSERT INTO guest_comms_log (id, wedding_id, guest_id, kind, result, reason, via_account, created_at) VALUES ('${id}', 'wed_1', 'gst_1', '${kind}', 'skipped', 'repeat', 1, 7)`,
  );

describe("the migration that makes the list of guest emails that wait", () => {
  it("takes every kind of guest email, and no unknown one", () => {
    const file = fileNamed("guest_mail_waiting");
    const db = databaseBefore(file);
    apply(db, file);
    const wait = (kind: string) =>
      db.exec(
        `INSERT INTO guest_mail_waiting (guest_id, kind, saved_at, send_id, next_at, created_at) VALUES ('gst_1', '${kind}', 1, 's', 2, 1)`,
      );
    for (const kind of GUEST_MAIL_KINDS) wait(kind);
    expect(() => wait("newsletter")).toThrow("guest_mail_waiting_kind_ck");
  });
});

describe("the migration that lets the guest mail log take an address-saved email", () => {
  const file = fileNamed("guest_mail_address_saved");

  it("keeps every row and both indexes, and takes the new kind but no unknown one", () => {
    const db = databaseBefore(file);
    logRow(db, "gcl_1", "save_the_date");
    const before = db.query("SELECT * FROM guest_comms_log").all();
    const indexes =
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'guest_comms_log' AND sql IS NOT NULL ORDER BY name";
    const indexed = db.query(indexes).all();
    apply(db, file);
    expect(db.query("SELECT * FROM guest_comms_log").all()).toEqual(before);
    expect(db.query(indexes).all()).toEqual(indexed);
    logRow(db, "gcl_2", "address_saved");
    expect(() => logRow(db, "gcl_3", "newsletter")).toThrow("guest_comms_log_kind_ck");
    db.exec("DELETE FROM guests WHERE id = 'gst_1'");
    expect(db.query("SELECT count(*) AS n FROM guest_comms_log").get()).toEqual({ n: 0 });
  });
});
