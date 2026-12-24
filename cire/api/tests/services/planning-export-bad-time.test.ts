import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { planningExportService } from "../../src/services/planning-export";

const W = BOOTSTRAP_WEDDING_ID;

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  db.run(
    sql`INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, status, sort_order, created_at, completed_at) VALUES
      ('t_bad', ${W}, 'Bad', 'day_of', 'done', 0, 1700000000, 'not a time'),
      ('t_good', ${W}, 'Good', 'day_of', 'done', 1, 1700000000, 1700000000)`,
  );
  db.run(
    sql`INSERT INTO budget_items (id, wedding_id, category, name, created_at, updated_at) VALUES ('b', ${W}, 'venue', 'Hall', 1700000000, 1700000000)`,
  );
  db.run(
    sql`INSERT INTO payments (id, budget_item_id, label, amount_minor, created_at, paid_at) VALUES
      ('p_bad', 'b', 'Bad', 1, 1700000000, 1e300),
      ('p_good', 'b', 'Good', 1, 1700000001, 1700000000)`,
  );
  return db;
}

const lineOf = (csv: string, label: string) =>
  csv.split(/\r?\n/).find((line) => line.includes(label));

describe("a planning file with a stored time that names no moment", () => {
  it("still holds every task, and reads that time as 1970", async () => {
    const csv = await Effect.runPromise(
      planningExportService.tasksCsv(W).pipe(Effect.provideService(DbService, build())),
    );
    expect(lineOf(csv, "Bad")).toContain("1970-01-01T00:00:00.000Z");
    expect(lineOf(csv, "Good")).toContain("2023-11-14T22:13:20.000Z");
  });

  it("still holds every payment, and reads that time as 1970", async () => {
    const csv = await Effect.runPromise(
      planningExportService.budgetCsv(W).pipe(Effect.provideService(DbService, build())),
    );
    expect(lineOf(csv, "Bad")).toContain("1970-01-01T00:00:00.000Z");
    expect(lineOf(csv, "Good")).toContain("2023-11-14T22:13:20.000Z");
  });
});
