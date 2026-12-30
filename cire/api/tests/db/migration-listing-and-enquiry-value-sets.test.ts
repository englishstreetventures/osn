import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { createDb } from "../../src/db/setup";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const NAME = "_listing_and_enquiry_value_sets.sql";

function apply(db: Database, files: readonly string[]): void {
  for (const file of files) {
    for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
      db.exec(statement);
    }
  }
}

function splitChain(): { before: string[]; itself: string } {
  const chain = listMigrations(MIGRATIONS_DIR);
  const at = chain.findIndex((file) => file.endsWith(NAME));
  expect(at).toBeGreaterThan(0);
  return { before: chain.slice(0, at), itself: chain[at]! };
}

function migrated(): Database {
  const db = new Database(":memory:");
  apply(db, listMigrations(MIGRATIONS_DIR));
  return db;
}

function parents(db: Database): void {
  db.exec(`
    INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed', 'wed', 'W', 1, 1);
    INSERT INTO vendors (id, wedding_id, name, category, created_at, updated_at) VALUES ('ven', 'wed', 'V', 'music', 1, 1);
  `);
}

interface Column {
  name: string;
  values: readonly string[];
  refusal: string;
  add: (db: Database, id: string, value: string) => void;
  set: (db: Database, value: string) => void;
  touch: string;
  read: (db: Database) => unknown[];
}

const COLUMNS: readonly Column[] = [
  {
    name: "directory_vendors.listed",
    values: ["draft", "live"],
    refusal: "listing state is not a known value",
    add: (db, id, value) =>
      db
        .query(
          "INSERT INTO directory_vendors (id, name, listed, created_at, updated_at) VALUES (?1, 'V', ?2, 1, 1)",
        )
        .run(id, value),
    set: (db, value) => db.query("UPDATE directory_vendors SET listed = ?1").run(value),
    touch: "UPDATE directory_vendors SET name = 'Renamed', updated_at = 2",
    read: (db) => db.query("SELECT listed FROM directory_vendors ORDER BY id").values().flat(),
  },
  {
    name: "vendor_enquiries.status",
    values: ["open", "quoted", "closed"],
    refusal: "enquiry status is not a known value",
    add: (db, id, value) =>
      db
        .query(
          `INSERT INTO vendor_enquiries
             (id, wedding_id, directory_vendor_id, vendor_id, status, created_by, last_message_at, created_at, updated_at)
           VALUES (?1, 'wed', ?1, 'ven', ?2, 'usr', 1, 1, 1)`,
        )
        .run(id, value),
    set: (db, value) => db.query("UPDATE vendor_enquiries SET status = ?1").run(value),
    touch: "UPDATE vendor_enquiries SET pending_body = 'Hello', updated_at = 2",
    read: (db) => db.query("SELECT status FROM vendor_enquiries ORDER BY id").values().flat(),
  },
];

const SURFACES: readonly [string, () => Database][] = [
  ["the migrations", migrated],
  ["the test tables", () => createDb(":memory:").$client],
];

describe.each(COLUMNS)("$name", ({ values, refusal, add, set, touch, read }) => {
  it.each(SURFACES)("takes its own values and no other, in %s", (_, open) => {
    const db = open();
    parents(db);
    values.forEach((value, n) => add(db, `row_${n}`, value));
    expect(read(db)).toEqual([...values]);
    for (const wrong of ["Live", "sent", "", values[0]!.toUpperCase()]) {
      expect(() => add(db, "row_wrong", wrong)).toThrow(refusal);
      expect(() => set(db, wrong)).toThrow(refusal);
    }
    expect(read(db)).toEqual([...values]);
    for (const value of values) {
      set(db, value);
      expect(new Set(read(db))).toEqual(new Set([value]));
    }
  });

  it("leaves a row from before the migration readable, and writable in every other column", () => {
    const db = new Database(":memory:");
    const { before, itself } = splitChain();
    apply(db, before);
    parents(db);
    add(db, "row_old", "unheard");
    apply(db, [itself]);
    db.exec(touch);
    set(db, "unheard");
    expect(read(db)).toEqual(["unheard"]);
    set(db, values[0]!);
    expect(() => set(db, "unheard")).toThrow(refusal);
    expect(read(db)).toEqual([values[0]!]);
  });
});
