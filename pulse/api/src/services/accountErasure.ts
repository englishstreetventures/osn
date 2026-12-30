import {
  events,
  eventComms,
  eventLineup,
  eventRsvps,
  eventSeries,
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseCloseFriends,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseProfileAccounts,
  pulseUsers,
  pulseWebSessions,
} from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import {
  commitBatch,
  commitBatchResults,
  driverErrorText,
  jsonEachIn,
  rowsChanged,
} from "@shared/db-utils";
import { epochSecondsToInstant, toEpochSeconds } from "@shared/db-utils/instant";
import type {
  DeletionCompletedResult,
  DeletionCompletedSource,
} from "@shared/observability/metrics";
import {
  and,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { Data, Effect } from "effect";

import { currentTime, momentAt, toIso } from "../lib/clock";
import {
  metricPulseAccountDeletionCompleted,
  metricPulseEnrollmentNotice,
  metricPulseHostCancelled,
  metricPulseHostCancelledHardDelete,
  withPulseAccountDeletion,
} from "../metrics";
import {
  accountNotErased,
  anotherProfileUsesPulse,
  askJoinedOnRestore,
  askLeft,
  ENROLLMENT_NOTICE_SEND_CONCURRENCY,
  mapProfile,
  runEnrollmentNoticeSweep,
  sendPendingEnrollmentNotice,
} from "./enrollmentNotices";
import { closedByLeave } from "./series";
import { webSessionService } from "./webSession";

const PULSE_LEAVE_GRACE_SECONDS = 7 * 24 * 60 * 60;

const JOB_PRIMARY_KEY_CONFLICT = "UNIQUE constraint failed: pulse_deletion_jobs.profile_id";
export const EVENT_CANCELLATION_WINDOW_SECONDS = 14 * 24 * 60 * 60;

export class PulseErasureDbError extends Data.TaggedError("PulseErasureDbError")<{
  readonly cause: unknown;
}> {}

export class PulseDeletionAlreadyPendingError extends Data.TaggedError(
  "PulseDeletionAlreadyPendingError",
)<{
  readonly profileId: string;
  readonly scheduledFor: number;
}> {}

interface RequestErasureInput {
  readonly profileId: string;
  readonly accountId: string;
  readonly reason?: string;
}

export interface RequestErasureOutput {
  readonly profileId: string;
  readonly scheduledFor: number;
  readonly newlyScheduled: boolean;
  /** Whether this leave wrote a `left` ask for the route to send. */
  readonly asked: boolean;
}

const recordCompletion = (result: DeletionCompletedResult, source: DeletionCompletedSource) =>
  Effect.sync(() => metricPulseAccountDeletionCompleted(result, source));

const cancelHostedEvents = (db: DbService["db"], profileId: string, now: number, condition?: SQL) =>
  db
    .update(events)
    .set({
      cancelledAt: sql`CASE WHEN ${events.status} = 'cancelled' THEN ${events.cancelledAt} ELSE ${now} END`,
      cancellationReason: sql`CASE WHEN ${events.status} = 'cancelled' THEN ${events.cancellationReason} ELSE 'host_left' END`,
      hardDeleteAt: now + EVENT_CANCELLATION_WINDOW_SECONDS,
      status: "cancelled",
      updatedAt: epochSecondsToInstant(now),
    })
    .where(
      and(
        eq(events.createdByProfileId, profileId),
        ne(events.status, "finished"),
        or(ne(events.status, "cancelled"), isNull(events.hardDeleteAt)),
        condition,
      ),
    );

const closeSeries = (db: DbService["db"], profileId: string, now: number, condition: SQL) =>
  db
    .update(eventSeries)
    .set({ status: "cancelled", updatedAt: epochSecondsToInstant(now) })
    .where(
      and(
        eq(eventSeries.createdByProfileId, profileId),
        eq(eventSeries.status, "active"),
        condition,
      ),
    );

const closeSeriesOfLeave = (db: DbService["db"], profileId: string, now: number) =>
  db
    .update(eventSeries)
    .set({
      status: "cancelled",
      updatedAt: sql`CASE WHEN ${eventSeries.status} = 'cancelled' THEN ${now + 1} ELSE ${now} END`,
    })
    .where(
      and(
        eq(eventSeries.createdByProfileId, profileId),
        or(eq(eventSeries.status, "active"), eq(eventSeries.updatedAt, epochSecondsToInstant(now))),
        exists(
          db
            .select({ one: sql`1` })
            .from(events)
            .where(
              and(
                eq(events.seriesId, eventSeries.id),
                eq(events.cancellationReason, "host_left"),
                eq(events.cancelledAt, now),
              ),
            ),
        ),
      ),
    );

const hasNoEvent = (db: DbService["db"]) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(events)
      .where(eq(events.seriesId, eventSeries.id)),
  );

const recordHostCancelled = (moved: number) =>
  Effect.sync(() => {
    if (moved > 0) metricPulseHostCancelled("ok", moved);
  });

/**
 * Soft-delete the user's Pulse identity. **Personal data (RSVPs,
 * close-friends, comms, pulse_users) is NOT deleted at this stage** —
 * cancellation within the 7-day grace must be fully reversible per the
 * user-facing contract. Only:
 *
 *   - flips hosted events to `cancelled_at = now`,
 *     `hard_delete_at = now + 14d`, `cancellation_reason = "host_left"`
 *     (this is reversible too — `cancelErasure` un-cancels them), and gives
 *     the host's own cancelled events the same `hard_delete_at`
 *   - cancels each active series it cancelled an event of, in the same second
 *     as that event, which is how a restore tells it from a series the host had
 *     cancelled: one the host cancelled in that very second moves a second on.
 *     A series with no such event stays open, for the hard delete
 *   - inserts the `pulse_deletion_jobs` row
 *   - stores the profile's `pulse_profile_accounts` row, from the account
 *     osn-api's step-up answer named, unless Pulse has erased that account
 *   - when no other profile of the account uses Pulse (one Pulse maps with
 *     no leave pending), asks osn-api to close the account's Pulse enrolment:
 *     the account's `pulse_enrollment_notices` row becomes an unsettled
 *     `left`, which the route then sends (`sendPendingEnrollmentNotice`) when
 *     the answer's `asked` is true
 *
 * When Pulse has already erased the account, the batch deletes the job it
 * wrote and asks nothing, and the answer is `newlyScheduled: false` with
 * `scheduledFor` now: there is nothing left to delete.
 *
 * The 7-day hard-delete sweeper (`runHardDeleteSweep`) is what actually
 * purges RSVPs, close-friends, comms, and `pulse_users` rows. If the
 * user cancels in the grace window, none of this data was ever lost.
 */
export const requestErasure = (
  input: RequestErasureInput,
): Effect.Effect<RequestErasureOutput, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    const { profileId, accountId, reason = "user_request" } = input;
    const { db } = yield* Db;
    const now = toEpochSeconds(currentTime());

    const existing = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(pulseDeletionJobs)
          .where(eq(pulseDeletionJobs.profileId, profileId))
          .limit(1),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    if (existing[0]) {
      return {
        profileId,
        scheduledFor: existing[0].hardDeleteAt,
        newlyScheduled: false,
        asked: false,
      };
    }

    const hardDeleteAt = now + PULSE_LEAVE_GRACE_SECONDS;

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          cancelHostedEvents(db, profileId, now),
          closeSeriesOfLeave(db, profileId, now),
          db.insert(pulseDeletionJobs).values({
            profileId,
            accountId,
            softDeletedAt: now,
            hardDeleteAt,
            reason,
          }),
          mapProfile(db, profileId, accountId, epochSecondsToInstant(now)),
          askLeft(db, profileId, accountId, now),
          db
            .delete(pulseDeletionJobs)
            .where(
              and(eq(pulseDeletionJobs.profileId, profileId), not(accountNotErased(db, accountId))),
            )
            .returning({ profileId: pulseDeletionJobs.profileId }),
        ]).then(
          (written) => written,
          (error: unknown) => {
            if (driverErrorText(error).includes(JOB_PRIMARY_KEY_CONFLICT)) return null;
            throw error;
          },
        ),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    if (results === null) {
      const stored = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ hardDeleteAt: pulseDeletionJobs.hardDeleteAt })
            .from(pulseDeletionJobs)
            .where(eq(pulseDeletionJobs.profileId, profileId))
            .limit(1),
        catch: (cause) => new PulseErasureDbError({ cause }),
      });
      const job = stored[0];
      if (!job) {
        return yield* Effect.fail(
          new PulseErasureDbError({ cause: "pulse_deletion_jobs conflict with no stored job" }),
        );
      }
      return { profileId, scheduledFor: job.hardDeleteAt, newlyScheduled: false, asked: false };
    }
    yield* recordHostCancelled(rowsChanged(results[0]));
    const [ask, erased] = results.slice(-2) as [unknown, readonly { profileId: string }[]];
    if (erased.length > 0) {
      return { profileId, scheduledFor: now, newlyScheduled: false, asked: false };
    }

    yield* recordCompletion("soft", "user");

    return {
      profileId,
      scheduledFor: hardDeleteAt,
      newlyScheduled: true,
      asked: rowsChanged(ask) > 0,
    };
  }).pipe(withPulseAccountDeletion("soft"));

/**
 * Cancellation: removes the pulse_deletion_jobs row + un-cancels events
 * that are still within their 14-day cancellation window. RSVPs,
 * close-friends, comms, and pulse_users are NOT touched here because
 * `requestErasure` no longer deletes them at soft-delete time — they
 * stay in place during the 7-day grace and are only purged by the hard-
 * delete sweeper, which means cancellation is fully reversible.
 *
 * A series the leave cancelled opens again when an event of it comes back. One
 * the host cancelled themselves, before the leave or since, stays cancelled.
 *
 * The same batch asks osn-api to reopen the account's Pulse enrolment: the
 * account's `pulse_enrollment_notices` row becomes an unsettled `joined`. The
 * answer carries the job's account so the route can send it; the account id
 * never leaves the server.
 *
 * Only before the job's `hard_delete_at`: from then on the hard-delete
 * sweep may already have read the job, so a cancel answers
 * `{ cancelled: false }` and writes nothing. Every write checks the deadline
 * again when it runs, and the answer is `cancelled: true` only when the job's
 * own delete matched it.
 */
export const cancelErasure = (
  profileId: string,
): Effect.Effect<
  { cancelled: false } | { cancelled: true; accountId: string },
  PulseErasureDbError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const existing = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(pulseDeletionJobs)
          .where(eq(pulseDeletionJobs.profileId, profileId))
          .limit(1),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    const now = toEpochSeconds(currentTime());
    const job = existing[0];
    if (!job || job.hardDeleteAt <= now) return { cancelled: false } as const;
    const beforeDeadline = gt(pulseDeletionJobs.hardDeleteAt, now);
    const jobStands = exists(
      db
        .select({ one: sql`1` })
        .from(pulseDeletionJobs)
        .where(and(eq(pulseDeletionJobs.profileId, profileId), beforeDeadline)),
    );

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .update(eventSeries)
            .set({ status: "active", updatedAt: epochSecondsToInstant(now) })
            .where(
              and(eq(eventSeries.createdByProfileId, profileId), closedByLeave(db), jobStands),
            ),
          db
            .update(events)
            .set({
              status: sql`CASE WHEN ${events.cancellationReason} = 'host_left' THEN 'upcoming' ELSE ${events.status} END`,
              cancelledAt: sql`CASE WHEN ${events.cancellationReason} = 'host_left' THEN NULL ELSE ${events.cancelledAt} END`,
              cancellationReason: sql`CASE WHEN ${events.cancellationReason} = 'host_left' THEN NULL ELSE ${events.cancellationReason} END`,
              hardDeleteAt: null,
              updatedAt: currentTime(),
            })
            .where(
              and(
                eq(events.createdByProfileId, profileId),
                isNotNull(events.hardDeleteAt),
                jobStands,
              ),
            ),
          askJoinedOnRestore(db, profileId, now),
          db
            .delete(pulseDeletionJobs)
            .where(and(eq(pulseDeletionJobs.profileId, profileId), beforeDeadline))
            .returning({ accountId: pulseDeletionJobs.accountId }),
        ]),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    const deleted = results.at(-1) as readonly { accountId: string }[];
    if (deleted.length === 0) return { cancelled: false } as const;

    yield* recordCompletion("cancelled", "user");
    return { cancelled: true, accountId: deleted[0]!.accountId } as const;
  });

/**
 * Returns the deletion status for a Pulse profile.
 */
export const getDeletionStatus = (
  profileId: string,
): Effect.Effect<
  { scheduled: false } | { scheduled: true; scheduledFor: number; softDeletedAt: number },
  PulseErasureDbError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            hardDeleteAt: pulseDeletionJobs.hardDeleteAt,
            softDeletedAt: pulseDeletionJobs.softDeletedAt,
          })
          .from(pulseDeletionJobs)
          .where(eq(pulseDeletionJobs.profileId, profileId))
          .limit(1),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    const row = rows[0];
    if (!row) return { scheduled: false } as const;
    return {
      scheduled: true as const,
      scheduledFor: row.hardDeleteAt,
      softDeletedAt: row.softDeletedAt,
    };
  });

/**
 * Hard-delete sweeper for the Pulse-side leave-app jobs. Runs after the
 * 7-day grace window. **Purges the user's personal Pulse data here, not
 * at soft-delete time** — RSVPs, close-friends, comms, and `pulse_users`
 * are removed atomically with the deletion_jobs row in a single tx so
 * cancellation during the grace window is fully reversible.
 *
 * Each statement of a job's purge runs only while that job still stands with
 * the `hard_delete_at` read here, so a cancel that commits between the read
 * and the purge keeps the person's data. Only a job this pass deleted counts
 * towards `purged` and the completion metric.
 *
 * The account's onboarding row goes only with its last profile in Pulse: no
 * other profile of the account is mapped (`pulse_profile_accounts`) or has a
 * leave job.
 *
 * The account's `left` enrolment notice goes with its last leave job, settled
 * or not; a `joined` one (another of its profiles came back) stays. When that
 * last job goes while another profile of the account uses Pulse, the `left`
 * notice becomes an unsettled `joined` ask instead; once the pass ends, those
 * asks are sent in the background, four at a time. A
 * `left` notice deleted before it settled is counted as `abandoned` on
 * `pulse.enrollment.notice.outcome` and logged with no ids.
 *
 * Hosted events stay until their own `hard_delete_at` is reached (the
 * 14-day public-cancellation window for audience commitment) — handled
 * by the separate `runEventCancellationSweep`. An event or series the host
 * made while the leave was pending is cancelled here as the leave cancelled
 * the others, its 14 days starting now, and a series with no event is deleted.
 */
export const runHardDeleteSweep = (
  opts: { batchSize?: number; nowMs?: number } = {},
): Effect.Effect<{ purged: number }, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const batchSize = opts.batchSize ?? 100;
    const nowSec = toEpochSeconds(momentAt(opts.nowMs ?? currentTime().epochMilliseconds));

    const ready = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            profileId: pulseDeletionJobs.profileId,
            accountId: pulseDeletionJobs.accountId,
            hardDeleteAt: pulseDeletionJobs.hardDeleteAt,
          })
          .from(pulseDeletionJobs)
          .where(lte(pulseDeletionJobs.hardDeleteAt, nowSec))
          .limit(batchSize),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });

    let purged = 0;
    const rejoinedAccounts: string[] = [];
    for (const row of ready) {
      const thisJob = and(
        eq(pulseDeletionJobs.profileId, row.profileId),
        eq(pulseDeletionJobs.hardDeleteAt, row.hardDeleteAt),
      );
      const jobStands = exists(
        db
          .select({ one: sql`1` })
          .from(pulseDeletionJobs)
          .where(thisJob),
      );
      const anotherJobOfAccount = exists(
        db
          .select({ one: sql`1` })
          .from(pulseDeletionJobs)
          .where(
            and(
              eq(pulseDeletionJobs.accountId, row.accountId),
              ne(pulseDeletionJobs.profileId, row.profileId),
            ),
          ),
      );
      const anotherProfileMapped = exists(
        db
          .select({ one: sql`1` })
          .from(pulseProfileAccounts)
          .where(
            and(
              eq(pulseProfileAccounts.accountId, row.accountId),
              ne(pulseProfileAccounts.profileId, row.profileId),
            ),
          ),
      );
      const leaveAsk = and(
        eq(pulseEnrollmentNotices.accountId, row.accountId),
        eq(pulseEnrollmentNotices.state, "left"),
        jobStands,
        not(anotherJobOfAccount),
      );
      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            cancelHostedEvents(db, row.profileId, nowSec, jobStands),
            closeSeries(db, row.profileId, nowSec, jobStands),
            db
              .delete(eventSeries)
              .where(
                and(eq(eventSeries.createdByProfileId, row.profileId), hasNoEvent(db), jobStands),
              ),
            db.delete(eventRsvps).where(and(eq(eventRsvps.profileId, row.profileId), jobStands)),
            db
              .delete(pulseCloseFriends)
              .where(
                and(
                  or(
                    eq(pulseCloseFriends.profileId, row.profileId),
                    eq(pulseCloseFriends.friendId, row.profileId),
                  ),
                  jobStands,
                ),
              ),
            db
              .delete(eventComms)
              .where(and(eq(eventComms.sentByProfileId, row.profileId), jobStands)),
            db.delete(pulseUsers).where(and(eq(pulseUsers.profileId, row.profileId), jobStands)),
            db
              .delete(pulseAccountOnboarding)
              .where(
                and(
                  eq(pulseAccountOnboarding.accountId, row.accountId),
                  jobStands,
                  not(anotherProfileMapped),
                  not(anotherJobOfAccount),
                ),
              ),
            db
              .delete(pulseProfileAccounts)
              .where(and(eq(pulseProfileAccounts.profileId, row.profileId), jobStands)),
            db
              .update(pulseEnrollmentNotices)
              .set({
                state: "joined",
                requestedAt: sql`max(${nowSec}, ${pulseEnrollmentNotices.requestedAt} + 1)`,
                sentAt: null,
              })
              .where(and(leaveAsk, anotherProfileUsesPulse(db, row.accountId, row.profileId)))
              .returning({ state: pulseEnrollmentNotices.state }),
            db
              .delete(pulseEnrollmentNotices)
              .where(leaveAsk)
              .returning({ sentAt: pulseEnrollmentNotices.sentAt }),
            db
              .delete(pulseDeletionJobs)
              .where(thisJob)
              .returning({ profileId: pulseDeletionJobs.profileId }),
          ]),
        catch: (cause) => new PulseErasureDbError({ cause }),
      });
      yield* recordHostCancelled(rowsChanged(results[0]));
      const [rejoined, notice, job] = results.slice(-3) as [
        readonly { state: string }[],
        readonly { sentAt: number | null }[],
        readonly { profileId: string }[],
      ];
      if (rejoined.length > 0) {
        yield* Effect.logInfo(
          "pulse.account_erasure leave replaced by a join: another profile uses Pulse",
        );
        rejoinedAccounts.push(row.accountId);
      }
      if (notice.some((deleted) => deleted.sentAt === null)) {
        yield* Effect.logWarning("pulse.account_erasure leave deleted before it settled");
        metricPulseEnrollmentNotice("left", "abandoned");
      }
      if (job.length > 0) {
        yield* recordCompletion("hard", "sweeper");
        purged += 1;
      }
    }
    if (rejoinedAccounts.length > 0) {
      yield* Effect.forkDetach(
        Effect.forEach(rejoinedAccounts, (accountId) => sendPendingEnrollmentNotice(accountId), {
          concurrency: ENROLLMENT_NOTICE_SEND_CONCURRENCY,
          discard: true,
        }),
      );
    }
    return { purged };
  }).pipe(withPulseAccountDeletion("hard"));

/**
 * Sweeper for hosted events whose 14-day public-cancellation window has
 * elapsed. Hard-deletes each event with its RSVPs, comms and lineup, then the
 * series of those events that no event points to any more.
 *
 * One batch deletes a whole page of events. Each statement checks the date
 * again as it runs, so an event a restore brought back since the read stays,
 * and `purged` counts the events that went.
 */
export const runEventCancellationSweep = (
  opts: { batchSize?: number; nowMs?: number } = {},
): Effect.Effect<{ purged: number }, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const batchSize = opts.batchSize ?? 100;
    const nowSec = toEpochSeconds(momentAt(opts.nowMs ?? currentTime().epochMilliseconds));
    const isDue = lte(events.hardDeleteAt, nowSec);

    const ready = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: events.id, seriesId: events.seriesId })
          .from(events)
          .where(isDue)
          .limit(batchSize),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    if (ready.length === 0) return { purged: 0 };

    const due = and(inArray(events.id, jsonEachIn(ready.map((row) => row.id))), isDue);
    const dueIds = db.select({ id: events.id }).from(events).where(due);
    const seriesIds = [...new Set(ready.flatMap((row) => row.seriesId ?? []))];
    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db.delete(eventRsvps).where(inArray(eventRsvps.eventId, dueIds)),
          db.delete(eventComms).where(inArray(eventComms.eventId, dueIds)),
          db.delete(eventLineup).where(inArray(eventLineup.eventId, dueIds)),
          db.delete(events).where(due).returning({ id: events.id }),
          db
            .delete(eventSeries)
            .where(and(inArray(eventSeries.id, jsonEachIn(seriesIds)), hasNoEvent(db))),
        ]),
      catch: (cause) => new PulseErasureDbError({ cause }),
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => metricPulseHostCancelledHardDelete("error", ready.length)),
      ),
    );
    const purged = (results[3] as readonly { id: string }[]).length;
    if (purged > 0) metricPulseHostCancelledHardDelete("ok", purged);
    return { purged };
  });

/**
 * One pass of the leave sweeps, in order: enrolment notices not yet settled
 * are sent again (`runEnrollmentNoticeSweep`, on Effect's clock), then web
 * sessions and revoke marks past their expiry are deleted
 * (`webSessionService.sweepExpired`), then leave jobs past their window are
 * hard-deleted, then hosted events past their cancellation window. Each notice
 * call is bounded, and a notice or session sweep that fails is logged and
 * passed over, so neither osn-api nor those two tables ever hold up the hard
 * delete.
 */
export const runLeaveSweeps = (
  opts: { nowMs?: number } = {},
): Effect.Effect<void, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    yield* runEnrollmentNoticeSweep().pipe(
      Effect.catch(() =>
        Effect.logWarning("pulse.enrollment_notice sweep could not read the asks"),
      ),
    );
    yield* webSessionService
      .sweepExpired(momentAt(opts.nowMs ?? currentTime().epochMilliseconds))
      .pipe(Effect.catchTag("WebSessionWriteError", () => Effect.void));
    yield* runHardDeleteSweep(opts);
    yield* runEventCancellationSweep(opts);
  });

/** One thing an account deletion leaves open here, in the contract's field names. */
export interface DeletionOpenAction {
  readonly id: string;
  readonly kind: "events_hosted";
  readonly label: string;
  readonly choices: ReadonlyArray<{
    readonly choice: "cancel" | "delete";
    readonly description: string;
    readonly erasedOn: number | null;
  }>;
  readonly defaultChoice: "cancel";
  readonly link: null;
}

/** One thing this app keeps after the account is gone. */
export interface KeptItem {
  readonly what: string;
  readonly erasedOn: number | null;
  readonly requestUrl: string | null;
}

/** The person's answers, by action id, as osn-api sends them. */
export type DeletionAnswers = Readonly<Record<string, { readonly choice: string }>>;

const MAX_PREVIEW_ACTIONS = 100;

const MAX_TITLE_IN_LABEL = 200;

const quoted = (title: string): string =>
  `"${title.length > MAX_TITLE_IN_LABEL ? `${title.slice(0, MAX_TITLE_IN_LABEL)}…` : title}"`;

const dayOf = (seconds: number): string => toIso(epochSecondsToInstant(seconds)).slice(0, 10);

const upcomingHostedGroups = (profileIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const firstStart = sql<number>`min(${events.startTime})`.mapWith(Number);
    return yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: sql<string>`coalesce(${events.seriesId}, ${events.id})`,
            seriesId: events.seriesId,
            title: sql<string>`CASE WHEN ${events.seriesId} IS NULL THEN ${events.title} ELSE coalesce(${eventSeries.title}, ${events.title}) END`,
            firstStart,
            count: count(),
            groups: sql<number>`count(*) OVER ()`.mapWith(Number),
            total: sql<number>`sum(count(*)) OVER ()`.mapWith(Number),
          })
          .from(events)
          .leftJoin(eventSeries, eq(eventSeries.id, events.seriesId))
          .where(
            and(
              inArray(events.createdByProfileId, jsonEachIn(profileIds)),
              notInArray(events.status, ["finished", "cancelled"]),
            ),
          )
          .groupBy(sql`coalesce(${events.seriesId}, ${events.id})`)
          .orderBy(sql`min(${events.startTime})`, sql`coalesce(${events.seriesId}, ${events.id})`)
          .limit(MAX_PREVIEW_ACTIONS + 1),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
  });

const choicesFor = (deletesAt: number): DeletionOpenAction["choices"] => [
  {
    choice: "cancel",
    description:
      "Cancelled when your account is deleted. Its guests see it as cancelled for 14 days; then it is deleted.",
    erasedOn: deletesAt + EVENT_CANCELLATION_WINDOW_SECONDS,
  },
  {
    choice: "delete",
    description: "Deleted when your account is deleted, with its guest list and messages.",
    erasedOn: null,
  },
];

/**
 * What deleting the account of `profileIds` would leave open in Pulse, if the
 * fan-out reaches Pulse at `deletesAt` (unix seconds): one action per series
 * with upcoming events and one per other upcoming event the person hosts,
 * soonest first. Past {@link MAX_PREVIEW_ACTIONS} actions, one action,
 * `pulse:events:all`, stands for every upcoming event they host. Every action
 * has the existing 14-day cancellation as its default.
 */
export const previewDeletion = (
  profileIds: ReadonlyArray<string>,
  deletesAt: number,
): Effect.Effect<ReadonlyArray<DeletionOpenAction>, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    if (profileIds.length === 0) return [];
    const groups = yield* upcomingHostedGroups(profileIds);
    const choices = choicesFor(deletesAt);
    const action = (id: string, label: string): DeletionOpenAction => ({
      id,
      kind: "events_hosted",
      label,
      choices,
      defaultChoice: "cancel",
      link: null,
    });
    const first = groups[0];
    if (!first) return [];
    if (first.groups > MAX_PREVIEW_ACTIONS) {
      return [action("pulse:events:all", `You host ${first.total} upcoming events.`)];
    }
    return groups.map((group) =>
      group.seriesId === null
        ? action(
            `pulse:event:${group.id}`,
            `You host ${quoted(group.title)}, starting ${dayOf(group.firstStart)}.`,
          )
        : action(
            `pulse:series:${group.seriesId}`,
            `You host ${group.count} upcoming event${group.count === 1 ? "" : "s"} of ${quoted(group.title)}.`,
          ),
    );
  }).pipe(Effect.withSpan("pulse.account_erasure.preview"));

const choiceOf = (
  answers: DeletionAnswers,
  event: { readonly id: string; readonly seriesId: string | null },
): "cancel" | "delete" => {
  const answer =
    answers[`pulse:event:${event.id}`] ??
    (event.seriesId === null ? undefined : answers[`pulse:series:${event.seriesId}`]) ??
    answers["pulse:events:all"];
  return answer?.choice === "delete" ? "delete" : "cancel";
};

const keptOf = (profileIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            count: count(),
            until: sql<number | null>`max(${events.hardDeleteAt})`.mapWith(Number),
          })
          .from(events)
          .where(
            and(
              inArray(events.createdByProfileId, jsonEachIn(profileIds)),
              isNotNull(events.hardDeleteAt),
            ),
          ),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });
    return keptItems(row?.count ?? 0, row?.until ?? null);
  });

const keptItems = (hosted: number, until: number | null): ReadonlyArray<KeptItem> =>
  hosted > 0 && until !== null
    ? [
        {
          what: `${hosted} event${hosted === 1 ? "" : "s"} you hosted, shown to ${hosted === 1 ? "its" : "their"} guests as cancelled`,
          erasedOn: until,
          requestUrl: null,
        },
      ]
    : [];

/** What an erasure of one account answers osn-api. */
export interface PurgeAccountResult {
  readonly purged: number;
  readonly alreadyProcessed: boolean;
  /** What Pulse keeps: the hosted events kept for their guests, as one item. */
  readonly kept: ReadonlyArray<KeptItem>;
}

/**
 * Erases an account's Pulse data when osn-api's fan-out reaches Pulse, at the
 * end of the account's 7-day window, with the person's `answers`.
 *
 * Each upcoming event the person hosts takes its answer ({@link choiceOf}):
 * `cancel`, the default, cancels it (`host_left`) and keeps it 14 days for its
 * guests, out of its series; `delete` deletes it at once with its RSVPs,
 * messages and lineup. Under `deleteEverything` every hosted event is deleted.
 * Events finished or cancelled at the read, the person's series, RSVPs, close friends,
 * messages sent, Pulse profile, Pulse leave jobs and web sessions are
 * deleted, and so are the account's onboarding, enrolment notice and every
 * profile-to-account row naming the account, a profile osn-api no longer
 * lists included; with no profile ids, those account rows alone. The ledger
 * and the hosted events are read together, then one batch writes, the ledger
 * row last, so a batch that fails leaves nothing marked done.
 *
 * The writes choose events by their host, not by what the read found, and
 * check each one's state when they run. An event a guest's visit has since
 * marked finished is deleted, not kept; one made since is cancelled as if
 * answered `cancel`; and one cancelled since keeps that cancellation, with a
 * hard-delete date if it had none. The kept list is read back from the events
 * as written.
 *
 * Idempotent: a repeat for the same account, or a second call that overlaps
 * the first, writes nothing more and answers what Pulse keeps, read from the
 * kept events still standing.
 */
export const purgeAccount = (
  accountId: string,
  profileIds: ReadonlyArray<string>,
  options: { readonly answers?: DeletionAnswers; readonly deleteEverything?: boolean } = {},
): Effect.Effect<PurgeAccountResult, PulseErasureDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const answers = options.answers ?? {};

    const [existing, hosted] = yield* Effect.all(
      [
        Effect.tryPromise({
          try: () =>
            db
              .select({ accountId: pulseAccountPurges.accountId })
              .from(pulseAccountPurges)
              .where(eq(pulseAccountPurges.accountId, accountId))
              .limit(1),
          catch: (cause) => new PulseErasureDbError({ cause }),
        }),
        profileIds.length === 0
          ? Effect.succeed([])
          : Effect.tryPromise({
              try: () =>
                db
                  .select({ id: events.id, status: events.status, seriesId: events.seriesId })
                  .from(events)
                  .where(inArray(events.createdByProfileId, jsonEachIn(profileIds))),
              catch: (cause) => new PulseErasureDbError({ cause }),
            }),
      ],
      { concurrency: "unbounded" },
    );
    if (existing[0]) {
      const kept = profileIds.length === 0 ? [] : yield* keptOf(profileIds);
      return { purged: 0, alreadyProcessed: true, kept };
    }

    const ledger = (processedAt: number) =>
      db
        .insert(pulseAccountPurges)
        .values({ accountId, processedAt, profileCount: profileIds.length })
        .onConflictDoNothing({ target: pulseAccountPurges.accountId });

    const accountRows = [
      db.delete(pulseAccountOnboarding).where(eq(pulseAccountOnboarding.accountId, accountId)),
      db
        .delete(pulseProfileAccounts)
        .where(
          or(
            eq(pulseProfileAccounts.accountId, accountId),
            inArray(pulseProfileAccounts.profileId, jsonEachIn(profileIds)),
          ),
        ),
      db.delete(pulseEnrollmentNotices).where(eq(pulseEnrollmentNotices.accountId, accountId)),
    ];

    if (profileIds.length === 0) {
      yield* Effect.tryPromise({
        try: () => commitBatch(db, [...accountRows, ledger(toEpochSeconds(currentTime()))]),
        catch: (cause) => new PulseErasureDbError({ cause }),
      });
      return { purged: 0, alreadyProcessed: false, kept: [] };
    }

    const deletedIds = hosted
      .filter(
        (event) =>
          event.status === "finished" ||
          event.status === "cancelled" ||
          choiceOf(answers, event) === "delete",
      )
      .map((event) => event.id);
    const now = toEpochSeconds(currentTime());
    const keepUntil = now + EVENT_CANCELLATION_WINDOW_SECONDS;

    const isHosted = inArray(events.createdByProfileId, jsonEachIn(profileIds));
    const goes = options.deleteEverything
      ? isHosted
      : and(
          isHosted,
          or(inArray(events.id, jsonEachIn(deletedIds)), eq(events.status, "finished")),
        );
    const going = db.select({ id: events.id }).from(events).where(goes);

    yield* Effect.tryPromise({
      try: () =>
        commitBatch(db, [
          db.delete(eventRsvps).where(inArray(eventRsvps.eventId, going)),
          db.delete(eventComms).where(inArray(eventComms.eventId, going)),
          db.delete(eventLineup).where(inArray(eventLineup.eventId, going)),
          db.delete(events).where(goes),
          db
            .update(events)
            .set({
              status: "cancelled",
              cancelledAt: sql`CASE WHEN ${events.status} = 'cancelled' THEN ${events.cancelledAt} ELSE ${now} END`,
              cancellationReason: sql`CASE WHEN ${events.status} = 'cancelled' THEN ${events.cancellationReason} ELSE 'host_left' END`,
              hardDeleteAt: sql`CASE WHEN ${events.status} = 'cancelled' THEN COALESCE(${events.hardDeleteAt}, ${keepUntil}) ELSE ${keepUntil} END`,
              seriesId: null,
              updatedAt: epochSecondsToInstant(now),
            })
            .where(isHosted),
          db
            .delete(eventSeries)
            .where(inArray(eventSeries.createdByProfileId, jsonEachIn(profileIds))),
          db.delete(eventRsvps).where(inArray(eventRsvps.profileId, jsonEachIn(profileIds))),
          db
            .delete(pulseCloseFriends)
            .where(
              or(
                inArray(pulseCloseFriends.profileId, jsonEachIn(profileIds)),
                inArray(pulseCloseFriends.friendId, jsonEachIn(profileIds)),
              ),
            ),
          db.delete(eventComms).where(inArray(eventComms.sentByProfileId, jsonEachIn(profileIds))),
          db.delete(pulseUsers).where(inArray(pulseUsers.profileId, jsonEachIn(profileIds))),

          db
            .delete(pulseDeletionJobs)
            .where(inArray(pulseDeletionJobs.profileId, jsonEachIn(profileIds))),
          db
            .delete(pulseWebSessions)
            .where(inArray(pulseWebSessions.osnProfileId, jsonEachIn(profileIds))),
          ...accountRows,

          ledger(now),
        ]),
      catch: (cause) => new PulseErasureDbError({ cause }),
    });

    yield* recordCompletion("hard", "admin");
    return {
      purged: profileIds.length,
      alreadyProcessed: false,
      kept: yield* keptOf(profileIds),
    };
  }).pipe(Effect.withSpan("pulse.account_erasure.purge"));
