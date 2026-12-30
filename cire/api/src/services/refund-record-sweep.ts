import { platformRefunds } from "@cire/db";
import { rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, inArray, isNotNull, lt, or } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService } from "../db";
import { metricRefundIdsRemoved } from "../metrics";
import { oneChunk, SWEEP_CHUNK_ROWS } from "./chunked-sweep";

/** Calendar years a refund record keeps its Stripe ids, from `created_at`. */
export const REFUND_ID_RETENTION_YEARS = 7;

class RefundRecordSweepError extends Data.TaggedError("RefundRecordSweepError")<{
  reason: string;
}> {}

export const refundRecordSweep = {
  /**
   * Set `payment_intent_id` and `refund_id` to NULL on refund records older
   * than {@link REFUND_ID_RETENTION_YEARS} whose money has gone back
   * (`refunded`, `auto_refunded`), at most {@link SWEEP_CHUNK_ROWS} a run, in
   * one statement. The row stays as the financial record. Returns the records
   * cleared.
   *
   * @see wiki/compliance/retention.md — the period.
   */
  removeExpiredStripeIds(
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<number, RefundRecordSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = now
        .toZonedDateTimeISO("UTC")
        .subtract({ years: REFUND_ID_RETENTION_YEARS })
        .toInstant();
      const due = and(
        inArray(platformRefunds.status, ["refunded", "auto_refunded"]),
        lt(platformRefunds.createdAt, cutoff),
        or(isNotNull(platformRefunds.paymentIntentId), isNotNull(platformRefunds.refundId)),
      );
      const written = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .update(platformRefunds)
              .set({ paymentIntentId: null, refundId: null })
              .where(oneChunk(db, platformRefunds, due))
              .run(),
          ),
        catch: (e) => new RefundRecordSweepError({ reason: String(e) }),
      });
      const cleared = rowsChanged(written);
      metricRefundIdsRemoved("ok", cleared);
      yield* Effect.logInfo("refund record id sweep complete", { cleared });
      if (cleared === SWEEP_CHUNK_ROWS) {
        yield* Effect.logWarning("scheduled sweep hit its per-run cap", {
          sweep: "refund_record_ids",
          cap: SWEEP_CHUNK_ROWS,
        });
      }
      return cleared;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricRefundIdsRemoved("error"))),
      Effect.withSpan("cire.upgrade.removeExpiredRefundIds"),
    );
  },
};
