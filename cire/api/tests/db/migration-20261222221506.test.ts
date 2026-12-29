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
const MIG = "20261222221506_code_style_and_household_kind_values.sql";

const STYLE_REFUSED = "wedding code style is not a known value";
const KIND_REFUSED = "household kind is not a known value";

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

const wedding = (db: Database, id: string, codeStyle: string | null) =>
  db
    .query(
      "INSERT INTO weddings (id, slug, display_name, code_style, created_at, updated_at) VALUES (?1, ?1, 'W', ?2, 1, 1)",
    )
    .run(id, codeStyle);

const household = (db: Database, id: string, kind: string | null) =>
  db
    .query(
      "INSERT INTO families (id, wedding_id, public_id, family_name, kind, created_at, updated_at) VALUES (?1, 'w', ?1, 'H', ?2, 1, 1)",
    )
    .run(id, kind);

const values = (db: Database) => ({
  styles: db.query("SELECT code_style FROM weddings ORDER BY id").values().flat(),
  kinds: db.query("SELECT kind FROM families ORDER BY id").values().flat(),
});

describe("migration 20261222221506_code_style_and_household_kind_values", () => {
  it("takes each code style and household kind cire writes, and refuses any other on insert and on update", () => {
    const db = databaseBefore();
    apply(db, MIG);
    wedding(db, "w", "secure");
    wedding(db, "w2", "simple");
    household(db, "f1", "guest");
    household(db, "f2", "host");

    expect(() => wedding(db, "w3", "plain")).toThrow(STYLE_REFUSED);
    expect(() => household(db, "f3", "vendor")).toThrow(KIND_REFUSED);
    expect(() => db.query("UPDATE weddings SET code_style = 'Secure'").run()).toThrow(
      STYLE_REFUSED,
    );
    expect(() => db.query("UPDATE families SET kind = '' WHERE id = 'f1'").run()).toThrow(
      KIND_REFUSED,
    );
    expect(values(db)).toEqual({ styles: ["secure", "simple"], kinds: ["guest", "host"] });

    db.query("UPDATE weddings SET code_style = 'simple' WHERE id = 'w'").run();
    db.query("UPDATE families SET kind = 'guest' WHERE id = 'f2'").run();
    expect(values(db)).toEqual({ styles: ["simple", "simple"], kinds: ["guest", "guest"] });
  });

  it("leaves NULL to each column's own constraint", () => {
    const db = databaseBefore();
    apply(db, MIG);
    wedding(db, "w", "secure");
    household(db, "f1", "guest");
    expect(() => wedding(db, "w2", null)).toThrow(
      "NOT NULL constraint failed: weddings.code_style",
    );
    expect(() => household(db, "f2", null)).toThrow("NOT NULL constraint failed: families.kind");
    expect(() => db.query("UPDATE weddings SET code_style = NULL").run()).toThrow(
      "NOT NULL constraint failed: weddings.code_style",
    );
    expect(() => db.query("UPDATE families SET kind = NULL").run()).toThrow(
      "NOT NULL constraint failed: families.kind",
    );
  });

  it("keeps a row from before it as it is, and lets a write that does not change the value through", () => {
    const db = databaseBefore();
    wedding(db, "w", "plain");
    household(db, "f1", "vendor");
    apply(db, MIG);
    db.query("UPDATE weddings SET display_name = 'W2', code_style = code_style").run();
    db.query("UPDATE families SET family_name = 'H2', kind = 'vendor'").run();
    expect(values(db)).toEqual({ styles: ["plain"], kinds: ["vendor"] });
    expect(() => db.query("UPDATE weddings SET code_style = 'fancy'").run()).toThrow(STYLE_REFUSED);
    expect(() => db.query("UPDATE families SET kind = 'planner'").run()).toThrow(KIND_REFUSED);
  });
});
