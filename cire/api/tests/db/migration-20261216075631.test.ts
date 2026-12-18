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
const MIG = "20261216075631_upgrade_billing_shape.sql";

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(MIG);
  expect(cut).toBeGreaterThan(0);
  for (const file of chain.slice(0, cut)) apply(db, file);
  return db;
}

function purchaseBefore(db: Database, id: string) {
  db.query(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?1, ?1, ?1, 1, 1)",
  ).run(`wed_${id}`);
  db.query(
    "INSERT INTO wedding_upgrade_purchases (id, wedding_id, entitlement, status, checkout_session_id, created_by_osn_profile_id, created_at, updated_at) VALUES (?1, ?2, 'gold', 'refunding', 'cs_' || ?1, 'usr_1', 1, 1)",
  ).run(id, `wed_${id}`);
  db.query(
    "INSERT INTO platform_refunds (id, purchase_id, entitlement, reason, status, created_at, updated_at) VALUES ('rfd_' || ?1, ?1, 'gold', 'already_held', 'refunding', 1, 1)",
  ).run(id);
}

const TABLES = ["wedding_upgrade_purchases", "platform_refunds"] as const;

describe("migration 20261216075631_upgrade_billing_shape", () => {
  it.each(TABLES)(
    "makes every %s row from before it stripe_platform, and every row a Worker before it inserts",
    (table) => {
      const db = databaseBefore();
      purchaseBefore(db, "upg_before");
      apply(db, MIG);
      purchaseBefore(db, "upg_old_worker");
      expect(db.query(`SELECT billing_shape FROM ${table}`).all()).toEqual([
        { billing_shape: "stripe_platform" },
        { billing_shape: "stripe_platform" },
      ]);
    },
  );

  it.each(TABLES)("takes billing_worker on %s and refuses an unknown shape", (table) => {
    const db = databaseBefore();
    purchaseBefore(db, "upg_1");
    apply(db, MIG);
    db.query(`UPDATE ${table} SET billing_shape = 'billing_worker'`).run();
    expect(() => db.query(`UPDATE ${table} SET billing_shape = 'stripe'`).run()).toThrow(
      `CHECK constraint failed: ${table}_billing_shape_ck`,
    );
    expect(db.query(`SELECT billing_shape FROM ${table}`).all()).toEqual([
      { billing_shape: "billing_worker" },
    ]);
  });
});
