/**
 * What Pulse tells osn-api about an account's Pulse enrolment, from the
 * account's one row in `pulse_enrollment_notices`.
 *
 * An ask overwrites the row: onboarding and a restore ask `joined`, a leave
 * asks `left`. Each ask is written in the batch of the change it reports, and
 * sent at once in the background by {@link sendPendingEnrollmentNotice}.
 *
 * osn-api records whichever call reaches it last and takes no ask time, so
 * Pulse alone must make the last call to land carry the current state. A call
 * Pulse stops waiting for can still land: the bridge aborts the request on
 * timeout, but one osn-api has already received runs on. So an ask counts as
 * settled (`sent_at`) only when osn-api answers a call that started at least
 * {@link ENROLLMENT_NOTICE_SETTLE_SECONDS} after the ask was written. Every
 * call for an older ask read that ask before this one replaced it, started at
 * once, and was aborted {@link ENROLLMENT_NOTICE_TIMEOUT_SECONDS} later; so a
 * settling call lands after all of them, unless osn-api takes about fourteen
 * minutes or more to finish a request it has received. The sweep
 * ({@link runEnrollmentNoticeSweep}) makes those calls; the immediate send
 * delivers the state but does not settle it.
 *
 * Only the Bun host runs the sweep, every six hours by default and not at
 * boot; the Worker runs none. A host restarted more often than that never
 * settles an ask, and its leaves reach the hard delete unsettled and count as
 * `abandoned` though osn-api may have them.
 */
import {
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  type EnrollmentState,
} from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import { rowsChanged } from "@shared/db-utils";
import { and, asc, eq, gt, isNull, lte, notExists, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Cause, Clock, Data, Effect, Option } from "effect";

import { notifyAppJoined, notifyAppLeft } from "../lib/osn-bridge";
import { metricPulseEnrollmentNotice } from "../metrics";

/** How long after an ask a call must start for its answer to settle the ask. */
export const ENROLLMENT_NOTICE_SETTLE_SECONDS = 15 * 60;

/** Longest one call to osn-api may take before Pulse aborts it. */
export const ENROLLMENT_NOTICE_TIMEOUT_SECONDS = 10;

export class EnrollmentNoticeDbError extends Data.TaggedError("EnrollmentNoticeDbError")<{
  readonly cause: unknown;
}> {}

type Handle = DbService["db"];

/**
 * `value` as a bound parameter, encoded by `column` as `.values()` would encode
 * it and named for the column: for the select list of an `INSERT … SELECT`,
 * whose keys must each be a column of the table written to.
 */
export const bound = <T>(value: T, column: AnySQLiteColumn) =>
  sql<T>`${sql.param(value, column)}`.as(column.name);

/**
 * Every ask overwrites the account's row: the new state, an ask time greater
 * than the last (so two asks in one second differ), and not yet settled.
 */
const overwrite = {
  target: pulseEnrollmentNotices.accountId,
  set: {
    state: sql`excluded.state`,
    requestedAt: sql`max(excluded.requested_at, ${pulseEnrollmentNotices.requestedAt} + 1)`,
    sentAt: null,
  },
};

/** Asks osn-api to close the account's Pulse enrolment. For the leave's batch. */
export const askLeft = (db: Handle, accountId: string, now: number) =>
  db
    .insert(pulseEnrollmentNotices)
    .values({ accountId, state: "left", requestedAt: now, sentAt: null })
    .onConflictDoUpdate(overwrite);

/**
 * Asks osn-api to reopen the enrolment of the account whose leave job for
 * `profileId` still stands before its hard-delete date, and writes nothing
 * otherwise. For the restore's batch, before the job's delete.
 */
export const askJoinedOnRestore = (db: Handle, profileId: string, now: number) =>
  db
    .insert(pulseEnrollmentNotices)
    .select(
      db
        .select({
          accountId: pulseDeletionJobs.accountId,
          state: bound<EnrollmentState>("joined", pulseEnrollmentNotices.state),
          requestedAt: bound(now, pulseEnrollmentNotices.requestedAt),
        })
        .from(pulseDeletionJobs)
        .where(
          and(eq(pulseDeletionJobs.profileId, profileId), gt(pulseDeletionJobs.hardDeleteAt, now)),
        ),
    )
    .onConflictDoUpdate(overwrite);

/**
 * Asks osn-api to open the account's Pulse enrolment once its onboarding row
 * is stored, unless a leave is pending for the account (completing onboarding
 * does not cancel the leave, so it must not undo the leave's ask) or the
 * account has been erased here (`pulse_account_purges`). For onboarding's
 * batch, after the onboarding insert.
 */
export const askJoinedOnOnboarding = (db: Handle, accountId: string, now: number) =>
  db
    .insert(pulseEnrollmentNotices)
    .select(
      db
        .select({
          accountId: pulseAccountOnboarding.accountId,
          state: bound<EnrollmentState>("joined", pulseEnrollmentNotices.state),
          requestedAt: bound(now, pulseEnrollmentNotices.requestedAt),
        })
        .from(pulseAccountOnboarding)
        .where(
          and(
            eq(pulseAccountOnboarding.accountId, accountId),
            notExists(
              db
                .select({ one: sql`1` })
                .from(pulseDeletionJobs)
                .where(eq(pulseDeletionJobs.accountId, accountId)),
            ),
            notExists(
              db
                .select({ one: sql`1` })
                .from(pulseAccountPurges)
                .where(eq(pulseAccountPurges.accountId, accountId)),
            ),
          ),
        ),
    )
    .onConflictDoUpdate(overwrite);

interface Ask {
  readonly state: EnrollmentState;
  readonly requestedAt: number;
  readonly sentAt: number | null;
}

/** What a 2xx answer delivered. */
interface Delivered {
  readonly state: EnrollmentState;
  /** Unix seconds, when osn-api answered. */
  readonly answeredAt: number;
  readonly settled: boolean;
}

const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1_000));

/** The account's ask, or undefined when it has none or it cannot be read (logged). */
const readAsk = (accountId: string): Effect.Effect<Ask | undefined, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            state: pulseEnrollmentNotices.state,
            requestedAt: pulseEnrollmentNotices.requestedAt,
            sentAt: pulseEnrollmentNotices.sentAt,
          })
          .from(pulseEnrollmentNotices)
          .where(eq(pulseEnrollmentNotices.accountId, accountId))
          .limit(1),
      catch: (cause) => new EnrollmentNoticeDbError({ cause }),
    });
    return rows[0];
  }).pipe(
    Effect.catch(() =>
      Effect.logWarning("pulse.enrollment_notice read failed").pipe(Effect.as(undefined)),
    ),
  );

/**
 * Settles `ask` if it is still the account's ask, still unsettled, and was
 * written at least {@link ENROLLMENT_NOTICE_SETTLE_SECONDS} before `callStart`.
 * The WHERE holds every condition, so no caller can settle a young ask.
 * Answers whether it did; a failed write is logged and answers false.
 */
const settle = (
  accountId: string,
  ask: Ask,
  callStart: number,
  answeredAt: number,
): Effect.Effect<boolean, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const result = yield* Effect.tryPromise({
      try: () =>
        db
          .update(pulseEnrollmentNotices)
          .set({ sentAt: answeredAt })
          .where(
            and(
              eq(pulseEnrollmentNotices.accountId, accountId),
              eq(pulseEnrollmentNotices.state, ask.state),
              eq(pulseEnrollmentNotices.requestedAt, ask.requestedAt),
              isNull(pulseEnrollmentNotices.sentAt),
              lte(pulseEnrollmentNotices.requestedAt, callStart - ENROLLMENT_NOTICE_SETTLE_SECONDS),
            ),
          ),
      catch: (cause) => new EnrollmentNoticeDbError({ cause }),
    });
    return rowsChanged(result) > 0;
  }).pipe(
    Effect.catch(() =>
      Effect.logWarning("pulse.enrollment_notice settle failed", { state: ask.state }).pipe(
        Effect.as(false),
      ),
    ),
  );

/**
 * Reads the account's ask and, when it is unsettled and `accept` takes it,
 * calls osn-api for it at once, bounded by
 * {@link ENROLLMENT_NOTICE_TIMEOUT_SECONDS}. Each call is counted by state and
 * outcome; a failed one is logged with its state, never an id. Answers what a
 * 2xx delivered, or undefined.
 */
const sendAsk = (
  accountId: string,
  accept: (ask: Ask) => boolean,
): Effect.Effect<Delivered | undefined, never, Db> =>
  Effect.gen(function* () {
    const ask = yield* readAsk(accountId);
    if (!ask || ask.sentAt !== null || !accept(ask)) return undefined;

    const callStart = yield* nowSeconds;
    const call: Effect.Effect<unknown, unknown> =
      ask.state === "joined" ? notifyAppJoined(accountId) : notifyAppLeft(accountId);
    const answer = yield* call.pipe(
      Effect.timeoutOption(`${ENROLLMENT_NOTICE_TIMEOUT_SECONDS} seconds`),
      Effect.map((answered) => (Option.isSome(answered) ? ("ok" as const) : ("timeout" as const))),
      Effect.catchCause((cause) =>
        Effect.logWarning("pulse.enrollment_notice call failed", {
          state: ask.state,
          defect: Cause.hasDies(cause),
        }).pipe(Effect.as("error" as const)),
      ),
    );
    metricPulseEnrollmentNotice(ask.state, answer);
    if (answer !== "ok") return undefined;

    const answeredAt = yield* nowSeconds;
    // Only a call old enough to settle tries to; `settle` checks again in its WHERE.
    const settled =
      ask.requestedAt <= callStart - ENROLLMENT_NOTICE_SETTLE_SECONDS
        ? yield* settle(accountId, ask, callStart, answeredAt)
        : false;
    return { state: ask.state, answeredAt, settled };
  });

/**
 * Sends the account's unsettled ask to osn-api, if it has one. Never fails.
 *
 * When osn-api answers and the row now holds the other state, asked before
 * the answer (a restore or a leave that landed during the call), this call
 * may have landed after that ask's own: so the row's ask is sent once more,
 * once that ask's own call has had its timeout, so the two are never in flight
 * together. That follow-up sends nothing further. An ask written after the
 * answer is left to its own send, which started after this call landed.
 */
export const sendPendingEnrollmentNotice = (accountId: string): Effect.Effect<void, never, Db> =>
  Effect.gen(function* () {
    const delivered = yield* sendAsk(accountId, () => true);
    if (!delivered || delivered.settled) return;

    const replaced = (ask: Ask) =>
      ask.state !== delivered.state && ask.requestedAt <= delivered.answeredAt;
    const ask = yield* readAsk(accountId);
    if (!ask || ask.sentAt !== null || !replaced(ask)) return;

    const ownCallEnds = (ask.requestedAt + ENROLLMENT_NOTICE_TIMEOUT_SECONDS) * 1_000;
    const wait = ownCallEnds - (yield* Clock.currentTimeMillis);
    if (wait > 0) yield* Effect.sleep(wait);
    yield* sendAsk(accountId, replaced);
  }).pipe(Effect.withSpan("pulse.enrollment_notice.send"));

/**
 * Sends each unsettled ask at least {@link ENROLLMENT_NOTICE_SETTLE_SECONDS}
 * old, oldest first, at most `batchSize` a pass, four at a time: each call
 * osn-api answers settles its ask. An ask osn-api refuses is sent again on
 * every pass until it settles or its row goes. Each call is bounded, so a pass
 * ends in bounded time whatever osn-api does. Fails only when the asks cannot
 * be read.
 */
export const runEnrollmentNoticeSweep = (
  opts: { batchSize?: number } = {},
): Effect.Effect<{ tried: number }, EnrollmentNoticeDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const now = yield* nowSeconds;
    const due = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ accountId: pulseEnrollmentNotices.accountId })
          .from(pulseEnrollmentNotices)
          .where(
            and(
              isNull(pulseEnrollmentNotices.sentAt),
              lte(pulseEnrollmentNotices.requestedAt, now - ENROLLMENT_NOTICE_SETTLE_SECONDS),
            ),
          )
          .orderBy(asc(pulseEnrollmentNotices.requestedAt))
          .limit(opts.batchSize ?? 100),
      catch: (cause) => new EnrollmentNoticeDbError({ cause }),
    });
    yield* Effect.forEach(due, (row) => sendPendingEnrollmentNotice(row.accountId), {
      concurrency: 4,
      discard: true,
    });
    return { tried: due.length };
  }).pipe(Effect.withSpan("pulse.enrollment_notice.sweep"));
