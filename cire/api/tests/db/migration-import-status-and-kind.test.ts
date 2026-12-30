import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BOOTSTRAP_WEDDING_ID, imports } from "@cire/db";
import { sql } from "drizzle-orm";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { createDb, seedDb } from "../../src/db/setup";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const REFUSED = {
  status: "import status is not a known value",
  kind: "import kind is not a known value",
} as const;

type Column = keyof typeof REFUSED;

const migration = (): string => {
  const file = listMigrations(MIGRATIONS_DIR).find((name) =>
    name.endsWith("_import_status_and_kind_values.sql"),
  );
  if (!file) throw new Error("the migration is not in the chain");
  return file;
};

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): Database {
  const db = new Database(":memory:");
  const chain = listMigrations(MIGRATIONS_DIR);
  for (const file of chain.slice(0, chain.indexOf(migration()))) apply(db, file);
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('w', 'w', 'W', 1, 1)",
  );
  return db;
}

const change = (db: Database, id: string, status: string, kind: string) =>
  db
    .query(
      "INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status, kind) VALUES (?1, 'w', 1, 'csv', 'e', 'g', '{}', ?2, ?3)",
    )
    .run(id, status, kind);
const set = (db: Database, column: Column | "summary", value: string) =>
  db.query(`UPDATE imports SET ${column} = ?1 WHERE id = 'old'`).run(value);
const stored = (db: Database) =>
  db.query("SELECT id, status, kind, summary FROM imports ORDER BY id").values();

describe("the migration that holds a change's status and kind", () => {
  it("keeps a row from before it writable, and lets it move only to a listed value", () => {
    const db = databaseBefore();
    change(db, "old", "queued", "sheet");
    apply(db, migration());

    set(db, "summary", "{}2");
    set(db, "status", "queued");
    set(db, "kind", "sheet");
    expect(stored(db)).toEqual([["old", "queued", "sheet", "{}2"]]);

    expect(() => set(db, "status", "stuck")).toThrow(REFUSED.status);
    expect(() => set(db, "kind", "robot")).toThrow(REFUSED.kind);
    set(db, "status", "reverted");
    set(db, "kind", "import");
    expect(stored(db)).toEqual([["old", "reverted", "import", "{}2"]]);
  });

  it("takes every listed value in an insert, and no other", () => {
    const db = databaseBefore();
    apply(db, migration());
    for (const status of imports.status.enumValues) {
      for (const kind of imports.kind.enumValues) change(db, `${status}-${kind}`, status, kind);
    }
    expect(stored(db)).toHaveLength(6);
    expect(() => change(db, "x", "Applied", "import")).toThrow(REFUSED.status);
    expect(() => change(db, "x", "preview", "")).toThrow(REFUSED.kind);
    expect(stored(db)).toHaveLength(6);
  });
});

it("a write through the driver, past the services, is refused a status or a kind outside the listed ones", () => {
  const db = createDb(":memory:");
  seedDb(db);
  const refusal = (write: () => unknown): string => {
    try {
      write();
      return "accepted";
    } catch (error) {
      return String((error as { cause?: unknown }).cause ?? error);
    }
  };
  const add = (id: string, status: string, kind: string) =>
    db.run(
      sql`INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status, kind) VALUES (${id}, ${BOOTSTRAP_WEDDING_ID}, 1, 'csv', 'e', 'g', '{}', ${status}, ${kind})`,
    );
  add("chg", "preview", "editor");
  expect(refusal(() => add("bad", "done", "import"))).toContain(REFUSED.status);
  expect(refusal(() => add("bad", "preview", "upload"))).toContain(REFUSED.kind);
  expect(refusal(() => db.run(sql`UPDATE imports SET status = 'done'`))).toContain(REFUSED.status);
  expect(refusal(() => db.run(sql`UPDATE imports SET kind = 'upload'`))).toContain(REFUSED.kind);
  expect(
    db.select({ id: imports.id, status: imports.status, kind: imports.kind }).from(imports).all(),
  ).toEqual([{ id: "chg", status: "preview", kind: "editor" }]);
});
