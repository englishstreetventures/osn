import type { DeploymentEnvironment } from "@shared/observability/config";
import { inArray, type SQL, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import type { Db } from "../db";

/** Rows one statement of a chunked sweep deletes at most. */
export const SWEEP_CHUNK_ROWS = 500;

/**
 * Chunks one sweep deletes a run on a tier on Workers Free, whose daily cron
 * has 50 D1 queries for all its jobs. What is left goes the next night.
 *
 * @see wiki/shared/free-tier-limits.md — what the daily run spends.
 */
export const SWEEP_CHUNKS_PER_RUN = 3;

/**
 * The same on production, on Workers Paid with 1,000 queries: 50,000 rows a
 * table a night, so that a record goes within a day of its end, as the privacy
 * notices say.
 */
export const PRODUCTION_SWEEP_CHUNKS_PER_RUN = 100;

const SWEEP_PAUSE_MS = 75;

/** The chunks one sweep deletes a run on `tier`. */
export const sweepChunksFor = (tier: DeploymentEnvironment): number =>
  tier === "production" ? PRODUCTION_SWEEP_CHUNKS_PER_RUN : SWEEP_CHUNKS_PER_RUN;

/**
 * The condition that picks one chunk of `table`'s rows that `due` matches. It
 * binds the same few values whatever the chunk size.
 */
export const oneChunk = (db: Db, table: SQLiteTable, due: SQL | undefined): SQL =>
  inArray(
    sql`rowid`,
    db
      .select({ rowid: sql<number>`rowid`.mapWith(Number) })
      .from(table)
      .where(due)
      .limit(SWEEP_CHUNK_ROWS),
  );

/** The sweeps that run through {@link sweepInChunks}, as its cap line names them. */
export type ChunkedSweep =
  | "guest_sessions"
  | "organiser_sessions"
  | "vendor_claims"
  | "stale_previews"
  | "rsvp_changes"
  | "realtime_subscribe_budget"
  | "refund_records";

/**
 * Run `deleteChunk`, which deletes one {@link oneChunk} and answers how many
 * rows went, until a chunk comes back short or `maxChunks` have run, with a
 * pause between two so that other writes get in. A run whose last chunk was
 * full has likely left rows behind, and logs its cap as a warning. Returns the
 * rows deleted.
 *
 * A failed chunk fails the run and leaves the chunks before it deleted, so
 * `deleteChunk` counts and cleans up after its own rows.
 */
export const sweepInChunks = <E, R>(
  sweep: ChunkedSweep,
  maxChunks: number,
  deleteChunk: Effect.Effect<number, E, R>,
): Effect.Effect<number, E, R> =>
  Effect.gen(function* () {
    let deleted = 0;
    for (let chunk = 0; chunk < maxChunks; chunk++) {
      if (chunk > 0) yield* Effect.sleep(SWEEP_PAUSE_MS);
      const gone = yield* deleteChunk;
      deleted += gone;
      if (gone < SWEEP_CHUNK_ROWS) return deleted;
    }
    yield* Effect.logWarning("scheduled sweep hit its per-run cap", {
      sweep,
      cap: maxChunks * SWEEP_CHUNK_ROWS,
    });
    return deleted;
  });
