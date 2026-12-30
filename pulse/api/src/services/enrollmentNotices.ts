import {
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseProfileAccounts,
  type EnrollmentState,
} from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import { rowsChanged } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, exists, gt, isNull, lte, ne, not, notExists, sql } from "drizzle-orm";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Cause, Clock, Data, Effect, Option } from "effect";

import { notifyAppJoined, notifyAppLeft } from "../lib/osn-bridge";
import { metricPulseEnrollmentNotice } from "../metrics";

/** How many enrolment asks one pass sends at once. */
export const ENROLLMENT_NOTICE_SEND_CONCURRENCY = 4;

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

const overwrite = {
  target: pulseEnrollmentNotices.accountId,
  set: {
    state: sql`excluded.state`,
    requestedAt: sql`max(excluded.requested_at, ${pulseEnrollmentNotices.requestedAt} + 1)`,
    sentAt: null,
  },
};

const otherProfile = alias(pulseProfileAccounts, "other_profile");
const otherProfileJob = alias(pulseDeletionJobs, "other_profile_job");

/**
 * True while Pulse maps a profile of `accountId` other than `profileId` that
 * has no leave pending: a profile of the account that still uses Pulse.
 */
export const anotherProfileUsesPulse = (db: Handle, accountId: string, profileId: string) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(otherProfile)
      .where(
        and(
          eq(otherProfile.accountId, accountId),
          ne(otherProfile.profileId, profileId),
          notExists(
            db
              .select({ one: sql`1` })
              .from(otherProfileJob)
              .where(eq(otherProfileJob.profileId, otherProfile.profileId)),
          ),
        ),
      ),
  );

/** True while Pulse has not erased `accountId` (it has no `pulse_account_purges` row). */
export const accountNotErased = (db: Handle, accountId: string) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(pulseAccountPurges)
      .where(eq(pulseAccountPurges.accountId, accountId)),
  );

/**
 * Stores `profileId`'s `pulse_profile_accounts` row, which marks a profile that
 * uses Pulse, unless Pulse has erased `accountId`. An existing row stays.
 */
export const mapProfile = (
  db: Handle,
  profileId: string,
  accountId: string,
  fetchedAt: Temporal.Instant,
) =>
  db
    .insert(pulseProfileAccounts)
    .select(
      sql`select ${sql.param(profileId, pulseProfileAccounts.profileId)}, ${sql.param(accountId, pulseProfileAccounts.accountId)}, ${sql.param(fetchedAt, pulseProfileAccounts.fetchedAt)} where ${accountNotErased(db, accountId)}`,
    )
    .onConflictDoNothing();

const noLeavePending = (db: Handle, profileId: string) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(pulseDeletionJobs)
      .where(eq(pulseDeletionJobs.profileId, profileId)),
  );

/**
 * Asks osn-api to close the account's Pulse enrolment when `profileId`, whose
 * leave job stands, is the account's last profile that uses Pulse and Pulse
 * has not erased the account, and writes nothing otherwise. For the leave's
 * batch, after the job's insert, so of two leaves at once the later check
 * sees the earlier job.
 */
export const askLeft = (db: Handle, profileId: string, accountId: string, now: number) =>
  db
    .insert(pulseEnrollmentNotices)
    .select(
      db
        .select({
          accountId: pulseDeletionJobs.accountId,
          state: bound<EnrollmentState>("left", pulseEnrollmentNotices.state),
          requestedAt: bound(now, pulseEnrollmentNotices.requestedAt),
        })
        .from(pulseDeletionJobs)
        .where(
          and(
            eq(pulseDeletionJobs.profileId, profileId),
            eq(pulseDeletionJobs.accountId, accountId),
            not(anotherProfileUsesPulse(db, accountId, profileId)),
            accountNotErased(db, accountId),
          ),
        ),
    )
    .onConflictDoUpdate(overwrite);

/**
 * Asks osn-api to reopen the account's Pulse enrolment when the account's last
 * ask is `left`, `profileId` has no leave pending and Pulse has not erased the
 * account: a profile that starts using Pulse while the account's other
 * profiles are leaving. Writes nothing otherwise. For the batch that first writes the profile's
 * `pulse_profile_accounts` row, after that write.
 */
export const askJoinedOnArrival = (db: Handle, accountId: string, profileId: string, now: number) =>
  db
    .insert(pulseEnrollmentNotices)
    .select(
      db
        .select({
          accountId: pulseEnrollmentNotices.accountId,
          state: bound<EnrollmentState>("joined", pulseEnrollmentNotices.state),
          requestedAt: bound(now, pulseEnrollmentNotices.requestedAt),
        })
        .from(pulseEnrollmentNotices)
        .where(
          and(
            eq(pulseEnrollmentNotices.accountId, accountId),
            eq(pulseEnrollmentNotices.state, "left"),
            noLeavePending(db, profileId),
            accountNotErased(db, accountId),
          ),
        ),
    )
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
 * is stored, unless the leave of `profileId`, the profile completing it, is
 * pending (completing onboarding does not cancel that leave, so it must not
 * undo its ask) or the account has been erased here (`pulse_account_purges`).
 * Another profile's pending leave does not stop it: the completing profile
 * uses Pulse. For onboarding's batch, after the onboarding insert.
 */
export const askJoinedOnOnboarding = (
  db: Handle,
  accountId: string,
  profileId: string,
  now: number,
) =>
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
            noLeavePending(db, profileId),
            accountNotErased(db, accountId),
          ),
        ),
    )
    .onConflictDoUpdate(overwrite);

interface Ask {
  readonly state: EnrollmentState;
  readonly requestedAt: number;
  readonly sentAt: number | null;
}

interface Delivered {
  readonly state: EnrollmentState;
  readonly answeredAt: number;
  readonly settled: boolean;
}

const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1_000));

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
      concurrency: ENROLLMENT_NOTICE_SEND_CONCURRENCY,
      discard: true,
    });
    return { tried: due.length };
  }).pipe(Effect.withSpan("pulse.enrollment_notice.sweep"));
