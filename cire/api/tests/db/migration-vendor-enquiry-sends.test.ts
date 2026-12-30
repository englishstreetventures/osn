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

function migrationNamed(name: string): string {
  const found = listMigrations(MIGRATIONS_DIR).filter((file) => file.endsWith(`_${name}.sql`));
  if (found.length !== 1) {
    throw new Error(
      `expected one migration named ${name}, found ${found.length}: ${found.join(", ")}`,
    );
  }
  return found[0]!;
}

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

interface Enquiry {
  routing?: "thread" | "email";
  attempts?: number;
  dueAt?: number;
  emailedAt?: number;
  unclaimedEmailedAt?: number;
  failedAt?: number;
  status?: "open" | "quoted" | "closed";
  chatId?: string;
  pendingBody?: string;
}

const CREATED_AT = 1_000;
const UPDATED_AT = 5_000;

function seedWedding(db: Database, w: string): void {
  db.query(
    "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?1, ?1, ?1, 1, 1)",
  ).run(w);
}

function seedEnquiry(db: Database, w: string, name: string, enquiry: Enquiry = {}): void {
  const id = `${w}_${name}`;
  db.query(
    "INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, created_at, updated_at) VALUES (?1, ?2, ?3, 'V', 'florist', 1, 1)",
  ).run(`ven_${id}`, w, `dv_${name}`);
  db.query(
    `INSERT INTO vendor_enquiries (id, wedding_id, directory_vendor_id, vendor_id, routing, email_attempts,
       email_due_at, emailed_at, unclaimed_emailed_at, email_failed_at, created_by, last_message_at, created_at, updated_at,
       status, zap_chat_id, pending_body)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'usr_a', ?11, ?11, ?12, ?13, ?14, ?15)`,
  ).run(
    `enq_${id}`,
    w,
    `dv_${name}`,
    `ven_${id}`,
    enquiry.routing ?? "thread",
    enquiry.attempts ?? 0,
    enquiry.dueAt ?? null,
    enquiry.emailedAt ?? null,
    enquiry.unclaimedEmailedAt ?? null,
    enquiry.failedAt ?? null,
    CREATED_AT,
    UPDATED_AT,
    enquiry.status ?? "open",
    enquiry.chatId ?? null,
    enquiry.pendingBody ?? null,
  );
}

function migrated(seed: (db: Database) => void): Database {
  const file = migrationNamed("vendor_enquiry_sends");
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(file);
  expect(cut).toBeGreaterThan(0);
  for (const earlier of chain.slice(0, cut)) apply(db, earlier);
  seed(db);
  apply(db, file);
  return db;
}

const sends = (db: Database) =>
  db
    .query(
      "SELECT wedding_id, directory_vendor_id, opened_at, email_at FROM vendor_enquiry_sends ORDER BY wedding_id, directory_vendor_id",
    )
    .all();

const CASES: ReadonlyArray<{ name: string; enquiry: Enquiry; emailAt: number | null }> = [
  {
    name: "emailed",
    enquiry: { routing: "email", attempts: 1, emailedAt: 2_000 },
    emailAt: 2_000,
  },
  { name: "emailed_unclaimed", enquiry: { unclaimedEmailedAt: 3_000 }, emailAt: 3_000 },
  {
    name: "emailed_twice",
    enquiry: { routing: "email", attempts: 1, emailedAt: 4_000, unclaimedEmailedAt: 3_000 },
    emailAt: 4_000,
  },
  {
    name: "emailed_twice_unclaimed_later",
    enquiry: { routing: "email", attempts: 1, emailedAt: 3_000, unclaimedEmailedAt: 4_000 },
    emailAt: 4_000,
  },
  {
    name: "owed",
    enquiry: { routing: "email", attempts: 1, dueAt: 6_000 },
    emailAt: UPDATED_AT,
  },
  {
    name: "owed_after_an_unclaimed_email",
    enquiry: { routing: "email", attempts: 2, dueAt: 6_000, unclaimedEmailedAt: 3_000 },
    emailAt: UPDATED_AT,
  },
  {
    name: "given_up",
    enquiry: { routing: "email", attempts: 5, failedAt: 5_500 },
    emailAt: UPDATED_AT,
  },
  { name: "never_tried", enquiry: { routing: "email", dueAt: 6_000 }, emailAt: null },
  { name: "thread", enquiry: {}, emailAt: null },
  { name: "tried_then_moved_to_a_thread", enquiry: { attempts: 1 }, emailAt: null },
  { name: "quoted_in_a_chat", enquiry: { status: "quoted", chatId: "chat_1" }, emailAt: null },
  { name: "closed", enquiry: { status: "closed" }, emailAt: null },
  { name: "waiting_for_a_chat", enquiry: { pendingBody: "Hello" }, emailAt: null },
];

describe("migration vendor_enquiry_sends", () => {
  it("records each stored enquiry once, with when it was opened and when its vendor was last emailed", () => {
    const db = migrated((before) => {
      seedWedding(before, "wed");
      for (const { name, enquiry } of CASES) seedEnquiry(before, "wed", name, enquiry);
    });
    expect(sends(db)).toEqual(
      CASES.map(({ name, emailAt }) => ({
        wedding_id: "wed",
        directory_vendor_id: `dv_${name}`,
        opened_at: CREATED_AT,
        email_at: emailAt,
      })).toSorted((a, b) => (a.directory_vendor_id < b.directory_vendor_id ? -1 : 1)),
    );
  });

  it("records an enquiry of a deleted wedding that can still be restored", () => {
    const db = migrated((before) => {
      seedWedding(before, "wed");
      seedEnquiry(before, "wed", "a");
      before.exec("UPDATE weddings SET deleted_at = 6000 WHERE id = 'wed'");
    });
    expect(sends(db)).toEqual([
      { wedding_id: "wed", directory_vendor_id: "dv_a", opened_at: CREATED_AT, email_at: null },
    ]);
  });

  it("holds one row for a wedding and a listing", () => {
    const db = migrated((before) => {
      seedWedding(before, "wed");
      seedEnquiry(before, "wed", "a");
    });
    expect(() =>
      db.exec(
        "INSERT INTO vendor_enquiry_sends (wedding_id, directory_vendor_id, opened_at) VALUES ('wed', 'dv_a', 1)",
      ),
    ).toThrow("UNIQUE constraint failed");
  });

  it("finds a wedding's 20th newest opening through its index, without a sort", () => {
    const db = migrated((before) => seedWedding(before, "wed"));
    const steps = db
      .query(
        "EXPLAIN QUERY PLAN SELECT opened_at FROM vendor_enquiry_sends WHERE wedding_id = ? AND opened_at > ? ORDER BY opened_at DESC LIMIT 1 OFFSET 19",
      )
      .all("wed", 1) as { detail: string }[];
    expect(steps.map((step) => step.detail)).toEqual([
      "SEARCH vendor_enquiry_sends USING COVERING INDEX vendor_enquiry_sends_wedding_opened_idx (wedding_id=? AND opened_at>?)",
    ]);
  });

  it("goes with its wedding, and stays when the couple's vendor row and its enquiry go", () => {
    const db = migrated((before) => {
      for (const w of ["wed_gone", "wed_kept"]) {
        seedWedding(before, w);
        seedEnquiry(before, w, "a");
      }
    });
    const kept = {
      wedding_id: "wed_kept",
      directory_vendor_id: "dv_a",
      opened_at: CREATED_AT,
      email_at: null,
    };
    db.exec("DELETE FROM weddings WHERE id = 'wed_gone'");
    expect(sends(db)).toEqual([kept]);
    db.exec("DELETE FROM vendors WHERE wedding_id = 'wed_kept'");
    expect(db.query("SELECT count(*) AS n FROM vendor_enquiries").get()).toEqual({ n: 0 });
    expect(sends(db)).toEqual([kept]);
  });
});
