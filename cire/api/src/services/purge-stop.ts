import {
  type DeletionRecordBucket,
  type SweepStopState,
  sweepStopState,
} from "@shared/db-utils/deletion-replay";
import { Effect } from "effect";

/** What a read of the restore's stop needs, the purge's or a send's. */
export interface PurgeStopOptions {
  /** The deletion-record bucket, or none where the Worker binds none. */
  readonly bucket: Pick<DeletionRecordBucket, "head"> | undefined;
  /**
   * A deployed tier. There, no bucket bound reads as a bucket that cannot
   * answer: stopped. Only a local run, which may bind none, purges without one.
   */
  readonly deployed: boolean;
  /** Unix milliseconds, for the stop's age. */
  readonly nowMs: number;
  /** How long the bucket may take to answer; `sweepStopState`'s 5 s when absent. */
  readonly timeoutMs?: number;
}

/**
 * Whether `sweep/stop` stands in the deletion-record bucket, as the purge reads
 * it: stopped where the bucket fails or does not answer within the timeout,
 * and on a deployed tier with no bucket bound. The daily Musubi AI drain, the
 * two routes that take a host's seat, guest-comms sends, the daily RSVP digest
 * and the vendor claim sweep read it too.
 */
export const restoreStopState = (options: PurgeStopOptions): Effect.Effect<SweepStopState> =>
  options.bucket === undefined && options.deployed
    ? Effect.succeed<SweepStopState>({ stopped: true, ageDays: null })
    : sweepStopState(options.bucket, options.nowMs, options.timeoutMs);

/**
 * Whether a sweep may run: not while the stop stands, nor when the bucket
 * fails or does not answer within the timeout. Then one line says why, with
 * counts only:
 *
 *  - `deletion sweeps stopped` with `age_days`: a warning, an error once the
 *    stop is a day old, the runbook's limit;
 *  - `deletion sweep stop unreadable; the sweep waits`: an error, when
 *    the bucket could not say.
 *
 * A sweep that may run logs nothing here. The daily Musubi AI drain asks
 * before each of its passes.
 */
export const sweepMayRun = (options: PurgeStopOptions): Effect.Effect<boolean> =>
  restoreStopState(options).pipe(
    Effect.flatMap((stop) =>
      !stop.stopped
        ? Effect.succeed(true)
        : (stop.ageDays === null
            ? Effect.logError("deletion sweep stop unreadable; the sweep waits")
            : stop.ageDays >= 1
              ? Effect.logError("deletion sweeps stopped", { age_days: stop.ageDays })
              : Effect.logWarning("deletion sweeps stopped", { age_days: stop.ageDays })
          ).pipe(Effect.as(false)),
    ),
  );

/** Run `sweep`, the wedding purge, where {@link sweepMayRun} answers true. */
export const sweepUnlessStopped = <E, R>(
  sweep: Effect.Effect<void, E, R>,
  options: PurgeStopOptions,
): Effect.Effect<void, E, R> =>
  sweepMayRun(options).pipe(Effect.flatMap((may) => (may ? sweep : Effect.void)));
