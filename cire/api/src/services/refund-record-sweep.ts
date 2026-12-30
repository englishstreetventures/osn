import { platformRefunds } from "@cire/db";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, inArray, lt } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService } from "../db";
import { metricRefundRecordsDeleted } from "../metrics";
import { oneChunk, SWEEP_CHUNK_ROWS } from "./chunked-sweep";

/** Calendar years a finished refund record is kept, from `created_at`. */
export const REFUND_RECORD_RETENTION_YEARS = 7;

class RefundRecordSweepError extends Data.TaggedError("RefundRecordSweepError")<{
  reason: string;
}> {}

export const refundRecordSweep = {
  /**
   * Delete refund records older than {@link REFUND_RECORD_RETENTION_YEARS}
   * whose money has gone back (`refunded`, `auto_refunded`), at most
   * {@link SWEEP_CHUNK_ROWS} a run, in one statement. Returns the records
   * deleted.
   *
   * @see wiki/compliance/retention.md — the period.
   */
  deleteExpiredRecords(
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<number, RefundRecordSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = now
        .toZonedDateTimeISO("UTC")
        .subtract({ years: REFUND_RECORD_RETENTION_YEARS })
        .toInstant();
      const due = and(
        inArray(platformRefunds.status, ["refunded", "auto_refunded"]),
        lt(platformRefunds.createdAt, cutoff),
      );
      const written = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(platformRefunds)
              .where(oneChunk(db, platformRefunds, due))
              .run(),
          ),
        catch: (e) => new RefundRecordSweepError({ reason: String(e) }),
      });
      const deleted = rowsChanged(written);
      metricRefundRecordsDeleted("ok", deleted);
      yield* Effect.logInfo("refund record sweep complete", { deleted });
      if (deleted === SWEEP_CHUNK_ROWS) {
        yield* Effect.logWarning("scheduled sweep hit its per-run cap", {
          sweep: "refund_records",
          cap: SWEEP_CHUNK_ROWS,
        });
      }
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricRefundRecordsDeleted("error"))),
      Effect.withSpan("cire.upgrade.deleteExpiredRefundRecords"),
    );
  },
};
