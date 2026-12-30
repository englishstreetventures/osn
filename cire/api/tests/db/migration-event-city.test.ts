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

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function insertEvent(db: Database, id: string, columns: Record<string, string | null> = {}): void {
  const row = {
    id,
    wedding_id: "wed",
    slug: id,
    name: id,
    start_at: "2026-11-20T16:00:00+11:00",
    end_at: "",
    timezone: "Australia/Sydney",
    ...columns,
  };
  const names = Object.keys(row);
  db.query(
    `INSERT INTO events (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
  ).run(...Object.values(row));
}

function migratedWithOneEvent(): Database {
  const chain = listMigrations(MIGRATIONS_DIR);
  const named = chain.filter((file) => file.endsWith("_event_city.sql"));
  expect(named).toHaveLength(1);
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of chain.slice(0, chain.indexOf(named[0]!))) apply(db, file);
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed', 'wed', 'wed', 1, 1)",
  );
  insertEvent(db, "before");
  apply(db, named[0]!);
  return db;
}

const read = (db: Database, id: string) =>
  db.query("SELECT city, country FROM events WHERE id = ?").get(id);

describe("the city an event is in", () => {
  it("is empty on an event from before the migration", () => {
    expect(read(migratedWithOneEvent(), "before")).toEqual({ city: null, country: null });
  });

  it("is empty on an event the running Worker adds, which names neither column", () => {
    const db = migratedWithOneEvent();
    insertEvent(db, "old_worker");
    expect(read(db, "old_worker")).toEqual({ city: null, country: null });
  });

  it("is set with its country, or not at all", () => {
    const db = migratedWithOneEvent();
    const update = db.query("UPDATE events SET city = ?, country = ? WHERE id = 'before'");
    for (const [city, country, constraint] of [
      ["Jaipur", null, "events_city_country_ck"],
      [null, "IN", "events_city_country_ck"],
      ["", "AU", "events_city_country_ck"],
      [" ", "AU", "events_city_country_ck"],
      ["Sydney", "au", "events_country_ck"],
      ["Sydney", "AUS", "events_country_ck"],
    ] as const) {
      expect(() => insertEvent(db, "x", { city, country }), `${city} ${country}`).toThrow(
        constraint,
      );
      expect(() => update.run(city, country), `${city} ${country}`).toThrow(constraint);
    }
    insertEvent(db, "new", { city: "Jaipur", country: "IN" });
    update.run("Sydney", "AU");
    expect([read(db, "new"), read(db, "before")]).toEqual([
      { city: "Jaipur", country: "IN" },
      { city: "Sydney", country: "AU" },
    ]);
    update.run(null, null);
    expect(read(db, "before")).toEqual({ city: null, country: null });
  });
});
