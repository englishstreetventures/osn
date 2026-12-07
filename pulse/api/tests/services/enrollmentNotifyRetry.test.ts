import { it, expect, describe } from "@effect/vitest";
import { pulseDeletionJobs, type NewPulseDeletionJob } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq, sql } from "drizzle-orm";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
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
vi.mock("../../src/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/metrics")>()),
  metricPulseEnrollmentNotify: vi.fn(),
}));

import { notifyAppLeft } from "../../src/lib/osn-bridge";
import { metricPulseEnrollmentNotify } from "../../src/metrics";
import * as accountErasure from "../../src/services/accountErasure";

beforeEach(() => {
  vi.mocked(notifyAppLeft).mockReset();
  vi.mocked(metricPulseEnrollmentNotify).mockClear();
});

const NOW_MS = 5_000_000;
const NOW_SEC = NOW_MS / 1_000;
const WEEK = 7 * 24 * 60 * 60;

const osnApiAnswers = () =>
  vi.mocked(notifyAppLeft).mockImplementation(() => Effect.succeed({ closed: true }));
const osnApiNeverAnswers = () => vi.mocked(notifyAppLeft).mockImplementation(() => Effect.never);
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
  it.effect("leaves the job unmarked when osn-api refuses or cannot be reached", () =>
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

  // A second leave request on a pending leave sends the notice again for the
  // same job; the time osn-api first confirmed it stays.
  it.effect("keeps the time already recorded", () =>
    Effect.gen(function* () {
      osnApiAnswers();
      const confirmed = job("usr_confirmed", { enrollmentNotifyDoneAt: NOW_SEC - 100 });
      yield* insertJobs(confirmed);

      yield* accountErasure.notifyEnrollmentLeft({
        profileId: confirmed.profileId,
        accountId: confirmed.accountId,
        hardDeleteAt: confirmed.hardDeleteAt,
      });

      expect(yield* doneAtOf(confirmed.profileId)).toBe(NOW_SEC - 100);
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

  it.effect("takes the oldest jobs first, at most batchSize a pass", () =>
    Effect.gen(function* () {
      osnApiAnswers();
      const newest = job("usr_newest", { softDeletedAt: NOW_SEC - 1_000 });
      const middle = job("usr_middle", { softDeletedAt: NOW_SEC - 2_000 });
      const oldest = job("usr_oldest", { softDeletedAt: NOW_SEC - 3_000 });
      yield* insertJobs(newest, middle, oldest);

      expect(
        yield* accountErasure.runEnrollmentNotifyRetrySweep({ nowMs: NOW_MS, batchSize: 2 }),
      ).toEqual({ retried: 2 });

      expect(
        vi
          .mocked(notifyAppLeft)
          .mock.calls.map(([accountId]) => accountId)
          .toSorted(),
      ).toEqual([middle.accountId, oldest.accountId].toSorted());
      expect(yield* doneAtOf(newest.profileId)).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("ends a pass when osn-api never answers, leaving the job unmarked", () =>
    Effect.gen(function* () {
      osnApiNeverAnswers();
      const pending = job("usr_hanging");
      yield* insertJobs(pending);

      const pass = yield* Effect.forkChild(
        accountErasure.runEnrollmentNotifyRetrySweep({ nowMs: NOW_MS }),
      );
      yield* TestClock.adjust(accountErasure.ENROLLMENT_NOTIFY_TIMEOUT);

      expect(yield* Fiber.join(pass)).toEqual({ retried: 1 });
      expect(yield* doneAtOf(pending.profileId)).toBeNull();
      expect(metricPulseEnrollmentNotify).toHaveBeenCalledWith("error");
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

  it.effect("counts each job purged before osn-api confirmed it as abandoned", () =>
    Effect.gen(function* () {
      const unconfirmed = job("usr_unconfirmed", { hardDeleteAt: NOW_SEC - 10 });
      const confirmed = job("usr_confirmed_due", {
        hardDeleteAt: NOW_SEC - 10,
        enrollmentNotifyDoneAt: NOW_SEC - 500,
      });
      yield* insertJobs(unconfirmed, confirmed);

      expect(yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_MS })).toEqual({ purged: 2 });

      expect(vi.mocked(metricPulseEnrollmentNotify).mock.calls).toEqual([["abandoned"]]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("runLeaveSweeps", () => {
  // The notice runs before the hard delete, and a failure after osn-api has
  // answered (here, the write that records it) does not stop the pass.
  it.effect("sends the notice again, then hard-deletes, even when recording the answer fails", () =>
    Effect.gen(function* () {
      osnApiAnswers();
      const { db } = yield* Db;
      yield* Effect.promise(async () =>
        db.run(
          sql.raw(
            "CREATE TRIGGER refuse_job_update BEFORE UPDATE ON pulse_deletion_jobs BEGIN SELECT RAISE(ABORT, 'refused'); END",
          ),
        ),
      );
      const due = job("usr_due_now", {
        softDeletedAt: NOW_SEC - WEEK - 10,
        hardDeleteAt: NOW_SEC - 10,
      });
      const pending = job("usr_still_pending");
      yield* insertJobs(due, pending);

      yield* accountErasure.runLeaveSweeps({ nowMs: NOW_MS });

      expect(
        vi
          .mocked(notifyAppLeft)
          .mock.calls.map(([accountId]) => accountId)
          .toSorted(),
      ).toEqual([due.accountId, pending.accountId].toSorted());
      expect(yield* doneAtOf(due.profileId)).toBeUndefined();
      expect(yield* doneAtOf(pending.profileId)).toBeNull();
      expect(metricPulseEnrollmentNotify).toHaveBeenCalledWith("error");
    }).pipe(Effect.provide(createTestLayer())),
  );
});
