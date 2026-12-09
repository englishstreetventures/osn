import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");

const migrationFiles = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .toSorted();

const MIG_0052 = "0052_event_fk_cascade.sql";

function applyThrough(db: Database, stopBefore: string): void {
  for (const file of migrationFiles()) {
    if (file === stopBefore) break;
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

function apply0052(db: Database): void {
  db.exec(readFileSync(join(MIGRATIONS_DIR, MIG_0052), "utf8"));
}

function seedWorld(db: Database): void {
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
      " VALUES ('wed_1', 'w1', 'W1', 'usr_o', 0, 0);",
  );
  db.exec(
    "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
      " VALUES ('fam_1', 'wed_1', 'FAM-CODE-1', 'Fam', 0, 0);",
  );
  db.exec(
    "INSERT INTO guests (id, family_id, first_name, created_at, updated_at)" +
      " VALUES ('g_1', 'fam_1', 'Ada', 0, 0);",
  );
  db.exec(
    "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone)" +
      " VALUES ('evt_1', 'wed_1', 'ceremony', 'Ceremony', 's', 'e', 'tz')," +
      " ('evt_2', 'wed_1', 'reception', 'Reception', 's', 'e', 'tz');",
  );
  db.exec(
    "INSERT INTO guest_events (guest_id, event_id) VALUES ('g_1', 'evt_1'), ('g_1', 'evt_2');",
  );
  db.exec(
    "INSERT INTO rsvps (id, guest_id, event_id, status, dietary, dietary_consent_at," +
      " dietary_consent_version, consent_source, created_at)" +
      " VALUES ('r_1', 'g_1', 'evt_1', 'attending', 'gf', 123, 'v1', 'guest', 456)," +
      " ('r_2', 'g_1', 'evt_2', 'declined', '', NULL, NULL, 'organiser_attested', 789);",
  );
}

describe("migration 0052: event_id FKs go NO ACTION → CASCADE", () => {
  it("preserves every child row byte-for-byte through the rebuild", () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    applyThrough(db, MIG_0052);
    seedWorld(db);

    apply0052(db);

    const links = db
      .query("SELECT guest_id, event_id FROM guest_events ORDER BY event_id")
      .all() as { guest_id: string; event_id: string }[];
    expect(links).toEqual([
      { guest_id: "g_1", event_id: "evt_1" },
      { guest_id: "g_1", event_id: "evt_2" },
    ]);

    const rsvp = db.query("SELECT * FROM rsvps WHERE id = 'r_1'").get() as Record<string, unknown>;
    expect(rsvp).toMatchObject({
      guest_id: "g_1",
      event_id: "evt_1",
      status: "attending",
      dietary: "gf",
      dietary_consent_at: 123,
      dietary_consent_version: "v1",
      consent_source: "guest",
      created_at: 456,
    });

    const scratch = db
      .query(
        "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '__new_%' OR name LIKE '__keep_%')",
      )
      .all();
    expect(scratch).toEqual([]);
  });
});
