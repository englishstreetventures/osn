import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Temporal } from "@shared/temporal";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import {
  DEV_OWNER_SEAT_ID,
  faqs,
  hosts,
  seatingFeatures,
  seatingPlans,
  seatingTables,
  seats,
} from "../../seed/data";
import { BOOTSTRAP_WEDDING_ID } from "../../src/schema";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const LONG_LIVED = new URL("../../migrations-archive/long-lived/", import.meta.url);
const SEED = new URL("../../seed/dev-seed.sql", import.meta.url);

const REDATE_TITLE = "-- Dates moved on from an earlier seed";

function migrate(db: Database, files: readonly string[], dir: URL = MIGRATIONS): void {
  for (const file of files) {
    for (const statement of migrationStatements(readFileSync(new URL(file, dir), "utf8"))) {
      db.exec(statement);
    }
  }
}

function withWeddingDate(seed: string): string {
  const column = "  wedding_month, guest_count_estimate,";
  const value = "  '2027-11', 560,";
  expect(seed).toContain(column);
  expect(seed).toContain(value);
  const redate = seed.indexOf(REDATE_TITLE);
  expect(redate, "dev-seed.sql has no redate section").toBeGreaterThan(0);
  return seed
    .slice(0, redate)
    .replace(column, "  wedding_date, guest_count_estimate,")
    .replace(value, "  '2027-11-24', 560,");
}

function seededDatabase(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, listMigrations(fileURLToPath(MIGRATIONS)));
  db.exec(readFileSync(SEED, "utf8"));
  return db;
}

describe("dev-seed.sql against the migrated schema", () => {
  it("seeds the invite FAQ in order, dated in epoch seconds", () => {
    const rows = seededDatabase()
      .query<{ id: string; question: string; sort_order: number; created_at: number }, []>(
        "SELECT id, question, sort_order, created_at FROM wedding_faqs ORDER BY sort_order, id",
      )
      .all();
    expect(rows.map((r) => [r.id, r.question, r.sort_order])).toEqual(
      faqs.map((f) => [f.id, f.question, f.sortOrder]),
    );
    for (const row of rows) {
      expect(
        Math.abs(row.created_at - Temporal.Now.instant().epochMilliseconds / 1000),
      ).toBeLessThan(60);
    }
  });

  it("seeds the sample wedding on Crimson, comped by the seed", () => {
    const row = seededDatabase()
      .query<
        { tier: string; tier_source: string | null; tier_granted_by: string | null },
        [string]
      >("SELECT tier, tier_source, tier_granted_by FROM weddings WHERE id = ?")
      .get(BOOTSTRAP_WEDDING_ID);
    expect(row).toEqual({ tier: "crimson", tier_source: "comp", tier_granted_by: "dev-seed" });
  });
});

describe("dev-seed.sql over the dates the last seed wrote", () => {
  const PREVIOUS_EVENTS = [
    ["catholic", "2026-10-31T10:00:00+11:00", "2026-10-31T13:00:00+11:00"],
    ["kitchen-tea", "2026-11-20T16:00:00+11:00", "2026-11-20T18:00:00+11:00"],
    ["mehendi", "2026-11-22T18:00:00+11:00", "2026-11-22T23:00:00+11:00"],
    ["hindu", "2026-11-25T09:00:00+11:00", "2026-11-25T12:00:00+11:00"],
    ["reception", "2026-11-28T18:00:00+11:00", "2026-11-28T23:00:00+11:00"],
  ] as const;
  const PREVIOUS_TASKS = [
    [6, "2026-08-30"],
    [9, "2026-09-15"],
    [11, "2026-10-25"],
    [13, "2026-11-11"],
    [14, "2026-11-10"],
    [15, "2026-11-20"],
  ] as const;
  const PREVIOUS_PAYMENTS = [
    [2, "2026-10-25"],
    [4, "2026-11-10"],
    [9, "2026-11-20"],
  ] as const;
  const id = (prefix: string, n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

  function previousDatabase(): Database {
    const db = seededDatabase();
    db.exec(
      `UPDATE weddings SET wedding_month = '2026-11', rsvp_deadline = '2026-10-25' WHERE id = '${BOOTSTRAP_WEDDING_ID}';
       UPDATE wedding_invite_customisations SET hero_subtitle = '25 November 2026 · Sydney' WHERE wedding_id = '${BOOTSTRAP_WEDDING_ID}';`,
    );
    for (const [slug, start, end] of PREVIOUS_EVENTS) {
      db.query("UPDATE events SET start_at = ?, end_at = ? WHERE slug = ?").run(start, end, slug);
    }
    for (const [n, due] of PREVIOUS_TASKS) {
      db.query("UPDATE tasks SET due_at = ? WHERE id = ?").run(due, id("tsk_f7d3b1e0", n));
    }
    for (const [n, due] of PREVIOUS_PAYMENTS) {
      db.query("UPDATE payments SET due_at = ? WHERE id = ?").run(due, id("pay_e2a1c0d4", n));
    }
    return db;
  }

  const datesOf = (db: Database) => ({
    wedding: db
      .query("SELECT wedding_month, rsvp_deadline FROM weddings WHERE id = ?")
      .get(BOOTSTRAP_WEDDING_ID),
    subtitle: db.query("SELECT hero_subtitle FROM wedding_invite_customisations").get(),
    events: db.query("SELECT slug, start_at, end_at FROM events ORDER BY start_at").values(),
    tasks: db.query("SELECT id, due_at FROM tasks WHERE due_at IS NOT NULL ORDER BY id").values(),
    payments: db
      .query("SELECT id, due_at FROM payments WHERE due_at IS NOT NULL ORDER BY id")
      .values(),
  });

  const MOVED = {
    wedding: { wedding_month: "2027-11", rsvp_deadline: "2027-10-24" },
    subtitle: { hero_subtitle: "24 November 2027 · Sydney" },
    events: [
      ["catholic", "2027-10-30T10:00:00+11:00", "2027-10-30T13:00:00+11:00"],
      ["kitchen-tea", "2027-11-19T16:00:00+11:00", "2027-11-19T18:00:00+11:00"],
      ["mehendi", "2027-11-21T18:00:00+11:00", "2027-11-21T23:00:00+11:00"],
      ["hindu", "2027-11-24T09:00:00+11:00", "2027-11-24T12:00:00+11:00"],
      ["reception", "2027-11-27T18:00:00+11:00", "2027-11-27T23:00:00+11:00"],
    ],
    tasks: [
      [id("tsk_f7d3b1e0", 6), "2027-08-29"],
      [id("tsk_f7d3b1e0", 9), "2027-09-14"],
      [id("tsk_f7d3b1e0", 11), "2027-10-24"],
      [id("tsk_f7d3b1e0", 13), "2027-11-10"],
      [id("tsk_f7d3b1e0", 14), "2027-11-09"],
      [id("tsk_f7d3b1e0", 15), "2027-11-19"],
    ],
    payments: [
      [id("pay_e2a1c0d4", 2), "2027-10-24"],
      [id("pay_e2a1c0d4", 4), "2027-11-09"],
      [id("pay_e2a1c0d4", 9), "2027-11-19"],
    ],
  };

  it("moves every date on, to what a fresh database has", () => {
    const db = previousDatabase();
    db.exec(readFileSync(SEED, "utf8"));
    expect(datesOf(db)).toEqual(MOVED);
    expect(datesOf(seededDatabase())).toEqual(MOVED);
  });

  it("leaves a month and an event start a tester changed", () => {
    const db = previousDatabase();
    db.exec(
      `UPDATE weddings SET wedding_month = '2026-12';
       UPDATE events SET start_at = '2026-11-28T17:00:00+11:00' WHERE slug = 'reception';`,
    );
    db.exec(readFileSync(SEED, "utf8"));
    expect(datesOf(db)).toEqual({
      ...MOVED,
      wedding: { ...MOVED.wedding, wedding_month: "2026-12" },
      events: [
        ["reception", "2026-11-28T17:00:00+11:00", "2026-11-28T23:00:00+11:00"],
        ...MOVED.events.slice(0, 4),
      ],
    });
  });

  it("leaves a date a tester changed, and moves the rest", () => {
    const db = previousDatabase();
    db.exec(
      `UPDATE weddings SET rsvp_deadline = '2026-12-31';
       UPDATE wedding_invite_customisations SET hero_subtitle = 'Soon';
       UPDATE events SET end_at = '2026-11-28T23:30:00+11:00' WHERE slug = 'reception';
       UPDATE tasks SET due_at = NULL WHERE id = '${id("tsk_f7d3b1e0", 6)}';
       UPDATE payments SET due_at = '2026-12-01' WHERE id = '${id("pay_e2a1c0d4", 2)}';`,
    );
    db.exec(readFileSync(SEED, "utf8"));
    expect(datesOf(db)).toEqual({
      wedding: { wedding_month: "2027-11", rsvp_deadline: "2026-12-31" },
      subtitle: { hero_subtitle: "Soon" },
      events: [
        ["reception", "2026-11-28T18:00:00+11:00", "2026-11-28T23:30:00+11:00"],
        ...MOVED.events.slice(0, 4),
      ],
      tasks: MOVED.tasks.slice(1),
      payments: [[id("pay_e2a1c0d4", 2), "2026-12-01"], ...MOVED.payments.slice(1)],
    });
  });
});

describe("dev-seed.sql over a chart the seating-plans migration moved", () => {
  const PLANS_MIGRATION = "20261026040620_seating_plans.sql";
  const inUse = seatingPlans.find((plan) => plan.selected)!.id;
  const chartTables = seatingTables.filter((t) => t.planId === inUse);
  const chartSeats = seats.filter((s) => s.planId === inUse);

  function seedWithoutSeating(): string {
    const lines = readFileSync(SEED, "utf8").split("\n");
    const isRule = (line: string) => line.startsWith("-- ────");
    const title = lines.findIndex((line) => line.startsWith("-- Seating chart"));
    expect(title, "dev-seed.sql has no Seating chart section").toBeGreaterThan(0);
    const next = lines.findIndex((line, i) => i > title + 1 && isRule(line));
    expect(next, "no section follows Seating chart in dev-seed.sql").toBeGreaterThan(title);
    return [...lines.slice(0, title - 1), ...lines.slice(next)]
      .join("\n")
      .replace("invite_message, frame_id,", "invite_message, design_id,");
  }

  function movedDatabase(): Database {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const files = listMigrations(fileURLToPath(LONG_LIVED));
    const cut = files.indexOf(PLANS_MIGRATION);
    expect(cut, `${PLANS_MIGRATION} is not in the long-lived chain`).toBeGreaterThan(0);
    migrate(db, files.slice(0, cut), LONG_LIVED);
    db.exec(withWeddingDate(seedWithoutSeating()));
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    for (const t of chartTables) {
      db.query(
        `INSERT INTO seating_tables (id, wedding_id, event_id, name, capacity, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(t.id, BOOTSTRAP_WEDDING_ID, t.eventId, t.name, t.capacity, t.sortOrder, now, now);
    }
    for (const s of chartSeats) {
      db.query(
        "INSERT INTO seating_assignments (table_id, event_id, guest_id, created_at) VALUES (?, ?, ?, ?)",
      ).run(s.tableId, s.eventId, s.guestId, now);
    }
    migrate(db, files.slice(cut), LONG_LIVED);
    migrate(db, listMigrations(fileURLToPath(MIGRATIONS)).slice(1));
    return db;
  }

  it("leaves the tables on the migration's plan, and every seat on its table's plan", () => {
    const db = movedDatabase();
    const backfilled = db
      .query<{ id: string }, []>("SELECT id FROM seating_plans WHERE selected = 1")
      .all()
      .map((p) => p.id);
    db.exec(readFileSync(SEED, "utf8"));
    const planOf = (id: string) =>
      db
        .query<{ plan_id: string }, [string]>("SELECT plan_id FROM seating_tables WHERE id = ?")
        .get(id)?.plan_id;
    expect([...new Set(chartTables.map((t) => planOf(t.id)))]).toEqual(backfilled);
    for (const t of seatingTables.filter((table) => table.planId !== inUse)) {
      expect(planOf(t.id)).toBe(t.planId);
    }
    const strays = db
      .query<{ n: number }, []>(
        `SELECT count(*) AS n FROM seating_assignments a
         JOIN seating_tables t ON t.id = a.table_id
         WHERE a.plan_id IS NOT t.plan_id`,
      )
      .get();
    expect(strays?.n).toBe(0);
  });

  it("re-creates a deleted table on the migration's plan, and its seat on that table's plan", () => {
    const db = movedDatabase();
    const [backfilled] = db
      .query<{ id: string }, []>("SELECT id FROM seating_plans WHERE selected = 1")
      .all();
    const gone = chartTables[1]!.id;
    db.query("DELETE FROM seating_tables WHERE id = ?").run(gone);
    db.exec(readFileSync(SEED, "utf8"));
    const table = db
      .query<{ plan_id: string }, [string]>("SELECT plan_id FROM seating_tables WHERE id = ?")
      .get(gone);
    expect(table?.plan_id).toBe(backfilled?.id);
    const restored = db
      .query<{ plan_id: string }, [string]>(
        "SELECT plan_id FROM seating_assignments WHERE table_id = ?",
      )
      .all(gone);
    expect(restored).toEqual(
      seats.filter((s) => s.tableId === gone).map(() => ({ plan_id: backfilled!.id })),
    );
  });
});

type Chair = { table_id: string; guest_id: string; seat: number | null; capacity: number };
const chairsOf = (db: Database) =>
  db
    .query<Chair, []>(
      `SELECT a.table_id, a.guest_id, a.seat, t.capacity FROM seating_assignments a
       JOIN seating_tables t ON t.id = a.table_id ORDER BY a.table_id, a.seat, a.guest_id`,
    )
    .all();

function expectOneGuestAChair(chairs: readonly Chair[]): void {
  const taken = chairs.filter((c) => c.seat !== null).map((c) => `${c.table_id}:${c.seat}`);
  expect(new Set(taken).size).toBe(taken.length);
  for (const c of chairs) {
    if (c.seat !== null) expect(c.seat).toBeLessThan(c.capacity);
  }
}

describe("dev-seed.sql's seating floor", () => {
  it("gives every seeded guest a chair, the long table its split and plan 1 its dance floor", () => {
    const db = seededDatabase();
    const chairs = chairsOf(db);
    expect(chairs).toHaveLength(seats.length);
    expect(chairs.every((c) => c.seat !== null)).toBe(true);
    expectOneGuestAChair(chairs);
    const long = seatingTables.find((t) => t.kind === "long")!;
    expect(
      db
        .query<{ kind: string; seats_a: number | null }, [string]>(
          "SELECT kind, seats_a FROM seating_tables WHERE id = ?",
        )
        .get(long.id),
    ).toEqual({ kind: "long", seats_a: Math.ceil(long.capacity / 2) });
    expect(
      db
        .query<{ id: string; plan_id: string }, []>("SELECT id, plan_id FROM seating_features")
        .all(),
    ).toEqual(seatingFeatures.map((f) => ({ id: f.id, plan_id: f.planId })));
  });

  it("applies over a chart testers changed before the floor, leaving each chair one guest", () => {
    const FLOOR = "20261218011039_seating_floor.sql";
    const files = listMigrations(fileURLToPath(LONG_LIVED));
    const cut = files.indexOf(FLOOR);
    expect(cut, `${FLOOR} is not in the long-lived chain`).toBeGreaterThan(0);
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    migrate(db, files.slice(0, cut), LONG_LIVED);
    const lines = readFileSync(SEED, "utf8").split("\n");
    const title = lines.findIndex((line) => line.startsWith("-- Seating chart"));
    const next = lines.findIndex((line, i) => i > title + 1 && line.startsWith("-- ────"));
    db.exec(
      withWeddingDate(
        [...lines.slice(0, title - 1), ...lines.slice(next)]
          .join("\n")
          .replace("invite_message, frame_id,", "invite_message, design_id,"),
      ),
    );
    const inUse = seatingPlans.find((plan) => plan.selected)!;
    const [first, second] = seatingTables.filter((t) => t.planId === inUse.id);
    const [ada, bo, eli] = [...new Set(seats.map((seat) => seat.guestId))];
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    db.query(
      `INSERT INTO seating_plans (id, wedding_id, event_id, name, selected, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    ).run(inUse.id, BOOTSTRAP_WEDDING_ID, inUse.eventId, inUse.name, now, now);
    for (const [t, capacity] of [
      [first!, 1],
      [second!, second!.capacity],
    ] as const) {
      db.query(
        `INSERT INTO seating_tables (id, wedding_id, event_id, plan_id, name, capacity, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        t.id,
        BOOTSTRAP_WEDDING_ID,
        t.eventId,
        inUse.id,
        t.name,
        capacity,
        t.sortOrder,
        now,
        now,
      );
    }
    for (const [tableId, guestId] of [
      [first!.id, ada!],
      [first!.id, bo!],
      [first!.id, eli!],
    ] as const) {
      db.query(
        "INSERT INTO seating_assignments (table_id, plan_id, event_id, guest_id, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run(tableId, inUse.id, inUse.eventId, guestId, now);
    }
    migrate(db, files.slice(cut), LONG_LIVED);
    migrate(db, listMigrations(fileURLToPath(MIGRATIONS)).slice(1));

    db.exec(readFileSync(SEED, "utf8"));

    const chairs = chairsOf(db);
    expectOneGuestAChair(chairs);
    const atFirst = chairs.filter((c) => c.table_id === first!.id);
    expect(atFirst).toHaveLength(3);
    expect(atFirst.filter((c) => c.seat !== null)).toHaveLength(1);
    const long = seatingTables.find((t) => t.kind === "long")!;
    expect(chairs.filter((c) => c.table_id === long.id).map((c) => c.seat)).toEqual(
      seats.filter((seat) => seat.tableId === long.id).map((_, n) => n),
    );
  });
});

describe("the seed script's owner repoint", () => {
  const script = readFileSync(
    new URL("../../../../scripts/cire-db-seed.sh", import.meta.url),
    "utf8",
  );

  function repointSql(profileId: string): string {
    const seatId = script.match(/OWNER_SEAT_ID="([^"]+)"/)?.[1];
    const command = script.match(/--command \\\n\s+"(DELETE FROM wedding_hosts[^"]+)"/)?.[1];
    expect(seatId, "could not read OWNER_SEAT_ID from cire-db-seed.sh").toBeTruthy();
    expect(command, "could not read the repoint SQL from cire-db-seed.sh").toBeTruthy();
    return command!
      .replaceAll("${CIRE_DEV_OWNER_PROFILE_ID}", profileId)
      .replaceAll("${OWNER_SEAT_ID}", seatId!);
  }

  type Seat = { id: string; osn_profile_id: string; role: string };
  const seatsOf = (db: Database) =>
    db
      .query<Seat, []>(
        "SELECT id, osn_profile_id, role FROM wedding_hosts WHERE wedding_id = 'wed_bootstrap' ORDER BY id",
      )
      .all();

  it("names the seed's own owner seat", () => {
    const seatId = script.match(/OWNER_SEAT_ID="([^"]+)"/)?.[1];
    expect(seatId).toBe(DEV_OWNER_SEAT_ID);
  });

  it("hands the owner seat to the given profile and leaves the wedding one owner", () => {
    const db = seededDatabase();
    db.exec(repointSql("usr_real_person"));
    const owners = seatsOf(db).filter((s) => s.role === "owner");
    expect(owners).toEqual([
      { id: DEV_OWNER_SEAT_ID, osn_profile_id: "usr_real_person", role: "owner" },
    ]);
  });

  it("drops any other seat the profile held first, so the unique seat index holds", () => {
    const db = seededDatabase();
    const cohost = hosts.find((h) => h.role === "editor")!;
    db.exec(repointSql(cohost.osnProfileId));
    const theirs = seatsOf(db).filter((s) => s.osn_profile_id === cohost.osnProfileId);
    expect(theirs).toEqual([
      { id: DEV_OWNER_SEAT_ID, osn_profile_id: cohost.osnProfileId, role: "owner" },
    ]);
  });
});
