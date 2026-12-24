import { accounts, appEnrollments, deletionJobs } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { rowsChanged } from "@shared/db-utils";
import type { AppEnrollmentApp } from "@shared/observability/metrics";
import { and, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { bound } from "../lib/bound";
import { now, toEpochSeconds } from "../lib/clock";
import { metricAppEnrollmentJoined, metricAppEnrollmentLeft } from "../metrics";

class AppEnrollmentDbError extends Data.TaggedError("AppEnrollmentDbError")<{
  readonly cause: unknown;
}> {}

const enrollmentId = (): string => `aenr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

/**
 * Records that the account uses `app`. Called by the ARC-gated
 * `/internal/app-enrollment/join` route (scope `app-enrollment:write`), which
 * only the app's own service may call for that app.
 *
 * Idempotent: if an open row already exists, no-op. Otherwise inserts a
 * new row with `joined_at = now`. Re-joins after a leave create a fresh
 * row, preserving the closed history rows for audit.
 *
 * Opens at most one row per account and app, however many joins overlap:
 * the insert looks for an open row in the same statement, so of two joins
 * at once the second finds the first's row and writes nothing. The partial
 * unique index `app_enrollments_active_idx` holds the same rule in the
 * schema; the look-first means a join never meets it.
 *
 * Writes no enrolment, and answers `enrolled: false`, for an account whose
 * deletion is pending: the insert reads `accounts.deleted_at` in the same
 * statement, so a soft delete committing first leaves no open enrolment that
 * its job and its closing of the enrolments never saw. The deletion's
 * fan-out reaches every app whatever the account's enrolments, so a refused
 * join changes nothing on the job.
 */
export const joinApp = (
  accountId: string,
  app: AppEnrollmentApp,
): Effect.Effect<{ enrolled: boolean }, AppEnrollmentDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(now());
    const inserted = yield* Effect.tryPromise({
      try: () =>
        db.insert(appEnrollments).select(
          db
            .select({
              id: bound(enrollmentId(), appEnrollments.id),
              accountId: bound(accountId, appEnrollments.accountId),
              app: bound(app, appEnrollments.app),
              joinedAt: bound(nowSec, appEnrollments.joinedAt),
              leftAt: bound(null, appEnrollments.leftAt),
            })
            .from(accounts)
            .where(
              and(
                eq(accounts.id, accountId),
                isNull(accounts.deletedAt),
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(appEnrollments)
                    .where(
                      and(
                        eq(appEnrollments.accountId, accountId),
                        eq(appEnrollments.app, app),
                        isNull(appEnrollments.leftAt),
                      ),
                    ),
                ),
              ),
            ),
        ),
      catch: (cause) => new AppEnrollmentDbError({ cause }),
    });
    if (rowsChanged(inserted) === 0) return { enrolled: false };
    metricAppEnrollmentJoined(app);
    return { enrolled: true };
  });

/**
 * Closes every open enrollment row for `accountId` × `app` by setting
 * `left_at = now`, in one statement. Idempotent — calling twice with no
 * active row is a no-op. Closing them all, not one, means a leave never
 * leaves an open row behind for that app.
 *
 * While the account's deletion is pending, its soft delete has already
 * closed the rows at the job's `soft_deleted_at`, and a cancel reopens the
 * rows still closed at that time. So the same statement also moves such a
 * row's `left_at` past that time, at least one second, and the app's leave
 * outlasts a cancel.
 *
 * Called through `recordAppEnrollmentLeft` by the ARC-gated
 * `/internal/app-enrollment/leave` route, when an app reports the account
 * left it. An OSN account deletion closes the enrolments with its own
 * statement in the soft-delete batch, not through this.
 */
export const leaveApp = (
  accountId: string,
  app: AppEnrollmentApp,
): Effect.Effect<{ closed: boolean }, AppEnrollmentDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(now());
    const closedByDeletion = inArray(
      appEnrollments.leftAt,
      db
        .select({ at: deletionJobs.softDeletedAt })
        .from(deletionJobs)
        .where(eq(deletionJobs.accountId, accountId)),
    );
    const closed = yield* Effect.tryPromise({
      try: () =>
        db
          .update(appEnrollments)
          .set({
            leftAt: sql`CASE WHEN ${appEnrollments.leftAt} IS NULL THEN ${nowSec} ELSE max(${nowSec}, ${appEnrollments.leftAt} + 1) END`,
          })
          .where(
            and(
              eq(appEnrollments.accountId, accountId),
              eq(appEnrollments.app, app),
              or(isNull(appEnrollments.leftAt), closedByDeletion),
            ),
          ),
      catch: (cause) => {
        metricAppEnrollmentLeft(app, "error", 1);
        return new AppEnrollmentDbError({ cause });
      },
    });
    const count = rowsChanged(closed);
    metricAppEnrollmentLeft(app, "ok", count);
    return { closed: count > 0 };
  });
