import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import type { DbService } from "../db";
import { serialiseCsv } from "../lib/csv";
import type { CappedCsv } from "../lib/csv";
import { RUN_SHEET_CSV_HEADER, runSheetCsvRows } from "../lib/run-sheet-csv";
import type { RunSheetOutput } from "../metrics";
import { shownName } from "./osn-bridge";
import type { OsnProfileDisplayResolver } from "./osn-bridge";
import { MAX_PLANNING_EXPORT_ROWS } from "./planning-export";
import { runSheetService } from "./run-sheet";
import type { RunSheetReader } from "./run-sheet";

/**
 * Row ceiling on `run-sheet.csv`, the checklist file's own: its heaviest rows
 * are the same tasks with the same notes. It counts every row but the first,
 * which says when the file was made. Tasks have no cap, so the read stops one
 * past the ceiling; events and their run of show are capped by the schedule,
 * and the rows stop being built one past it too.
 */
export const MAX_RUN_SHEET_EXPORT_ROWS = MAX_PLANNING_EXPORT_ROWS;

export const runSheetExportService = {
  /**
   * The run sheet as a CSV file, holding exactly what `runSheetService.read`
   * gives this reader on screen: the whole day, or for an `own` reader their
   * tasks and those tasks' events. The names of holders and of people the notes
   * mention go in as text, never a photo, and a failed lookup never fails the
   * file. A cut file says so in its first row and is logged.
   */
  csv(
    reader: RunSheetReader & { output: Exclude<RunSheetOutput, "view"> },
    resolveDisplays?: OsnProfileDisplayResolver,
  ): Effect.Effect<CappedCsv, never, DbService> {
    const { weddingId, scope, viewerHostId } = reader;
    return Effect.gen(function* () {
      const sheet = yield* runSheetService.read({
        ...reader,
        taskLimit: MAX_RUN_SHEET_EXPORT_ROWS,
      });
      const displays = yield* runSheetService.displays(weddingId, sheet.people, resolveDisplays);
      const names = new Map(
        sheet.people.map((person) => {
          const display = displays.get(person.osnProfileId);
          return [person.hostId, display ? shownName(display) : null];
        }),
      );
      const nameOf = (hostId: string) => names.get(hostId) ?? null;
      const { rows, cut } = runSheetCsvRows({
        scope,
        items: sheet.items,
        readerName: nameOf(viewerHostId),
        nameOf,
        madeAt: Temporal.Instant.from(sheet.readAt),
        maxRows: MAX_RUN_SHEET_EXPORT_ROWS,
        tasksCut: sheet.tasksCut,
      });
      if (cut) {
        yield* Effect.logWarning("[run-sheet-export] export exceeds the export ceiling").pipe(
          Effect.annotateLogs({
            weddingId,
            scope,
            export: "run-sheet.csv",
            exportCap: MAX_RUN_SHEET_EXPORT_ROWS,
            truncated: true,
          }),
        );
      }
      return { csv: serialiseCsv(RUN_SHEET_CSV_HEADER, rows), cut };
    }).pipe(Effect.withSpan("cire.run_sheet.export"));
  },
};
