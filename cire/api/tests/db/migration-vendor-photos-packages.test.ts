import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");

interface Price {
  minor: number | null;
  currency: string | null;
  kind: string | null;
}

let db: Database;
let position = 0;

beforeEach(() => {
  db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      db.exec(statement);
    }
  }
  db.exec(
    "INSERT INTO directory_vendors (id, name, created_at, updated_at) VALUES ('dv_a', 'A', 1, 1)",
  );
});

function insertPackage({ minor, currency, kind }: Price): void {
  position += 1;
  db.query(
    `INSERT INTO directory_vendor_packages
       (id, directory_vendor_id, name, price_minor, currency, price_kind, position)
     VALUES (?1, 'dv_a', 'Full day', ?2, ?3, ?4, ?5)`,
  ).run(`dvk_${position}`, minor, currency, kind, position);
}

const storedPrices = () =>
  db
    .query(
      "SELECT price_minor AS minor, currency, price_kind AS kind FROM directory_vendor_packages ORDER BY position",
    )
    .all();

const WHOLE_PRICES: readonly Price[] = [
  { minor: null, currency: null, kind: null },
  { minor: 0, currency: "AUD", kind: "from" },
  { minor: 12_000, currency: "AUD", kind: "per_person" },
  { minor: 250_000, currency: "JPY", kind: "fixed" },
];

describe("migration vendor_photos_packages", () => {
  it.each<Price>([
    { minor: 100, currency: null, kind: null },
    { minor: null, currency: "AUD", kind: null },
    { minor: null, currency: null, kind: "from" },
    { minor: 100, currency: "AUD", kind: null },
    { minor: 100, currency: null, kind: "from" },
    { minor: null, currency: "AUD", kind: "from" },
  ])("refuses a package with part of a price: %j", (price) => {
    expect(() => insertPackage(price)).toThrow("CHECK constraint failed");
    expect(storedPrices()).toEqual([]);
  });

  it("takes no price or a whole one of each kind, and refuses any other kind", () => {
    for (const price of WHOLE_PRICES) insertPackage(price);
    expect(() => insertPackage({ minor: 100, currency: "AUD", kind: "hourly" })).toThrow(
      "CHECK constraint failed",
    );
    expect(storedPrices()).toEqual([...WHOLE_PRICES]);
  });
});
