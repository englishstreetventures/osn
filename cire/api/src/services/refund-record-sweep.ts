import { platformRefunds } from "@cire/db";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, inArray, lt } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService } from "../db";
import { metricRefundRecordsSwept } from "../metrics";
import { oneChunk, sweepInChunks } from "./chunked-sweep";

/** Calendar years a finished refund record is kept, from its last change. */
export const REFUND_RECORD_RETENTION_YEARS = 7;

class RefundRecordSweepError extends Data.TaggedError("RefundRecordSweepError")<{
  reason: string;
}> {}

export const refundRecordSweep = {
  /**
   * Delete finished refund records (`refunded`, `auto_refunded`) whose
   * `updated_at` is more than {@link REFUND_RECORD_RETENTION_YEARS} old, one
   * chunk a run. Returns the records deleted.
   *
   * @see wiki/cire/cire-upgrades.md — what finished does and does not say.
   */
  sweepExpiredRefundRecords(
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
        lt(platformRefunds.updatedAt, cutoff),
      );
      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(platformRefunds)
              .where(oneChunk(db, platformRefunds, due))
              .run(),
          ),
        catch: (e) => new RefundRecordSweepError({ reason: String(e) }),
      }).pipe(
        Effect.map(rowsChanged),
        Effect.tap((gone) => Effect.sync(() => metricRefundRecordsSwept("ok", gone))),
      );
      const deleted = yield* sweepInChunks("refund_records", 1, deleteChunk);
      yield* Effect.logInfo("refund record sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricRefundRecordsSwept("error"))),
      Effect.withSpan("cire.upgrade.sweepExpiredRefundRecords"),
    );
  },
};
