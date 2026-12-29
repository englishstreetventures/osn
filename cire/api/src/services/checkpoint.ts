import { imports } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import type { ChangeScope } from "../schemas/import";
import { PREVIEW_EXPIRES_AFTER_MS } from "./changes";
import type { DeletableBucket } from "./r2-cleanup";
import { reapR2Objects } from "./r2-cleanup";
import { R2Service, storeBeforeImage } from "./r2-imports";
import type { R2Error } from "./r2-imports";
import { forgetRemovedBeforeStatement } from "./removed-households";
import { storedRevertScope } from "./revert";
import { stateExportService } from "./state-export";

/** Retained before-images per wedding, for the changes to its schedule alone and
 *  again for all its others: an event is saved on its own, so a run of those must
 *  not push out the guest list's restore points. Decided in
 *  [[guest-event-editor]] §4/§11: snapshots are small text objects, but unbounded
 *  per-save growth needs a Free-tier cap. The history rows all survive; only
 *  stale R2 before-images age out. */
export const BEFORE_IMAGE_RETENTION = 10;

class PreviewExpired extends Data.TaggedError("PreviewExpired") {}

/**
 * Serialise the wedding's current state at `"snapshot"` fidelity and store it as
 * the before-image for `importId`, returning the two R2 keys to record on the
 * change row. Runs at apply time BEFORE the write set commits — the snapshot
 * must capture the pre-change state.
 *
 * `scope` is the half the change saves: the before-image of a change to the
 * events alone holds no address, consent record, external ID or household code
 * ({@link stateExportService.snapshot}).
 *
 * `previewedAt` is the change's `uploadedAt`. A preview at least
 * {@link PREVIEW_EXPIRES_AFTER_MS} old when the snapshot is ready fails with
 * {@link PreviewExpired} and stores nothing: this is the last check before the
 * put, so no store of a change's before-image comes later than that age.
 */
export function captureBeforeImage(
  importId: string,
  weddingId: string,
  scope: ChangeScope,
  previewedAt: number,
): Effect.Effect<
  { eventsKey: string; guestsKey: string },
  R2Error | PreviewExpired,
  DbService | R2Service
> {
  return Effect.gen(function* () {
    const { eventsCsv, guestsCsv } = yield* stateExportService.snapshot(weddingId, scope);
    if (Temporal.Now.instant().epochMilliseconds - previewedAt >= PREVIEW_EXPIRES_AFTER_MS) {
      return yield* Effect.fail(new PreviewExpired());
    }
    return yield* storeBeforeImage(eventsCsv, guestsCsv, importId);
  }).pipe(Effect.withSpan("cire.checkpoint.captureBeforeImage"));
}

/**
 * Prune before-images beyond the {@link BEFORE_IMAGE_RETENTION} most-recent
 * changes of scope `events` for `weddingId`, and beyond as many of its other
 * changes; a change with no readable scope is one of the others. A reverted
 * change cannot be reverted again, so its before-image is stale at any age and
 * takes none of the places. For every stale change that still HAS a
 * before-image: best-effort delete its two R2 objects, then NULL its
 * before-keys so the row (which stays in the history) is correctly marked as
 * one that cannot be reverted. Never fails: a reap failure is logged + counted
 * (see {@link reapR2Objects}) and the D1 NULL-out still happens so the row's
 * state is honest even if the objects orphan; any other failure is logged, and
 * the next prune finds the same rows.
 *
 * The codes kept for deleted households go with the last before-image that can
 * bring them back: those of deletes older than every change kept outside
 * `events`, and at least an hour old, so a change being saved now keeps its own.
 *
 * `bucket` is the `cire-sheets` binding (`SHEETS`). When absent (local/dev) the
 * reaper logs + counts as orphaned and we still NULL the keys.
 */
export function pruneBeforeImages(
  weddingId: string,
  bucket: DeletableBucket | undefined,
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;

    const withImage = yield* dbQuery(() =>
      db
        .select({
          id: imports.id,
          status: imports.status,
          uploadedAt: imports.uploadedAt,
          summary: imports.summary,
          beforeEventsR2Key: imports.beforeEventsR2Key,
          beforeGuestsR2Key: imports.beforeGuestsR2Key,
        })
        .from(imports)
        .where(and(eq(imports.weddingId, weddingId), isNotNull(imports.beforeEventsR2Key)))
        .orderBy(desc(imports.uploadedAt))
        .all(),
    );

    const seen = { schedule: 0, others: 0 };
    let oldestKept = Infinity;
    const stale = withImage.filter(({ status, summary, uploadedAt }) => {
      if (status === "reverted") return true;
      const group = storedRevertScope(summary) === "events" ? "schedule" : "others";
      seen[group] += 1;
      if (seen[group] > BEFORE_IMAGE_RETENTION) return true;
      if (group === "others") oldestKept = Math.min(oldestKept, uploadedAt);
      return false;
    });
    if (stale.length === 0) return;

    const keys = stale.flatMap((r) => [r.beforeEventsR2Key, r.beforeGuestsR2Key]);
    yield* reapR2Objects(bucket, "sheets", keys);

    const anHourAgo = Temporal.Now.instant().subtract({ hours: 1 }).epochMilliseconds;
    const before = Temporal.Instant.fromEpochMilliseconds(Math.min(oldestKept, anHourAgo));
    yield* dbQuery(() =>
      commitBatchResults(db, [
        db
          .update(imports)
          .set({ beforeEventsR2Key: null, beforeGuestsR2Key: null })
          .where(inArray(imports.id, jsonEachIn(stale.map((r) => r.id)))),
        forgetRemovedBeforeStatement(db, weddingId, before),
      ]),
    );

    yield* Effect.logInfo("before-image prune complete", {
      wedding: weddingId,
      pruned: stale.length,
    });
  }).pipe(
    Effect.withSpan("cire.checkpoint.pruneBeforeImages"),
    Effect.catchCause(() => Effect.logError("before-image prune failed", { wedding: weddingId })),
  );
}
