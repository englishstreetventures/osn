/**
 * Applies osn-api's deletion records again after a restore of its database.
 *
 * A D1 Time Travel restore takes `osn-db-prod` back to an earlier minute, and
 * with it every account deletion, cancel and profile deletion accepted since.
 * Each was recorded in `osn-deletion-records` before it was written
 * (`lib/deletion-records.ts`). The operator's replay reads the records from a
 * minute before the restore point and applies what they say was done, bounded
 * to the ids they name (`wiki/compliance/backup-dr.md` §Deletion records
 * outside the databases):
 *
 * - **Every job that stood at the restore point is held** (the owner's
 *   per-job hold): a run's first live call marks each job a withdrawal after
 *   the restore point could have cancelled, before it reads a record, and the
 *   deletion sweeps skip a held job until the operator releases it by its key
 *   (`releaseOsnHolds`). A request the replay schedules is held too when its
 *   record is older than the logs that would show a lost withdrawal of it.
 * - **The account is the subject.** Its records, in the order they were
 *   accepted, are its steps: a profile deletion deletes that profile; a
 *   withdrawal cancels the job it names, inside that job's window as at the
 *   withdrawal's time and never once a sweep has begun purging it; the last
 *   request schedules the deletion again with its job id, its time, its
 *   answers and the end of its window, unless a later record follows it. A
 *   later withdrawal naming its job withdrew it; any other later record (a
 *   profile deletion, which only a live account can make; a withdrawal of
 *   another job) shows a withdrawal whose record was lost. An earlier request
 *   a later one replaced applies nothing.
 * - **Uncertain goes to the operator.** A step the records cannot settle on
 *   the restored rows applies nothing and is listed for the operator: a
 *   restored job a sweep has begun purging, another job standing where a
 *   request would schedule its own, a profile deletion on an account the
 *   restored rows hold pending, a request a later record shows was withdrawn,
 *   a request older than a withdrawal whose record was lost or cannot be
 *   read, and any write whose answer differs from what the read before it
 *   said.
 * - **One read, then the writes.** Each account's state is read in one
 *   statement and every step decided on it in memory, then a live call makes
 *   the writes through the services the routes use, with no `beforeWrite`:
 *   the replay writes no deletion record. A dry run stops after the decisions,
 *   so it counts what a live run would.
 *
 * It sends no email and calls no app: the "deletion scheduled" email of a
 * replayed request went to the person when they asked, and the hard delete
 * runs at the recorded end of the window with its own email and fan-out.
 * Every session of a rescheduled account ends, since the record names no
 * device.
 *
 * Answers counts by kind and outcome, the number of records in the window,
 * hold counts and the cursor to go on from: never an id. What it leaves to
 * the operator is written to the bucket's operator lists, read by the
 * operator with their own Cloudflare login.
 */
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
 * step that writes: the account's state read; `deleteProfile`'s profile read, two checks, five writes, its
 * answer and its refusal's read; `cancelErasure`'s read and its six writes;
 * `requestErasure`'s read, its nine writes and its read after a batch that
 * failed or wrote no tombstone.
 */
export const REPLAY_STEP_COST = {
  state: 1,
  /** Holding the job of a request a later record shows was withdrawn. */
  hold: 1,
  profile_deleted: 10,
  account_deletion_withdrawn: 7,
  account_deletion_requested: 11,
} as const;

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
  readonly nowMs: number;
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

// ── the hold ────────────────────────────────────────────────────────────────

const sec = (ms: number): number => Math.floor(ms / 1_000);

/**
 * The jobs a replay of the restore at `sinceMs`, finished by `untilMs`, holds:
 * every job no replay of this restore has held, released or written, whose
 * purge had not begun and whose window was open at the restore point (a
 * withdrawal after it could have cancelled it: `cancelErasure` refuses a job
 * past its window or one a sweep has claimed), requested before the restore
 * finished.
 */
const placeable = (sinceMs: number, untilMs: number) =>
  and(
    or(isNull(deletionJobs.replaySince), ne(deletionJobs.replaySince, sinceMs)),
    isNull(deletionJobs.purgeStartedAt),
    gt(deletionJobs.hardDeleteAt, sec(sinceMs)),
    // A job stamped in the second the restore finished counts as before it.
    lt(deletionJobs.softDeletedAt, Math.ceil(untilMs / 1_000)),
  );

/** Holds every placeable job, each under a fresh random key; or, on a dry run, counts them. */
const placeHolds = (sinceMs: number, untilMs: number, dryRun: boolean) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    if (dryRun) {
      const [row] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ n: sql<number>`count(*)` })
            .from(deletionJobs)
            .where(placeable(sinceMs, untilMs)),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      return Number(row?.n ?? 0);
    }
    const placed = yield* Effect.tryPromise({
      try: () =>
        db
          .update(deletionJobs)
          .set({
            // A job a replay of an earlier restore still holds keeps its key,
            // so a release naming that key still frees it.
            replayHold: sql`coalesce(${deletionJobs.replayHold}, lower(hex(randomblob(16))))`,
            replaySince: sinceMs,
          })
          .where(placeable(sinceMs, untilMs)),
      catch: (cause) => new OsnReplayDbError({ cause }),
    });
    return rowsChanged(placed);
  });

/** Every held job as an entry of the operator's holds list. */
const readHolds = (nowMs: number) =>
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
      reason: (row.softDeletedAt * 1_000 < nowMs - REPLAY_LOG_RETENTION_MS
        ? "logs_gone"
        : "logs_cover") satisfies OsnHoldReason,
      subject: row.accountId,
    }));
  });

/** Writes every held job to `operator/holds.json`: answers how many are held and whether it was written. */
const writeHolds = (bucket: DeletionRecordBucket, nowMs: number) =>
  Effect.gen(function* () {
    const entries = yield* readHolds(nowMs);
    const holdsList = yield* writeHoldsList(bucket, entries);
    if (!holdsList) yield* Effect.logError("deletion replay holds list not written");
    return { held: entries.length, holdsList };
  });

// ── the steps of one account ────────────────────────────────────────────────

/** What the records say of a request, read with every record of its account after it. */
type RequestPlan =
  /** The account's last request, nothing after it: scheduled. */
  | "schedule"
  /** A later request replaced it. */
  | "superseded"
  /** A later withdrawal names its job. */
  | "withdrawn"
  /** A later record only a live account could make, and no withdrawal of it. */
  | "withdrawal_lost";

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

/** The account as the restored rows hold it, and as the steps decided so far leave it. */
interface AccountState {
  readonly exists: boolean;
  pending: boolean;
  job: {
    readonly jobId: string | null;
    readonly hardDeleteAt: number;
    readonly purgeStarted: boolean;
  } | null;
  /** Each profile, and whether it owns an organisation. */
  readonly profiles: Map<string, boolean>;
}

const MISSING: AccountState = { exists: false, pending: false, job: null, profiles: new Map() };

/** One statement: each account, its job and its profiles with whether each owns an organisation. */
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

/** {@link readAccounts} for one account. */
const readAccount = (accountId: string) =>
  readAccounts([accountId]).pipe(Effect.map((states) => states.get(accountId) ?? { ...MISSING }));

/**
 * Holds the job a request names when a later record, a lost-withdrawal log
 * line or an unreadable withdrawal shows it was withdrawn: a rerun with new
 * evidence finds the job an earlier run scheduled standing, unheld. Keeps a
 * key already set; never holds a job a sweep has claimed. One statement.
 */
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
      /** The request's own job stands unclaimed, and a live call holds it. */
      readonly holdJob?: string;
    };

const APPLIED: Decision = { outcome: "applied" };
const UNCHANGED: Decision = { outcome: "unchanged" };

/** What one step does to `state`, decided on it in memory; a step decided `applied` moves it on. */
function decide(step: Step, state: AccountState, holdBefore: number | null): Decision {
  if (!state.exists) return UNCHANGED;
  const { record } = step;
  switch (record.kind) {
    case "profile_deleted": {
      const owns = state.profiles.get(record.profileId);
      if (owns === undefined) return UNCHANGED;
      // A pending account's profiles are refused by the profile service; its
      // withdrawal must have come first, and its record is not here.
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
      // A later record, a withdrawal the logs show was lost, or one no one
      // can read shows this request may have been withdrawn, whatever the
      // restored rows hold. Its job, where an earlier run wrote it, is held.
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

/** The recorded answers as the job stores them, keyed by action id. */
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

/**
 * Makes the write of a step decided `applied`, through the service the
 * route uses; answers whether the service did what the decision expected.
 */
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
          hold: record.at < input.nowMs - REPLAY_LOG_RETENTION_MS,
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

/** A key's kind as a metric attribute: one of osn-api's, or `unknown`. */
const kindOf = (kind: string): OsnReplayKind | "unknown" =>
  (OSN_REPLAY_KINDS as ReadonlyArray<string>).includes(kind) ? (kind as OsnReplayKind) : "unknown";

/** What osn-api's part answers before the window is read. */
interface OsnBefore {
  /** The sweep stop; null when the bucket holds none. */
  readonly stop: { readonly uploaded: Date } | null;
  /** Holds this call placed, or on a dry run's first call would place; null on a dry run's later call. */
  readonly holdsPlaced: number | null;
  /** Jobs held, where this call wrote the holds list (a live run's first call); else null. */
  readonly held: number | null;
  /** Whether `operator/holds.json` was written; null where this call does not write it. */
  readonly holdsList: boolean | null;
}

/** The holds list a live run's last call writes again; null on any other call. */
type OsnAfter = { readonly held: number; readonly holdsList: boolean } | null;

/** What every account of one call is decided on. */
interface OsnReplayContext {
  /** Every request recorded before this time is left to the operator; null: none. */
  readonly holdBefore: number | null;
  /** On a dry run, every account the call has left as the restored rows hold it; empty on a live call. */
  readonly states: ReadonlyMap<string, AccountState>;
}

/**
 * osn-api's part of one replay call, over that call's input: the account is
 * the subject, and its records, in the order they were accepted, its steps.
 */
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
      // The holds go first: a window too large to read, or a bucket that fails
      // to list it, still leaves every job that stood at the restore point held.
      // Every live call places them, whatever cursor it carries: one statement,
      // which a job this restore's replay has already held, released or written
      // never matches. A dry run counts them on its first call.
      let holdsPlaced: number | null = null;
      if (firstCall || !dryRun) {
        holdsPlaced = yield* placeHolds(input.sinceMs, input.untilMs, dryRun);
        if (holdsPlaced > 0) metricDeletionReplayHolds("placed", holdsPlaced, dryRun);
      }
      if (!firstCall || dryRun) return { stop, holdsPlaced, held: null, holdsList: null };
      const { held, holdsList } = yield* writeHolds(input.bucket, input.nowMs);
      return { stop, holdsPlaced, held, holdsList };
    }),
  // The run's last call writes the holds list again: its steps may have
  // cancelled a held job or written one held.
  after: ({ finished }) =>
    finished ? writeHolds(input.bucket, input.nowMs) : Effect.succeed(null),
  context: ({ unreadable, pending, dryRun }) =>
    Effect.gen(function* () {
      // A withdrawal no one can read could have withdrawn any request before it.
      const lostAt = Math.max(
        input.holdRequestsBefore ?? -1,
        ...unreadable.filter((u) => u.kind === "account_deletion_withdrawn").map((u) => u.at),
      );
      // A dry run reads every account it has left in one statement and
      // decides each whole, in one call: it writes nothing, so no read can go
      // stale before a write.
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
      // Room for the account's read and its most costly write, so a call
      // always moves on.
      if (REPLAY_STEP_COST.state + REPLAY_STEP_COST.account_deletion_requested > budgetLeft) {
        return { spent: 0, stoppedAt: steps[fromIndex]!.key };
      }
      let spent = REPLAY_STEP_COST.state;
      let state = yield* readAccount(subject.id);
      for (let index = fromIndex; index < steps.length; index += 1) {
        const step = steps[index]!;
        // Decided first, in memory: a step that writes nothing costs nothing.
        const decision = decide(step, state, ctx.holdBefore);
        const holding = decision.outcome === "needs_operator" ? decision.holdJob : undefined;
        const cost =
          decision.outcome === "applied"
            ? REPLAY_STEP_COST[step.record.kind]
            : holding === undefined
              ? 0
              : REPLAY_STEP_COST.hold;
        if (spent + cost > budgetLeft) {
          // The next call reads the account again and decides afresh.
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
        // The rows moved between the read and the write: a live request or
        // cancel, or a sweep's claim. The operator decides this step; the
        // account is read again, and its next step decided on what it holds.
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
      // `held` and `holdsList` come from this call's last write of the holds
      // list: `after`'s on a run's last live call, even when that write
      // failed; `before`'s on any other, null where it wrote none.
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
  readonly nowMs: number;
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
            .select({ n: sql<number>`count(*)` })
            .from(deletionJobs)
            .where(named),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      released = Number(row?.n ?? 0);
    } else {
      const result = yield* Effect.tryPromise({
        try: () => db.update(deletionJobs).set({ replayHold: null }).where(named),
        catch: (cause) => new OsnReplayDbError({ cause }),
      });
      released = rowsChanged(result);
    }
    if (released > 0) metricDeletionReplayHolds("released", released, input.dryRun);
    const holds = input.dryRun ? null : yield* writeHolds(input.bucket, input.nowMs);
    return {
      released,
      notHeld: input.keys.length - released,
      held: holds?.held ?? null,
      holdsList: holds?.holdsList ?? null,
    };
  }).pipe(
    Effect.withSpan("osn.deletion_replay.release", { attributes: { dry_run: input.dryRun } }),
  );
