import { it, expect, describe } from "@effect/vitest";
import {
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseWebSessions,
  type EnrollmentState,
  type NewPulseDeletionJob,
} from "@pulse/db/schema";
import { Db, type DbService } from "@pulse/db/service";
import { eq, sql } from "drizzle-orm";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { beforeEach, vi } from "vitest";

import { createCapturingTestLayer, createTestLayer } from "../helpers/db";
import { moment, nowMs } from "../helpers/time";

vi.mock("../../src/lib/osn-bridge", () => ({
  notifyAppJoined: vi.fn(),
  notifyAppLeft: vi.fn(),
}));
vi.mock("../../src/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/metrics")>()),
  metricPulseEnrollmentNotice: vi.fn(),
}));

import { notifyAppJoined, notifyAppLeft } from "../../src/lib/osn-bridge";
import { metricPulseEnrollmentNotice } from "../../src/metrics";
import * as accountErasure from "../../src/services/accountErasure";
import {
  askLeft,
  ENROLLMENT_NOTICE_SETTLE_SECONDS as SETTLE,
  ENROLLMENT_NOTICE_TIMEOUT_SECONDS as TIMEOUT,
  runEnrollmentNoticeSweep,
  sendPendingEnrollmentNotice,
} from "../../src/services/enrollmentNotices";

const T0 = 1_900_000_000;
const WEEK = 7 * 24 * 60 * 60;

const at = (seconds: number) => TestClock.setTime(seconds * 1_000);

const joinAnswers = (during?: (accountId: string) => Promise<unknown>) =>
  vi.mocked(notifyAppJoined).mockImplementation((accountId) =>
    Effect.promise(async () => {
      await during?.(accountId);
      return { enrolled: true };
    }),
  );
const leaveAnswers = (during?: (accountId: string) => Promise<unknown>) =>
  vi.mocked(notifyAppLeft).mockImplementation((accountId) =>
    Effect.promise(async () => {
      await during?.(accountId);
      return { closed: true };
    }),
  );
const refused = <A>() =>
  Effect.fail(new Error("enrollment call returned 503")) as unknown as Effect.Effect<A, never>;

beforeEach(() => {
  vi.mocked(notifyAppJoined).mockReset();
  vi.mocked(notifyAppLeft).mockReset();
  vi.mocked(metricPulseEnrollmentNotice).mockClear();
});

interface Notice {
  readonly accountId: string;
  readonly state: EnrollmentState;
  readonly requestedAt: number;
  readonly sentAt?: number | null;
}

const seed = (...rows: Notice[]) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() => db.insert(pulseEnrollmentNotices).values(rows));
  });

const askOn = (db: DbService["db"], notice: Notice) =>
  db
    .insert(pulseEnrollmentNotices)
    .values({ ...notice, sentAt: null })
    .onConflictDoUpdate({
      target: pulseEnrollmentNotices.accountId,
      set: { state: notice.state, requestedAt: notice.requestedAt, sentAt: null },
    });

const noticeOf = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db
        .select({
          state: pulseEnrollmentNotices.state,
          requestedAt: pulseEnrollmentNotices.requestedAt,
          sentAt: pulseEnrollmentNotices.sentAt,
        })
        .from(pulseEnrollmentNotices)
        .where(eq(pulseEnrollmentNotices.accountId, accountId)),
    );
    return rows[0];
  });

const countingSleeps = <A, E, R>(
  body: (asleep: (count: number) => Effect.Effect<void>) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => {
  let started = 0;
  const asleep = (count: number) =>
    Effect.promise(async () => {
      for (let turn = 0; turn < 1_000; turn += 1) {
        if (started >= count) return;
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      throw new Error(`expected ${count} sleeps, saw ${started}`);
    });
  return Effect.clockWith((clock) =>
    body(asleep).pipe(
      Effect.provideService(Clock.Clock, {
        ...clock,
        sleep: (duration) =>
          Effect.suspend(() => {
            started += 1;
            return clock.sleep(duration);
          }),
      }),
    ),
  );
};

describe("sendPendingEnrollmentNotice", () => {
  it.effect("a refused call leaves the ask unsettled", () =>
    Effect.gen(function* () {
      yield* at(T0);
      yield* seed({ accountId: "acc_refused", state: "left", requestedAt: T0 - SETTLE - 100 });
      vi.mocked(notifyAppLeft).mockImplementation(() => refused());

      yield* sendPendingEnrollmentNotice("acc_refused");

      expect(notifyAppLeft).toHaveBeenCalledWith("acc_refused");
      expect((yield* noticeOf("acc_refused"))?.sentAt).toBeNull();
      expect(vi.mocked(metricPulseEnrollmentNotice).mock.calls).toEqual([["left", "error"]]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a pass whose call never answers ends at the timeout, leaving the ask unsettled", () =>
    countingSleeps((asleep) =>
      Effect.gen(function* () {
        yield* at(T0);
        yield* seed({ accountId: "acc_hanging", state: "joined", requestedAt: T0 - SETTLE - 50 });
        vi.mocked(notifyAppJoined).mockImplementation(() => Effect.never);

        const pass = yield* Effect.forkChild(runEnrollmentNoticeSweep());
        yield* asleep(1);
        yield* TestClock.adjust(`${TIMEOUT} seconds`);

        expect(yield* Fiber.join(pass)).toEqual({ tried: 1 });
        expect((yield* noticeOf("acc_hanging"))?.sentAt).toBeNull();
        expect(vi.mocked(metricPulseEnrollmentNotice).mock.calls).toEqual([["joined", "timeout"]]);
      }),
    ).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("settles an ask only when the answered call started at least SETTLE after it", () =>
    Effect.gen(function* () {
      yield* seed({ accountId: "acc_young", state: "joined", requestedAt: T0 });
      joinAnswers();

      yield* at(T0 + 60);
      yield* sendPendingEnrollmentNotice("acc_young");
      expect(notifyAppJoined).toHaveBeenCalledWith("acc_young");
      expect((yield* noticeOf("acc_young"))?.sentAt).toBeNull();

      yield* at(T0 + SETTLE);
      yield* sendPendingEnrollmentNotice("acc_young");
      expect((yield* noticeOf("acc_young"))?.sentAt).toBe(T0 + SETTLE);
      expect(metricPulseEnrollmentNotice).toHaveBeenCalledWith("joined", "ok");

      yield* sendPendingEnrollmentNotice("acc_young");
      expect(notifyAppJoined).toHaveBeenCalledTimes(2);

      yield* seed({ accountId: "acc_edge", state: "joined", requestedAt: T0 });
      vi.mocked(notifyAppJoined).mockImplementation(() =>
        TestClock.adjust("6 seconds").pipe(Effect.as({ enrolled: true })),
      );
      yield* at(T0 + SETTLE - 5);
      yield* sendPendingEnrollmentNotice("acc_edge");
      expect(notifyAppJoined).toHaveBeenLastCalledWith("acc_edge");
      expect((yield* noticeOf("acc_edge"))?.sentAt).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never moves the settled time of an ask another send settled first", () => {
    const { layer } = createCapturingTestLayer((statement, sqlite) => {
      if (statement.startsWith('update "pulse_enrollment_notices"')) {
        sqlite.run(
          "UPDATE pulse_enrollment_notices SET sent_at = ? WHERE account_id = 'acc_twice'",
          [T0 - 5],
        );
      }
    });
    return Effect.gen(function* () {
      yield* at(T0);
      yield* seed({ accountId: "acc_twice", state: "left", requestedAt: T0 - SETTLE - 100 });
      leaveAnswers();

      yield* sendPendingEnrollmentNotice("acc_twice");

      expect(notifyAppLeft).toHaveBeenCalledTimes(1);
      expect((yield* noticeOf("acc_twice"))?.sentAt).toBe(T0 - 5);
    }).pipe(Effect.provide(layer));
  });

  it.effect("an ask written behind the row's own ask time still comes after it", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* seed({ accountId: "acc_ahead", state: "joined", requestedAt: T0 + 100 });
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId: "usr_ahead",
          accountId: "acc_ahead",
          softDeletedAt: T0,
          hardDeleteAt: T0 + WEEK,
          reason: "user_request",
        }),
      );

      yield* Effect.promise(() => askLeft(db, "usr_ahead", "acc_ahead", T0));

      expect(yield* noticeOf("acc_ahead")).toEqual({
        state: "left",
        requestedAt: T0 + 101,
        sentAt: null,
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("settles only the ask it read, not one of the same state written during the call", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* at(T0 + 10);
      yield* seed({ accountId: "acc_reasked", state: "left", requestedAt: T0 - SETTLE });
      leaveAnswers(() =>
        askOn(db, { accountId: "acc_reasked", state: "left", requestedAt: T0 - SETTLE + 1 }),
      );

      yield* sendPendingEnrollmentNotice("acc_reasked");

      expect(yield* noticeOf("acc_reasked")).toEqual({
        state: "left",
        requestedAt: T0 - SETTLE + 1,
        sentAt: null,
      });
      expect(notifyAppLeft).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "sends the other state written during the call once more, after that ask's own call has had its timeout",
    () =>
      countingSleeps((asleep) =>
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* at(T0 + 1);
          yield* seed({ accountId: "acc_turned", state: "left", requestedAt: T0 });
          leaveAnswers(() =>
            askOn(db, { accountId: "acc_turned", state: "joined", requestedAt: T0 + 1 }),
          );
          joinAnswers(() =>
            askOn(db, { accountId: "acc_turned", state: "left", requestedAt: T0 + 2 }),
          );

          const send = yield* Effect.forkChild(sendPendingEnrollmentNotice("acc_turned"));
          yield* asleep(2);
          yield* TestClock.adjust(`${TIMEOUT - 1} seconds`);
          expect(send.pollUnsafe()).toBeUndefined();
          expect(notifyAppJoined).not.toHaveBeenCalled();

          yield* TestClock.adjust("1 second");
          yield* Fiber.join(send);

          expect(notifyAppLeft).toHaveBeenCalledTimes(1);
          expect(notifyAppJoined).toHaveBeenCalledTimes(1);
          expect(notifyAppJoined).toHaveBeenCalledWith("acc_turned");
          expect((yield* noticeOf("acc_turned"))?.state).toBe("left");
        }),
      ).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "sends no follow-up when the row turns back to the call's own state during the wait",
    () =>
      countingSleeps((asleep) =>
        Effect.gen(function* () {
          const { db } = yield* Db;
          yield* at(T0 + 1);
          yield* seed({ accountId: "acc_back", state: "left", requestedAt: T0 });
          leaveAnswers(() =>
            askOn(db, { accountId: "acc_back", state: "joined", requestedAt: T0 + 1 }),
          );
          joinAnswers();

          const send = yield* Effect.forkChild(sendPendingEnrollmentNotice("acc_back"));
          yield* asleep(2);
          yield* Effect.promise(() =>
            askOn(db, { accountId: "acc_back", state: "left", requestedAt: T0 + 5 }),
          );
          yield* TestClock.adjust(`${TIMEOUT} seconds`);
          yield* Fiber.join(send);

          expect(notifyAppJoined).not.toHaveBeenCalled();
          expect(notifyAppLeft).toHaveBeenCalledTimes(1);
        }),
      ).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sends no follow-up for an ask written after the call answered", () => {
    let reads = 0;
    const { layer } = createCapturingTestLayer((statement, sqlite) => {
      if (statement.startsWith('select "state", "requested_at", "sent_at"') && ++reads === 2) {
        sqlite.run(
          "UPDATE pulse_enrollment_notices SET state = 'joined', requested_at = ?, sent_at = NULL WHERE account_id = 'acc_later'",
          [T0 + 50],
        );
      }
    });
    return Effect.gen(function* () {
      yield* at(T0 + 1);
      yield* seed({ accountId: "acc_later", state: "left", requestedAt: T0 });
      leaveAnswers();

      yield* sendPendingEnrollmentNotice("acc_later");

      expect(notifyAppJoined).not.toHaveBeenCalled();
      expect(yield* noticeOf("acc_later")).toEqual({
        state: "joined",
        requestedAt: T0 + 50,
        sentAt: null,
      });
    }).pipe(Effect.provide(layer));
  });
});

describe("runEnrollmentNoticeSweep", () => {
  it.effect(
    "sends unsettled asks at least SETTLE old, oldest first, at most batchSize a pass",
    () =>
      Effect.gen(function* () {
        yield* at(T0);
        yield* seed(
          { accountId: "acc_oldest", state: "left", requestedAt: T0 - SETTLE - 300 },
          { accountId: "acc_older", state: "joined", requestedAt: T0 - SETTLE - 200 },
          { accountId: "acc_old", state: "joined", requestedAt: T0 - SETTLE - 100 },
          { accountId: "acc_fresh", state: "left", requestedAt: T0 - 60 },
          {
            accountId: "acc_settled",
            state: "joined",
            requestedAt: T0 - SETTLE - 400,
            sentAt: T0 - 10,
          },
        );
        joinAnswers();
        leaveAnswers();

        expect(yield* runEnrollmentNoticeSweep({ batchSize: 2 })).toEqual({ tried: 2 });
        expect(vi.mocked(notifyAppLeft).mock.calls).toEqual([["acc_oldest"]]);
        expect(vi.mocked(notifyAppJoined).mock.calls).toEqual([["acc_older"]]);
        expect((yield* noticeOf("acc_oldest"))?.sentAt).toBe(T0);
        expect((yield* noticeOf("acc_older"))?.sentAt).toBe(T0);
        expect((yield* noticeOf("acc_old"))?.sentAt).toBeNull();

        expect(yield* runEnrollmentNoticeSweep()).toEqual({ tried: 1 });
        expect(vi.mocked(notifyAppJoined).mock.calls).toEqual([["acc_older"], ["acc_old"]]);
        expect((yield* noticeOf("acc_old"))?.sentAt).toBe(T0);
        expect((yield* noticeOf("acc_fresh"))?.sentAt).toBeNull();
        expect((yield* noticeOf("acc_settled"))?.sentAt).toBe(T0 - 10);
      }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("runLeaveSweeps", () => {
  const job = (
    profileId: string,
    overrides: Partial<NewPulseDeletionJob>,
  ): NewPulseDeletionJob => ({
    profileId,
    accountId: `acc_of_${profileId}`,
    softDeletedAt: T0 - WEEK - 10,
    hardDeleteAt: T0 - 10,
    reason: "user_request",
    ...overrides,
  });

  it.effect("sends notices, then hard-deletes, whatever osn-api or the settle mark does", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(async () =>
        db.run(
          sql.raw(
            "CREATE TRIGGER refuse_notice_update BEFORE UPDATE ON pulse_enrollment_notices BEGIN SELECT RAISE(ABORT, 'refused'); END",
          ),
        ),
      );
      yield* at(T0);
      const due = job("usr_due", {});
      const pending = job("usr_pending", { softDeletedAt: T0 - 3_600, hardDeleteAt: T0 + WEEK });
      yield* Effect.promise(() => db.insert(pulseDeletionJobs).values([due, pending]));
      yield* seed(
        { accountId: due.accountId, state: "left", requestedAt: T0 - WEEK - 10 },
        { accountId: pending.accountId, state: "left", requestedAt: T0 - 3_600 },
      );
      vi.mocked(notifyAppLeft).mockImplementation((accountId) =>
        accountId === due.accountId ? refused() : Effect.succeed({ closed: true }),
      );

      yield* accountErasure.runLeaveSweeps({ nowMs: T0 * 1_000 });

      expect(
        vi
          .mocked(notifyAppLeft)
          .mock.calls.map(([accountId]) => accountId)
          .toSorted(),
      ).toEqual([due.accountId, pending.accountId].toSorted());
      const jobs = yield* Effect.promise(() =>
        db.select({ profileId: pulseDeletionJobs.profileId }).from(pulseDeletionJobs),
      );
      expect(jobs).toEqual([{ profileId: pending.profileId }]);
      expect(yield* noticeOf(due.accountId)).toBeUndefined();
      expect((yield* noticeOf(pending.accountId))?.sentAt).toBeNull();
      expect(metricPulseEnrollmentNotice).toHaveBeenCalledWith("left", "abandoned");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("hard-deletes even when the notice sweep cannot read the asks", () => {
    const { layer } = createCapturingTestLayer((statement) => {
      if (statement.startsWith('select "account_id" from "pulse_enrollment_notices"')) {
        throw new Error("disk I/O error");
      }
    });
    return Effect.gen(function* () {
      const { db } = yield* Db;
      yield* at(T0);
      const due = job("usr_due", {});
      yield* Effect.promise(() => db.insert(pulseDeletionJobs).values(due));
      yield* seed({ accountId: due.accountId, state: "left", requestedAt: T0 - WEEK - 10 });

      yield* accountErasure.runLeaveSweeps({ nowMs: T0 * 1_000 });

      expect(notifyAppLeft).not.toHaveBeenCalled();
      expect(yield* Effect.promise(() => db.select().from(pulseDeletionJobs))).toEqual([]);
      expect(yield* noticeOf(due.accountId)).toBeUndefined();
    }).pipe(Effect.provide(layer));
  });

  const session = (id: string, expiresAt: number) => ({
    id,
    token: `hash-${id}`,
    osnProfileId: "usr_alice",
    osnSub: "sub",
    expiresAt: moment(expiresAt * 1_000),
    createdAt: moment((T0 - WEEK) * 1_000),
  });

  it.effect("deletes web sessions and revoke marks past their expiry, and keeps the rest", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* at(T0);
      yield* Effect.promise(() =>
        db
          .insert(pulseWebSessions)
          .values([
            session("pws_expired", T0 - 1),
            session("pwr_usr_alice", T0),
            session("pws_live", T0 + 1),
          ]),
      );

      yield* accountErasure.runLeaveSweeps({ nowMs: T0 * 1_000 });

      const left = yield* Effect.promise(() =>
        db.select({ id: pulseWebSessions.id }).from(pulseWebSessions),
      );
      expect(left).toEqual([{ id: "pws_live" }]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "sweeps web sessions on the real clock when it is given no time, as the host calls it",
    () =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        const nowSeconds = Math.floor(nowMs() / 1_000);
        yield* Effect.promise(() =>
          db
            .insert(pulseWebSessions)
            .values([
              session("pws_expired", nowSeconds - 60),
              session("pws_live", nowSeconds + 3_600),
            ]),
        );

        yield* accountErasure.runLeaveSweeps();

        const left = yield* Effect.promise(() =>
          db.select({ id: pulseWebSessions.id }).from(pulseWebSessions),
        );
        expect(left).toEqual([{ id: "pws_live" }]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("hard-deletes even when the web sessions cannot be swept", () => {
    const { layer } = createCapturingTestLayer((statement) => {
      if (
        /^delete from "pulse_web_sessions" where "pulse_web_sessions"."expires_at"/.test(statement)
      ) {
        throw new Error("disk I/O error");
      }
    });
    return Effect.gen(function* () {
      const { db } = yield* Db;
      yield* at(T0);
      yield* Effect.promise(async () => {
        await db.insert(pulseDeletionJobs).values(job("usr_due", {}));
        await db.insert(pulseWebSessions).values(session("pws_expired", T0 - 1));
      });

      yield* accountErasure.runLeaveSweeps({ nowMs: T0 * 1_000 });

      expect(yield* Effect.promise(() => db.select().from(pulseDeletionJobs))).toEqual([]);
      expect(yield* Effect.promise(() => db.select().from(pulseWebSessions))).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });
});
