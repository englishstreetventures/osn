import { accounts, deletionJobs, organisations, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  type OperatorEntry,
  readSweepStop,
  type ReadRecord,
  type ReplayCounts,
  type ReplayCursor,
  type ReplayStoreError,
  type ReplayWindowTooLarge,
  writeHoldsList,
} from "@shared/db-utils/deletion-replay";
import {
  type ReplayProduct,
  type ReplayWindowChanged,
  runReplayCall,
} from "@shared/db-utils/replay-engine";
import type { Temporal } from "@shared/temporal";
import { and, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import type { HeldHandleDigest } from "../lib/handle-hold";
import { metricDeletionReplayHolds, metricDeletionReplayRecord } from "../metrics";
import { cancelErasure, type ErasureChoices, requestErasure } from "./account-erasure";

/** The kinds osn-api records, the only ones its replay applies. */
export const OSN_REPLAY_KINDS = [
  "account_deletion_requested",
  "account_deletion_withdrawn",
  "profile_deleted",
] as const;
export type OsnReplayKind = (typeof OSN_REPLAY_KINDS)[number];
type OsnRecord = Extract<DeletionRecord, { readonly kind: OsnReplayKind }>;

/**
 * D1 statements one call's steps may make, every statement counted singly.
 * With the hold's statements (at most three on a one-call run) and the
 * isolate's outbound-key publish, a call stays inside Workers Free's 50 D1
 * queries an invocation, so a dev drill runs; Workers Paid allows 1,000.
 */
export const REPLAY_STATEMENT_BUDGET = 40;

/**
 * What each step costs at most, counted from the services, charged only to a
 * step that writes: the account's state read; `deleteProfile`'s profile read, three checks, eight writes
 * and its answer, then its refusal's read, or the read of its row after a failed write, and the read of
 * the account's consent to cire; `cancelErasure`'s read and its six writes;
 * `requestErasure`'s read, its ten writes and its read after a batch that
 * failed or wrote no tombstone.
 */
export const REPLAY_STEP_COST = {
  state: 1,
  /** Holding the job of a request a later record shows was withdrawn. */
  hold: 1,
  profile_deleted: 15,
  account_deletion_withdrawn: 7,
  account_deletion_requested: 12,
} as const;

const DEAREST_STEP = Math.max(...Object.values(REPLAY_STEP_COST));

/**
 * How long Workers Logs keep the `deletion record write failed` lines that
 * show a withdrawal whose record was lost (`wiki/compliance/backup-dr.md`).
 * A request recorded earlier than this before the call could have been
 * withdrawn with no line left to show it, so the replay schedules it held.
 */
export const REPLAY_LOG_RETENTION_MS = 7 * 86_400_000;

/** At most this many hold keys a release call takes. */
export const REPLAY_RELEASE_MAX = 200;

/** Why a record was left to the operator; fixed tokens, never an id. */
export type OsnReplayReason =
  | "account_pending"
  | "profile_refused"
  | "purge_started"
  | "window_ended"
  | "other_job"
  | "withdrawal_lost"
  | "raced"
  | "unreadable";

/**
 * Why a job is held, in the operator's list: whether the logs that would show
 * a lost withdrawal still cover the time since it was requested.
 */
export type OsnHoldReason = "logs_cover" | "logs_gone";

export class OsnReplayDbError extends Data.TaggedError("OsnReplayDbError")<{
  readonly cause: unknown;
}> {}

/** A live call found no sweep stop: the restore runbook was not followed. */
export class SweepsNotStopped extends Data.TaggedError("SweepsNotStopped")<{}> {}

/** A profile deletion, as the profile service answers it. */
export type DeleteProfile = (
  accountId: string,
  profileId: string,
) => Effect.Effect<unknown, { readonly _tag: string }, Db>;

export interface OsnReplayInput {
  readonly bucket: DeletionRecordBucket;
  /** The restore point, in unix milliseconds. */
  readonly sinceMs: number;
  /** When the restore finished, in unix milliseconds: the window ends here. */
  readonly untilMs: number;
  /** The run, in unix milliseconds, as the operator's script names it: keys the run's list. */
  readonly run: number;
  readonly dryRun: boolean;
  readonly cursor: ReplayCursor | null;
  /**
   * The time of the latest withdrawal whose record could not be written, as
   * the operator read it from the logs: every request recorded before it is
   * left to the operator. Null: none.
   */
  readonly holdRequestsBefore: number | null;
  readonly heldHandleDigest: HeldHandleDigest;
  readonly deleteProfile: DeleteProfile;
  readonly now: Temporal.Instant;
}

export interface OsnReplayResult {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  /** Records in the window. */
  readonly records: number;
  /** Records in the window no one can read; counted on a run's first call. */
  readonly unreadable: number;
  readonly counts: ReplayCounts<OsnReplayKind>;
  /** Holds this call placed, or on a dry run's first call would place; null on a later call. */
  readonly holdsPlaced: number | null;
  /** Jobs held once this call ended, where it read them (a live run's first and last calls); else null. */
  readonly held: number | null;
  /** Entries in the run's list after this call; `not_written` when it could not be updated; null on a dry run. */
  readonly operatorList: number | "not_written" | null;
  /** Whether `operator/holds.json` was written; null where this call does not write it. */
  readonly holdsList: boolean | null;
  readonly sweepsStopped: boolean;
}

const sec = (ms: number): number => Math.floor(ms / 1_000);

const placeable = (sinceMs: number, untilMs: number) =>
  and(
    or(isNull(deletionJobs.replaySince), ne(deletionJobs.replaySince, sinceMs)),
    isNull(deletionJobs.purgeStartedAt),
    gt(deletionJobs.hardDeleteAt, sec(sinceMs)),
    lt(deletionJobs.softDeletedAt, Math.ceil(untilMs / 1_000)),
  );

const placeHolds = (sinceMs: number, untilMs: number, dryRun: boolean) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    if (dryRun) {
      const [row] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ n: sql<number>`count(*)`.mapWith(Number) })
            .from(deletionJobs)
            .where(placeable(sinceMs, untilMs)),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      return row?.n ?? 0;
    }
    const placed = yield* Effect.tryPromise({
      try: () =>
        db
          .update(deletionJobs)
          .set({
            replayHold: sql`coalesce(${deletionJobs.replayHold}, lower(hex(randomblob(16))))`,
            replaySince: sinceMs,
          })
          .where(placeable(sinceMs, untilMs)),
      catch: (cause) => new OsnReplayDbError({ cause }),
    });
    return rowsChanged(placed);
  });

const readHolds = (at: Temporal.Instant) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            accountId: deletionJobs.accountId,
            key: deletionJobs.replayHold,
            softDeletedAt: deletionJobs.softDeletedAt,
          })
          .from(deletionJobs)
          .where(isNotNull(deletionJobs.replayHold)),
      catch: (cause) => new OsnReplayDbError({ cause }),
    });
    return rows.map((row): OperatorEntry => ({
      key: row.key ?? "",
      kind: "held_job",
      reason: (row.softDeletedAt * 1_000 < at.epochMilliseconds - REPLAY_LOG_RETENTION_MS
        ? "logs_gone"
        : "logs_cover") satisfies OsnHoldReason,
      subject: row.accountId,
    }));
  });

const writeHolds = (bucket: DeletionRecordBucket, at: Temporal.Instant) =>
  Effect.gen(function* () {
    const entries = yield* readHolds(at);
    const holdsList = yield* writeHoldsList(bucket, entries);
    if (!holdsList) yield* Effect.logError("deletion replay holds list not written");
    return { held: entries.length, holdsList };
  });

/** What the records say of a request, read with every record of its account after it. */
type RequestPlan = "schedule" | "superseded" | "withdrawn" | "withdrawal_lost";

type Step =
  | {
      readonly key: string;
      readonly record: Extract<OsnRecord, { kind: "profile_deleted" }>;
    }
  | {
      readonly key: string;
      readonly record: Extract<OsnRecord, { kind: "account_deletion_withdrawn" }>;
    }
  | {
      readonly key: string;
      readonly record: Extract<OsnRecord, { kind: "account_deletion_requested" }>;
      readonly plan: RequestPlan;
    };

/**
 * The account's records as steps, in the order they were accepted. Only the
 * last request schedules anything, and only when no record follows it: a
 * withdrawal naming its job withdrew it, and any other later record (a
 * profile deletion, which only a live account can make; a withdrawal of
 * another job) shows it was withdrawn and the withdrawal's record lost.
 */
export function stepsOf(records: ReadonlyArray<ReadRecord<OsnRecord>>): Step[] {
  const lastRequest = records.findLastIndex((r) => r.record.kind === "account_deletion_requested");
  return records.map(({ key, record }, index): Step => {
    if (record.kind !== "account_deletion_requested") return { key, record } as Step;
    if (index !== lastRequest) return { key, record, plan: "superseded" };
    const later = records.slice(index + 1);
    if (later.length === 0) return { key, record, plan: "schedule" };
    const withdrawn = later.some(
      (r) => r.record.kind === "account_deletion_withdrawn" && r.record.jobId === record.jobId,
    );
    return { key, record, plan: withdrawn ? "withdrawn" : "withdrawal_lost" };
  });
}

interface AccountState {
  readonly exists: boolean;
  pending: boolean;
  job: {
    readonly jobId: string | null;
    readonly hardDeleteAt: number;
    readonly purgeStarted: boolean;
  } | null;
  readonly profiles: Map<string, boolean>;
}

const MISSING: AccountState = { exists: false, pending: false, job: null, profiles: new Map() };

const readAccounts = (accountIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: accounts.id,
            deletedAt: accounts.deletedAt,
            jobAccount: deletionJobs.accountId,
            jobId: deletionJobs.jobId,
            hardDeleteAt: deletionJobs.hardDeleteAt,
            purgeStartedAt: deletionJobs.purgeStartedAt,
            profiles: sql<string>`(SELECT json_group_array(json_array(${users.id}, EXISTS (SELECT 1 FROM ${organisations} WHERE ${organisations.ownerId} = ${users.id}))) FROM ${users} WHERE ${users.accountId} = ${accounts.id})`,
          })
          .from(accounts)
          .leftJoin(deletionJobs, eq(deletionJobs.accountId, accounts.id))
          .where(inArray(accounts.id, jsonEachIn(accountIds))),
      catch: (cause) => new OsnReplayDbError({ cause }),
    });
    const states = new Map<string, AccountState>();
    for (const row of rows) {
      const profiles = new Map<string, boolean>(
        (JSON.parse(row.profiles ?? "[]") as Array<[string, number]>).map(([id, owns]) => [
          id,
          Number(owns) === 1,
        ]),
      );
      states.set(row.id, {
        exists: true,
        pending: row.deletedAt !== null,
        job:
          row.jobAccount === null || row.hardDeleteAt === null
            ? null
            : {
                jobId: row.jobId,
                hardDeleteAt: row.hardDeleteAt,
                purgeStarted: row.purgeStartedAt !== null,
              },
        profiles,
      });
    }
    return states;
  });

const readAccount = (accountId: string) =>
  readAccounts([accountId]).pipe(Effect.map((states) => states.get(accountId) ?? { ...MISSING }));

const holdJob = (accountId: string, jobId: string, sinceMs: number) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const held = yield* Effect.tryPromise({
      try: () =>
        db
          .update(deletionJobs)
          .set({
            replayHold: sql`coalesce(${deletionJobs.replayHold}, lower(hex(randomblob(16))))`,
            replaySince: sinceMs,
          })
          .where(
            and(
              eq(deletionJobs.accountId, accountId),
              eq(deletionJobs.jobId, jobId),
              isNull(deletionJobs.purgeStartedAt),
            ),
          ),
      catch: (cause) => new OsnReplayDbError({ cause }),
    });
    return rowsChanged(held);
  });

type Decision =
  | { readonly outcome: "applied" }
  | { readonly outcome: "unchanged" }
  | {
      readonly outcome: "refused" | "needs_operator";
      readonly reason: OsnReplayReason;
      readonly holdJob?: string;
    };

const APPLIED: Decision = { outcome: "applied" };
const UNCHANGED: Decision = { outcome: "unchanged" };

function decide(step: Step, state: AccountState, holdBefore: number | null): Decision {
  if (!state.exists) return UNCHANGED;
  const { record } = step;
  switch (record.kind) {
    case "profile_deleted": {
      const owns = state.profiles.get(record.profileId);
      if (owns === undefined) return UNCHANGED;
      if (state.pending) return { outcome: "needs_operator", reason: "account_pending" };
      if (owns || state.profiles.size <= 1)
        return { outcome: "refused", reason: "profile_refused" };
      state.profiles.delete(record.profileId);
      return APPLIED;
    }
    case "account_deletion_withdrawn": {
      if (state.job === null || state.job.jobId !== record.jobId) return UNCHANGED;
      if (state.job.purgeStarted) return { outcome: "needs_operator", reason: "purge_started" };
      if (state.job.hardDeleteAt <= Math.floor(record.at / 1_000)) {
        return { outcome: "refused", reason: "window_ended" };
      }
      state.job = null;
      state.pending = false;
      return APPLIED;
    }
    case "account_deletion_requested": {
      if (!("plan" in step)) return UNCHANGED;
      if (step.plan === "superseded" || step.plan === "withdrawn") return UNCHANGED;
      if (step.plan === "withdrawal_lost" || (holdBefore !== null && record.at < holdBefore)) {
        const own = state.job;
        return own !== null && own.jobId === record.jobId && !own.purgeStarted
          ? { outcome: "needs_operator", reason: "withdrawal_lost", holdJob: record.jobId }
          : { outcome: "needs_operator", reason: "withdrawal_lost" };
      }
      if (state.job !== null && state.job.jobId === record.jobId) return UNCHANGED;
      if (state.job !== null) return { outcome: "needs_operator", reason: "other_job" };
      state.job = { jobId: record.jobId, hardDeleteAt: record.hardDeleteAt, purgeStarted: false };
      state.pending = true;
      return APPLIED;
    }
  }
}

const choicesOf = (
  record: Extract<OsnRecord, { kind: "account_deletion_requested" }>,
): ErasureChoices =>
  Object.fromEntries(
    record.choices.map((answer) => [
      answer.action,
      answer.successorProfileId === undefined
        ? { choice: answer.choice }
        : { choice: answer.choice, successorProfileId: answer.successorProfileId },
    ]),
  );

const perform = (
  accountId: string,
  step: Step,
  input: OsnReplayInput,
): Effect.Effect<boolean, OsnReplayDbError, Db> => {
  const { record } = step;
  switch (record.kind) {
    case "profile_deleted":
      return input.deleteProfile(accountId, record.profileId).pipe(
        Effect.as(true),
        Effect.catch((error: { readonly _tag: string }) =>
          error._tag === "AuthError"
            ? Effect.succeed(false)
            : Effect.fail(new OsnReplayDbError({ cause: error })),
        ),
      );
    case "account_deletion_withdrawn":
      return cancelErasure(accountId, undefined, { jobId: record.jobId, asOf: record.at }).pipe(
        Effect.map((result) => result.cancelled),
        Effect.mapError((cause) => new OsnReplayDbError({ cause })),
      );
    case "account_deletion_requested":
      return requestErasure({
        accountId,
        cancel: null,
        heldHandleDigest: input.heldHandleDigest,
        choices: choicesOf(record),
        deleteEverything: record.deleteEverything,
        replay: {
          jobId: record.jobId,
          at: record.at,
          hardDeleteAt: record.hardDeleteAt,
          since: input.sinceMs,
          hold: record.at < input.now.epochMilliseconds - REPLAY_LOG_RETENTION_MS,
        },
      }).pipe(
        Effect.map((result) => result.newlyScheduled),
        Effect.catchTag("AccountNotFoundError", () => Effect.succeed(false)),
        Effect.catchTag("ErasureRaceLostError", () => Effect.succeed(false)),
        Effect.mapError((cause) => new OsnReplayDbError({ cause })),
      );
  }
};

const isOsnRecord = (record: DeletionRecord): record is OsnRecord =>
  (OSN_REPLAY_KINDS as ReadonlyArray<string>).includes(record.kind);

const kindOf = (kind: string): OsnReplayKind | "unknown" =>
  (OSN_REPLAY_KINDS as ReadonlyArray<string>).includes(kind) ? (kind as OsnReplayKind) : "unknown";

interface OsnBefore {
  readonly stop: { readonly uploaded: Pick<Date, "getTime"> } | null;
  readonly holdsPlaced: number | null;
  readonly held: number | null;
  readonly holdsList: boolean | null;
}

type OsnAfter = { readonly held: number; readonly holdsList: boolean } | null;

interface OsnReplayContext {
  readonly holdBefore: number | null;
  readonly states: ReadonlyMap<string, AccountState>;
}

const osnReplay = (
  input: OsnReplayInput,
): ReplayProduct<
  OsnRecord,
  OsnReplayKind,
  OsnReplayContext,
  OsnBefore,
  OsnAfter,
  SweepsNotStopped | OsnReplayDbError | ReplayStoreError,
  Db
> => ({
  kinds: OSN_REPLAY_KINDS,
  isRecord: isOsnRecord,
  subjectOf: (record) => record.accountId,
  budget: REPLAY_STATEMENT_BUDGET,
  metric: (kind, outcome, dryRun) => metricDeletionReplayRecord(kindOf(kind), outcome, dryRun),
  before: ({ firstCall, dryRun }) =>
    Effect.gen(function* () {
      const stop = yield* readSweepStop(input.bucket);
      if (!dryRun && stop === null) return yield* Effect.fail(new SweepsNotStopped());
      let holdsPlaced: number | null = null;
      if (firstCall || !dryRun) {
        holdsPlaced = yield* placeHolds(input.sinceMs, input.untilMs, dryRun);
        if (holdsPlaced > 0) metricDeletionReplayHolds("placed", holdsPlaced, dryRun);
      }
      if (!firstCall || dryRun) return { stop, holdsPlaced, held: null, holdsList: null };
      const { held, holdsList } = yield* writeHolds(input.bucket, input.now);
      return { stop, holdsPlaced, held, holdsList };
    }),
  after: ({ finished }) => (finished ? writeHolds(input.bucket, input.now) : Effect.succeed(null)),
  context: ({ unreadable, pending, dryRun }) =>
    Effect.gen(function* () {
      const lostAt = Math.max(
        input.holdRequestsBefore ?? -1,
        ...unreadable.filter((u) => u.kind === "account_deletion_withdrawn").map((u) => u.at),
      );
      const states = dryRun
        ? yield* readAccounts(pending.map(({ subject }) => subject.id))
        : new Map<string, AccountState>();
      return { holdBefore: lostAt < 0 ? null : lostAt, states };
    }),
  apply: ({ subject, fromIndex, dryRun, budgetLeft, ctx, record }) =>
    Effect.gen(function* () {
      const steps = stepsOf(subject.records);
      const count = (step: Step, decision: Decision) => {
        const { key } = step;
        const kind = step.record.kind;
        if (decision.outcome === "refused" || decision.outcome === "needs_operator") {
          record({ key, kind, outcome: decision.outcome, reason: decision.reason });
        } else {
          record({ key, kind, outcome: decision.outcome });
        }
      };
      if (dryRun) {
        const state = ctx.states.get(subject.id) ?? { ...MISSING };
        for (const step of steps.slice(fromIndex)) count(step, decide(step, state, ctx.holdBefore));
        return { spent: 0, stoppedAt: null };
      }
      if (REPLAY_STEP_COST.state + DEAREST_STEP > budgetLeft) {
        return { spent: 0, stoppedAt: steps[fromIndex]!.key };
      }
      let spent = REPLAY_STEP_COST.state;
      let state = yield* readAccount(subject.id);
      for (let index = fromIndex; index < steps.length; index += 1) {
        const step = steps[index]!;
        const decision = decide(step, state, ctx.holdBefore);
        const holding = decision.outcome === "needs_operator" ? decision.holdJob : undefined;
        const cost =
          decision.outcome === "applied"
            ? REPLAY_STEP_COST[step.record.kind]
            : holding === undefined
              ? 0
              : REPLAY_STEP_COST.hold;
        if (spent + cost > budgetLeft) {
          return { spent, stoppedAt: step.key };
        }
        spent += cost;
        if (decision.outcome !== "applied") {
          if (holding !== undefined) {
            const placed = yield* holdJob(subject.id, holding, input.sinceMs);
            if (placed > 0) metricDeletionReplayHolds("placed", placed, false);
          }
          count(step, decision);
          continue;
        }
        const done = yield* perform(subject.id, step, input);
        if (done) {
          count(step, decision);
          continue;
        }
        count(step, { outcome: "needs_operator", reason: "raced" });
        if (index + 1 < steps.length) {
          if (spent + REPLAY_STEP_COST.state > budgetLeft) {
            return { spent, stoppedAt: steps[index + 1]!.key };
          }
          spent += REPLAY_STEP_COST.state;
          state = yield* readAccount(subject.id);
        }
      }
      return { spent, stoppedAt: null };
    }),
});

/**
 * One call of the replay. A live call needs the sweep stop in place; a run's
 * first live call holds every job that stood at the restore point before it
 * reads a record. Then it reads the window, takes the accounts from the
 * cursor on, and applies (or, in a dry run, decides) their steps until the
 * call's budget is spent. Answers counts and the cursor to go on from.
 */
export const replayOsnRecords = (
  input: OsnReplayInput,
): Effect.Effect<
  OsnReplayResult,
  | ReplayWindowTooLarge
  | ReplayStoreError
  | ReplayWindowChanged
  | SweepsNotStopped
  | OsnReplayDbError,
  Db
> =>
  runReplayCall(osnReplay(input), input).pipe(
    Effect.map((result) => {
      const holds = result.after ?? result.before;
      return {
        done: result.done,
        cursor: result.cursor,
        records: result.records,
        unreadable: result.unreadable,
        counts: result.counts,
        holdsPlaced: result.before.holdsPlaced,
        held: holds.held,
        operatorList: result.operatorList,
        holdsList: holds.holdsList,
        sweepsStopped: result.before.stop !== null,
      };
    }),
    Effect.withSpan("osn.deletion_replay.call", { attributes: { dry_run: input.dryRun } }),
  );

/**
 * The operator's release of held jobs, by the keys the holds list names:
 * each job still held under one of `keys` loses its hold, and the deletion
 * sweeps take it at their next run. A key that names no held job is counted
 * `notHeld`. A dry run counts and writes nothing. A live release writes the
 * holds list again.
 */
export const releaseOsnHolds = (input: {
  readonly bucket: DeletionRecordBucket;
  readonly keys: ReadonlyArray<string>;
  readonly dryRun: boolean;
  readonly now: Temporal.Instant;
}): Effect.Effect<
  {
    readonly released: number;
    readonly notHeld: number;
    readonly held: number | null;
    readonly holdsList: boolean | null;
  },
  OsnReplayDbError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const named = inArray(deletionJobs.replayHold, jsonEachIn(input.keys));
    let released: number;
    if (input.dryRun) {
      const [row] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ n: sql<number>`count(*)`.mapWith(Number) })
            .from(deletionJobs)
            .where(named),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      released = row?.n ?? 0;
    } else {
      const result = yield* Effect.tryPromise({
        try: () => db.update(deletionJobs).set({ replayHold: null }).where(named),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      released = rowsChanged(result);
    }
    if (released > 0) metricDeletionReplayHolds("released", released, input.dryRun);
    const holds = input.dryRun ? null : yield* writeHolds(input.bucket, input.now);
    return {
      released,
      notHeld: input.keys.length - released,
      held: holds?.held ?? null,
      holdsList: holds?.holdsList ?? null,
    };
  }).pipe(
    Effect.withSpan("osn.deletion_replay.release", { attributes: { dry_run: input.dryRun } }),
  );
