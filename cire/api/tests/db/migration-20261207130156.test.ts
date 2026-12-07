import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

// Proof for migration 20261207130156_enquiry_routing.
//
// `vendor_enquiries` gains `routing`: `thread` for an enquiry that is, or waits
// to be, a conversation in Cire, `email` for one sent to a vendor without a
// subscription as an email. Every enquiry from before the column is a thread,
// and so is every row a Worker from before it inserts, which names no
// `routing`. The buffered hand-off's partial index is rebuilt to cover threads
// only, so the daily sweep never reads an email enquiry's stored message as
// one waiting for a chat. `email_due_at` marks an email enquiry whose email
// the transport has not accepted yet; a CHECK keeps it off threads, and a
// partial index holds the owed ones for the sweep, least recently tried
// first. `email_carries_address`, `emailed_at`, `email_attempts`,
// `email_failed_at` and `handoff_until` say which form an email takes, that
// it went out, how often it was tried, that it was given up, and that a
// hand-off to Zap is in flight; a CHECK keeps a given-up email neither owed
// nor sent.

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const MIG = "20261207130156_enquiry_routing.sql";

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

/** One wedding, its CRM row for `dv_1`, and an enquiry to that listing, as a Worker before the column writes one. */
function enquiryBefore(db: Database, id: string, weddingId: string, pendingBody: string | null) {
  db.query(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
  ).run(weddingId, weddingId, weddingId);
  db.query(
    "INSERT INTO vendors (id, wedding_id, name, category, status, sort_order, directory_vendor_id, created_at, updated_at) VALUES (?, ?, 'Bloom', 'florist', 'researching', 0, 'dv_1', 1, 1)",
  ).run(`ven_${weddingId}`, weddingId);
  db.query(
    "INSERT INTO vendor_enquiries (id, wedding_id, directory_vendor_id, vendor_id, zap_chat_id, pending_body, status, created_by, last_message_at, created_at, updated_at) VALUES (?, ?, 'dv_1', ?, ?, ?, 'open', 'usr_couple', 1, 1, 1)",
  ).run(id, weddingId, `ven_${weddingId}`, pendingBody === null ? "chat_1" : null, pendingBody);
}

describe("migration 20261207130156_enquiry_routing", () => {
  it("makes every enquiry from before it a thread, and every row a Worker before it inserts", () => {
    const db = databaseBefore();
    enquiryBefore(db, "enq_chat", "wed_a", null);
    enquiryBefore(db, "enq_buffered", "wed_b", "hello");
    apply(db, MIG);
    enquiryBefore(db, "enq_old_worker", "wed_c", "hi again");

    expect(
      db.query("SELECT id, routing FROM vendor_enquiries ORDER BY id").all() as Array<{
        id: string;
        routing: string;
      }>,
    ).toEqual([
      { id: "enq_buffered", routing: "thread" },
      { id: "enq_chat", routing: "thread" },
      { id: "enq_old_worker", routing: "thread" },
    ]);
  });

  it("refuses a routing other than thread or email", () => {
    const db = databaseBefore();
    apply(db, MIG);
    enquiryBefore(db, "enq_1", "wed_a", "hello");
    db.query("UPDATE vendor_enquiries SET routing = 'email' WHERE id = 'enq_1'").run();
    expect(() =>
      db.query("UPDATE vendor_enquiries SET routing = 'sms' WHERE id = 'enq_1'").run(),
    ).toThrow("CHECK constraint failed: vendor_enquiries_routing_ck");
  });

  it("owes no email for an enquiry from before it, and refuses one owed on a thread", () => {
    const db = databaseBefore();
    enquiryBefore(db, "enq_buffered", "wed_b", "hello");
    apply(db, MIG);
    expect(db.query("SELECT email_due_at FROM vendor_enquiries").all()).toEqual([
      { email_due_at: null },
    ]);
    expect(() =>
      db.query("UPDATE vendor_enquiries SET email_due_at = 1 WHERE id = 'enq_buffered'").run(),
    ).toThrow("CHECK constraint failed: vendor_enquiries_email_due_ck");
    db.query(
      "UPDATE vendor_enquiries SET routing = 'email', email_due_at = 1 WHERE id = 'enq_buffered'",
    ).run();
    expect(db.query("SELECT routing, email_due_at FROM vendor_enquiries").all()).toEqual([
      { routing: "email", email_due_at: 1 },
    ]);
  });

  it("indexes only the enquiries whose email is still owed, least recently tried first", () => {
    const db = databaseBefore();
    apply(db, MIG);
    const index = db
      .query(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'vendor_enquiries_email_due_idx'",
      )
      .get() as { sql: string } | null;
    expect(index?.sql.replaceAll(/\s+/g, " ")).toContain(
      "(`updated_at`,`id`) WHERE email_due_at IS NOT NULL",
    );
  });

  it("gives every enquiry from before it an email that carries no address, never sent, tried or given up, and no hand-off in flight", () => {
    const db = databaseBefore();
    enquiryBefore(db, "enq_buffered", "wed_b", "hello");
    apply(db, MIG);
    enquiryBefore(db, "enq_old_worker", "wed_c", "hi again");
    expect(
      db
        .query(
          "SELECT email_carries_address, emailed_at, email_attempts, email_failed_at, handoff_until FROM vendor_enquiries ORDER BY id",
        )
        .all(),
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        email_carries_address: 0,
        emailed_at: null,
        email_attempts: 0,
        email_failed_at: null,
        handoff_until: null,
      })),
    );
  });

  it("refuses an email given up for good that is still owed or was sent", () => {
    const db = databaseBefore();
    enquiryBefore(db, "enq_1", "wed_a", "hello");
    apply(db, MIG);
    db.query(
      "UPDATE vendor_enquiries SET routing = 'email', email_due_at = 1 WHERE id = 'enq_1'",
    ).run();
    expect(() =>
      db.query("UPDATE vendor_enquiries SET email_failed_at = 2 WHERE id = 'enq_1'").run(),
    ).toThrow("CHECK constraint failed: vendor_enquiries_email_failed_ck");
    expect(() =>
      db
        .query(
          "UPDATE vendor_enquiries SET email_due_at = NULL, emailed_at = 2, email_failed_at = 2 WHERE id = 'enq_1'",
        )
        .run(),
    ).toThrow("CHECK constraint failed: vendor_enquiries_email_failed_ck");
    db.query(
      "UPDATE vendor_enquiries SET email_due_at = NULL, email_failed_at = 2 WHERE id = 'enq_1'",
    ).run();
    expect(
      db.query("SELECT email_due_at, emailed_at, email_failed_at FROM vendor_enquiries").all(),
    ).toEqual([{ email_due_at: null, emailed_at: null, email_failed_at: 2 }]);
  });

  it("keeps an email enquiry out of the buffered hand-off's index", () => {
    const db = databaseBefore();
    apply(db, MIG);
    const index = db
      .query(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'vendor_enquiries_buffered_idx'",
      )
      .get() as { sql: string } | null;
    expect(index?.sql.replaceAll(/\s+/g, " ")).toContain(
      "WHERE status = 'open' AND routing = 'thread' AND zap_chat_id IS NULL AND pending_body IS NOT NULL",
    );
  });
});
