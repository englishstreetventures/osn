import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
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
const MIG = "20261215092243_rsvp_value_sets.sql";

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
  return db;
}

const reply = (db: Database, id: string, status: string | null, source: string | null) =>
  db
    .query(
      "INSERT INTO rsvps (id, guest_id, event_id, status, consent_source, created_at) VALUES (?1, ?1, 'evt', ?2, ?3, 1) ON CONFLICT (guest_id, event_id) DO UPDATE SET status = excluded.status, consent_source = excluded.consent_source",
    )
    .run(id, status, source);

describe("migration 20261215092243_rsvp_value_sets", () => {
  it("takes each status and consent source a reply can have, and refuses any other on insert and on update", () => {
    const db = databaseBefore();
    apply(db, MIG);
    const statuses = ["attending", "declined", "maybe"];
    const sources = ["guest", "organiser_attested", "inviter_attested"];
    for (const status of statuses) for (const source of sources) reply(db, "r1", status, source);

    for (const id of ["r1", "r2"]) {
      expect(() => reply(db, id, "coming", "guest")).toThrow("rsvp status is not a known value");
      expect(() => reply(db, id, "maybe", "host")).toThrow(
        "rsvp consent source is not a known value",
      );
    }
    for (const [column, value, message] of [
      ["status", "coming", "rsvp status is not a known value"],
      ["consent_source", "host", "rsvp consent source is not a known value"],
    ] as const) {
      expect(() => db.query(`UPDATE rsvps SET ${column} = ?`).run(value)).toThrow(message);
    }
    expect(db.query("SELECT id, status, consent_source FROM rsvps").all()).toEqual([
      { id: "r1", status: "maybe", consent_source: "inviter_attested" },
    ]);
  });

  it("leaves NULL to the column's own constraint, whose error the save's guards read", () => {
    const db = databaseBefore();
    apply(db, MIG);
    expect(() => reply(db, "r1", null, "guest")).toThrow(
      "NOT NULL constraint failed: rsvps.status",
    );
    reply(db, "r1", "attending", "guest");
    expect(() => db.query("UPDATE rsvps SET consent_source = NULL").run()).toThrow(
      "NOT NULL constraint failed: rsvps.consent_source",
    );
  });

  it("keeps a reply from before it as it is, and lets a write that does not change the value through", () => {
    const db = databaseBefore();
    reply(db, "r1", "coming", "host");
    apply(db, MIG);
    db.query("UPDATE rsvps SET dietary = 'Halal', status = status, consent_source = 'host'").run();
    expect(db.query("SELECT status, consent_source, dietary FROM rsvps").all()).toEqual([
      { status: "coming", consent_source: "host", dietary: "Halal" },
    ]);
    expect(() => db.query("UPDATE rsvps SET status = 'going'").run()).toThrow(
      "rsvp status is not a known value",
    );
  });
});
