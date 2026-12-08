import { weddingHosts, weddingReplayHolds, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { OperatorEntry } from "@shared/db-utils/deletion-replay";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Clock, Data, Effect } from "effect";

import { bound, DbService, outerColumn } from "../db";
import { RESTORE_WINDOW_S } from "../db/live-wedding";

/** The `kind` of a held wedding's entry in the operator's holds list. */
export const HELD_WEDDING_KIND = "held_wedding";

/**
 * Why a wedding is held, in the operator's holds list; fixed tokens, never an
 * id. `window_open`: its restore window is still open, so its owners can still
 * restore it and the purge would not take it yet. `window_passed`: past its
 * window, so only the hold keeps it from the purge.
 */
export const CIRE_HOLD_REASONS = ["window_open", "window_passed"] as const;
export type CireHoldReason = (typeof CIRE_HOLD_REASONS)[number];

export class WeddingHoldError extends Data.TaggedError("WeddingHoldError")<{
  readonly op: "place" | "hold" | "read" | "release";
  readonly cause: unknown;
}> {}

const seconds = (ms: number): number => Math.floor(ms / 1_000);

const newKey = () => sql<string>`lower(hex(randomblob(16)))`.as("key");

const ownerSeatOn = (wedding: SQL): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${wedding} AND ${weddingHosts.role} = 'owner')`;

/**
 * The `wedding_replay_holds` row the statement reads still holds the
 * `weddings` row the statement reads: not released, placed for the
 * `deleted_at` the wedding still carries, and an owner seat left on it. The
 * one definition of a standing hold: the purge's `replayHeld` and the
 * operator's holds list both read it.
 */
export const replayHoldStands = (): SQL =>
  sql`(${weddingReplayHolds.releasedAt} IS NULL AND ${weddingReplayHolds.deletedAt} = ${outerColumn(weddings.deletedAt)} AND ${ownerSeatOn(outerColumn(weddingReplayHolds.weddingId))})`;

const placeable = (sinceMs: number, untilMs: number): SQL =>
  sql`${weddings.deletedAt} < ${Math.ceil(untilMs / 1_000)} AND ${weddings.deletedAt} > ${seconds(sinceMs) - RESTORE_WINDOW_S} AND ${ownerSeatOn(outerColumn(weddings.id))} AND NOT EXISTS (SELECT 1 FROM ${weddingReplayHolds} WHERE ${weddingReplayHolds.weddingId} = ${outerColumn(weddings.id)} AND ${weddingReplayHolds.since} = ${sinceMs})`;

const holdColumns = (sinceMs: number, placedAt: Date) => ({
  weddingId: weddings.id,
  since: bound(sinceMs, weddingReplayHolds.since),
  deletedAt: weddings.deletedAt,
  placedAt: bound(placedAt, weddingReplayHolds.placedAt),
  key: newKey(),
});

const now = Clock.currentTimeMillis.pipe(Effect.map((ms) => new Date(ms)));

/**
 * Holds every wedding the replay of the restore at `sinceMs`, finished by
 * `untilMs`, holds ({@link placeable}), each under a fresh random key, and
 * answers how many; on a dry run counts them and writes nothing.
 */
export const placeWeddingHolds = (
  sinceMs: number,
  untilMs: number,
  dryRun: boolean,
): Effect.Effect<number, WeddingHoldError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const fail = (cause: unknown) => new WeddingHoldError({ op: "place", cause });
    if (dryRun) {
      const [row] = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db.select({ n: count() }).from(weddings).where(placeable(sinceMs, untilMs)).all(),
          ),
        catch: fail,
      });
      return Number(row?.n ?? 0);
    }
    const placedAt = yield* now;
    const result = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db
            .insert(weddingReplayHolds)
            .select(
              db
                .select(holdColumns(sinceMs, placedAt))
                .from(weddings)
                .where(placeable(sinceMs, untilMs)),
            )
            .onConflictDoNothing()
            .run(),
        ),
      catch: fail,
    });
    return rowsChanged(result);
  }).pipe(Effect.withSpan("cire.deletion_replay.place_holds", { attributes: { dry_run: dryRun } }));

const holdWhere = (
  which: SQL,
  sinceMs: number,
): Effect.Effect<number, WeddingHoldError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const placedAt = yield* now;
    const result = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db
            .insert(weddingReplayHolds)
            .select(
              db
                .select(holdColumns(sinceMs, placedAt))
                .from(weddings)
                .where(
                  and(which, isNotNull(weddings.deletedAt), ownerSeatOn(outerColumn(weddings.id))),
                ),
            )
            .onConflictDoUpdate({
              target: [weddingReplayHolds.weddingId, weddingReplayHolds.since],
              set: { deletedAt: sql`excluded.deleted_at` },
              setWhere: sql`${weddingReplayHolds.releasedAt} IS NULL AND ${weddingReplayHolds.deletedAt} <> excluded.deleted_at`,
            })
            .run(),
        ),
      catch: (cause) => new WeddingHoldError({ op: "hold", cause }),
    });
    return rowsChanged(result);
  });

/**
 * Holds one wedding for the restore at `sinceMs` as it stands now: when it is
 * soft-deleted and has an owner seat, its (wedding, restore point) row is
 * written naming its current `deleted_at`, under a fresh key, or, when the row
 * is there and unreleased, moved to that `deleted_at` under the key it has. A
 * released row is never touched. Answers the rows written: 0 when there is
 * nothing to hold, the row is released, or it already names that `deleted_at`.
 */
export const holdWedding = (
  weddingId: string,
  sinceMs: number,
): Effect.Effect<number, WeddingHoldError, DbService> =>
  holdWhere(eq(weddings.id, weddingId), sinceMs).pipe(
    Effect.withSpan("cire.deletion_replay.hold_wedding"),
  );

/**
 * {@link holdWedding} for every wedding of `weddingIds`, in one statement;
 * none for an empty list. Answers the rows written.
 */
export const holdWeddings = (
  weddingIds: ReadonlyArray<string>,
  sinceMs: number,
): Effect.Effect<number, WeddingHoldError, DbService> =>
  weddingIds.length === 0
    ? Effect.succeed(0)
    : holdWhere(inArray(weddings.id, jsonEachIn(weddingIds)), sinceMs).pipe(
        Effect.withSpan("cire.deletion_replay.hold_weddings"),
      );

/**
 * Every hold that still stands ({@link replayHoldStands}), as entries of the
 * operator's holds list: the hold's key, {@link HELD_WEDDING_KIND}, whether
 * the wedding's restore window has passed at `nowMs` (as the purge judges it),
 * and the wedding.
 */
export const readWeddingHolds = (
  nowMs: number,
): Effect.Effect<OperatorEntry[], WeddingHoldError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db
            .select({
              key: weddingReplayHolds.key,
              weddingId: weddingReplayHolds.weddingId,
              deletedAt: weddingReplayHolds.deletedAt,
            })
            .from(weddingReplayHolds)
            .innerJoin(weddings, eq(weddings.id, weddingReplayHolds.weddingId))
            .where(replayHoldStands())
            .all(),
        ),
      catch: (cause) => new WeddingHoldError({ op: "read", cause }),
    });
    const passedAtS = seconds(nowMs) - RESTORE_WINDOW_S;
    return rows.map((row): OperatorEntry => ({
      key: row.key,
      kind: HELD_WEDDING_KIND,
      reason: (seconds(row.deletedAt.getTime()) <= passedAtS
        ? "window_passed"
        : "window_open") satisfies CireHoldReason,
      subject: row.weddingId,
    }));
  }).pipe(Effect.withSpan("cire.deletion_replay.read_holds"));

/**
 * The operator's release: every unreleased hold `keys` names is released (its
 * row kept, so the same restore point never holds the wedding again), and the
 * purge takes the wedding at its next run unless another hold stands. Answers
 * how many it released; on a dry run counts them and writes nothing.
 */
export const releaseWeddingHolds = (
  keys: ReadonlyArray<string>,
  dryRun = false,
): Effect.Effect<number, WeddingHoldError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const fail = (cause: unknown) => new WeddingHoldError({ op: "release", cause });
    const named = and(
      inArray(weddingReplayHolds.key, jsonEachIn(keys)),
      isNull(weddingReplayHolds.releasedAt),
    );
    if (dryRun) {
      const [row] = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(db.select({ n: count() }).from(weddingReplayHolds).where(named).all()),
        catch: fail,
      });
      return Number(row?.n ?? 0);
    }
    const releasedAt = yield* now;
    const result = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(db.update(weddingReplayHolds).set({ releasedAt }).where(named).run()),
      catch: fail,
    });
    return rowsChanged(result);
  }).pipe(
    Effect.withSpan("cire.deletion_replay.release_holds", { attributes: { dry_run: dryRun } }),
  );
