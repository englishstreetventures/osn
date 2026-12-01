import { jsonEachIn } from "@shared/db-utils";
/**
 * Applies zap-api's deletion records again after a restore of its database.
 *
 * A D1 Time Travel restore takes `zap-db-prod` back to an earlier minute, and
 * with it every account erasure Zap made since. Each was recorded in
 * `zap-deletion-records` before Zap erased anything (`routes/internal.ts`).
 * The operator's replay reads the records from a minute before the restore
 * point to the minute the restore finished and erases each account again:
 * every write `purgeAccount` makes is bounded by the profile ids its records
 * list, or deletes a chat whose only members on the restored rows are those
 * profiles (`wiki/compliance/backup-dr.md` §Deletion records outside the
 * databases). An account Zap's ledger already shows erased is unchanged. A
 * record no one can read is left to the operator, in the run's list in the
 * bucket.
 *
 * Answers counts by outcome, the number of records in the window and the
 * cursor to go on from: never an id.
 */
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  emptyReplayCounts,
  groupSubjects,
  type OperatorEntry,
  operatorListKey,
  readReplayWindow,
  type ReadRecord,
  type ReplayCounts,
  type ReplayCursor,
  ReplayStoreError,
  ReplayWindowTooLarge,
  subjectsFrom,
  updateOperatorList,
} from "@shared/db-utils/deletion-replay";
import { zapAccountPurges } from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { inArray } from "drizzle-orm";
import { Data, Effect } from "effect";

import { metricDeletionReplayRecord } from "../metrics";
import { purgeAccount, ZapErasureDbError } from "./accountErasure";

/** The one kind zap-api records, the only one its replay applies. */
export const ZAP_REPLAY_KINDS = ["account_erased"] as const;
export type ZapReplayKind = (typeof ZAP_REPLAY_KINDS)[number];
type ZapRecord = Extract<DeletionRecord, { readonly kind: ZapReplayKind }>;

/**
 * D1 statements one call may make: inside Workers Free's 50 D1 queries an
 * invocation, so a dev drill runs; Workers Paid allows 1,000.
 */
export const ZAP_REPLAY_STATEMENT_BUDGET = 40;

/**
 * What one account costs a live call: `purgeAccount`'s read, a batch of at
 * most six, its last read; one statement when its ledger already shows the
 * account erased. A dry run reads every account in one statement.
 */
export const ZAP_REPLAY_STEP_COST = { live: 8, erasedBefore: 1 } as const;

export class ZapReplayDbError extends Data.TaggedError("ZapReplayDbError")<{
  readonly cause: unknown;
}> {}

/** The cursor names a record no longer in the window. */
export class ZapReplayWindowChanged extends Data.TaggedError("ZapReplayWindowChanged")<{}> {}

export interface ZapReplayInput {
  readonly bucket: DeletionRecordBucket;
  /** The restore point, in unix milliseconds. */
  readonly sinceMs: number;
  /** When the restore finished, in unix milliseconds: the window ends here. */
  readonly untilMs: number;
  /** The run, in unix milliseconds, as the operator's script names it: keys the run's list. */
  readonly run: number;
  readonly dryRun: boolean;
  readonly cursor: ReplayCursor | null;
}

export interface ZapReplayResult {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  readonly records: number;
  /** Records in the window no one can read; counted on a run's first call. */
  readonly unreadable: number;
  readonly counts: ReplayCounts<ZapReplayKind>;
  /** Entries in the run's list after this call; `not_written` when it could not be updated; null on a dry run. */
  readonly operatorList: number | "not_written" | null;
}

const isZapRecord = (record: DeletionRecord): record is ZapRecord =>
  record.kind === "account_erased";

/** The accounts Zap's ledger shows erased, of `accountIds`: one statement. */
const erasedBefore = (accountIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ accountId: zapAccountPurges.accountId })
          .from(zapAccountPurges)
          .where(inArray(zapAccountPurges.accountId, jsonEachIn(accountIds))),
      catch: (cause) => new ZapReplayDbError({ cause }),
    });
    return new Set(rows.map((row) => row.accountId));
  });

/**
 * One call of the replay: reads the window, takes the accounts from the
 * cursor on and erases each again (or, in a dry run, reads whether it would),
 * until the call's budget is spent.
 */
export const replayZapRecords = (
  input: ZapReplayInput,
): Effect.Effect<
  ZapReplayResult,
  ReplayWindowTooLarge | ReplayStoreError | ZapReplayWindowChanged | ZapReplayDbError,
  Db
> =>
  Effect.gen(function* () {
    const window = yield* readReplayWindow(input.bucket, {
      sinceMs: input.sinceMs,
      untilMs: input.untilMs,
    });
    yield* Effect.annotateCurrentSpan({ records: window.length });
    const readable: ReadRecord<ZapRecord>[] = [];
    const unreadable: { key: string; kind: string }[] = [];
    for (const entry of window) {
      if (entry.record !== null && isZapRecord(entry.record)) {
        readable.push({ key: entry.key, record: entry.record });
      } else {
        unreadable.push({ key: entry.key, kind: entry.kind });
      }
    }
    const pending = subjectsFrom(
      groupSubjects(readable, (record) => record.accountId),
      input.cursor,
    );
    if (pending === null) return yield* Effect.fail(new ZapReplayWindowChanged());

    const firstCall = input.cursor === null;
    const counts = emptyReplayCounts(ZAP_REPLAY_KINDS);
    const operator: OperatorEntry[] = [];
    const evaluated: string[] = [];
    if (firstCall) {
      for (const u of unreadable) {
        operator.push({ key: u.key, kind: u.kind, reason: "unreadable", subject: null });
        metricDeletionReplayRecord("unreadable", input.dryRun);
      }
    }

    // A dry run reads the ledger for every account it has left in one
    // statement, and decides each in one call: it writes nothing.
    const erased = input.dryRun
      ? yield* erasedBefore(pending.map(({ subject }) => subject.id))
      : new Set<string>();
    let spent = 0;
    let stoppedAt: ReplayCursor | null = null;
    for (const { subject, fromIndex } of pending) {
      let applied: boolean;
      if (input.dryRun) {
        applied = !erased.has(subject.id);
      } else {
        // Room for the most an erasure costs, so a call never passes the budget.
        if (spent + ZAP_REPLAY_STEP_COST.live > ZAP_REPLAY_STATEMENT_BUDGET) {
          stoppedAt = subject.records[fromIndex]!.key;
          break;
        }
        // Every profile any of the account's records names: each erasure call
        // named the account's profiles as osn-api read them then.
        const profileIds = [...new Set(subject.records.flatMap((r) => r.record.profileIds))];
        const alreadyProcessed = yield* purgeAccount(subject.id, profileIds).pipe(
          Effect.map((result) => result.alreadyProcessed),
          Effect.mapError((cause: ZapErasureDbError) => new ZapReplayDbError({ cause })),
        );
        spent += alreadyProcessed ? ZAP_REPLAY_STEP_COST.erasedBefore : ZAP_REPLAY_STEP_COST.live;
        applied = !alreadyProcessed;
      }
      // The account's newest record carries what the erasure did; its
      // earlier records, one erasure asked for again, change nothing more.
      const records = subject.records.slice(fromIndex);
      records.forEach((r, index) => {
        const outcome = index === records.length - 1 && applied ? "applied" : "unchanged";
        counts.account_erased[outcome] += 1;
        evaluated.push(r.key);
        metricDeletionReplayRecord(outcome, input.dryRun);
      });
    }

    let operatorList: ZapReplayResult["operatorList"] = null;
    if (!input.dryRun) {
      const list = yield* updateOperatorList(
        input.bucket,
        operatorListKey(input.sinceMs, input.run),
        { fresh: firstCall, evaluated, entries: operator },
      );
      operatorList = list.written ? list.count : "not_written";
      if (!list.written) yield* Effect.logError("deletion replay operator list not written");
    }
    return {
      done: stoppedAt === null,
      cursor: stoppedAt,
      records: window.length,
      unreadable: firstCall ? unreadable.length : 0,
      counts,
      operatorList,
    };
  }).pipe(Effect.withSpan("zap.deletion_replay.call", { attributes: { dry_run: input.dryRun } }));
