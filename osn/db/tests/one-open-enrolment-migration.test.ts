import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { listMigrations, migrationStatements } from "../../../scripts/migration-files";

// The migration that makes `app_enrollments_active_idx` unique, applied over
// rows an older database can hold: it leaves each account at most one open
// row per app, and at most one row per app at a pending deletion's time,
// before it builds the index, so it applies whatever the rows say; the index
// then refuses a second open row, and the deletion's cancel reopens one.

const MIGRATIONS_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "drizzle");
const FILE = "20261208093709_app_enrollments_one_open_per_app.sql";

function apply(db: Database, file: string) {
  for (const stmt of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.run(stmt);
  }
}

/** A database migrated up to, not including, the file under test. */
function before(): Database {
  const db = new Database(":memory:");
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    if (file === FILE) break;
    apply(db, file);
  }
  return db;
}

type Row = [id: string, app: string, joinedAt: number, leftAt: number | null];

function account(db: Database, id: string, rows: Row[]) {
  db.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
    [id, `${id}@example.com`, `pk_${id}`],
  );
  for (const [rowId, app, joinedAt, leftAt] of rows) {
    db.run(
      "INSERT INTO app_enrollments (id, account_id, app, joined_at, left_at) VALUES (?, ?, ?, ?, ?)",
      [rowId, id, app, joinedAt, leftAt],
    );
  }
}

function leftAtByRow(db: Database, accountId: string) {
  const rows = db
    .query("SELECT id, left_at FROM app_enrollments WHERE account_id = ? ORDER BY id")
    .all(accountId) as { id: string; left_at: number | null }[];
  return Object.fromEntries(rows.map((r) => [r.id, r.left_at]));
}

/** A pending deletion job, its restore record listing `listed` (or none). */
function job(db: Database, accountId: string, softDeletedAt: number, listed: string[] | null) {
  db.run(
    "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, restore) VALUES (?, ?, ?, ?)",
    [
      accountId,
      softDeletedAt,
      softDeletedAt + 600,
      listed === null ? null : JSON.stringify({ profiles: [], enrollments: listed }),
    ],
  );
}

/**
 * The cancel's reopen as it reads the job: the record's rows still closed at
 * the deletion's time.
 */
function reopen(db: Database, accountId: string) {
  db.run(
    `UPDATE app_enrollments SET left_at = NULL
     WHERE account_id = ?1
       AND left_at = (SELECT soft_deleted_at FROM deletion_jobs WHERE account_id = ?1)
       AND id IN (SELECT value FROM json_each(
         (SELECT restore FROM deletion_jobs WHERE account_id = ?1), '$.enrollments'))`,
    [accountId],
  );
}

describe("the one-open-enrolment migration", () => {
  it("keeps each app's earliest open row, moves a pending deletion's extra listed rows past its time, and then refuses a second open row", () => {
    const db = before();
    account(db, "acc_open", [
      ["aenr_open_late", "pulse", 20, null],
      ["aenr_open_tie_b", "pulse", 10, null],
      ["aenr_open_tie_a", "pulse", 10, null],
      ["aenr_open_old", "pulse", 1, 5],
      ["aenr_open_zap", "zap", 30, null],
    ]);
    account(db, "acc_job", [
      ["aenr_job_late", "pulse", 20, 500],
      ["aenr_job_early", "pulse", 10, 500],
      ["aenr_job_old", "pulse", 1, 100],
      ["aenr_job_zap", "zap", 30, 500],
    ]);
    job(db, "acc_job", 500, ["aenr_job_late", "aenr_job_early", "aenr_job_zap"]);
    // Left in the deletion's own second before it ran, so not in the record,
    // and joined before the row the record lists.
    account(db, "acc_unlisted", [
      ["aenr_unlisted_left", "pulse", 10, 700],
      ["aenr_unlisted_listed", "pulse", 20, 700],
    ]);
    job(db, "acc_unlisted", 700, ["aenr_unlisted_listed"]);
    // A job written before the restore record: its cancel reopens nothing.
    account(db, "acc_norecord", [
      ["aenr_norecord_a", "pulse", 10, 800],
      ["aenr_norecord_b", "pulse", 20, 800],
    ]);
    job(db, "acc_norecord", 800, null);
    account(db, "acc_nojob", [
      ["aenr_nojob_a", "pulse", 10, 500],
      ["aenr_nojob_b", "pulse", 20, 500],
    ]);
    const start = Math.floor(Date.now() / 1000);

    apply(db, FILE);

    const open = leftAtByRow(db, "acc_open");
    expect(open).toMatchObject({
      aenr_open_tie_a: null,
      aenr_open_old: 5,
      aenr_open_zap: null,
    });
    expect(open.aenr_open_late).toBeGreaterThanOrEqual(start);
    expect(open.aenr_open_tie_b).toBeGreaterThanOrEqual(start);
    expect(leftAtByRow(db, "acc_job")).toEqual({
      aenr_job_early: 500,
      aenr_job_late: 501,
      aenr_job_old: 100,
      aenr_job_zap: 500,
    });
    expect(leftAtByRow(db, "acc_unlisted")).toEqual({
      aenr_unlisted_left: 700,
      aenr_unlisted_listed: 700,
    });
    expect(leftAtByRow(db, "acc_norecord")).toEqual({ aenr_norecord_a: 800, aenr_norecord_b: 800 });
    expect(leftAtByRow(db, "acc_nojob")).toEqual({ aenr_nojob_a: 500, aenr_nojob_b: 500 });

    expect(() =>
      db.run(
        "INSERT INTO app_enrollments (id, account_id, app, joined_at, left_at) VALUES ('aenr_open_new', 'acc_open', 'pulse', 40, NULL)",
      ),
    ).toThrow(/UNIQUE constraint failed/);
    // Each deletion's cancel reopens one row per app, the one its record
    // lists, and the index takes them.
    reopen(db, "acc_job");
    expect(leftAtByRow(db, "acc_job")).toEqual({
      aenr_job_early: null,
      aenr_job_late: 501,
      aenr_job_old: 100,
      aenr_job_zap: null,
    });
    reopen(db, "acc_unlisted");
    expect(leftAtByRow(db, "acc_unlisted")).toEqual({
      aenr_unlisted_left: 700,
      aenr_unlisted_listed: null,
    });
  });
});
