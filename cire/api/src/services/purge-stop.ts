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
 * and on a deployed tier with no bucket bound. Guest-comms sends, the daily RSVP
 * digest and the vendor claim sweep read it too.
 */
export const restoreStopState = (options: PurgeStopOptions): Effect.Effect<SweepStopState> =>
  options.bucket === undefined && options.deployed
    ? Effect.succeed<SweepStopState>({ stopped: true, ageDays: null })
    : sweepStopState(options.bucket, options.nowMs, options.timeoutMs);

/**
 * Run `purge` unless the stop stands, or the bucket fails or does not answer
 * within the timeout. A stopped purge does not run, and one line says why, with
 * counts only:
 *
 *  - `deletion sweeps stopped` with `age_days`: a warning, an error once the
 *    stop is a day old, the runbook's limit;
 *  - `deletion sweep stop unreadable; the wedding purge waits`: an error, when
 *    the bucket could not say.
 *
 * A running purge logs nothing here.
 */
export const purgeUnlessStopped = <E, R>(
  purge: Effect.Effect<void, E, R>,
  options: PurgeStopOptions,
): Effect.Effect<void, E, R> => {
  return restoreStopState(options).pipe(
    Effect.flatMap((stop) =>
      !stop.stopped
        ? purge
        : stop.ageDays === null
          ? Effect.logError("deletion sweep stop unreadable; the wedding purge waits")
          : stop.ageDays >= 1
            ? Effect.logError("deletion sweeps stopped", { age_days: stop.ageDays })
            : Effect.logWarning("deletion sweeps stopped", { age_days: stop.ageDays }),
    ),
  );
};
