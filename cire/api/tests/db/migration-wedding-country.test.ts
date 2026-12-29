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
const UNKNOWN_STEP = "wedding onboarding step is not a known step";

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): { db: Database; migrate: () => void } {
  const chain = listMigrations(MIGRATIONS_DIR);
  const named = chain.filter((file) => file.endsWith("_wedding_country.sql"));
  expect(named).toHaveLength(1);
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of chain.slice(0, chain.indexOf(named[0]!))) apply(db, file);
  return { db, migrate: () => apply(db, named[0]!) };
}

function insertWedding(db: Database, id: string, columns: Record<string, string | null> = {}) {
  const row = { id, slug: id, display_name: id, created_at: 1, updated_at: 1, ...columns };
  const names = Object.keys(row);
  db.query(
    `INSERT INTO weddings (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
  ).run(...Object.values(row));
}

function migratedWedding(): Database {
  const { db, migrate } = databaseBefore();
  insertWedding(db, "wed");
  migrate();
  return db;
}

const read = (db: Database, id: string) =>
  db.query("SELECT country, onboarding_step AS step FROM weddings WHERE id = ?").get(id);

describe("the country a wedding is planned from", () => {
  it("is empty on a wedding from before the migration", () => {
    expect(read(migratedWedding(), "wed")).toEqual({ country: null, step: null });
  });

  it("is two capital letters or nothing, on insert and on update", () => {
    const db = migratedWedding();
    for (const country of ["", "A", "au", "Au", "AUS", "A1", " AU", "ÅX"]) {
      expect(() => insertWedding(db, "x", { country }), country).toThrow("weddings_country_ck");
      expect(
        () => db.query("UPDATE weddings SET country = ? WHERE id = 'wed'").run(country),
        country,
      ).toThrow("weddings_country_ck");
    }
    insertWedding(db, "new", { country: "GB" });
    db.exec("UPDATE weddings SET country = 'AU' WHERE id = 'wed'");
    expect([read(db, "new"), read(db, "wed")]).toEqual([
      { country: "GB", step: null },
      { country: "AU", step: null },
    ]);
    db.exec("UPDATE weddings SET country = NULL WHERE id = 'wed'");
    expect(read(db, "wed")).toEqual({ country: null, step: null });
  });
});

describe("the setup steps once the country page is one", () => {
  it("take country and every step before it, on insert and on update", () => {
    const db = migratedWedding();
    for (const step of ["partner", "country", "month", "size", "plan"]) {
      insertWedding(db, `new_${step}`, { onboarding_step: step });
      db.query("UPDATE weddings SET onboarding_step = ? WHERE id = 'wed'").run(step);
      expect([read(db, `new_${step}`), read(db, "wed")]).toEqual([
        { country: null, step },
        { country: null, step },
      ]);
    }
  });

  it("still refuse an unknown step, on insert and on update", () => {
    const db = migratedWedding();
    expect(() => insertWedding(db, "x", { onboarding_step: "later" })).toThrow(UNKNOWN_STEP);
    expect(() => db.exec("UPDATE weddings SET onboarding_step = 'later' WHERE id = 'wed'")).toThrow(
      UNKNOWN_STEP,
    );
  });

  it("leave a wedding already in setup on its page, and let it go on", () => {
    const { db, migrate } = databaseBefore();
    insertWedding(db, "wed", { onboarding_step: "month" });
    migrate();
    expect(read(db, "wed")).toEqual({ country: null, step: "month" });
    db.exec("UPDATE weddings SET onboarding_step = 'size' WHERE id = 'wed'");
    expect(read(db, "wed")).toEqual({ country: null, step: "size" });
  });
});
