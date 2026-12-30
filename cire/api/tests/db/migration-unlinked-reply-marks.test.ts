import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");

function migration(): string {
  const file = listMigrations(MIGRATIONS_DIR).find((f) => f.endsWith("_unlinked_reply_marks.sql"));
  if (file === undefined) throw new Error("no migration unlinked_reply_marks");
  return file;
}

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
  return db;
}

function seed(db: Database): void {
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_1', 'w', 'W', 1, 1)",
  );
  db.exec(
    "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES ('evt_1', 'wed_1', 'c', 'C', '2027-01-01T10:00', '2027-01-01T11:00', 'UTC', 0)",
  );
  db.exec(
    "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_1', 'wed_1', 'P', 'F', 1, 1)",
  );
  for (const id of ["linked", "unlinked", "by_linked", "by_unlinked", "by_none", "unmarked"]) {
    db.exec(
      `INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('${id}', 'fam_1', 'A', 1, 1)`,
    );
  }
  db.exec(
    "INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at) VALUES ('gal_1', 'linked', 'fam_1', 'wed_1', 'acc_1', 'usr_1', 1, 1)",
  );
  const reply = (guest: string, sender: string | null, mark: number) =>
    db.exec(
      `INSERT INTO rsvps (id, guest_id, event_id, status, created_at, submitted_by_guest_id, submitted_via_link) VALUES ('rsvp_${guest}', '${guest}', 'evt_1', 'attending', 1, ${sender === null ? "NULL" : `'${sender}'`}, ${mark})`,
    );
  reply("by_linked", "linked", 1);
  reply("by_unlinked", "unlinked", 1);
  reply("by_none", null, 1);
  reply("unmarked", "linked", 0);
}

const marks = (db: Database) =>
  Object.fromEntries(
    db
      .query<{ guest_id: string; submitted_via_link: number }, []>(
        "SELECT guest_id, submitted_via_link FROM rsvps",
      )
      .all()
      .map((r) => [r.guest_id, r.submitted_via_link]),
  );

const rows = (db: Database) => db.query("SELECT * FROM rsvps ORDER BY id").all();

describe("the migration that clears the signed-in mark where no link names the sender", () => {
  const cleared = (): Database => {
    const file = migration();
    const db = databaseBefore(file);
    seed(db);
    apply(db, file);
    return db;
  };

  it("clears a marked reply whose sender has no link", () => {
    expect(marks(cleared()).by_unlinked).toBe(0);
  });

  it("clears a marked reply with no sender", () => {
    expect(marks(cleared()).by_none).toBe(0);
  });

  it("keeps a marked reply whose sender is still linked, though its guest has no link", () => {
    expect(marks(cleared()).by_linked).toBe(1);
  });

  it("changes no other column or row, and nothing on a second run", () => {
    const file = migration();
    const db = databaseBefore(file);
    seed(db);
    const before = rows(db) as { id: string; submitted_via_link: number }[];
    apply(db, file);
    const after = rows(db);
    expect(after).toEqual(
      before.map((r) =>
        r.id === "rsvp_by_unlinked" || r.id === "rsvp_by_none"
          ? Object.assign({}, r, { submitted_via_link: 0 })
          : r,
      ),
    );
    apply(db, file);
    expect(rows(db)).toEqual(after);
  });

  it("runs on an empty database", () => {
    const file = migration();
    const db = databaseBefore(file);
    apply(db, file);
    expect(rows(db)).toEqual([]);
  });
});
