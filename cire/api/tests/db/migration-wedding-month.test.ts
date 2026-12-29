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
const MIG = migrationNamed("wedding_month_and_setup");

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

function databaseBefore(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(MIG);
  expect(cut).toBeGreaterThan(0);
  for (const file of chain.slice(0, cut)) apply(db, file);
  return db;
}

function wedding(
  db: Database,
  w: string,
  date: string | null,
  starts: readonly string[] = [],
): void {
  db.query(
    "INSERT INTO weddings (id, slug, display_name, wedding_date, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, 1, 1)",
  ).run(w, date);
  starts.forEach((start, n) => {
    db.query(
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES (?, ?, ?, 'E', ?, '', 'Australia/Sydney', ?)",
    ).run(`evt_${w}_${n}`, w, `e${n}`, start, n);
  });
}

type TaskState = { source?: "template" | "manual"; status?: "open" | "done"; dueAt?: string };

function task(db: Database, w: string, id: string, offset: number, state: TaskState = {}): void {
  db.query(
    `INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, created_at, due_offset_days, due_source, status, due_at)
     SELECT ?1, id, ?1, '12m', 1, ?3, ?4, ?5, coalesce(?6, date(wedding_date, ?3 || ' days')) FROM weddings WHERE id = ?2`,
  ).run(id, w, offset, state.source ?? "template", state.status ?? "open", state.dueAt ?? null);
}

const dueAt = (db: Database, id: string) =>
  (db.query("SELECT due_at FROM tasks WHERE id = ?").get(id) as { due_at: string | null }).due_at;

const dayOf = (db: Database, w: string) =>
  db.query("SELECT wedding_date AS date, wedding_month AS month FROM weddings WHERE id = ?").get(w);

function migratedWedding(date: string | null = null): Database {
  const db = databaseBefore();
  wedding(db, "wed", date);
  apply(db, MIG);
  return db;
}

const CASES: ReadonlyArray<{
  id: string;
  date: string | null;
  starts?: readonly string[];
  month: string | null;
  due: string | null;
}> = [
  { id: "no_events", date: "2027-06-20", month: "2027-06", due: "2027-06-01" },
  {
    id: "two_days_running",
    date: "2027-06-20",
    starts: ["2027-06-19T09:00:00+10:00", "2027-06-18T06:00:00+10:00"],
    month: "2027-06",
    due: "2027-06-18",
  },
  {
    id: "engagement_and_ceremony",
    date: "2027-06-20",
    starts: ["2026-09-12T18:00:00+10:00", "2027-06-20T15:00:00+10:00"],
    month: "2027-06",
    due: "2027-06-20",
  },
  {
    id: "engagement_alone",
    date: "2027-06-20",
    starts: ["2026-09-12T18:00:00+10:00"],
    month: "2027-06",
    due: "2027-06-01",
  },
  {
    id: "event_on_the_first",
    date: "2027-06-20",
    starts: ["2027-06-01T10:00", "2027-06-20T10:00"],
    month: "2027-06",
    due: "2027-06-01",
  },
  {
    id: "no_date",
    date: null,
    starts: ["2027-06-19T15:00"],
    month: null,
    due: "2027-06-19",
  },
  {
    id: "unreadable_start",
    date: "2027-06-20",
    starts: ["to be confirmed"],
    month: "2027-06",
    due: "2027-06-01",
  },
  {
    id: "impossible_start",
    date: "2027-02-20",
    starts: ["2027-02-30T10:00:00Z"],
    month: "2027-02",
    due: "2027-02-01",
  },
  { id: "nothing", date: null, month: null, due: null },
  { id: "words", date: "soon", month: null, due: null },
  { id: "no_such_month", date: "2027-13-01", month: null, due: null },
];

describe("migration wedding_month_and_setup", () => {
  it("gives each wedding its date's month, counts open starter tasks from the anchor, and starts no setup", () => {
    const db = databaseBefore();
    for (const { id, date, starts } of CASES) {
      wedding(db, id, date, starts);
      task(db, id, `tsk_${id}`, 0);
    }
    apply(db, MIG);
    const after = CASES.map(({ id }) => ({
      ...(db
        .query(
          "SELECT id, wedding_date, wedding_month, onboarding_step, onboarding_completed_at FROM weddings WHERE id = ?",
        )
        .get(id) as Record<string, unknown>),
      due: dueAt(db, `tsk_${id}`),
    }));
    expect(after).toEqual(
      CASES.map(({ id, date, month, due }) => ({
        id,
        wedding_date: date,
        wedding_month: month,
        onboarding_step: null,
        onboarding_completed_at: null,
        due,
      })),
    );
  });

  it("keeps a task's offset, and leaves a finished task and a due date the couple set", () => {
    const db = databaseBefore();
    wedding(db, "wed", "2027-06-20");
    task(db, "wed", "tsk_open", -365);
    task(db, "wed", "tsk_done", -365, { status: "done" });
    task(db, "wed", "tsk_manual", -365, { source: "manual", dueAt: "2026-09-09" });
    expect(dueAt(db, "tsk_open")).toBe("2026-06-20");
    apply(db, MIG);
    expect(dueAt(db, "tsk_open")).toBe("2026-06-01");
    expect(dueAt(db, "tsk_done")).toBe("2026-06-20");
    expect(dueAt(db, "tsk_manual")).toBe("2026-09-09");
  });

  it("refuses a month that is not YYYY-MM, on insert and on update", () => {
    const db = migratedWedding();
    for (const month of ["2027-13", "2027-00", "2027-6", "2027-06-01"]) {
      expect(() =>
        db.exec(
          `INSERT INTO weddings (id, slug, display_name, wedding_month, created_at, updated_at) VALUES ('x', 'x', 'x', '${month}', 1, 1)`,
        ),
      ).toThrow("weddings_wedding_month_ck");
      expect(() =>
        db.exec(`UPDATE weddings SET wedding_month = '${month}' WHERE id = 'wed'`),
      ).toThrow("weddings_wedding_month_ck");
    }
    for (const month of ["2027-01", "2027-09", "2027-10", "2027-12"]) {
      db.exec(`UPDATE weddings SET wedding_month = '${month}' WHERE id = 'wed'`);
      expect(dayOf(db, "wed")).toEqual({ date: `${month}-01`, month });
    }
  });

  it("refuses an unknown setup step on insert and on update, and a completion time with no step", () => {
    const db = migratedWedding();
    const newWedding = (id: string, columns: string, values: string) =>
      db.exec(
        `INSERT INTO weddings (id, slug, display_name, created_at, updated_at, ${columns}) VALUES ('${id}', '${id}', '${id}', 1, 1, ${values})`,
      );
    expect(() => newWedding("x", "onboarding_step", "'later'")).toThrow(
      "wedding onboarding step is not a known step",
    );
    expect(() => db.exec("UPDATE weddings SET onboarding_step = 'later' WHERE id = 'wed'")).toThrow(
      "wedding onboarding step is not a known step",
    );
    expect(() => newWedding("x", "onboarding_completed_at", "1")).toThrow(
      "weddings_onboarding_completed_ck",
    );
    expect(() =>
      db.exec("UPDATE weddings SET onboarding_completed_at = 1 WHERE id = 'wed'"),
    ).toThrow("weddings_onboarding_completed_ck");
    for (const step of ["partner", "month", "size", "plan"]) {
      newWedding(`new_${step}`, "onboarding_step", `'${step}'`);
      db.exec(`UPDATE weddings SET onboarding_step = '${step}' WHERE id = 'wed'`);
    }
    db.exec("UPDATE weddings SET onboarding_completed_at = 1 WHERE id = 'wed'");
  });

  it("carries a date into the month, and leaves the month for a date already in it", () => {
    const db = migratedWedding("2027-06-20");
    db.exec("UPDATE weddings SET wedding_date = '2027-09-14' WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: "2027-09-14", month: "2027-09" });
    db.exec("UPDATE weddings SET wedding_date = '2027-09-25' WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: "2027-09-25", month: "2027-09" });
    db.exec("UPDATE weddings SET wedding_date = NULL WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: null, month: null });
  });

  it("takes a date that is not one without throwing, and leaves the month empty", () => {
    const db = migratedWedding("2027-06-20");
    expect(() =>
      db.exec("UPDATE weddings SET wedding_date = 'soon' WHERE id = 'wed'"),
    ).not.toThrow();
    expect(db.query("SELECT wedding_month FROM weddings WHERE id = 'wed'").get()).toEqual({
      wedding_month: null,
    });
  });

  it("carries a month into the date as its 1st, and keeps the exact day when the month is saved again", () => {
    const db = migratedWedding("2027-06-20");
    db.exec("UPDATE weddings SET wedding_month = '2027-06' WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: "2027-06-20", month: "2027-06" });
    db.exec("UPDATE weddings SET wedding_month = '2027-09' WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: "2027-09-01", month: "2027-09" });
    db.exec("UPDATE weddings SET wedding_month = NULL WHERE id = 'wed'");
    expect(dayOf(db, "wed")).toEqual({ date: null, month: null });
  });

  it("answers one row to an update of either with RETURNING, and touches no other wedding", () => {
    const db = databaseBefore();
    wedding(db, "wed", "2027-06-20");
    wedding(db, "wed_other", "2027-06-20");
    apply(db, MIG);
    expect(
      db
        .query("UPDATE weddings SET wedding_date = '2027-09-14' WHERE id = 'wed' RETURNING id")
        .all(),
    ).toEqual([{ id: "wed" }]);
    expect(
      db.query("UPDATE weddings SET wedding_month = '2028-01' WHERE id = 'wed' RETURNING id").all(),
    ).toEqual([{ id: "wed" }]);
    expect(dayOf(db, "wed")).toEqual({ date: "2028-01-01", month: "2028-01" });
    expect(dayOf(db, "wed_other")).toEqual({ date: "2027-06-20", month: "2027-06" });
  });
});
