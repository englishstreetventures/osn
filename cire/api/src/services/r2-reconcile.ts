import type { Temporal } from "@shared/temporal";
import { Data, Effect, Option, Schema } from "effect";

import { metricR2ObjectsSwept, metricR2ReconcileBatch } from "../metrics";
import { reapR2Objects } from "./r2-cleanup";
import type { DeletableBucket, R2BucketLabel } from "./r2-cleanup";

/** An object uploaded less than this long ago is never a candidate: 7 days. */
export const RECONCILE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Most objects one run deletes. A larger backlog is left for the next run; the
 * orphans are stable, so nothing is lost by waiting. One multi-key R2 delete.
 */
export const RECONCILE_DELETE_CAP = 500;

/**
 * A lap older than this logs a warning on every run: 30 days. It is the signal
 * that a bucket has outgrown its listing budget, since a failed delete's data
 * can outlive its deletion date by up to one lap.
 */
export const LAP_WARNING_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * While an object is at this key the bucket's reconciler deletes nothing. It
 * lies outside every walked prefix (`imports/`, `assets/`), in the `reconcile/`
 * area beside the position objects, and nothing in the Worker writes it.
 */
export const RECONCILE_STOP_KEY = "reconcile/stop";

/**
 * Most runs a hold on a halving lasts: 7, a week of daily runs. A stopped or
 * disabled run does not count, so the operator's stop never uses it up.
 */
export const RECONCILE_HOLD_RUNS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

const LIST_PAGE_SIZE = 1000;

/**
 * Listable and deletable R2. Cloudflare's `R2Bucket` satisfies this
 * structurally; the delete half is exactly {@link DeletableBucket}, because the
 * bucket goes straight to {@link reapR2Objects}.
 */
export interface ReconcilableBucket extends DeletableBucket {
  head(key: string): Promise<{ key: string; uploaded: Pick<Date, "getTime"> } | null>;
  list(options?: {
    prefix?: string;
    cursor?: string;
    startAfter?: string;
    limit?: number;
  }): Promise<{
    objects: ReadonlyArray<{ key: string; uploaded: Pick<Date, "getTime"> }>;
    truncated: boolean;
    cursor?: string;
  }>;
}

/** The R2 calls {@link r2PositionStore} makes. `R2Bucket` satisfies it. */
export interface PositionBucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string): Promise<R2Object | null | void>;
  delete(keys: string | string[]): Promise<void>;
}

interface WalkState {
  readonly after: string | null;
  readonly lapStartedAt: number;
}

interface ReconcileState {
  readonly walk: WalkState | undefined;
  readonly referenced: number | undefined;
  readonly heldRuns: number | undefined;
}

/** What a reconciler tells the operator, by email from the cron. */
export type ReconcileAlert =
  | {
      readonly kind: "held";
      readonly bucket: R2BucketLabel;
      readonly referencingRows: number;
      readonly previousRows: number;
      readonly heldRuns: number;
      readonly runsLeft: number;
    }
  | {
      readonly kind: "released";
      readonly bucket: R2BucketLabel;
      readonly referencingRows: number;
      readonly previousRows: number;
    }
  | { readonly kind: "stopped"; readonly bucket: R2BucketLabel; readonly stoppedDays: number };

/** Storage for a {@link ReconcileState}, as text. Either call failing fails the run. */
export interface PositionStore {
  /** The stored text, or undefined when nothing is stored. */
  readonly read: Effect.Effect<string | undefined, R2ReconcileError>;
  /** Store `text`; undefined removes what is stored. */
  readonly write: (text: string | undefined) => Effect.Effect<void, R2ReconcileError>;
}

/** How much of a bucket one run may list. */
export interface ListLimits {
  readonly maxObjects: number;
  /** R2 may return a short page that is still truncated, so objects alone do not bound the calls. */
  readonly maxListCalls: number;
}

/**
 * A walk bounded per run. It always carries a position: without one, every run
 * would start at the first key and the objects past the budget would never be
 * walked.
 */
export interface ListBudget extends ListLimits {
  readonly position: PositionStore;
}

/** What the reference check answers about the keys it was asked. */
export interface NamedKeys {
  /**
   * Every one of the asked keys that a live row names, compared as exact
   * strings, and none of them that no live row names; it may hold other keys.
   */
  readonly named: ReadonlySet<string>;
  /**
   * How many live rows name a key under the prefix, read in the same statement
   * as {@link NamedKeys.named} so the two describe one moment.
   */
  readonly referencingRows: number;
}

export interface ReconcilePlan<R> {
  readonly label: R2BucketLabel;
  /** Only keys under this prefix are listed or deleted. */
  readonly prefix: string;
  /**
   * One key a live row names, or undefined when no live row names any. Read
   * first, and only in a run that found candidates. A defect aborts the run.
   */
  readonly liveSample: Effect.Effect<string | undefined, never, R>;
  /**
   * Which of `keys` live rows name, and how many live rows there are. Called
   * once per run, after the walk. A defect aborts the run.
   */
  readonly named: (keys: ReadonlyArray<string>) => Effect.Effect<NamedKeys, never, R>;
  /**
   * Absent: the whole prefix is walked every run, and with nowhere to keep a
   * count the hold on a halving compares nothing.
   */
  readonly budget?: ListBudget;
  /**
   * Told when a run is stopped, held, or ends a hold, before anything is
   * written. It should not fail; a failure or defect is logged and the run
   * goes on.
   */
  readonly alertOperator?: (alert: ReconcileAlert) => Effect.Effect<void, never>;
}

export class R2ReconcileError extends Data.TaggedError("R2ReconcileError")<{
  bucket: R2BucketLabel;
  reason: string;
}> {}

/**
 * A {@link PositionStore} kept as one small JSON object in an R2 bucket. `key`
 * must lie outside every prefix a reconciler walks, so no walk lists it.
 */
export function r2PositionStore(
  bucket: PositionBucket,
  key: string,
  label: R2BucketLabel,
): PositionStore {
  const failed = (op: "read" | "write") => (cause: unknown) =>
    new R2ReconcileError({ bucket: label, reason: `position ${op} failed: ${String(cause)}` });
  return {
    read: Effect.tryPromise({
      try: async () => {
        const object = await bucket.get(key);
        return object ? await object.text() : undefined;
      },
      catch: failed("read"),
    }),
    write: (text) =>
      Effect.tryPromise({
        try: async () => {
          if (text === undefined) await bucket.delete(key);
          else await bucket.put(key, text);
        },
        catch: failed("write"),
      }),
  };
}

const StoredState = Schema.Struct({
  after: Schema.optional(Schema.NullOr(Schema.String)),
  lapStartedAt: Schema.optional(Schema.Number),
  referenced: Schema.optional(Schema.Number),
  heldRuns: Schema.optional(Schema.Number),
});

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

function parseState(text: string, prefix: string, now: number): ReconcileState | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  return Option.match(Schema.decodeUnknownOption(StoredState)(parsed), {
    onNone: () => undefined,
    onSome: ({ after, lapStartedAt, referenced, heldRuns }): ReconcileState | undefined => {
      if (referenced !== undefined && !isCount(referenced)) return undefined;
      if (
        heldRuns !== undefined &&
        (referenced === undefined ||
          !Number.isSafeInteger(heldRuns) ||
          heldRuns < 1 ||
          heldRuns > RECONCILE_HOLD_RUNS)
      ) {
        return undefined;
      }
      if (after === undefined && lapStartedAt === undefined) {
        return referenced === undefined ? undefined : { walk: undefined, referenced, heldRuns };
      }
      if (after === undefined || lapStartedAt === undefined) return undefined;
      const walkable =
        (after === null || after.startsWith(prefix)) &&
        Number.isFinite(lapStartedAt) &&
        lapStartedAt <= now;
      return walkable ? { walk: { after, lapStartedAt }, referenced, heldRuns } : undefined;
    },
  });
}

function stateText(state: ReconcileState): string | undefined {
  if (state.walk === undefined && state.referenced === undefined) return undefined;
  return JSON.stringify({
    ...state.walk,
    referenced: state.referenced,
    heldRuns: state.heldRuns,
  });
}

/**
 * Whether the cron should leave both reconcilers off, from the
 * `CIRE_R2_RECONCILE_DISABLED` binding. Only an absent value, boolean `false`,
 * or text that reads `false` once trimmed and lower-cased keeps them on; any
 * other value, a typo included, turns them off, since the flag exists to stop
 * deletion. The binding is not always a string: wrangler passes a TOML or
 * dashboard value through with its own type.
 */
export function reconcileDisabled(value: unknown): boolean {
  if (value === undefined || value === false) return false;
  return typeof value !== "string" || value.trim().toLowerCase() !== "false";
}

/**
 * Delete the objects under `plan.prefix` that no live row names and that are
 * older than the grace window. Returns how many were handed to the reaper;
 * 0 when the run aborts or finds nothing.
 *
 * @param bucket the bucket binding. Absent: nothing to reconcile.
 * @param now    the clock the grace window and the lap are measured against.
 */
export function reconcileOrphanObjects<R>(
  bucket: ReconcilableBucket | undefined,
  plan: ReconcilePlan<R>,
  now: Temporal.Instant,
): Effect.Effect<number, R2ReconcileError, R> {
  const { label, prefix, budget } = plan;
  const nowMs = now.epochMilliseconds;

  const warnOnFailure = <A, Req>(
    effect: Effect.Effect<A, R2ReconcileError, Req>,
    message: string,
  ): Effect.Effect<A, R2ReconcileError, Req> =>
    effect.pipe(
      Effect.tapError((err) => Effect.logWarning(message, { bucket: label, reason: err.reason })),
    );

  const fail = (reason: string, message: string) =>
    warnOnFailure(Effect.fail(new R2ReconcileError({ bucket: label, reason })), message);

  const referenceRead = <A>(
    effect: Effect.Effect<A, never, R>,
  ): Effect.Effect<A, R2ReconcileError, R> =>
    warnOnFailure(
      effect.pipe(
        Effect.catchDefect((cause) =>
          Effect.fail(new R2ReconcileError({ bucket: label, reason: String(cause) })),
        ),
      ),
      "r2 reconcile aborted — referenced-key read failed",
    );

  const alert = (event: ReconcileAlert) =>
    plan.alertOperator
      ? plan.alertOperator(event).pipe(
          Effect.catchCause(() =>
            Effect.logWarning("r2 reconcile operator alert failed", {
              bucket: label,
              kind: event.kind,
            }),
          ),
        )
      : Effect.void;

  return Effect.gen(function* () {
    if (!bucket) {
      yield* Effect.logInfo("r2 reconcile skipped — bucket binding absent", { bucket: label });
      return 0;
    }

    const stop = yield* warnOnFailure(
      Effect.tryPromise({
        try: () => bucket.head(RECONCILE_STOP_KEY),
        catch: (cause) =>
          new R2ReconcileError({ bucket: label, reason: `stop check failed: ${String(cause)}` }),
      }),
      "r2 reconcile aborted — the stop object could not be checked",
    );
    if (stop !== null) {
      const stoppedDays = Math.max(0, Math.floor((nowMs - stop.uploaded.getTime()) / DAY_MS));
      yield* Effect.logWarning("r2 reconcile stopped — reconcile/stop is in the bucket", {
        bucket: label,
        stoppedDays,
      });
      yield* alert({ kind: "stopped", bucket: label, stoppedDays });
      return 0;
    }

    let stored: ReconcileState | undefined;
    let unreadable = false;
    if (budget) {
      const text = yield* warnOnFailure(
        budget.position.read,
        "r2 reconcile aborted — position read failed",
      );
      stored = text === undefined ? undefined : parseState(text, prefix, nowMs);
      unreadable = text !== undefined && stored === undefined;
      if (unreadable) {
        yield* Effect.logWarning("r2 reconcile position unreadable — starting a new lap", {
          bucket: label,
        });
      }
    }
    const state = stored?.walk;
    if (budget) {
      if (state && nowMs - state.lapStartedAt > LAP_WARNING_MS) {
        yield* Effect.logWarning(
          "r2 reconcile lap has run past its warning window — the listing budget no longer covers the bucket often enough",
          { bucket: label, lapDays: Math.floor((nowMs - state.lapStartedAt) / DAY_MS) },
        );
      }
    }

    const startAfter = state?.after ?? undefined;
    const cutoff = nowMs - RECONCILE_GRACE_MS;
    const candidates: string[] = [];
    let largestKey: string | undefined;
    let reachedEnd = false;
    let examined = 0;
    let listCalls = 0;
    let cursor: string | undefined;

    while (true) {
      if (budget && (examined >= budget.maxObjects || listCalls >= budget.maxListCalls)) break;
      const limit = budget
        ? Math.min(LIST_PAGE_SIZE, budget.maxObjects - examined)
        : LIST_PAGE_SIZE;
      const options =
        cursor !== undefined
          ? { prefix, cursor, limit }
          : startAfter !== undefined
            ? { prefix, startAfter, limit }
            : { prefix, limit };
      const page = yield* warnOnFailure(
        Effect.tryPromise({
          try: () => bucket.list(options),
          catch: (cause) =>
            new R2ReconcileError({ bucket: label, reason: `list failed: ${String(cause)}` }),
        }),
        "r2 reconcile aborted — bucket list failed",
      );
      listCalls += 1;
      examined += page.objects.length;

      for (const obj of page.objects) {
        if (!obj.key.startsWith(prefix)) continue;
        if (startAfter !== undefined && obj.key <= startAfter) {
          return yield* fail(
            "list returned a key at or before the resume position",
            "r2 reconcile aborted — list did not honour startAfter",
          );
        }
        if (largestKey === undefined || obj.key > largestKey) largestKey = obj.key;
        if (obj.uploaded.getTime() < cutoff) candidates.push(obj.key);
      }
      if (!page.truncated) {
        reachedEnd = true;
        break;
      }
      if (!page.cursor) break;
      cursor = page.cursor;
    }

    let orphans: string[] = [];
    let referencingRows: number | undefined;
    let held = false;
    let nextCount: { referenced: number; heldRuns: number | undefined } | undefined;
    if (candidates.length > 0) {
      const sample = yield* referenceRead(plan.liveSample);
      if (sample === undefined) {
        yield* Effect.logWarning(
          "r2 reconcile aborted — no live row names any key while the bucket holds objects (delete-nothing safeguard)",
          { bucket: label, candidates: candidates.length },
        );
        return 0;
      }
      const present = yield* warnOnFailure(
        Effect.tryPromise({
          try: () => bucket.head(sample),
          catch: (cause) =>
            new R2ReconcileError({ bucket: label, reason: `head failed: ${String(cause)}` }),
        }),
        "r2 reconcile aborted — live sample lookup in the bucket failed",
      );
      if (present === null) {
        return yield* fail(
          "the live sample is not an object in this bucket",
          "r2 reconcile aborted — the database's live sample is missing from the bucket (delete-nothing safeguard)",
        );
      }
      const lookup = [...candidates.filter((key) => key !== sample), sample];
      const answer = yield* referenceRead(plan.named(lookup));
      if (!answer.named.has(sample)) {
        return yield* fail(
          "the reference check did not name its live sample",
          "r2 reconcile aborted — the reference check failed its control",
        );
      }
      if (!isCount(answer.referencingRows)) {
        return yield* fail(
          "referencing-row count is not a count",
          "r2 reconcile aborted — the reference check returned no usable row count",
        );
      }
      referencingRows = answer.referencingRows;
      const unnamed = candidates.filter((key) => !answer.named.has(key));
      const previous = stored?.referenced;
      const heldRuns = (stored?.heldRuns ?? 0) + 1;
      if (previous !== undefined && referencingRows * 2 < previous) {
        if (heldRuns <= RECONCILE_HOLD_RUNS) {
          held = true;
          nextCount = { referenced: previous, heldRuns };
          yield* Effect.logWarning(
            "r2 reconcile held — referencing rows fell by more than half (delete-nothing safeguard)",
            {
              bucket: label,
              referencingRows,
              previousRows: previous,
              heldRuns,
              orphans: unnamed.length,
            },
          );
          yield* alert({
            kind: "held",
            bucket: label,
            referencingRows,
            previousRows: previous,
            heldRuns,
            runsLeft: RECONCILE_HOLD_RUNS - heldRuns,
          });
        } else {
          yield* Effect.logWarning(
            "r2 reconcile hold ended — accepting the lower referencing-row count",
            { bucket: label, referencingRows, previousRows: previous, heldRuns: heldRuns - 1 },
          );
          yield* alert({
            kind: "released",
            bucket: label,
            referencingRows,
            previousRows: previous,
          });
        }
      }
      if (!held) {
        orphans = unnamed;
        nextCount = { referenced: referencingRows, heldRuns: undefined };
      }
    }

    const capped = orphans.length > RECONCILE_DELETE_CAP;
    if (capped) {
      orphans = orphans.slice(0, RECONCILE_DELETE_CAP);
      yield* Effect.logWarning("r2 reconcile hit its per-run delete cap — next run continues", {
        bucket: label,
        cap: RECONCILE_DELETE_CAP,
      });
    }

    let reap = { reaped: 0, failed: 0 };
    if (orphans.length > 0) {
      yield* Effect.logWarning("r2 reconcile deleting orphan objects", {
        bucket: label,
        objects: orphans.length,
        capped,
        referencingRows,
      });
      yield* Effect.sync(() => metricR2ReconcileBatch(label, orphans.length));
      reap = yield* reapR2Objects(bucket, label, orphans);
    }

    if (budget) {
      const lapStartedAt = state?.lapStartedAt ?? nowMs;
      let walk: WalkState | undefined;
      if (held) {
        walk = state;
      } else if (capped || reap.failed > 0) {
        walk = { after: state?.after ?? null, lapStartedAt };
      } else if (reachedEnd) {
        walk = undefined;
      } else if (largestKey !== undefined) {
        walk = { after: largestKey, lapStartedAt };
      } else {
        yield* Effect.logWarning(
          "r2 reconcile spent its listing budget without reaching an object — position unchanged",
          { bucket: label, listCalls },
        );
        walk = state ?? { after: null, lapStartedAt };
      }
      const next = stateText({
        walk,
        referenced: nextCount ? nextCount.referenced : stored?.referenced,
        heldRuns: nextCount ? nextCount.heldRuns : stored?.heldRuns,
      });
      const before = stored && stateText(stored);
      if (unreadable || next !== before) {
        yield* warnOnFailure(
          budget.position.write(next),
          "r2 reconcile failed to save its position",
        );
      }
    }

    yield* Effect.logInfo("r2 reconcile complete", {
      bucket: label,
      examined,
      listCalls,
      candidates: candidates.length,
      referencingRows,
      held,
      deleted: orphans.length,
      capped,
      lapComplete: reachedEnd,
    });
    return orphans.length;
  }).pipe(Effect.tapError(() => Effect.sync(() => metricR2ObjectsSwept(label, "error"))));
}
