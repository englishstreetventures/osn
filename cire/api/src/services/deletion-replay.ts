import {
  families,
  guestAccountLinks,
  guests,
  organiserSessions,
  removedHouseholds,
  sessions as householdSessions,
  weddingHosts,
  weddings,
} from "@cire/db";
import { epochSecondsToInstant } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  type OperatorEntry,
  type ReadRecord,
  readSweepStop,
  type ReplayCounts,
  type ReplayCursor,
  type ReplayStoreError,
  type ReplaySubject,
  type ReplayWindowTooLarge,
  writeHoldsList,
} from "@shared/db-utils/deletion-replay";
import {
  type Evaluated,
  type ReplayCallInput,
  type ReplayProduct,
  type ReplayWindowChanged,
  runReplayCall,
} from "@shared/db-utils/replay-engine";
import { Temporal } from "@shared/temporal";
import { and, count, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Clock, Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService } from "../db";
import { RESTORE_WINDOW_S } from "../db/live-wedding";
import { metricDeletionReplayHolds, metricDeletionReplayRecord } from "../metrics";
import {
  REPLAY_ERASURE_COST,
  replayCleanUp,
  replayCleanUpStage,
  replayClearDeleters,
  replayClearDeletersStage,
  replayDeleteWeddings,
  replayDeleteWeddingsStage,
  replayDeletersNamingStage,
  replayEndSessions,
  replayEndSessionsStage,
  type ReplayDelete,
  type ReplayErasureError,
  replayRemoveGuestLinks,
  replayRemoveGuestLinksStage,
  replayRemoveSeats,
  replayRemoveSeatsStage,
  removeSeatsCost,
  type ReplaySeat,
  type ReplayStage,
  revokeMarksBefore,
  secondsUpTo,
  sessionKind,
} from "./account-erasure";
import {
  holdWeddingsStatement,
  placeWeddingHolds,
  readWeddingHolds,
  releaseWeddingHolds,
  type WeddingHoldError,
} from "./deletion-replay-holds";
import {
  keptSpellings,
  keptSpellingsQuery,
  leaveUnsubscribesStatement,
  NO_ADDRESS,
  restoredAddress,
  suppressCurrentStatement,
  unsubscribeStatements,
} from "./email-suppression";
import { type CodeStyle, generateFamilyCode } from "./family-code";
import { dropAllWaitingStatement } from "./guest-mail-waiting";
import { clearViaLinkFor } from "./linked-account-email";
import { endReplacedStatements, type EndedCode } from "./removed-households";
import { digestStopQuery, stopDigestStatement } from "./rsvp-changes";
import { type ForgottenPerson, queueReplayedForgets } from "./support-forgets";

/** The kinds cire-api records, the only ones its replay applies. */
export const CIRE_REPLAY_KINDS = [
  "organiser_data_removed",
  "cire_data_erased",
  "account_erased",
  "guest_links_removed",
  "wedding_deleted",
  "wedding_restored",
  "guest_email_removed",
  "guest_unsubscribed",
  "rsvp_digest_stopped",
  "guest_unlinked",
  "household_code_replaced",
  "household_codes_reminted",
] as const;
export type CireReplayKind = (typeof CIRE_REPLAY_KINDS)[number];
type CireRecord = Extract<DeletionRecord, { readonly kind: CireReplayKind }>;
type ErasureRecord = Extract<
  CireRecord,
  { readonly kind: "organiser_data_removed" | "cire_data_erased" | "account_erased" }
>;
type AccountRecord = ErasureRecord | Extract<CireRecord, { readonly kind: "guest_links_removed" }>;
type WeddingRecord = Extract<CireRecord, { readonly kind: "wedding_deleted" | "wedding_restored" }>;
type GuestRecord = Extract<CireRecord, { readonly kind: "guest_email_removed" }>;
type UnsubscribeRecord = Extract<CireRecord, { readonly kind: "guest_unsubscribed" }>;
type DigestStopRecord = Extract<CireRecord, { readonly kind: "rsvp_digest_stopped" }>;
type UnlinkRecord = Extract<CireRecord, { readonly kind: "guest_unlinked" }>;
type RemintRecord = Extract<CireRecord, { readonly kind: "household_codes_reminted" }>;
type CodeRecord = RemintRecord | Extract<CireRecord, { readonly kind: "household_code_replaced" }>;

/**
 * D1 statements one call's subjects may spend, every statement counted singly.
 * With the hooks' own (at most nine: the holds' placement and two reads of
 * them, the first call's two session deletes and clear of the guest emails that
 * wait, and the finishing call's two session deletes and clear of the links'
 * addresses), a call stays inside
 * Workers Free's 50 D1 queries an invocation.
 */
export const CIRE_REPLAY_STATEMENT_BUDGET = 40;

/**
 * At most this many hold keys a release call takes. The route refuses a body
 * with more; {@link releaseCireHolds} releases whatever it is given.
 */
export const CIRE_REPLAY_RELEASE_MAX = 200;

/**
 * What the statements this module sends cost on a live call, charged to a
 * subject before it runs; the erasure's stages cost `REPLAY_ERASURE_COST`. A
 * dry call charges {@link CIRE_REPLAY_DRY_COST} instead.
 */
export const CIRE_REPLAY_COST = {
  /** A wedding's read, the write of its end state, and its hold. */
  wedding: 3,
  /**
   * The seat taken off its unsubscribes, its guest's opt-out, the address
   * cleared, and the read of whether the seat stands.
   */
  guest: 4,
  /** The read of the seats an account still holds on weddings a later deletion settled. */
  seatsLeft: 1,
  /** The hold on the weddings an account's records list as deleted. */
  holdDeleted: 1,
  /** The people an account's finished erasures ended, queued where the Musubi support Worker is expected. */
  queueForgets: 1,
  /** The read of the deleters the clean-up's "no seat left" guard kept. */
  deletersKept: 1,
  /**
   * The read of the spellings links keep, and the unsubscribe's batch: ten
   * statements from an email to an account, six from one to an address.
   */
  unsubscribe: { account: 11, address: 7 },
  /** The switch-off of one person's digest. */
  digestStop: 1,
  /** The "signed in" mark on the replies sent through the link, then the link. */
  unlink: 2,
  /**
   * The read of a wedding's households and code style, then the codes kept for
   * deleted households in three writes, the style and the new codes.
   */
  codes: 6,
} as const;

/**
 * What a dry call charges a subject: the reads it sends. A wedding, a guest, a
 * digest stop, an unlink and a wedding's codes each read their rows once, and
 * an unsubscribe its wedding's; an account reads once for each stage it has, and places no hold.
 * An account's sessions stage reads only its profiles' revoke marks (`osr_`):
 * the run's sign-out ends every other session first, and a dry run cannot see
 * a sign-in made later.
 */
export const CIRE_REPLAY_DRY_COST = {
  wedding: 1,
  guest: 1,
  accountStage: 1,
  unsubscribe: 1,
  digestStop: 1,
  unlink: 1,
  codes: 1,
} as const;

/**
 * The least budget a call runs on: the most a subject other than an account
 * costs, which no call can split. An account costing more than the budget goes
 * to the operator `too_large`, its sessions ended, so on this floor the first
 * subject of every call starts or goes to the operator.
 */
export const CIRE_REPLAY_BUDGET_FLOOR = Math.max(
  CIRE_REPLAY_COST.wedding,
  CIRE_REPLAY_COST.guest,
  CIRE_REPLAY_COST.unsubscribe.account,
  CIRE_REPLAY_COST.unsubscribe.address,
  CIRE_REPLAY_COST.digestStop,
  CIRE_REPLAY_COST.unlink,
  CIRE_REPLAY_COST.codes,
);

/**
 * Why the replay left something to the operator: fixed tokens, never an id.
 * An entry about one wedding names the wedding; one about the account as a
 * whole names the account; `unreadable` (the engine's) names nothing.
 *
 * - `no_outcome`: an erasure record with no outcome; nothing of it applied
 *   but the end of the sessions an `account_erased` or `cire_data_erased`
 *   record asks for.
 * - `unsettled_wedding`: a wedding whose batch the record leaves unsettled,
 *   and no later record lists as deleted; nothing applied for it.
 * - `unsettled_clean_up`: a record whose clean-up batch is unsettled; it adds
 *   no clean-up, and the weddings and seats it lists still apply.
 * - `would_leave_no_owner`: a listed seat not taken, since taking it would
 *   leave a live wedding with no owner on the restored rows.
 * - `seat_after_later_delete`: a wedding a later deletion settled that still
 *   holds a seat of the account.
 * - `deleter_kept`: no record says the erasure finished, and a seat no record
 *   lists keeps a wedding's deleter naming the account.
 * - `too_large`: an account whose records cost more than a whole call;
 *   nothing of them applied but the end of the sessions they ask for, one
 *   statement charged to the live call that ends them.
 * - `refused`: a wedding's delete or restore, or a guest's removal, the
 *   restored rows refuse.
 * - `raced`: the wedding's row changed between the replay's read and write, or
 *   its deletion time is no moment.
 * - `household_missing`: a household whose code was replaced that its wedding
 *   does not have on the restored rows, nor a code kept for it. They may hold
 *   the same people, and the old code, under another id.
 * - `unreadable`: a record no one can read.
 */
export const CIRE_REPLAY_REASONS = [
  "no_outcome",
  "unsettled_wedding",
  "unsettled_clean_up",
  "would_leave_no_owner",
  "seat_after_later_delete",
  "deleter_kept",
  "too_large",
  "refused",
  "raced",
  "household_missing",
  "unreadable",
] as const;
export type CireReplayReason = (typeof CIRE_REPLAY_REASONS)[number];

/** A live call found no sweep stop: the restore runbook was not followed. */
export class SweepsNotStopped extends Data.TaggedError("SweepsNotStopped")<{}> {}

/**
 * A statement of this module failed. It names the step alone: the driver's
 * text can quote the ids the statement was bound with.
 */
export class CireReplayDbError extends Data.TaggedError("CireReplayDbError")<{
  readonly step:
    | "account"
    | "wedding"
    | "guest"
    | "unsubscribe"
    | "digest_stop"
    | "unlink"
    | "codes"
    | "seats_left"
    | "sign_out";
}> {}

export interface CireReplayInput extends ReplayCallInput {
  readonly nowMs: number;
  /**
   * Statements one call may spend: {@link CIRE_REPLAY_STATEMENT_BUDGET} unless
   * a test sets it. A value below {@link CIRE_REPLAY_BUDGET_FLOOR} is raised
   * to the floor.
   */
  readonly statementBudget?: number;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each seat taken is queued for it. */
  readonly aiExpected: boolean;
  /** Whether the Musubi support Worker is expected here (`supportExpected`), so each person a finished erasure ended is queued for it. */
  readonly supportExpected: boolean;
}

export interface CireReplayResult {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  /** Records in the window. */
  readonly records: number;
  /** Records in the window no one can read; counted on a run's first call. */
  readonly unreadable: number;
  readonly counts: ReplayCounts<CireReplayKind>;
  /** Holds this call placed, or on a dry run's first call would place; null on a dry run's later call. */
  readonly holdsPlaced: number | null;
  /** Weddings held once this call ended, where it read them (a live run's first and last calls); else null. */
  readonly held: number | null;
  /** Entries in the run's list after this call; `not_written` when it could not be updated; null on a dry run. */
  readonly operatorList: number | "not_written" | null;
  /** Whether `operator/holds.json` was written; null where this call does not write it. */
  readonly holdsList: boolean | null;
  readonly sweepsStopped: boolean;
  /**
   * Organiser sessions this call ended: every one on a live run's first call
   * and again on its finishing call, the revoke marks (`osr_`) aside. A dry
   * run's first call counts those it would end; any other call answers 0.
   */
  readonly sessionsEnded: number;
  /** Household sessions this call ended, or a dry run's first call would; as {@link sessionsEnded}. */
  readonly householdSessionsEnded: number;
  /**
   * Links' account addresses this call cleared, every one on a live run's
   * finishing call, once its records have applied; a dry run's first call
   * counts those that hold one now. Any other call answers 0.
   */
  readonly accountEmailsCleared: number;
}

type CireReplayError =
  | SweepsNotStopped
  | ReplayStoreError
  | WeddingHoldError
  | ReplayErasureError
  | CireReplayDbError;

const sec = (ms: number): number => Math.floor(ms / 1_000);

const secondAfter = (atMs: number): Temporal.Instant => epochSecondsToInstant(secondsUpTo(atMs));

const SUBJECT = {
  account: "account:",
  wedding: "wedding:",
  guest: "guest:",
  unsubscribe: "unsubscribe:",
  digest: "digest:",
  unlink: "unlink:",
  codes: "codes:",
} as const;

const subjectOf = (record: CireRecord): string => {
  switch (record.kind) {
    case "wedding_deleted":
    case "wedding_restored":
      return `${SUBJECT.wedding}${record.weddingId}`;
    case "guest_email_removed":
      return `${SUBJECT.guest}${record.guestId}`;
    case "guest_unsubscribed":
      return `${SUBJECT.unsubscribe}${record.weddingId}:${record.mailbox}:${record.osnAccountId ?? "-"}`;
    case "rsvp_digest_stopped":
      return `${SUBJECT.digest}${record.weddingId}:${record.profileId}`;
    case "guest_unlinked":
      return `${SUBJECT.unlink}${record.weddingId}:${record.guestId}:${record.osnAccountId}`;
    case "household_code_replaced":
    case "household_codes_reminted":
      return `${SUBJECT.codes}${record.weddingId}`;
    default:
      return `${SUBJECT.account}${record.accountId}`;
  }
};

const idOf = (subjectId: string): string => subjectId.slice(subjectId.indexOf(":") + 1);

const operatorSubject = (subjectId: string): string => {
  const id = idOf(subjectId);
  return subjectId.startsWith(SUBJECT.unsubscribe) ? id.slice(0, id.indexOf(":")) : id;
};

const isCireRecord = (record: DeletionRecord): record is CireRecord =>
  (CIRE_REPLAY_KINDS as ReadonlyArray<string>).includes(record.kind);

const kindOf = (kind: string): CireReplayKind | "unknown" =>
  (CIRE_REPLAY_KINDS as ReadonlyArray<string>).includes(kind)
    ? (kind as CireReplayKind)
    : "unknown";

const writeHolds = (bucket: DeletionRecordBucket, nowMs: number) =>
  Effect.gen(function* () {
    const entries = yield* readWeddingHolds(nowMs);
    const holdsList = yield* writeHoldsList(bucket, entries);
    if (!holdsList) yield* Effect.logError("deletion replay holds list not written");
    return { held: entries.length, holdsList };
  });

const countPlaced = (placed: number) =>
  Effect.sync(() => {
    if (placed > 0) metricDeletionReplayHolds("placed", placed, false);
  });

interface SubjectStep {
  readonly dryRun: boolean;
  readonly budget: number;
  readonly budgetLeft: number;
  readonly sinceMs: number;
  readonly untilMs: number;
  readonly aiExpected: boolean;
  readonly supportExpected: boolean;
  readonly record: (evaluated: Evaluated<CireReplayKind>) => void;
  readonly toOperator: (entry: OperatorEntry) => void;
}

const applied = (
  key: string,
  kind: CireReplayKind,
  changed: boolean,
): Evaluated<CireReplayKind> => ({
  key,
  kind,
  outcome: changed ? "applied" : "unchanged",
});

const operatorCase = (
  key: string,
  kind: CireReplayKind,
  outcome: "refused" | "needs_operator",
  reason: CireReplayReason,
): Evaluated<CireReplayKind> => ({ key, kind, outcome, reason });

interface WeddingCase {
  readonly key: string;
  readonly kind: ErasureRecord["kind"];
  readonly weddingId: string;
}

interface BoundedProfiles {
  readonly profileIds: ReadonlyArray<string>;
  readonly beforeMs: number;
}

interface AccountPlan {
  readonly deletes: ReadonlyArray<ReplayDelete>;
  readonly deleted: ReadonlyArray<string>;
  readonly seats: ReadonlyArray<ReplaySeat>;
  readonly seatRecords: ReadonlyMap<string, ReadonlySet<ReadRecord<ErasureRecord>>>;
  readonly unsettled: ReadonlyArray<WeddingCase>;
  readonly settledLater: ReadonlyArray<WeddingCase>;
  readonly erasureProfiles: ReadonlyArray<string>;
  readonly cleanUp: {
    readonly scope: "account" | "all_but_payout" | "host";
    readonly profileIds: ReadonlyArray<string>;
    readonly beforeMs: number;
    readonly wideBeforeMs: number;
    readonly key: string;
    readonly kind: ErasureRecord["kind"];
  } | null;
  readonly sessions: BoundedProfiles;
  readonly finished: BoundedProfiles;
  readonly forget: ReadonlyArray<ForgottenPerson>;
  readonly links: BoundedProfiles | null;
  readonly needsOperator: ReadonlyMap<string, CireReplayReason>;
  readonly cost: number;
  readonly dryCost: number;
}

const isErasure = (entry: ReadRecord<AccountRecord>): entry is ReadRecord<ErasureRecord> =>
  entry.record.kind !== "guest_links_removed";

const profilesOf = (records: ReadonlyArray<ReadRecord<AccountRecord>>): string[] => [
  ...new Set(records.flatMap((r) => r.record.profileIds)),
];

const writtenBefore = ({ record }: ReadRecord<AccountRecord>, untilMs: number): number => {
  if (record.kind === "account_erased") return untilMs;
  const doneAt = record.kind === "guest_links_removed" ? record.doneAt : record.outcome?.doneAt;
  return Math.min(doneAt ?? untilMs, untilMs);
};

function planAccount(
  records: ReadonlyArray<ReadRecord<AccountRecord>>,
  untilMs: number,
  { aiExpected, supportExpected }: Pick<SubjectStep, "aiExpected" | "supportExpected">,
): AccountPlan {
  const bounded = (entries: ReadonlyArray<ReadRecord<AccountRecord>>): BoundedProfiles => ({
    profileIds: profilesOf(entries),
    beforeMs: Math.max(0, ...entries.map((entry) => writtenBefore(entry, untilMs))),
  });
  const erasures = records.filter(isErasure);
  const needsOperator = new Map<string, CireReplayReason>();
  const deletes: Array<AccountPlan["deletes"][number]> = [];
  const deleted = new Set<string>();
  const seats = new Map<string, ReplaySeat>();
  const seatRecords = new Map<string, Set<ReadRecord<ErasureRecord>>>();
  const unsettled: WeddingCase[] = [];
  const settledLater: WeddingCase[] = [];
  const done: Array<ReadRecord<ErasureRecord>> = [];
  const finished: Array<ReadRecord<ErasureRecord>> = [];
  erasures.forEach((entry, index) => {
    const { key, record } = entry;
    const outcome = record.outcome;
    if (outcome === undefined) {
      needsOperator.set(key, "no_outcome");
      return;
    }
    if (outcome.cleanUp === "unsettled") needsOperator.set(key, "unsettled_clean_up");
    if (outcome.cleanUp === "done") done.push(entry);
    if (outcome.finished) finished.push(entry);
    const fresh = outcome.deletedWeddings.filter((w) => !deleted.has(w));
    if (fresh.length > 0) {
      for (const w of fresh) deleted.add(w);
      deletes.push({ atMs: record.at, weddingIds: fresh, profileIds: record.profileIds });
    }
    for (const seat of outcome.removedSeats) {
      const id = JSON.stringify([seat.weddingId, seat.profileId]);
      const beforeMs = Math.max(seats.get(id)?.beforeMs ?? 0, writtenBefore(entry, untilMs));
      seats.set(id, { ...seat, beforeMs });
      seatRecords.set(seat.weddingId, (seatRecords.get(seat.weddingId) ?? new Set()).add(entry));
    }
    for (const weddingId of outcome.unsettledWeddings) {
      const later = erasures
        .slice(index + 1)
        .some((r) => r.record.outcome?.deletedWeddings.includes(weddingId) === true);
      (later ? settledLater : unsettled).push({ key, kind: record.kind, weddingId });
    }
  });

  const newestDone = done.at(-1);
  const wideDone = done.filter((r) => r.record.kind !== "organiser_data_removed");
  const cleanUp =
    newestDone === undefined
      ? null
      : {
          scope: done.some((r) => r.record.kind === "account_erased")
            ? ("account" as const)
            : done.some((r) => r.record.kind === "cire_data_erased")
              ? ("all_but_payout" as const)
              : ("host" as const),
          ...bounded(done),
          wideBeforeMs: bounded(wideDone).beforeMs,
          key: newestDone.key,
          kind: newestDone.record.kind,
        };
  const sessions = bounded(
    erasures.filter(
      (r) =>
        r.record.kind === "account_erased" ||
        r.record.kind === "cire_data_erased" ||
        r.record.outcome?.finished === true,
    ),
  );
  const linkRemovals = records.filter((r) => r.record.kind === "guest_links_removed");
  const forget = supportExpected
    ? finished.flatMap(({ record }) =>
        record.profileIds.map((profile) => ({
          profile,
          before: record.outcome?.doneAt ?? record.at,
        })),
      )
    : [];

  const cost =
    (deletes.length > 0 ? REPLAY_ERASURE_COST.deleteWeddings : 0) +
    (seats.size > 0 ? removeSeatsCost(aiExpected) : 0) +
    (settledLater.length > 0 ? CIRE_REPLAY_COST.seatsLeft : 0) +
    (deleted.size > 0 ? CIRE_REPLAY_COST.holdDeleted : 0) +
    (cleanUp === null ? 0 : REPLAY_ERASURE_COST.cleanUp[cleanUp.scope]) +
    (finished.length > 0
      ? REPLAY_ERASURE_COST.clearDeleters
      : cleanUp === null
        ? 0
        : CIRE_REPLAY_COST.deletersKept) +
    (sessions.profileIds.length > 0 ? REPLAY_ERASURE_COST.endSessions : 0) +
    (linkRemovals.length === 0 ? 0 : REPLAY_ERASURE_COST.removeGuestLinks) +
    (forget.length > 0 ? CIRE_REPLAY_COST.queueForgets : 0);
  const dryCost =
    CIRE_REPLAY_DRY_COST.accountStage *
    [
      deletes.length > 0,
      seats.size > 0,
      settledLater.length > 0,
      cleanUp !== null,
      finished.length > 0 || cleanUp !== null,
      linkRemovals.length > 0,
      sessions.profileIds.length > 0,
    ].filter(Boolean).length;

  return {
    deletes,
    deleted: [...deleted],
    seats: [...seats.values()],
    seatRecords,
    unsettled,
    settledLater,
    erasureProfiles: profilesOf(erasures),
    cleanUp,
    sessions,
    finished: bounded(finished),
    forget,
    links: linkRemovals.length === 0 ? null : bounded(linkRemovals),
    needsOperator,
    cost,
    dryCost,
  };
}

const seatsLeftQuery = (
  db: Db,
  weddingIds: ReadonlyArray<string>,
  profileIds: ReadonlyArray<string>,
) =>
  db
    .selectDistinct({ weddingId: weddingHosts.weddingId })
    .from(weddingHosts)
    .where(
      and(
        inArray(weddingHosts.weddingId, jsonEachIn(weddingIds)),
        inArray(weddingHosts.osnProfileId, jsonEachIn(profileIds)),
      ),
    );

const seatsLeftIn = (rows: unknown): Set<string> =>
  new Set((rows as ReadonlyArray<{ weddingId: string }>).map((row) => row.weddingId));

const seatsLeftOn = (weddingIds: ReadonlyArray<string>, profileIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* Effect.tryPromise({
      try: () => Promise.resolve(seatsLeftQuery(db, weddingIds, profileIds).all()),
      catch: () => new CireReplayDbError({ step: "seats_left" }),
    });
    return seatsLeftIn(rows);
  });

interface AccountRun {
  readonly changed: number;
  readonly wouldLeaveNoOwner: ReadonlyArray<string>;
  readonly left: ReadonlySet<string>;
  readonly deletersKept: number;
}

const NO_STAGE: ReplayStage<number> = { statements: [], answer: () => 0 };

const revokeMarksOf = ({ profileIds, beforeMs }: BoundedProfiles) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db
            .select({ n: count() })
            .from(organiserSessions)
            .where(revokeMarksBefore(profileIds, beforeMs))
            .all(),
        ),
      catch: () => new CireReplayDbError({ step: "account" }),
    });
    return Number(row?.n ?? 0);
  });

const dryAccount = (accountId: string, plan: AccountPlan, untilMs: number) =>
  Effect.gen(function* () {
    const dryRun = true;
    let changed = (yield* replayDeleteWeddings({ deletes: plan.deletes, dryRun })).length;
    const seats = yield* replayRemoveSeats({
      seats: plan.seats,
      dryRun,
      queueEndingsAtMs: null,
    });
    changed += seats.removed;
    const left =
      plan.settledLater.length === 0
        ? new Set<string>()
        : yield* seatsLeftOn(
            plan.settledLater.map((c) => c.weddingId),
            plan.erasureProfiles,
          );
    if (plan.cleanUp !== null) {
      changed += (yield* replayCleanUp({ accountId, ...plan.cleanUp, untilMs, dryRun })).changed;
    }
    let deletersKept = 0;
    if (plan.finished.profileIds.length > 0) {
      changed += yield* replayClearDeleters({ ...plan.finished, dryRun });
    } else if (plan.cleanUp !== null) {
      const { profileIds, beforeMs } = plan.cleanUp;
      deletersKept = yield* replayClearDeleters({ profileIds, beforeMs, dryRun });
    }
    if (plan.links !== null) {
      const links = yield* replayRemoveGuestLinks({ accountId, ...plan.links, dryRun });
      changed += links.removedLinks + links.clearedReplies;
    }
    if (plan.sessions.profileIds.length > 0) changed += yield* revokeMarksOf(plan.sessions);
    return { changed, wouldLeaveNoOwner: seats.wouldLeaveNoOwner, left, deletersKept };
  });

const liveAccount = (accountId: string, plan: AccountPlan, step: SubjectStep) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const nowMs = yield* Clock.currentTimeMillis;
    const placedAt = Temporal.Instant.fromEpochMilliseconds(nowMs);
    const statements: Array<BatchItem<"sqlite">> = [];
    const add = <A>(stage: ReplayStage<A>) => {
      const from = statements.length;
      statements.push(...stage.statements);
      const to = statements.length;
      return (results: ReadonlyArray<unknown>): A => stage.answer(results.slice(from, to));
    };
    const deleted = add(replayDeleteWeddingsStage(db, plan.deletes));
    const seats = add(replayRemoveSeatsStage(db, plan.seats, step.aiExpected ? nowMs : null));
    const left = add<ReadonlySet<string>>(
      plan.settledLater.length === 0
        ? { statements: [], answer: () => new Set<string>() }
        : {
            statements: [
              seatsLeftQuery(
                db,
                plan.settledLater.map((c) => c.weddingId),
                plan.erasureProfiles,
              ),
            ],
            answer: ([rows]) => seatsLeftIn(rows),
          },
    );
    const held = add(
      plan.deleted.length === 0
        ? NO_STAGE
        : {
            statements: [holdWeddingsStatement(db, plan.deleted, step.sinceMs, placedAt)],
            answer: ([result]) => rowsChanged(result),
          },
    );
    const cleanUp = add(
      plan.cleanUp === null
        ? { statements: [], answer: () => ({ changed: 0 }) }
        : replayCleanUpStage(db, { accountId, ...plan.cleanUp, untilMs: step.untilMs }),
    );
    const sessions = add(
      replayEndSessionsStage(db, plan.sessions.profileIds, plan.sessions.beforeMs),
    );
    const cleared = add(
      replayClearDeletersStage(db, plan.finished.profileIds, plan.finished.beforeMs),
    );
    const deletersKept = add(
      plan.finished.profileIds.length === 0 && plan.cleanUp !== null
        ? replayDeletersNamingStage(db, plan.cleanUp.profileIds, plan.cleanUp.beforeMs)
        : NO_STAGE,
    );
    const links = add(
      plan.links === null
        ? { statements: [], answer: () => ({ removedLinks: 0, clearedReplies: 0 }) }
        : replayRemoveGuestLinksStage(db, { accountId, ...plan.links }),
    );
    if (plan.forget.length > 0) statements.push(queueReplayedForgets(db, plan.forget));
    const results = yield* Effect.tryPromise({
      try: () => commitBatchResults(db, statements),
      catch: () => new CireReplayDbError({ step: "account" }),
    });
    yield* countPlaced(held(results));
    const removed = seats(results);
    const linked = links(results);
    return {
      changed:
        deleted(results).length +
        removed.removed +
        cleanUp(results).changed +
        sessions(results) +
        cleared(results) +
        linked.removedLinks +
        linked.clearedReplies,
      wouldLeaveNoOwner: removed.wouldLeaveNoOwner,
      left: left(results),
      deletersKept: deletersKept(results),
    } satisfies AccountRun;
  });

const applyAccount = (subject: ReplaySubject<AccountRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const accountId = idOf(subject.id);
    const plan = planAccount(subject.records, step.untilMs, step);
    yield* Effect.annotateCurrentSpan({ cost: plan.cost });
    if (plan.cost > step.budget) {
      const ends = plan.sessions.profileIds.length > 0 && !step.dryRun;
      const sessionCharge = ends ? REPLAY_ERASURE_COST.endSessions : 0;
      if (sessionCharge > step.budgetLeft) {
        return { spent: 0, stoppedAt: subject.records[0]!.key };
      }
      if (ends) {
        yield* replayEndSessions({ ...plan.sessions, dryRun: false });
      }
      for (const { key, record } of subject.records) {
        step.record(operatorCase(key, record.kind, "needs_operator", "too_large"));
      }
      return { spent: sessionCharge, stoppedAt: null };
    }
    const charge = step.dryRun ? plan.dryCost : plan.cost;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };

    const ran: AccountRun = step.dryRun
      ? yield* dryAccount(accountId, plan, step.untilMs)
      : yield* liveAccount(accountId, plan, step);

    for (const { key, record } of subject.records) {
      const reason = plan.needsOperator.get(key);
      step.record(
        reason === undefined
          ? applied(key, record.kind, ran.changed > 0)
          : operatorCase(key, record.kind, "needs_operator", reason),
      );
    }
    const toOperator = (c: WeddingCase, reason: CireReplayReason) =>
      step.toOperator({ key: c.key, kind: c.kind, reason, subject: c.weddingId });
    for (const c of plan.unsettled) toOperator(c, "unsettled_wedding");
    const noOwner = new Set(ran.wouldLeaveNoOwner);
    for (const [weddingId, listing] of plan.seatRecords) {
      if (!noOwner.has(weddingId)) continue;
      for (const { key, record } of listing) {
        toOperator({ key, kind: record.kind, weddingId }, "would_leave_no_owner");
      }
    }
    for (const c of plan.settledLater) {
      if (ran.left.has(c.weddingId)) toOperator(c, "seat_after_later_delete");
    }
    if (plan.cleanUp !== null && ran.deletersKept > 0) {
      const { key, kind } = plan.cleanUp;
      step.toOperator({ key, kind, reason: "deleter_kept", subject: accountId });
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.account", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

interface WeddingState {
  readonly deletedAtS: number | null;
  readonly deletedBy: string | null;
}

interface WeddingStep {
  readonly refused: boolean;
  readonly next: WeddingState;
}

function weddingStep(record: WeddingRecord, state: WeddingState): WeddingStep {
  if (record.kind === "wedding_deleted") {
    return {
      refused: false,
      next:
        state.deletedAtS === null
          ? { deletedAtS: sec(record.at), deletedBy: record.profileId }
          : state,
    };
  }
  if (state.deletedAtS === null || state.deletedAtS > sec(record.at)) {
    return { refused: false, next: state };
  }
  if (state.deletedAtS <= sec(record.at) - RESTORE_WINDOW_S) return { refused: true, next: state };
  return { refused: false, next: { deletedAtS: null, deletedBy: null } };
}

const weddingQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "wedding" }),
  });

const atSeconds = (s: number | null): Temporal.Instant | null =>
  s === null ? null : epochSecondsToInstant(s);

const applyWedding = (subject: ReplaySubject<WeddingRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const charge = step.dryRun ? CIRE_REPLAY_DRY_COST.wedding : CIRE_REPLAY_COST.wedding;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const weddingId = idOf(subject.id);
    const db = yield* DbService;
    const [row] = yield* weddingQuery(() =>
      db
        .select({
          deletedAt: weddings.deletedAt,
          stored: sql<number | null>`${weddings.deletedAt}`.mapWith(Number),
        })
        .from(weddings)
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    if (row === undefined) {
      for (const { key, record } of subject.records) {
        step.record(operatorCase(key, record.kind, "refused", "refused"));
      }
      return { spent: charge, stoppedAt: null };
    }
    const start: WeddingState = {
      deletedAtS: row.deletedAt === null ? null : sec(row.deletedAt.epochMilliseconds),
      deletedBy: null,
    };

    const unreadable = row.stored !== start.deletedAtS;

    const judged: Array<{ readonly refused: boolean; readonly moves: boolean }> = [];
    let end = start;
    for (const { record } of subject.records) {
      const from = step.dryRun ? start : end;
      const { refused, next } = weddingStep(record, from);
      judged.push({ refused, moves: next !== from });
      end = next;
    }
    const changed = !unreadable && (step.dryRun || end.deletedAtS !== start.deletedAtS);
    let raced = unreadable;
    if (!step.dryRun) {
      const placedAt = Temporal.Instant.fromEpochMilliseconds(yield* Clock.currentTimeMillis);
      const update = changed
        ? [
            db
              .update(weddings)
              .set({ deletedAt: atSeconds(end.deletedAtS), deletedByOsnProfileId: end.deletedBy })
              .where(
                and(
                  eq(weddings.id, weddingId),
                  start.deletedAtS === null
                    ? isNull(weddings.deletedAt)
                    : eq(weddings.deletedAt, epochSecondsToInstant(start.deletedAtS)),
                ),
              )
              .returning({ id: weddings.id }),
          ]
        : [];
      const results = yield* weddingQuery(() =>
        commitBatchResults(db, [
          ...update,
          holdWeddingsStatement(db, [weddingId], step.sinceMs, placedAt),
        ]),
      );
      raced = unreadable || (changed && (results[0] as ReadonlyArray<unknown>).length === 0);
      yield* countPlaced(rowsChanged(results.at(-1)));
    }

    subject.records.forEach(({ key, record }, index) => {
      const { refused, moves } = judged[index]!;
      step.record(
        refused && !unreadable
          ? operatorCase(key, record.kind, "refused", "refused")
          : raced
            ? operatorCase(key, record.kind, "needs_operator", "raced")
            : applied(key, record.kind, moves && changed),
      );
    });
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.wedding", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

const guestQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "guest" }),
  });

const applyGuest = (subject: ReplaySubject<GuestRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const charge = step.dryRun ? CIRE_REPLAY_DRY_COST.guest : CIRE_REPLAY_COST.guest;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const guestId = idOf(subject.id);
    const newest = subject.records[subject.records.length - 1]!.record;
    const db = yield* DbService;
    const keepFrom = secondAfter(newest.at);
    let refused: boolean;
    let changed: boolean;
    if (step.dryRun) {
      const [row] = yield* guestQuery(() =>
        db
          .select({
            email: guests.email,
            source: guests.emailSource,
            consentAt: guests.emailConsentAt,
          })
          .from(guests)
          .where(eq(guests.id, guestId))
          .all(),
      );
      const givenLater =
        row?.email != null &&
        row.source === "guest" &&
        row.consentAt !== null &&
        Temporal.Instant.compare(row.consentAt, keepFrom) >= 0;
      refused = row === undefined || givenLater;
      changed = row !== undefined && row.email !== null && !givenLater;
    } else {
      const now = Temporal.Instant.fromEpochMilliseconds(newest.at);
      const restored = restoredAddress(keepFrom);
      const [, , cleared, standing] = yield* guestQuery(() =>
        commitBatchResults(db, [
          leaveUnsubscribesStatement(db, { weddingId: newest.weddingId, guestId }, restored),
          suppressCurrentStatement(db, { weddingId: newest.weddingId, guestId, now }, restored),
          db
            .update(guests)
            .set({ ...NO_ADDRESS, updatedAt: now })
            .where(and(eq(guests.id, guestId), isNotNull(guests.email), restored))
            .returning({ id: guests.id }),
          db.select({ email: guests.email }).from(guests).where(eq(guests.id, guestId)),
        ]),
      );
      const [row] = standing as ReadonlyArray<{ readonly email: string | null }>;
      refused = row === undefined || row.email !== null;
      changed = (cleared as ReadonlyArray<unknown>).length > 0;
    }
    for (const { key, record } of subject.records) {
      step.record(
        refused
          ? operatorCase(key, record.kind, "refused", "refused")
          : applied(key, record.kind, changed),
      );
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.guest", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

const unsubscribeQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "unsubscribe" }),
  });

const applyUnsubscribe = (subject: ReplaySubject<UnsubscribeRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const newest = subject.records[subject.records.length - 1]!.record;
    const { weddingId, mailbox, osnAccountId } = newest;
    const charge = step.dryRun
      ? CIRE_REPLAY_DRY_COST.unsubscribe
      : CIRE_REPLAY_COST.unsubscribe[osnAccountId === null ? "address" : "account"];
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const db = yield* DbService;
    let changed: boolean;
    if (step.dryRun) {
      const rows = yield* unsubscribeQuery(() =>
        db.select({ id: weddings.id }).from(weddings).where(eq(weddings.id, weddingId)).all(),
      );
      changed = rows.length > 0;
    } else {
      const kept = yield* unsubscribeQuery(() => keptSpellingsQuery(db, weddingId).all());
      const spellings = yield* Effect.promise(() => keptSpellings(kept, weddingId, mailbox));
      const batch = unsubscribeStatements(
        db,
        { weddingId, mailboxes: [mailbox], spellings, osnAccountId },
        Temporal.Instant.fromEpochMilliseconds(newest.at),
        { keepFrom: secondAfter(newest.at) },
      );
      const results = yield* unsubscribeQuery(() => commitBatchResults(db, batch.statements));
      changed = batch.answer(results).written > 0;
    }
    for (const { key, record } of subject.records) {
      step.record(applied(key, record.kind, changed));
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.unsubscribe", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

const RESTORE_POINT_SPAN_MS = 60_000;

const digestQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "digest_stop" }),
  });

const applyDigestStop = (subject: ReplaySubject<DigestStopRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const charge = step.dryRun ? CIRE_REPLAY_DRY_COST.digestStop : CIRE_REPLAY_COST.digestStop;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const { weddingId, profileId, at } = subject.records[subject.records.length - 1]!.record;
    const seat = { weddingId, osnProfileId: profileId };
    const bounds = {
      keepFromS: secondsUpTo(at),
      keepToS: secondsUpTo(Math.min(step.sinceMs + RESTORE_POINT_SPAN_MS, step.untilMs)),
    };
    const db = yield* DbService;
    const changed = step.dryRun
      ? (yield* digestQuery(() => digestStopQuery(db, seat, bounds).all())).length > 0
      : rowsChanged(
          yield* digestQuery(() =>
            stopDigestStatement(db, seat, Temporal.Instant.fromEpochMilliseconds(at), {
              bounds,
            }).run(),
          ),
        ) > 0;
    for (const { key, record } of subject.records) {
      step.record(applied(key, record.kind, changed));
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.digest_stop", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

const unlinkQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "unlink" }),
  });

const applyUnlink = (subject: ReplaySubject<UnlinkRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const charge = step.dryRun ? CIRE_REPLAY_DRY_COST.unlink : CIRE_REPLAY_COST.unlink;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const newest = subject.records[subject.records.length - 1]!.record;
    const removed = sql`${and(
      eq(guestAccountLinks.guestId, newest.guestId),
      eq(guestAccountLinks.weddingId, newest.weddingId),
      eq(guestAccountLinks.osnAccountId, newest.osnAccountId),
      lt(guestAccountLinks.linkedAt, secondAfter(newest.at)),
    )}`;
    const db = yield* DbService;
    let changed: boolean;
    if (step.dryRun) {
      const rows = yield* unlinkQuery(() =>
        db.select({ id: guestAccountLinks.id }).from(guestAccountLinks).where(removed).all(),
      );
      changed = rows.length > 0;
    } else {
      const [, deleted] = yield* unlinkQuery(() =>
        commitBatchResults(db, [
          clearViaLinkFor(db, removed),
          db.delete(guestAccountLinks).where(removed),
        ]),
      );
      changed = rowsChanged(deleted) > 0;
    }
    for (const { key, record } of subject.records) {
      step.record(applied(key, record.kind, changed));
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.unlink", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

interface HouseholdCode {
  readonly id: string;
  readonly familyName: string;
  readonly kind: "guest" | "host";
  readonly publicId: string;
  readonly changedAtS: number | null;
  readonly createdAtS: number;
}

interface NewCode {
  readonly byOwn: boolean;
  readonly household: HouseholdCode;
  readonly changedAtS: number;
}

const codeOlderThan = (
  { changedAtS, createdAtS }: Pick<HouseholdCode, "changedAtS" | "createdAtS">,
  atS: number,
  ownStampS?: number,
): boolean =>
  changedAtS === null ? createdAtS <= atS : changedAtS < atS && changedAtS !== ownStampS;

const replacedBy = (record: RemintRecord, household: HouseholdCode): boolean =>
  household.kind !== "host" && codeOlderThan(household, sec(record.doneAt), sec(record.at));

interface StyleMove {
  readonly style: CodeStyle;
  readonly atS: number;
  readonly households: ReadonlyArray<HouseholdCode>;
}

interface EndedCodes {
  readonly householdId: string | null;
  readonly atS: number;
  readonly ownStampS: number | null;
}

interface CodesPlan {
  readonly ended: ReadonlyArray<EndedCodes>;
  readonly newCodes: ReadonlyArray<NewCode>;
  readonly move: StyleMove | null;
  readonly decides: (record: RemintRecord) => RemintRecord;
}

function planCodes(
  records: ReadonlyArray<ReadRecord<CodeRecord>>,
  households: ReadonlyArray<HouseholdCode>,
): CodesPlan {
  const ownAtS = new Map<string, number>();
  const newestIn = new Map<CodeStyle, RemintRecord>();
  let newest: RemintRecord | undefined;
  let newestStyled: RemintRecord | undefined;
  for (const { record } of records) {
    if (record.kind === "household_code_replaced") {
      ownAtS.set(record.familyId, sec(record.at));
      continue;
    }
    newest = record;
    if (record.codeStyle === null) continue;
    newestStyled = record;
    newestIn.set(record.codeStyle, record);
  }
  const remint = newest;
  const styled = newestStyled;
  const newCodes = households.flatMap((household): NewCode[] => {
    const own = ownAtS.get(household.id);
    const byOwn = own !== undefined && codeOlderThan(household, own);
    const byRemint = remint !== undefined && replacedBy(remint, household);
    if (!byOwn && !byRemint) return [];
    const finished = remint === undefined || household.kind === "host" ? 0 : sec(remint.doneAt);
    return [{ household, byOwn, changedAtS: Math.max(own ?? 0, finished) }];
  });
  const covered =
    styled === undefined ? [] : households.filter((household) => replacedBy(styled, household));
  return {
    newCodes,
    ended: [
      ...[...ownAtS].map(([householdId, atS]) => ({ householdId, atS, ownStampS: null })),
      ...(remint === undefined
        ? []
        : [{ householdId: null, atS: sec(remint.doneAt), ownStampS: sec(remint.at) }]),
    ],
    move:
      styled === undefined || styled.codeStyle === null || covered.length === 0
        ? null
        : { style: styled.codeStyle, atS: sec(styled.doneAt), households: covered },
    decides: (record) =>
      (record.codeStyle === null ? undefined : newestIn.get(record.codeStyle)) ?? record,
  };
}

const codesQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "codes" }),
  });

const newCodesStatement = (
  db: Db,
  weddingId: string,
  newCodes: ReadonlyArray<NewCode>,
  style: CodeStyle,
  taken: ReadonlySet<string>,
) => {
  const used = new Set(taken);
  const rows = newCodes.map(({ household, changedAtS }) => {
    let code = generateFamilyCode(household.familyName, style);
    while (used.has(code)) code = generateFamilyCode(household.familyName, style);
    used.add(code);
    return [household.id, code, changedAtS, household.changedAtS];
  });
  return db
    .update(families)
    .set({
      publicId: sql`json_extract(value, '$[1]')`,
      codeChangedAt: sql`json_extract(value, '$[2]')`,
      codeSharedAt: null,
      firstOpenedAt: null,
      updatedAt: sql`max(${families.updatedAt}, json_extract(value, '$[2]'))`,
    })
    .from(sql`json_each(${JSON.stringify(rows)})`)
    .where(
      and(
        eq(families.id, sql`json_extract(value, '$[0]')`),
        // WARNING: the + keeps the wedding's index out of the plan; with it, D1 reads the whole list once a household.
        sql`+${families.weddingId} = ${weddingId}`,
        sql`${families.codeChangedAt} is json_extract(value, '$[3]')`,
      ),
    )
    .returning({ id: families.id });
};

const moveStyleStatement = (db: Db, weddingId: string, { style, atS, households }: StyleMove) =>
  db
    .update(weddings)
    .set({ codeStyle: style, updatedAt: sql`max(${weddings.updatedAt}, ${atS})` })
    .where(
      and(
        eq(weddings.id, weddingId),
        sql`exists (select 1 from json_each(${JSON.stringify(
          households.map(({ id, changedAtS }) => [id, changedAtS]),
        )}) as read cross join ${families} on ${families.id} = json_extract(read.value, '$[0]') where ${families.codeChangedAt} is json_extract(read.value, '$[1]'))`,
      ),
    );

const keptField = (weddingId: string, records: ReadonlyArray<ReadRecord<CodeRecord>>) => {
  const { householdId, publicId, nameKey, codeChangedAt, createdAt } = removedHouseholds;
  const named = records.flatMap(({ record }) =>
    record.kind === "household_code_replaced" ? [record.familyId] : [],
  );
  return sql<
    string | null
  >`case when row_number() over () = 1 then (select json_group_array(json_array(${householdId}, ${publicId}, ${nameKey}, ${codeChangedAt}, ${createdAt})) from ${removedHouseholds} where ${and(eq(removedHouseholds.weddingId, weddingId), inArray(householdId, jsonEachIn(named)))}) end`;
};

type KeptRow = readonly [
  id: string,
  publicId: string,
  nameKey: string,
  changedAtS: number | null,
  createdAtS: number,
];

interface KeptCodes {
  readonly live: boolean;
  readonly ended: ReadonlyArray<EndedCode>;
}

const keptCodes = (
  kept: string,
  households: ReadonlyMap<string, HouseholdCode>,
  { ended }: CodesPlan,
): Map<string, KeptCodes> => {
  const live = new Set([...households.values()].map(({ publicId }) => publicId));
  const endedAtS = new Map(ended.map(({ householdId, atS }) => [householdId, atS]));
  const byHousehold = new Map<string, KeptCodes>();
  for (const [id, publicId, nameKey, changedAtS, createdAtS] of JSON.parse(kept) as KeptRow[]) {
    if (households.has(id)) continue;
    const before = byHousehold.get(id) ?? { live: false, ended: [] };
    const over = codeOlderThan({ changedAtS, createdAtS }, endedAtS.get(id)!);
    byHousehold.set(id, {
      live: before.live || live.has(publicId),
      ended: over ? [...before.ended, { publicId, familyName: nameKey }] : before.ended,
    });
  }
  return byHousehold;
};

const forgetEndedStatement = (
  db: Db,
  weddingId: string,
  ended: ReadonlyArray<EndedCodes>,
): BatchItem<"sqlite"> => {
  const { householdId, codeChangedAt, createdAt } = removedHouseholds;
  const older = (atS: SQL | number, ownStampS: SQL | number | null) =>
    sql`case when ${codeChangedAt} is null then ${createdAt} <= ${atS} else ${codeChangedAt} < ${atS} and ${codeChangedAt} is not ${ownStampS} end`;
  const own = ended.filter((e) => e.householdId !== null);
  const rules = JSON.stringify(own.map((e) => [e.householdId, e.atS]));
  const ofOne = and(
    inArray(householdId, jsonEachIn(own.map((e) => e.householdId!))),
    sql`exists (select 1 from json_each(${rules}) as ended where json_extract(ended.value, '$[0]') = ${householdId} and ${older(sql`json_extract(ended.value, '$[1]')`, null)})`,
  );
  const ofAll = ended
    .filter((e) => e.householdId === null)
    .map(({ atS, ownStampS }) => older(atS, ownStampS));
  return db
    .delete(removedHouseholds)
    .where(and(eq(removedHouseholds.weddingId, weddingId), or(ofOne, ...ofAll)));
};

const applyCodes = (subject: ReplaySubject<CodeRecord>, step: SubjectStep) =>
  Effect.gen(function* () {
    const charge = step.dryRun ? CIRE_REPLAY_DRY_COST.codes : CIRE_REPLAY_COST.codes;
    if (charge > step.budgetLeft) return { spent: 0, stoppedAt: subject.records[0]!.key };
    const weddingId = idOf(subject.id);
    const db = yield* DbService;
    const rows = yield* codesQuery(() =>
      db
        .select({
          codeStyle: weddings.codeStyle,
          kept: keptField(weddingId, subject.records),
          household: {
            id: families.id,
            familyName: families.familyName,
            kind: families.kind,
            publicId: families.publicId,
            codeChangedAt: families.codeChangedAt,
            createdAt: families.createdAt,
          },
        })
        .from(weddings)
        .leftJoin(families, eq(families.weddingId, weddings.id))
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    const households = new Map(
      rows.flatMap(({ household }): Array<[string, HouseholdCode]> => {
        if (household === null) return [];
        const { codeChangedAt, createdAt, ...rest } = household;
        return [
          [
            household.id,
            {
              ...rest,
              changedAtS: codeChangedAt === null ? null : sec(codeChangedAt.epochMilliseconds),
              createdAtS: sec(createdAt.epochMilliseconds),
            },
          ],
        ];
      }),
    );
    const plan = planCodes(subject.records, [...households.values()]);
    const style = rows[0]?.codeStyle;
    const kept = keptCodes(rows.find((row) => row.kept !== null)?.kept ?? "[]", households, plan);
    const own = [
      ...plan.newCodes.filter(({ byOwn }) => byOwn).map(({ household }) => household),
      ...[...kept.values()].flatMap(({ live, ended }) => (live ? [] : ended)),
    ];
    const endOwn =
      own.length === 0 ? [] : endReplacedStatements(db, weddingId, own, Temporal.Now.instant());
    let given: ReadonlySet<string> = new Set(plan.newCodes.map(({ household }) => household.id));
    const forget = forgetEndedStatement(db, weddingId, plan.ended);
    if (!step.dryRun && style !== undefined && given.size === 0) {
      yield* codesQuery(() => commitBatchResults(db, [forget, ...endOwn]));
    } else if (!step.dryRun && style !== undefined) {
      const { newCodes, move } = plan;
      const taken = new Set([...households.values()].map(({ publicId }) => publicId));
      const codes = newCodesStatement(db, weddingId, newCodes, move?.style ?? style, taken);
      const moveStyle =
        move === null || move.style === style ? [] : [moveStyleStatement(db, weddingId, move)];
      const results = yield* codesQuery(() =>
        commitBatchResults(db, [forget, ...endOwn, ...moveStyle, codes]),
      );
      given = new Set(
        (results.at(-1) as ReadonlyArray<{ readonly id: string }>).map(({ id }) => id),
      );
    }
    for (const { key, record } of subject.records) {
      if (record.kind === "household_codes_reminted") {
        const decides = plan.decides(record);
        const changed = plan.newCodes.some(
          ({ household }) => given.has(household.id) && replacedBy(decides, household),
        );
        step.record(applied(key, record.kind, changed));
      } else if (kept.get(record.familyId)?.live === false) {
        step.record(applied(key, record.kind, kept.get(record.familyId)!.ended.length > 0));
      } else if (style !== undefined && !households.has(record.familyId)) {
        step.record(operatorCase(key, record.kind, "needs_operator", "household_missing"));
      } else {
        step.record(applied(key, record.kind, given.has(record.familyId)));
      }
    }
    return { spent: charge, stoppedAt: null };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.codes", {
      attributes: { dry_run: step.dryRun, records: subject.records.length },
    }),
  );

interface SignedOut {
  readonly sessionsEnded: number;
  readonly householdSessionsEnded: number;
  readonly accountEmailsCleared: number;
}

const NOT_SIGNED_OUT: SignedOut = {
  sessionsEnded: 0,
  householdSessionsEnded: 0,
  accountEmailsCleared: 0,
};

const signOutQuery = <A>(query: () => A | Promise<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new CireReplayDbError({ step: "sign_out" }),
  });

const signIns = ne(sessionKind, "osr_");

const signOut = (dryRun: boolean, call: "first" | "last") =>
  Effect.gen(function* () {
    const db = yield* DbService;
    if (dryRun) {
      const [counts] = yield* signOutQuery(() =>
        db.all<{ sessions: number; households: number; addresses: number }>(
          sql`SELECT (SELECT count(*) FROM ${organiserSessions} WHERE ${signIns}) AS sessions, (SELECT count(*) FROM ${householdSessions}) AS households, (SELECT count(*) FROM ${guestAccountLinks} WHERE ${isNotNull(guestAccountLinks.accountEmail)}) AS addresses`,
        ),
      );
      return {
        sessionsEnded: Number(counts?.sessions ?? 0),
        householdSessionsEnded: Number(counts?.households ?? 0),
        accountEmailsCleared: Number(counts?.addresses ?? 0),
      };
    }
    const statements: BatchItem<"sqlite">[] = [
      db.delete(organiserSessions).where(signIns),
      db.delete(householdSessions),
      call === "last"
        ? db
            .update(guestAccountLinks)
            .set({ accountEmail: null })
            .where(isNotNull(guestAccountLinks.accountEmail))
        : dropAllWaitingStatement(db),
    ];
    const results = yield* signOutQuery(() => commitBatchResults(db, statements));
    return {
      sessionsEnded: rowsChanged(results[0]),
      householdSessionsEnded: rowsChanged(results[1]),
      accountEmailsCleared: call === "last" ? rowsChanged(results[2]) : 0,
    };
  }).pipe(
    Effect.tap((counts) => Effect.annotateCurrentSpan({ ...counts })),
    Effect.withSpan("cire.deletion_replay.sign_out", {
      attributes: { dry_run: dryRun, clear_addresses: call === "last" },
    }),
  );

interface CireBefore {
  readonly stop: { readonly uploaded: Pick<Date, "getTime"> } | null;
  readonly holdsPlaced: number | null;
  readonly held: number | null;
  readonly holdsList: boolean | null;
  readonly signedOut: SignedOut;
}

type CireAfter = {
  readonly held: number;
  readonly holdsList: boolean;
  readonly signedOut: SignedOut;
} | null;

const cireReplay = (
  input: CireReplayInput,
): ReplayProduct<
  CireRecord,
  CireReplayKind,
  undefined,
  CireBefore,
  CireAfter,
  CireReplayError,
  DbService
> => {
  const budget = Math.max(
    input.statementBudget ?? CIRE_REPLAY_STATEMENT_BUDGET,
    CIRE_REPLAY_BUDGET_FLOOR,
  );
  return {
    kinds: CIRE_REPLAY_KINDS,
    isRecord: isCireRecord,
    subjectOf,
    operatorSubject,
    budget,
    metric: (kind, outcome, dryRun, records) =>
      metricDeletionReplayRecord(kindOf(kind), outcome, dryRun, records),
    before: ({ firstCall, dryRun }) =>
      Effect.gen(function* () {
        const stop = yield* readSweepStop(input.bucket);
        if (!dryRun && stop === null) return yield* Effect.fail(new SweepsNotStopped());
        const signedOut = firstCall ? yield* signOut(dryRun, "first") : NOT_SIGNED_OUT;
        let holdsPlaced: number | null = null;
        if (firstCall || !dryRun) {
          holdsPlaced = yield* placeWeddingHolds(input.sinceMs, input.untilMs, dryRun);
          if (holdsPlaced > 0) metricDeletionReplayHolds("placed", holdsPlaced, dryRun);
        }
        if (!firstCall || dryRun) {
          return { stop, holdsPlaced, held: null, holdsList: null, signedOut };
        }
        const { held, holdsList } = yield* writeHolds(input.bucket, input.nowMs);
        return { stop, holdsPlaced, held, holdsList, signedOut };
      }),
    after: ({ finished }) =>
      finished
        ? Effect.gen(function* () {
            const signedOut = yield* signOut(false, "last");
            const holds = yield* writeHolds(input.bucket, input.nowMs);
            return { ...holds, signedOut };
          })
        : Effect.succeed(null),
    context: () => Effect.succeed(undefined),
    apply: ({ subject, dryRun, budgetLeft, record, toOperator }) => {
      const step: SubjectStep = {
        dryRun,
        budget,
        budgetLeft,
        sinceMs: input.sinceMs,
        untilMs: input.untilMs,
        aiExpected: input.aiExpected,
        supportExpected: input.supportExpected,
        record,
        toOperator,
      };
      if (subject.id.startsWith(SUBJECT.wedding)) {
        return applyWedding(subject as ReplaySubject<WeddingRecord>, step);
      }
      if (subject.id.startsWith(SUBJECT.guest)) {
        return applyGuest(subject as ReplaySubject<GuestRecord>, step);
      }
      if (subject.id.startsWith(SUBJECT.unsubscribe)) {
        return applyUnsubscribe(subject as ReplaySubject<UnsubscribeRecord>, step);
      }
      if (subject.id.startsWith(SUBJECT.digest)) {
        return applyDigestStop(subject as ReplaySubject<DigestStopRecord>, step);
      }
      if (subject.id.startsWith(SUBJECT.unlink)) {
        return applyUnlink(subject as ReplaySubject<UnlinkRecord>, step);
      }
      if (subject.id.startsWith(SUBJECT.codes)) {
        return applyCodes(subject as ReplaySubject<CodeRecord>, step);
      }
      return applyAccount(subject as ReplaySubject<AccountRecord>, step);
    },
  };
};

/**
 * One call of the replay. A live call needs the sweep stop in place, and
 * holds every wedding that stood soft-deleted at the restore point before it
 * reads a record. Then it reads the window, takes the subjects from the
 * cursor on, and applies (or, in a dry run, counts) each whole while the
 * call's budget covers it. Answers counts and the cursor to go on from.
 *
 * A household code last changed before the newest record of it, or before the
 * newest re-mint finished and not by that re-mint, is replaced by a new one:
 * one the household got on its own while that re-mint ran is replaced too.
 * Its time becomes the latest of the records that name its household, so a
 * second run finds it no older than any of them.
 */
export const replayCireRecords = (
  input: CireReplayInput,
): Effect.Effect<
  CireReplayResult,
  ReplayWindowTooLarge | ReplayWindowChanged | CireReplayError,
  DbService
> =>
  runReplayCall(cireReplay(input), input).pipe(
    Effect.map((result) => {
      const holds = result.after ?? result.before;
      const later = result.after?.signedOut ?? NOT_SIGNED_OUT;
      const first = result.before.signedOut;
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
        sessionsEnded: first.sessionsEnded + later.sessionsEnded,
        householdSessionsEnded: first.householdSessionsEnded + later.householdSessionsEnded,
        accountEmailsCleared: first.accountEmailsCleared + later.accountEmailsCleared,
      };
    }),
    Effect.withSpan("cire.deletion_replay.call", { attributes: { dry_run: input.dryRun } }),
  );

/**
 * The operator's release of held weddings, by the keys `operator/holds.json`
 * names: each hold still standing under one of `keys` is released, and the
 * purge takes its wedding at its next run. Each distinct key counts once: in
 * `released`, or in `notHeld` when it names no unreleased hold. The route
 * refuses more than {@link CIRE_REPLAY_RELEASE_MAX} keys and a repeated key;
 * this releases whatever it is given. A dry run counts and writes nothing; a
 * live release writes the holds list again.
 */
export const releaseCireHolds = (input: {
  readonly bucket: DeletionRecordBucket;
  readonly keys: ReadonlyArray<string>;
  readonly nowMs: number;
  readonly dryRun: boolean;
}): Effect.Effect<
  {
    readonly released: number;
    readonly notHeld: number;
    readonly held: number | null;
    readonly holdsList: boolean | null;
  },
  WeddingHoldError,
  DbService
> =>
  Effect.gen(function* () {
    const keys = [...new Set(input.keys)];
    const released = yield* releaseWeddingHolds(keys, input.dryRun);
    if (released > 0) metricDeletionReplayHolds("released", released, input.dryRun);
    const holds = input.dryRun ? null : yield* writeHolds(input.bucket, input.nowMs);
    return {
      released,
      notHeld: keys.length - released,
      held: holds?.held ?? null,
      holdsList: holds?.holdsList ?? null,
    };
  }).pipe(
    Effect.withSpan("cire.deletion_replay.release", { attributes: { dry_run: input.dryRun } }),
  );
