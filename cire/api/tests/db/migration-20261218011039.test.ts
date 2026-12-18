import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const MIG = "20261218011039_seating_floor.sql";

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(MIG);
  expect(cut).toBeGreaterThan(0);
  for (const file of chain.slice(0, cut)) apply(db, file);
  return db;
}

function wedding(db: Database, w: string, families: Record<string, string[]>): void {
  db.exec(
    `INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('${w}', '${w}', '${w}', 1, 1)`,
  );
  db.exec(
    `INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES ('evt_${w}', '${w}', 'r', 'R', '', '', 'UTC', 0)`,
  );
  for (const [family, members] of Object.entries(families)) {
    db.exec(
      `INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_${w}_${family}', '${w}', 'CODE-${w}-${family}', '${family}', 1, 1)`,
    );
    members.forEach((guest, sort) => {
      db.exec(
        `INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at) VALUES ('${guest}', 'fam_${w}_${family}', '${guest}', '', ${sort}, 1, 1)`,
      );
      db.exec(`INSERT INTO guest_events (guest_id, event_id) VALUES ('${guest}', 'evt_${w}')`);
    });
  }
}

function table(db: Database, w: string, id: string, capacity: number): void {
  db.exec(
    `INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at) VALUES ('${id}', '${w}', 'evt_${w}', '${id}', ${capacity}, 0, 1, 1)`,
  );
}

function sit(db: Database, w: string, tableId: string, ...guestIds: string[]): void {
  for (const guest of guestIds) {
    db.exec(
      `INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES ('${tableId}', 'evt_${w}', '${guest}', 1)`,
    );
  }
}

const seats = (db: Database) =>
  Object.fromEntries(
    (
      db
        .query("SELECT guest_id, table_id, seat FROM seating_assignments ORDER BY guest_id")
        .all() as Array<{ guest_id: string; table_id: string; seat: number | null }>
    ).map((row) => [row.guest_id, [row.table_id, row.seat]]),
  );

function floorWithTwoWeddings(): Database {
  const db = databaseBefore();
  wedding(db, "wed_a", { Zed: ["g_zed"], Abe: ["g_abe1", "g_abe2"] });
  wedding(db, "wed_b", { Kay: ["g_kay1", "g_kay2"] });
  table(db, "wed_a", "stb_a1", 2);
  table(db, "wed_a", "stb_a2", 8);
  table(db, "wed_b", "stb_b1", 4);
  sit(db, "wed_a", "stb_a1", "g_zed", "g_abe2", "g_abe1");
  sit(db, "wed_b", "stb_b1", "g_kay2", "g_kay1");
  return db;
}

const planOf = (db: Database, w: string) =>
  (db.query("SELECT id FROM seating_plans WHERE wedding_id = ?").get(w) as { id: string }).id;

describe("migration 20261218011039_seating_floor", () => {
  it("gives seated guests chairs in the chart's order, table by table, and none past the capacity", () => {
    const db = floorWithTwoWeddings();
    const plans = db.query("SELECT count(*) AS n FROM seating_plans").get();
    apply(db, MIG);
    expect(seats(db)).toEqual({
      g_abe1: ["stb_a1", 0],
      g_abe2: ["stb_a1", 1],
      g_zed: ["stb_a1", null],
      g_kay1: ["stb_b1", 0],
      g_kay2: ["stb_b1", 1],
    });
    expect(db.query("SELECT count(*) AS n FROM seating_plans").get()).toEqual(plans);
    expect(
      db
        .query(
          "SELECT DISTINCT room_ratio, room_width_cm, kind, rotation, seats_a FROM seating_plans, seating_tables",
        )
        .all(),
    ).toEqual([
      { room_ratio: "3:2", room_width_cm: null, kind: "round", rotation: 0, seats_a: null },
    ]);
  });

  it("refuses a second guest on a taken chair, on insert and on update", () => {
    const db = floorWithTwoWeddings();
    apply(db, MIG);
    expect(() =>
      db.exec(
        "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at, seat) VALUES ('stb_a2', 'evt_wed_a', 'g_zed', 1, 0)",
      ),
    ).toThrow();
    db.exec("DELETE FROM seating_assignments WHERE guest_id = 'g_zed'");
    expect(() =>
      db.exec(
        "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at, seat) VALUES ('stb_a1', 'evt_wed_a', 'g_zed', 1, 1)",
      ),
    ).toThrow("seating chair is taken");
    expect(() =>
      db.exec("UPDATE seating_assignments SET seat = 0 WHERE guest_id = 'g_abe2'"),
    ).toThrow("seating chair is taken");
    db.exec("UPDATE seating_assignments SET seat = 5 WHERE guest_id = 'g_abe2'");
    expect(seats(db).g_abe2).toEqual(["stb_a1", 5]);
  });

  it("lets a Worker before it seat with no chair, and drops a chair it carries onto a taken or missing one", () => {
    const db = floorWithTwoWeddings();
    apply(db, MIG);
    db.exec("DELETE FROM seating_assignments WHERE guest_id = 'g_zed'");
    sit(db, "wed_a", "stb_a2", "g_zed");
    expect(seats(db).g_zed).toEqual(["stb_a2", null]);
    db.exec("UPDATE seating_assignments SET seat = 0 WHERE guest_id = 'g_zed'");

    db.exec("UPDATE seating_assignments SET table_id = 'stb_a1' WHERE guest_id = 'g_zed'");
    expect(seats(db).g_zed).toEqual(["stb_a1", null]);

    db.exec(
      "UPDATE seating_assignments SET seat = 7, table_id = 'stb_a2' WHERE guest_id = 'g_zed'",
    );
    expect(seats(db).g_zed).toEqual(["stb_a2", 7]);
    db.exec("UPDATE seating_assignments SET table_id = 'stb_a1' WHERE guest_id = 'g_zed'");
    expect(seats(db).g_zed).toEqual(["stb_a1", null]);

    db.exec("DELETE FROM seating_assignments WHERE guest_id = 'g_abe2'");
    db.exec("UPDATE seating_assignments SET table_id = 'stb_a2' WHERE guest_id = 'g_abe1'");
    db.exec("UPDATE seating_assignments SET table_id = 'stb_a1' WHERE guest_id = 'g_abe1'");
    expect(seats(db).g_abe1).toEqual(["stb_a1", 0]);
  });

  it("refuses an unknown room, shape or half-set place on insert and update, and passes what a Worker before it writes", () => {
    const db = floorWithTwoWeddings();
    apply(db, MIG);
    const plan = planOf(db, "wed_a");
    const newPlan = (columns: string, values: string) =>
      db.exec(
        `INSERT INTO seating_plans (id, wedding_id, event_id, name, selected, created_at, updated_at${columns}) VALUES ('spl_x', 'wed_a', 'evt_wed_a', 'X', 0, 1, 1${values})`,
      );
    for (const [columns, values] of [
      [", room_ratio", ", '5:4'"],
      [", room_width_cm", ", 800"],
      [", room_width_cm, room_length_cm", ", 399, 800"],
      [", room_width_cm, room_length_cm", ", 800, 12001"],
    ] as const) {
      expect(() => newPlan(columns, values)).toThrow("seating room is not a known size");
    }
    newPlan("", "");
    db.exec("DELETE FROM seating_plans WHERE id = 'spl_x'");
    newPlan(", room_ratio, room_width_cm, room_length_cm", ", '16:9', 2400, 1600");
    for (const set of ["room_ratio = '9:16'", "room_length_cm = NULL", "room_width_cm = 12001"]) {
      expect(() => db.exec(`UPDATE seating_plans SET ${set} WHERE id = 'spl_x'`)).toThrow(
        "seating room is not a known size",
      );
    }
    db.exec(`UPDATE seating_plans SET name = 'Garden', selected = 0 WHERE id = '${plan}'`);

    const newTable = (columns: string, values: string) =>
      db.exec(
        `INSERT INTO seating_tables (id, wedding_id, event_id, plan_id, name, capacity, sort_order, created_at, updated_at${columns}) VALUES ('stb_x', 'wed_a', 'evt_wed_a', '${plan}', 'X', 8, 0, 1, 1${values})`,
      );
    for (const [columns, values] of [
      [", kind", ", 'square'"],
      [", kind", ", 'long'"],
      [", x_cm", ", 100"],
      [", x_cm, y_cm", ", -1, 100"],
      [", x_cm, y_cm", ", 100, 12001"],
    ] as const) {
      expect(() => newTable(columns, values)).toThrow(
        "seating table layout is not a known shape or place",
      );
    }
    expect(() => newTable(", rotation", ", 360")).toThrow();
    expect(() => newTable(", kind, seats_a", ", 'long', 101")).toThrow();
    newTable(", kind, seats_a, x_cm, y_cm, rotation", ", 'long', 4, 0, 12000, 359");
    for (const set of ["kind = 'oval'", "seats_a = NULL", "y_cm = NULL", "x_cm = 12001"]) {
      expect(() => db.exec(`UPDATE seating_tables SET ${set} WHERE id = 'stb_x'`)).toThrow(
        "seating table layout is not a known shape or place",
      );
    }
    db.exec("UPDATE seating_tables SET capacity = 3, name = 'Long' WHERE id = 'stb_x'");
    expect(
      db.query("SELECT capacity, seats_a FROM seating_tables WHERE id = 'stb_x'").get(),
    ).toEqual({ capacity: 3, seats_a: 4 });
    table(db, "wed_a", "stb_old", 6);
    expect(
      db
        .query("SELECT kind, x_cm, rotation, seats_a FROM seating_tables WHERE id = 'stb_old'")
        .get(),
    ).toEqual({ kind: "round", x_cm: null, rotation: 0, seats_a: null });
  });

  it("keeps a room feature to a plan of its own wedding, and to its kinds and bounds", () => {
    const db = floorWithTwoWeddings();
    apply(db, MIG);
    const feature = (id: string, w: string, plan: string, kind = "dance", x = 100) =>
      db.exec(
        `INSERT INTO seating_features (id, wedding_id, plan_id, kind, name, x_cm, y_cm, width_cm, length_cm, created_at, updated_at) VALUES ('${id}', '${w}', '${plan}', '${kind}', 'Floor', ${x}, 100, 400, 400, 1, 1)`,
      );
    expect(() => feature("sft_1", "wed_a", planOf(db, "wed_b"))).toThrow(
      "seating feature plan is not a plan of its wedding",
    );
    expect(() => feature("sft_1", "wed_a", planOf(db, "wed_a"), "pool")).toThrow();
    expect(() => feature("sft_1", "wed_a", planOf(db, "wed_a"), "bar", 12001)).toThrow();
    feature("sft_1", "wed_a", planOf(db, "wed_a"));
    expect(() =>
      db.exec(`UPDATE seating_features SET plan_id = '${planOf(db, "wed_b")}' WHERE id = 'sft_1'`),
    ).toThrow("seating feature plan is not a plan of its wedding");
    db.exec("DELETE FROM seating_plans WHERE wedding_id = 'wed_a'");
    expect(db.query("SELECT count(*) AS n FROM seating_features").get()).toEqual({ n: 0 });
  });
});
