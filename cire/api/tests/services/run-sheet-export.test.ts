import { describe, expect, it } from "bun:test";

import { events, taskAssignees, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import {
  MAX_RUN_SHEET_EXPORT_ROWS,
  runSheetExportService,
} from "../../src/services/run-sheet-export";
import { parseCsv } from "../../src/services/spreadsheet";
import { recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertWedding } from "../test-helpers/wedding";

const WED = "wed_rsc";
const HELPER = "whost_rsc_helper";

const series = (count: number) =>
  `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count}) SELECT i FROM n`;

function build(taskCount: number) {
  const db = createDb(":memory:");
  insertWedding(db, { id: WED, slug: "rsc", displayName: "RSC" });
  db.insert(weddingHosts)
    .values({
      id: HELPER,
      weddingId: WED,
      osnProfileId: "usr_rsc_helper",
      addedByOsnProfileId: "usr_x",
      role: "helper",
      createdAt: Temporal.Now.instant(),
    })
    .run();
  if (taskCount > 0) {
    db.$client.run(
      `INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, sort_order, created_at) SELECT 'tsk_' || i, '${WED}', 'Task ' || i, 'day_of', i, 0 FROM (${series(taskCount)})`,
    );
  }
  return db;
}

const csv = (
  db: TestDb,
  reader: { scope: "own" | "full"; viewerHostId: string } = { scope: "full", viewerHostId: "" },
) =>
  Effect.runPromise(
    runSheetExportService
      .csv({ weddingId: WED, ...reader, output: "csv" })
      .pipe(Effect.provideService(DbService, db)),
  );

const rowsOf = (file: { csv: string }) => parseCsv(file.csv).slice(2);

describe("run-sheet.csv: the row ceiling", () => {
  it("is whole at exactly the ceiling, and logs nothing", async () => {
    const db = build(MAX_RUN_SHEET_EXPORT_ROWS);
    let file: Awaited<ReturnType<typeof csv>> | undefined;
    const logs = await captureLogs(async () => {
      file = await csv(db);
    });
    expect(file!.cut).toBe(false);
    expect(rowsOf(file!)).toHaveLength(MAX_RUN_SHEET_EXPORT_ROWS);
    expect(logs).not.toContain("ceiling");
  });

  it("reads one task past the ceiling and no more, says the file was cut, and logs ids alone", async () => {
    const db = build(MAX_RUN_SHEET_EXPORT_ROWS + 50);
    const recorded = recordStatements(db);
    let file: Awaited<ReturnType<typeof csv>> | undefined;
    const logs = await captureLogs(async () => {
      file = await csv(db);
    });
    expect(file!.cut).toBe(true);
    expect(rowsOf(file!)).toHaveLength(MAX_RUN_SHEET_EXPORT_ROWS);
    expect(parseCsv(file!.csv)[1]!.join(" ")).toContain("It was cut at 1,000 rows");
    const read = recorded.find((r) => r.sql.startsWith('select "id", "wedding_id", "title"'));
    expect(read!.rowCounts).toEqual([MAX_RUN_SHEET_EXPORT_ROWS + 1]);
    expect(logs).toContain("[run-sheet-export] export exceeds the export ceiling");
    expect(logs).toContain(WED);
    expect(logs).not.toContain("Task 1");
  });

  it("keeps the checklist's first tasks, whatever order they were stored in", async () => {
    const db = build(MAX_RUN_SHEET_EXPORT_ROWS + 50);
    db.$client.run("UPDATE tasks SET sort_order = -sort_order");
    const titles = rowsOf(await csv(db)).map((row) => row[4]);
    expect(titles[0]).toBe("Task 1050");
    expect(titles.at(-1)).toBe("Task 51");
  });

  it("reads the holders of no task past the ceiling", async () => {
    const db = build(MAX_RUN_SHEET_EXPORT_ROWS + 50);
    db.$client.run(
      `INSERT INTO task_assignees (task_id, host_id, wedding_id, assigned_at) SELECT id, '${HELPER}', '${WED}', 0 FROM tasks`,
    );
    const recorded = recordStatements(db);
    await csv(db);
    const read = recorded.find((r) => r.sql.startsWith('select "task_id", "host_id"'));
    expect(read!.rowCounts).toEqual([MAX_RUN_SHEET_EXPORT_ROWS + 1]);
  });

  it("counts a helper's own tasks alone against it", async () => {
    const db = build(MAX_RUN_SHEET_EXPORT_ROWS + 50);
    db.insert(taskAssignees)
      .values({
        taskId: "tsk_1050",
        hostId: HELPER,
        weddingId: WED,
        assignedAt: Temporal.Now.instant(),
      })
      .run();
    const file = await csv(db, { scope: "own", viewerHostId: HELPER });
    expect(file.cut).toBe(false);
    expect(rowsOf(file).map((row) => row[4])).toEqual(["Task 1050"]);
  });

  it("holds against a schedule whose run of show alone passes it", async () => {
    const db = build(0);
    db.insert(events)
      .values(
        Array.from({ length: 30 }, (_, i) => ({
          id: `evt_${i}`,
          weddingId: WED,
          slug: `evt-${i}`,
          name: `Event ${i}`,
          startAt: "2099-06-20T14:30:00+10:00",
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder: i,
        })),
      )
      .run();
    db.$client.run(
      `INSERT INTO run_of_show_items (event_id, wedding_id, sort_order, time, label) SELECT e.id, '${WED}', n.i, '15:00', 'Line' FROM events e, (${series(40)}) n`,
    );
    const file = await csv(db);
    expect(file.cut).toBe(true);
    expect(rowsOf(file)).toHaveLength(MAX_RUN_SHEET_EXPORT_ROWS);
  });
});
