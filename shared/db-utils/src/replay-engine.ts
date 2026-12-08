/**
 * One call of a deletion replay, run the same way for every product.
 *
 * After a D1 Time Travel restore, each product's replay route applies its
 * deletion records again (`wiki/compliance/backup-dr.md` §Deletion records
 * outside the databases). A product says what is its own: which records it
 * takes, the subject each names, what one subject's records do to the
 * restored rows and what that costs. This module runs the call around it:
 * reads the window (`./deletion-replay`), resumes at the cursor, lists each
 * record no one can read once per run, runs the subjects in order, each told
 * what the call's statement budget has left, updates the run's operator list
 * on a live call, and answers counts and the cursor to go on from.
 *
 * Workers-safe: no `node:*` import, and no HTTP or schema library; the route
 * checks its input and shapes its answer. Opens no span: the window's size is
 * annotated on the product's own. Every answer, log and span attribute is a
 * count; ids go only into the operator list in the product's own bucket.
 */
import { Data, Effect } from "effect";

import type { DeletionRecord } from "./deletion-records";
import {
  type DeletionRecordBucket,
  emptyReplayCounts,
  groupSubjects,
  type OperatorEntry,
  operatorListKey,
  readReplayWindow,
  type ReadRecord,
  REPLAY_MAX_AGE_MS,
  type ReplayCounts,
  type ReplayCursor,
  type ReplayOutcome,
  type ReplayStoreError,
  type ReplaySubject,
  type ReplayWindowTooLarge,
  subjectsFrom,
  updateOperatorList,
} from "./deletion-replay";

/** A record in the window no one can read, or one of a kind the product does not take. */
export interface UnreadableEntry {
  readonly key: string;
  readonly kind: string;
  readonly at: number;
}

/**
 * One record the product evaluated. A refusal or an operator case always
 * carries its fixed reason token: the operator list's schema requires one.
 */
export type Evaluated<K extends string> =
  | { readonly key: string; readonly kind: K; readonly outcome: "applied" | "unchanged" }
  | {
      readonly key: string;
      readonly kind: K;
      readonly outcome: "refused" | "needs_operator";
      readonly reason: string;
    };

/** What one subject's run cost, and where it stopped. */
export interface SubjectRun {
  /** Statements spent, counted against the product's budget. */
  readonly spent: number;
  /** Key of the first record not evaluated; null when the subject finished. */
  readonly stoppedAt: ReplayCursor | null;
}

/** A subject the call still has to take, from the record at `fromIndex`. */
export interface PendingSubject<R extends DeletionRecord> {
  readonly subject: ReplaySubject<R>;
  readonly fromIndex: number;
}

export interface ApplyInput<R extends DeletionRecord, K extends string, Ctx> {
  readonly subject: ReplaySubject<R>;
  /** The record to start at: past 0 only for the subject a mid-subject cursor names. */
  readonly fromIndex: number;
  readonly dryRun: boolean;
  /** The budget less what earlier subjects in this call spent. */
  readonly budgetLeft: number;
  readonly ctx: Ctx;
  /**
   * Counts the record, emits its metric, and lists it for the operator when
   * refused or needs_operator, at once: a later failure in the same subject
   * keeps the metrics already emitted.
   */
  readonly record: (evaluated: Evaluated<K>) => void;
  /**
   * Lists an operator entry that is not one record's outcome, and counts as
   * the call's progress. Its `key` must be the key of a record of this
   * subject; any other key kills the call once `apply` returns, before the
   * list is written. The key joins the call's evaluated keys, so a later call
   * that lists the same entry replaces it. Within one call the list holds one
   * entry per key and kind: the last one listed.
   */
  readonly toOperator: (entry: OperatorEntry) => void;
}

/**
 * What a product supplies to the engine. `B` is what `before` answers: a
 * product may leave the hook out only when `undefined` is a `B`, and the
 * call then answers `undefined` for it. `A` is what `after` answers and
 * `never` without it.
 */
export type ReplayProduct<
  R extends DeletionRecord,
  K extends string,
  Ctx,
  B = undefined,
  A = never,
  E = never,
  Q = never,
> = {
  readonly kinds: ReadonlyArray<K>;
  /** Whether a record read is one this product takes; any other is unreadable. */
  readonly isRecord: (record: DeletionRecord) => record is R;
  readonly subjectOf: (record: R) => string;
  /**
   * The `subject` on a refused or needs_operator entry, from the subject id;
   * without the hook, the subject id itself.
   */
  readonly operatorSubject?: (subjectId: string) => string | null;
  /** Statements one call may spend. */
  readonly budget: number;
  /** Called for each unreadable record on a run's first call, and for each record recorded. */
  readonly metric: (kind: string, outcome: ReplayOutcome | "unreadable", dryRun: boolean) => void;
  /** Runs on a live call after the operator list update; never on a dry run. */
  readonly after?: (input: {
    readonly before: B;
    readonly firstCall: boolean;
    readonly finished: boolean;
  }) => Effect.Effect<A, E, Q>;
  /**
   * Runs once on every call, after the first call's unreadable records are
   * listed and before any subject runs. Gets every unreadable record in the
   * window, on every call, and the subjects the call has left.
   */
  readonly context: (input: {
    readonly unreadable: ReadonlyArray<UnreadableEntry>;
    readonly pending: ReadonlyArray<PendingSubject<R>>;
    readonly dryRun: boolean;
  }) => Effect.Effect<Ctx, E, Q>;
  /**
   * Evaluates one subject from `fromIndex`. A step it cannot afford is not
   * started: it returns that step's record key as `stoppedAt`.
   */
  readonly apply: (input: ApplyInput<R, K, Ctx>) => Effect.Effect<SubjectRun, E, Q>;
} & (undefined extends B
  ? {
      /** Runs first on every call, dry or live, before the window is read; its failure fails the call. */
      readonly before?: (input: {
        readonly firstCall: boolean;
        readonly dryRun: boolean;
      }) => Effect.Effect<B, E, Q>;
    }
  : {
      /** Runs first on every call, dry or live, before the window is read; its failure fails the call. */
      readonly before: (input: {
        readonly firstCall: boolean;
        readonly dryRun: boolean;
      }) => Effect.Effect<B, E, Q>;
    });

/** The cursor names a record no longer in the window: the run starts again. */
export class ReplayWindowChanged extends Data.TaggedError("ReplayWindowChanged")<{}> {}

export interface ReplayCallInput {
  readonly bucket: DeletionRecordBucket;
  /** The restore point, in unix milliseconds. */
  readonly sinceMs: number;
  /** When the restore finished, in unix milliseconds: the window ends here. */
  readonly untilMs: number;
  /** The run, in unix milliseconds, as the operator's script names it: keys the run's list. */
  readonly run: number;
  readonly dryRun: boolean;
  /** Where the run goes on from; null on its first call. */
  readonly cursor: ReplayCursor | null;
}

export interface ReplayCallResult<K extends string, B, A> {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  /** Records in the window. */
  readonly records: number;
  /** Unreadable records in the window, counted on a run's first call; 0 on any other. */
  readonly unreadable: number;
  readonly counts: ReplayCounts<K>;
  /** Entries in the run's list after this call; `not_written` when it could not be updated; null on a dry run. */
  readonly operatorList: number | "not_written" | null;
  /** What `before` answered; undefined when the product has no hook. */
  readonly before: B;
  /** What `after` answered; null on a dry run or when the product has no hook. */
  readonly after: A | null;
}

const NO_PROGRESS = "deletion replay call made no progress";
const FOREIGN_ENTRY = "deletion replay operator entry names a record outside its subject";

/**
 * One call of a product's replay. `before` runs first; then the window is
 * read and the subjects from the cursor on run in order, each with what the
 * call's budget has left, until one stops short. Two product faults kill the
 * call, before the operator list and `after`: a `toOperator` entry whose key
 * is not a record of the subject being applied, and a call that had subjects
 * to take and neither recorded a record, sent an entry to the operator nor
 * spent a statement, whose cursor would never move. A live call then updates
 * the run's operator list, one entry per key and kind, and runs `after`.
 */
export const runReplayCall = <
  R extends DeletionRecord,
  K extends string,
  Ctx,
  B = undefined,
  A = never,
  E = never,
  Q = never,
>(
  product: ReplayProduct<R, K, Ctx, B, A, E, Q>,
  input: ReplayCallInput,
): Effect.Effect<
  ReplayCallResult<K, B, A>,
  E | ReplayWindowTooLarge | ReplayStoreError | ReplayWindowChanged,
  Q
> =>
  Effect.gen(function* () {
    const { dryRun } = input;
    const firstCall = input.cursor === null;
    const before: B =
      product.before === undefined
        ? // `ReplayProduct` lets a product leave out `before` only when `undefined` is a `B`.
          (undefined as B)
        : yield* product.before({ firstCall, dryRun });

    const window = yield* readReplayWindow(input.bucket, {
      sinceMs: input.sinceMs,
      untilMs: input.untilMs,
    });
    yield* Effect.annotateCurrentSpan({ records: window.length });
    const readable: ReadRecord<R>[] = [];
    const unreadable: UnreadableEntry[] = [];
    for (const entry of window) {
      if (entry.record !== null && product.isRecord(entry.record)) {
        readable.push({ key: entry.key, record: entry.record });
      } else {
        unreadable.push({ key: entry.key, kind: entry.kind, at: entry.at });
      }
    }
    const pending = subjectsFrom(groupSubjects(readable, product.subjectOf), input.cursor);
    if (pending === null) return yield* Effect.fail(new ReplayWindowChanged());

    const counts = emptyReplayCounts(product.kinds);
    // One entry per key and kind; a later listing replaces an earlier one.
    const operator = new Map<string, OperatorEntry>();
    const listEntry = (entry: OperatorEntry) => {
      operator.set(JSON.stringify([entry.key, entry.kind]), entry);
    };
    const evaluated: string[] = [];
    if (firstCall) {
      for (const u of unreadable) {
        listEntry({ key: u.key, kind: u.kind, reason: "unreadable", subject: null });
        product.metric(u.kind, "unreadable", dryRun);
      }
    }

    const ctx = yield* product.context({ unreadable, pending, dryRun });

    let spent = 0;
    let recorded = 0;
    let sent = 0;
    let stoppedAt: ReplayCursor | null = null;
    for (const { subject, fromIndex } of pending) {
      let foreign = false;
      const run = yield* product.apply({
        subject,
        fromIndex,
        dryRun,
        budgetLeft: product.budget - spent,
        ctx,
        record: (decided) => {
          recorded += 1;
          counts[decided.kind][decided.outcome] += 1;
          evaluated.push(decided.key);
          product.metric(decided.kind, decided.outcome, dryRun);
          if (decided.outcome === "refused" || decided.outcome === "needs_operator") {
            listEntry({
              key: decided.key,
              kind: decided.kind,
              reason: decided.reason,
              subject:
                product.operatorSubject === undefined
                  ? subject.id
                  : product.operatorSubject(subject.id),
            });
          }
        },
        toOperator: (entry) => {
          if (!subject.records.some((r) => r.key === entry.key)) {
            foreign = true;
            return;
          }
          sent += 1;
          evaluated.push(entry.key);
          listEntry(entry);
        },
      });
      // `toOperator` is synchronous inside the product's effect: the fault is
      // noted there and the call dies here, once `apply` has returned.
      if (foreign) return yield* Effect.die(new Error(FOREIGN_ENTRY));
      spent += run.spent;
      if (run.stoppedAt !== null) {
        stoppedAt = run.stoppedAt;
        break;
      }
    }
    if (pending.length > 0 && recorded === 0 && sent === 0 && spent === 0) {
      return yield* Effect.die(new Error(NO_PROGRESS));
    }

    let operatorList: ReplayCallResult<K, B, A>["operatorList"] = null;
    let after: A | null = null;
    if (!dryRun) {
      const list = yield* updateOperatorList(
        input.bucket,
        operatorListKey(input.sinceMs, input.run),
        { fresh: firstCall, evaluated, entries: [...operator.values()] },
      );
      operatorList = list.written ? list.count : "not_written";
      if (!list.written) yield* Effect.logError("deletion replay operator list not written");
      if (product.after !== undefined) {
        after = yield* product.after({ before, firstCall, finished: stoppedAt === null });
      }
    }
    return {
      done: stoppedAt === null,
      cursor: stoppedAt,
      records: window.length,
      unreadable: firstCall ? unreadable.length : 0,
      counts,
      operatorList,
      before,
      after,
    };
  });

/**
 * The bounds every replay route checks before a call: which one fails, or
 * null when both pass. The restore point must not be in the future nor older
 * than `REPLAY_MAX_AGE_MS`; the restore must have finished after the restore
 * point and not in the future.
 */
export const checkReplayWindow = (input: {
  readonly since: number;
  readonly restoredAt: number;
  readonly nowMs: number;
}): "restore_point" | "restored_at" | null => {
  if (input.since > input.nowMs || input.since < input.nowMs - REPLAY_MAX_AGE_MS) {
    return "restore_point";
  }
  if (input.restoredAt <= input.since || input.restoredAt > input.nowMs) return "restored_at";
  return null;
};
