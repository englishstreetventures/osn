import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");

const migrationFiles = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .toSorted();

const MIG_0033 = "0033_households_require_code.sql";

function applyThrough0032(db: Database): void {
  for (const file of migrationFiles()) {
    if (file === MIG_0033) break;
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

function apply0033PerStatement(db: Database): number {
  const statements = readFileSync(join(MIGRATIONS_DIR, MIG_0033), "utf8").split(
    "--> statement-breakpoint",
  );
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i].trim();
    if (stmt === "") continue;
    try {
      db.exec(stmt);
    } catch {
      return i;
    }
  }
  return -1;
}

describe("migration 0033: families rebuild (public_id back to NOT NULL + full unique)", () => {
  it("preserves every household + child row with no orphans after the rebuild", () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    applyThrough0032(db);

    db.exec(
      "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
        " VALUES ('wed_1', 'w1', 'W1', 'usr_o', 0, 0);",
    );
    db.exec(
      "INSERT INTO families (id, wedding_id, public_id, family_name, kind, created_at, updated_at)" +
        " VALUES ('fam_a', 'wed_1', 'SMITH-WIDGET-ABCDE', 'Smith', 'guest', 1, 1)," +
        " ('fam_b', 'wed_1', 'JONES-GADGET-FGHIJ', 'Jones', 'guest', 2, 2);",
    );
    db.exec(
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone)" +
        " VALUES ('evt_1', 'wed_1', 'e1', 'Ceremony', '2027-01-01T10:00', '', 'Australia/Sydney');",
    );
    db.exec(
      "INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at)" +
        " VALUES ('g_a', 'fam_a', 'Ann', 'Smith', 0, 1, 1), ('g_b', 'fam_b', 'Bob', 'Jones', 0, 2, 2);",
    );
    db.exec(
      "INSERT INTO guest_events (guest_id, event_id) VALUES ('g_a', 'evt_1'), ('g_b', 'evt_1');",
    );
    db.exec(
      "INSERT INTO rsvps (id, guest_id, event_id, status, dietary, created_at)" +
        " VALUES ('r_a', 'g_a', 'evt_1', 'attending', '', 1);",
    );
    db.exec(
      "INSERT INTO sessions (id, family_id, token, expires_at, created_at)" +
        " VALUES ('ses_a', 'fam_a', 'tok_a', 9999999999, 1);",
    );
    db.exec(
      "INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at)" +
        " VALUES ('gal_a', 'g_a', 'fam_a', 'wed_1', 'acc_1', 'prof_1', 1, 1);",
    );

    db.exec(readFileSync(join(MIGRATIONS_DIR, MIG_0033), "utf8"));

    const scratch = db
      .query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '__keep_%'")
      .all();
    expect(scratch).toEqual([]);

    const publicIdCol = (
      db.query("PRAGMA table_info('families')").all() as Array<{ name: string; notnull: number }>
    ).find((c) => c.name === "public_id");
    expect(publicIdCol?.notnull).toBe(1);

    const namedPartial = db
      .query(
        "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='families' AND name='families_public_id_uniq'",
      )
      .all();
    expect(namedPartial).toEqual([]);
    const indexList = db.query("PRAGMA index_list('families')").all() as Array<{
      name: string;
      unique: number;
      partial: number;
    }>;
    const fullUniqueOnPublicId = indexList.some((idx) => {
      if (idx.unique !== 1 || idx.partial !== 0) return false;
      const cols = (
        db.query(`PRAGMA index_info('${idx.name}')`).all() as Array<{ name: string | null }>
      ).map((c) => c.name);
      return cols.length === 1 && cols[0] === "public_id";
    });
    expect(fullUniqueOnPublicId).toBe(true);

    const fams = db
      .query("SELECT id, public_id, family_name FROM families ORDER BY id")
      .all() as Array<{ id: string; public_id: string | null; family_name: string }>;
    expect(fams).toEqual([
      { id: "fam_a", public_id: "SMITH-WIDGET-ABCDE", family_name: "Smith" },
      { id: "fam_b", public_id: "JONES-GADGET-FGHIJ", family_name: "Jones" },
    ]);

    const orphanCount = (family: string) =>
      (
        db
          .query(
            `SELECT COUNT(*) AS n FROM ${family} c LEFT JOIN families f ON c.family_id = f.id WHERE f.id IS NULL`,
          )
          .get() as { n: number }
      ).n;
    expect(orphanCount("guests")).toBe(0);
    expect(orphanCount("sessions")).toBe(0);
    expect(orphanCount("guest_account_links")).toBe(0);
    const orphanViaGuest = (child: string) =>
      (
        db
          .query(
            `SELECT COUNT(*) AS n FROM ${child} c LEFT JOIN guests g ON c.guest_id = g.id WHERE g.id IS NULL`,
          )
          .get() as { n: number }
      ).n;
    expect(orphanViaGuest("guest_events")).toBe(0);
    expect(orphanViaGuest("rsvps")).toBe(0);

    const chain = db
      .query(
        "SELECT f.family_name AS fam FROM rsvps r JOIN guests g ON r.guest_id = g.id JOIN families f ON g.family_id = f.id WHERE r.id = 'r_a'",
      )
      .get() as { fam: string } | null;
    expect(chain?.fam).toBe("Smith");

    db.close();
  });

  it("rejects a NULL code and a duplicate code after the rebuild", () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    for (const file of migrationFiles()) {
      db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    }
    db.exec(
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at)" +
        " VALUES ('wed_1', 'w1', 'W1', 0, 0);",
    );

    db.exec(
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
        " VALUES ('fam_1', 'wed_1', 'SMITH-WIDGET-ABCDE', 'H', 0, 0);",
    );
    expect(() =>
      db.exec(
        "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
          " VALUES ('fam_2', 'wed_1', 'SMITH-WIDGET-ABCDE', 'H', 0, 0);",
      ),
    ).toThrow();
    expect(() =>
      db.exec(
        "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
          " VALUES ('fam_3', 'wed_1', NULL, 'H', 0, 0);",
      ),
    ).toThrow();

    db.close();
  });

  it("FAILS LOUDLY (does not coerce) if a pre-existing code-less household exists", () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    applyThrough0032(db);
    db.exec(
      "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
        " VALUES ('wed_1', 'w1', 'W1', 'usr_o', 0, 0);",
    );
    db.exec(
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at)" +
        " VALUES ('fam_null', 'wed_1', NULL, 'Codeless', 0, 0);",
    );

    const failedAt = apply0033PerStatement(db);
    expect(failedAt).toBeGreaterThanOrEqual(0);

    const stillThere = db.query("SELECT public_id FROM families WHERE id = 'fam_null'").get() as {
      public_id: string | null;
    } | null;
    expect(stillThere?.public_id).toBeNull();
    const keeps = db
      .query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '__keep_%'")
      .all() as Array<{ name: string }>;
    expect(keeps.length).toBe(5);

    db.close();
  });
});
