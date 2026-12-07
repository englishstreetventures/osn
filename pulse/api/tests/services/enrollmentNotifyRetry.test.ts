import { it, expect, describe } from "@effect/vitest";
import { pulseDeletionJobs, type NewPulseDeletionJob } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeEach, vi } from "vitest";

import { createTestLayer } from "../helpers/db";

/**
 * Pulse tells osn-api a person has left (`notifyAppLeft`) and marks the leave
 * job's `enrollment_notify_done_at` only once osn-api has answered; the retry
 * sweep calls it again for every job still unmarked. osn-api is replaced here
 * so each case decides whether the call succeeds.
 */
vi.mock("../../src/lib/osn-bridge", () => ({
  notifyAppLeft: vi.fn(),
}));

import { notifyAppLeft } from "../../src/lib/osn-bridge";
import * as accountErasure from "../../src/services/accountErasure";

beforeEach(() => {
  vi.mocked(notifyAppLeft).mockReset();
});

const NOW_MS = 5_000_000;
const NOW_SEC = NOW_MS / 1_000;
const WEEK = 7 * 24 * 60 * 60;

const osnApiAnswers = () =>
  vi.mocked(notifyAppLeft).mockImplementation(() => Effect.succeed({ closed: true }));
const osnApiFails = () =>
  vi
    .mocked(notifyAppLeft)
    .mockImplementation(
      () =>
        Effect.fail(new Error("enrollment-leave returned 503")) as unknown as ReturnType<
          typeof notifyAppLeft
        >,
    );

const job = (
  profileId: string,
  overrides: Partial<NewPulseDeletionJob> = {},
): NewPulseDeletionJob => ({
  profileId,
  accountId: `acc_of_${profileId}`,
  softDeletedAt: NOW_SEC - 4_000,
  hardDeleteAt: NOW_SEC - 4_000 + WEEK,
  enrollmentNotifyDoneAt: null,
  reason: "user_request",
  ...overrides,
});

const insertJobs = (...rows: NewPulseDeletionJob[]) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() => db.insert(pulseDeletionJobs).values(rows));
  });

const doneAtOf = (profileId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db
        .select({ doneAt: pulseDeletionJobs.enrollmentNotifyDoneAt })
        .from(pulseDeletionJobs)
        .where(eq(pulseDeletionJobs.profileId, profileId)),
    );
    return rows[0]?.doneAt;
  });

describe("notifyEnrollmentLeft", () => {
  it.effect("leaves the job unmarked when osn-api does not answer", () =>
    Effect.gen(function* () {
      osnApiFails();
      const leaving = job("usr_failed_notice");
      yield* insertJobs(leaving);

      yield* accountErasure.notifyEnrollmentLeft({
        profileId: leaving.profileId,
        accountId: leaving.accountId,
        hardDeleteAt: leaving.hardDeleteAt,
      });

      expect(notifyAppLeft).toHaveBeenCalledWith(leaving.accountId);
      expect(yield* doneAtOf(leaving.profileId)).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  // A leave cancelled and asked for again is a new job for the same profile,
  // with its own hard-delete date: an answer to the first job's notice never
  // marks the second.
  it.effect("marks only the job the notice was for", () =>
    Effect.gen(function* () {
      osnApiAnswers();
      const current = job("usr_asked_again");
      yield* insertJobs(current);

      yield* accountErasure.notifyEnrollmentLeft({
        profileId: current.profileId,
        accountId: current.accountId,
        hardDeleteAt: current.hardDeleteAt - 60,
      });

      expect(yield* doneAtOf(current.profileId)).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("runEnrollmentNotifyRetrySweep", () => {
  it.effect("calls osn-api again for each unmarked job and marks it once osn-api answers", () =>
    Effect.gen(function* () {
      const pending = job("usr_pending");
      const alreadyDone = job("usr_done", { enrollmentNotifyDoneAt: NOW_SEC - 3_900 });
      // Left moments ago: the leave request's own call may still be running.
      const fresh = job("usr_fresh", { softDeletedAt: NOW_SEC - 60, hardDeleteAt: NOW_SEC + WEEK });
      yield* insertJobs(pending, alreadyDone, fresh);

      osnApiFails();
      yield* accountErasure.runEnrollmentNotifyRetrySweep({ nowMs: NOW_MS });
      expect(vi.mocked(notifyAppLeft).mock.calls).toEqual([[pending.accountId]]);
      expect(yield* doneAtOf(pending.profileId)).toBeNull();

      osnApiAnswers();
      yield* accountErasure.runEnrollmentNotifyRetrySweep({ nowMs: NOW_MS });
      expect(vi.mocked(notifyAppLeft).mock.calls).toEqual([
        [pending.accountId],
        [pending.accountId],
      ]);
      expect(yield* doneAtOf(pending.profileId)).not.toBeNull();
      expect(yield* doneAtOf(alreadyDone.profileId)).toBe(alreadyDone.enrollmentNotifyDoneAt);
      expect(yield* doneAtOf(fresh.profileId)).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never holds up the hard delete of a job whose notice keeps failing", () =>
    Effect.gen(function* () {
      osnApiFails();
      const due = job("usr_due", {
        softDeletedAt: NOW_SEC - WEEK - 10,
        hardDeleteAt: NOW_SEC - 10,
      });
      yield* insertJobs(due);

      yield* accountErasure.runEnrollmentNotifyRetrySweep({ nowMs: NOW_MS });
      expect(yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_MS })).toEqual({ purged: 1 });

      expect(yield* doneAtOf(due.profileId)).toBeUndefined();
    }).pipe(Effect.provide(createTestLayer())),
  );
});
