import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");

const fileNamed = (name: string): string => {
  const file = listMigrations(MIGRATIONS_DIR).find((f) => f.endsWith(`_${name}.sql`));
  if (file === undefined) throw new Error(`no migration ${name}`);
  return file;
};

const DROP = fileNamed("drop_email_confirmations");

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function seeded(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const earlier of listMigrations(MIGRATIONS_DIR)) {
    if (earlier === DROP) break;
    apply(db, earlier);
  }
  db.exec(`
    INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed_1', 'w', 'W', 1, 1);
    INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_1', 'wed_1', 'P', 'F', 1, 1);
    INSERT INTO guests (id, family_id, first_name, created_at, updated_at, email, email_source, email_consent_at, email_consent_version, email_hash, email_confirm_after) VALUES
      ('gst_1', 'fam_1', 'Ada', 1, 1, 'ada@example.test', 'guest', 2, 'v', 'hash_1', 3);
    INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES ('evt_1', 'wed_1', 'e', 'E', '2027-01-01T10:00', '2027-01-01T11:00', 'UTC');
    INSERT INTO rsvps (id, guest_id, event_id, status, created_at) VALUES ('rsvp_1', 'gst_1', 'evt_1', 'attending', 4);
    INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at) VALUES
      ('gal_1', 'gst_1', 'fam_1', 'wed_1', 'acc_1', 'usr_1', 5, 5);
    INSERT INTO email_confirmations (wedding_id, email_hash, confirmed_at) VALUES ('wed_1', 'hash_1', 6);
  `);
  return db;
}

type Row = Record<string, unknown>;

const guests = (db: Database) => db.query<Row, []>("SELECT * FROM guests ORDER BY id").all();
const theirs = (db: Database) => ({
  rsvps: db.query("SELECT * FROM rsvps").all(),
  links: db.query("SELECT * FROM guest_account_links").all(),
});
const objects = (db: Database) =>
  db.query<{ name: string }, []>("SELECT name FROM sqlite_master ORDER BY name").values().flat();
const columns = (db: Database) =>
  db.query("SELECT name FROM pragma_table_info('guests')").values().flat();

describe("the migration that drops what guest email confirmation left behind", () => {
  it("takes the column and the table, and no other schema object", () => {
    const db = seeded();
    const before = objects(db);
    apply(db, DROP);
    expect(columns(db)).not.toContain("email_confirm_after");
    expect(objects(db)).toEqual(
      before.filter(
        (name) =>
          name !== "email_confirmations" && name !== "sqlite_autoindex_email_confirmations_1",
      ),
    );
  });

  it("keeps the guest, their reply and their account link but for the dropped column", () => {
    const db = seeded();
    const guestsBefore = guests(db).map(({ email_confirm_after: _dropped, ...rest }) => rest);
    const theirsBefore = theirs(db);
    apply(db, DROP);
    expect(guests(db)).toEqual(guestsBefore);
    expect(theirs(db)).toEqual(theirsBefore);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("then takes a guest insert, update and delete, and a wedding delete", () => {
    const db = seeded();
    apply(db, DROP);
    db.exec(
      "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('gst_2', 'fam_1', 'B', 7, 7)",
    );
    db.exec("UPDATE guests SET email = 'b@example.test', updated_at = 8 WHERE id = 'gst_2'");
    db.exec("DELETE FROM guests WHERE id = 'gst_1'");
    expect(theirs(db)).toEqual({ rsvps: [], links: [] });
    db.exec("DELETE FROM weddings WHERE id = 'wed_1'");
    expect(guests(db)).toEqual([]);
  });
});
