import {
  type DeletionRecord,
  type DeletionRecordStore,
  type ErasureOutcome,
  instrumentDeletionRecords as instrument,
} from "@shared/db-utils/deletion-records";
import { Effect } from "effect";

import { metricDeletionRecordWrite } from "../metrics";
import { runCire } from "../observability";
import type { ErasureProgress } from "../services/account-erasure";
import { getWaitUntil } from "./execution-ctx";

export { neverBlocking, settleDeletionRecord } from "@shared/db-utils/deletion-records";

/**
 * cire-api's deletion-record store (`cire-deletion-records`), each write
 * traced as `cire.deletion_record.write` and counted on
 * `cire.deletion.record.writes`; a failed one is logged with its kind and the
 * error's tag, never an id (`@shared/db-utils/deletion-records`).
 */
export const instrumentDeletionRecords = (store: DeletionRecordStore): DeletionRecordStore =>
  instrument(store, { spanName: "cire.deletion_record.write", count: metricDeletionRecordWrite });

/**
 * Runs `work` once the request it belongs to has done its write: handed to the
 * Worker's `waitUntil`, so the answer does not wait for it, or awaited where
 * there is none. `work` must handle its own failures.
 */
export const afterWrite = (request: Request, work: Effect.Effect<void>): Promise<void> => {
  const running = runCire(work);
  const waitUntil = getWaitUntil(request);
  if (waitUntil === undefined) return running;
  waitUntil(running);
  return Promise.resolve();
};

/**
 * Writes the record of a change the database has already taken, which stands
 * whether or not the record can be written: one try, through
 * {@link afterWrite}, that never fails. A failure is logged and counted, with
 * the record's kind and no id. With no store, nothing is recorded.
 */
export const recordAfterWrite = (
  store: DeletionRecordStore | undefined,
  record: DeletionRecord,
  request: Request,
): Promise<void> =>
  store === undefined
    ? Promise.resolve()
    : afterWrite(
        request,
        instrumentDeletionRecords(store)
          .write(record)
          .pipe(
            Effect.asVoid,
            Effect.catch(() => Effect.void),
            Effect.catchDefect(() =>
              Effect.logError("deletion record write failed", { kind: record.kind }),
            ),
          ),
      );

/**
 * What one call of the account erasure did, for its record, read from the
 * progress it kept (`services/account-erasure.ts`): the weddings it deleted,
 * every seat of the account it removed (its weddings' batches and its
 * clean-up's), the batch it had sent when it stopped, and when it ended: call
 * it once the call's last batch has answered. However the restored rows stand,
 * a replay deletes only the weddings listed as deleted, takes only the seats
 * listed, and leaves rows written after the call ended.
 */
export const erasureOutcome = (progress: ErasureProgress, finished: boolean): ErasureOutcome => {
  const writing = progress.writing;
  return {
    deletedWeddings: progress.owned.filter((o) => o.outcome === "deleted").map((o) => o.weddingId),
    removedSeats: [
      ...progress.owned.flatMap(({ weddingId, seatHolders }) =>
        seatHolders.map((profileId) => ({ weddingId, profileId })),
      ),
      ...progress.lowerSeats,
    ],
    unsettledWeddings: writing !== null && writing !== "clean_up" ? [writing.weddingId] : [],
    cleanUp: progress.cleanedUp ? "done" : writing === "clean_up" ? "unsettled" : "not_run",
    finished,
    doneAt: Date.now(),
  };
};
