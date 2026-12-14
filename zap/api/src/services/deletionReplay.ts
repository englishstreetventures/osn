import { jsonEachIn } from "@shared/db-utils";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import type {
  DeletionRecordBucket,
  ReplayCounts,
  ReplayCursor,
  ReplayStoreError,
  ReplayWindowTooLarge,
} from "@shared/db-utils/deletion-replay";
import {
  type ReplayProduct,
  type ReplayWindowChanged,
  runReplayCall,
} from "@shared/db-utils/replay-engine";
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
 * most six, and a last read when another call wrote the ledger first; one
 * statement when its ledger already shows the account erased. A dry run reads
 * every account in one statement.
 */
export const ZAP_REPLAY_STEP_COST = { live: 8, erasedBefore: 1 } as const;

export class ZapReplayDbError extends Data.TaggedError("ZapReplayDbError")<{
  readonly cause: unknown;
}> {}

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

const zapReplay: ReplayProduct<
  ZapRecord,
  ZapReplayKind,
  ReadonlySet<string>,
  undefined,
  never,
  ZapReplayDbError,
  Db
> = {
  kinds: ZAP_REPLAY_KINDS,
  isRecord: isZapRecord,
  subjectOf: (record) => record.accountId,
  budget: ZAP_REPLAY_STATEMENT_BUDGET,
  metric: (_kind, outcome, dryRun) => metricDeletionReplayRecord(outcome, dryRun),
  context: ({ pending, dryRun }) =>
    dryRun
      ? erasedBefore(pending.map(({ subject }) => subject.id))
      : Effect.succeed(new Set<string>()),
  apply: ({ subject, fromIndex, dryRun, budgetLeft, ctx: erased, record }) =>
    Effect.gen(function* () {
      let spent = 0;
      let applied: boolean;
      if (dryRun) {
        applied = !erased.has(subject.id);
      } else {
        if (ZAP_REPLAY_STEP_COST.live > budgetLeft) {
          return { spent: 0, stoppedAt: subject.records[fromIndex]!.key };
        }
        const profileIds = [...new Set(subject.records.flatMap((r) => r.record.profileIds))];
        const alreadyProcessed = yield* purgeAccount(subject.id, profileIds).pipe(
          Effect.map((result) => result.alreadyProcessed),
          Effect.mapError((cause: ZapErasureDbError) => new ZapReplayDbError({ cause })),
        );
        spent = alreadyProcessed ? ZAP_REPLAY_STEP_COST.erasedBefore : ZAP_REPLAY_STEP_COST.live;
        applied = !alreadyProcessed;
      }
      const records = subject.records.slice(fromIndex);
      records.forEach((r, index) => {
        record({
          key: r.key,
          kind: r.record.kind,
          outcome: index === records.length - 1 && applied ? "applied" : "unchanged",
        });
      });
      return { spent, stoppedAt: null };
    }),
};

/**
 * One call of the replay: reads the window, takes the accounts from the
 * cursor on and erases each again (or, in a dry run, reads whether it would),
 * until the call's budget is spent.
 */
export const replayZapRecords = (
  input: ZapReplayInput,
): Effect.Effect<
  ZapReplayResult,
  ReplayWindowTooLarge | ReplayStoreError | ReplayWindowChanged | ZapReplayDbError,
  Db
> =>
  runReplayCall(zapReplay, input).pipe(
    Effect.map((result) => ({
      done: result.done,
      cursor: result.cursor,
      records: result.records,
      unreadable: result.unreadable,
      counts: result.counts,
      operatorList: result.operatorList,
    })),
    Effect.withSpan("zap.deletion_replay.call", { attributes: { dry_run: input.dryRun } }),
  );
