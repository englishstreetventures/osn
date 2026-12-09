import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");

const migrationFiles = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .toSorted();

function applyAllMigrations(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of migrationFiles()) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  return db;
}

describe("0041 directory browse indexes", () => {
  it("rejects a second CRM row for the same (wedding, directory listing)", () => {
    const db = applyAllMigrations();

    db.exec(
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at)" +
        " VALUES ('wed_x', 'wx', 'WX', 0, 0);",
    );

    db.exec(
      "INSERT INTO directory_vendors (id, name, listed, created_at, updated_at)" +
        " VALUES ('dv_1', 'Florist Co', 'listed', 0, 0);",
    );

    db.exec(
      "INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, created_at, updated_at)" +
        " VALUES ('v_1', 'wed_x', 'dv_1', 'Florist Co', 'florist', 0, 0);",
    );

    expect(() =>
      db.exec(
        "INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, created_at, updated_at)" +
          " VALUES ('v_2', 'wed_x', 'dv_1', 'Florist Co Dup', 'florist', 0, 0);",
      ),
    ).toThrow(/UNIQUE/i);

    db.close();
  });
});
