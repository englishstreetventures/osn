import { it, expect, describe } from "@effect/vitest";
import {
  events,
  eventComms,
  eventLineup,
  eventRsvps,
  eventSeries,
  pulseAccountOnboarding,
  pulseCloseFriends,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseProfileAccounts,
  pulseUsers,
  pulseWebSessions,
  type EnrollmentState,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeEach, vi } from "vitest";

import { iso, moment, nowMs } from "../helpers/time";

vi.mock("../../src/metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/metrics")>()),
  metricPulseEnrollmentNotice: vi.fn(),
  metricPulseAccountDeletionCompleted: vi.fn(),
  metricPulseHostCancelled: vi.fn(),
  metricPulseHostCancelledHardDelete: vi.fn(),
}));
vi.mock("../../src/lib/osn-bridge", () => ({
  notifyAppJoined: vi.fn(),
  notifyAppLeft: vi.fn(),
}));

import { notifyAppJoined, notifyAppLeft } from "../../src/lib/osn-bridge";
import {
  metricPulseAccountDeletionCompleted,
  metricPulseEnrollmentNotice,
  metricPulseHostCancelled,
  metricPulseHostCancelledHardDelete,
} from "../../src/metrics";
import * as accountErasure from "../../src/services/accountErasure";
import { sendPendingEnrollmentNotice } from "../../src/services/enrollmentNotices";
import { createEvent, updateEvent } from "../../src/services/events";
import { cancelSeries, createSeries, getSeries, updateSeries } from "../../src/services/series";
import { webSessionService } from "../../src/services/webSession";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithDb,
  seedEvent,
  statementKinds,
} from "../helpers/db";
import { holdQueries } from "../helpers/held-query";

const ACCOUNT_ID = "acc_pulse_test_account";
const PROFILE_ID = "usr_pulse_test_profile";

beforeEach(() => {
  vi.mocked(metricPulseEnrollmentNotice).mockClear();
  vi.mocked(metricPulseAccountDeletionCompleted).mockClear();
  vi.mocked(metricPulseHostCancelled).mockClear();
  vi.mocked(metricPulseHostCancelledHardDelete).mockClear();
  vi.mocked(notifyAppJoined)
    .mockReset()
    .mockReturnValue(Effect.succeed({ enrolled: true }));
  vi.mocked(notifyAppLeft)
    .mockReset()
    .mockReturnValue(Effect.succeed({ closed: true }));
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

const seedNotice = (accountId: string, state: EnrollmentState, sentAt: number | null = null) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(pulseEnrollmentNotices).values({ accountId, state, requestedAt: 1_000, sentAt }),
    );
  });

const seedPulseData = (): Effect.Effect<{ eventId: string }, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const event = yield* seedEvent({
      title: "Hosted",
      startTime: moment(nowMs() + 86_400_000),
      createdByProfileId: PROFILE_ID,
    });
    yield* Effect.promise(() =>
      db.insert(eventRsvps).values({
        id: "rsvp_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
        eventId: event.id,
        profileId: PROFILE_ID,
        status: "going",
      }),
    );
    yield* Effect.promise(() =>
      db.insert(pulseCloseFriends).values({
        id: "pcf_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
        profileId: PROFILE_ID,
        friendId: "usr_friend_one",
      }),
    );
    yield* Effect.promise(() =>
      db.insert(eventComms).values({
        id: "evtcomm_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12),
        eventId: event.id,
        channel: "email",
        body: "hello",
        sentByProfileId: PROFILE_ID,
        sentAt: moment(),
      }),
    );
    yield* Effect.promise(() =>
      db.insert(pulseUsers).values({ profileId: PROFILE_ID, attendanceVisibility: "connections" }),
    );
    return { eventId: event.id };
  });

describe("pulse account-erasure: requestErasure", () => {
  it.effect(
    "preserves personal Pulse data during grace + flips hosted events into cancellation window",
    () =>
      Effect.gen(function* () {
        yield* seedPulseData();
        const result = yield* accountErasure.requestErasure({
          profileId: PROFILE_ID,
          accountId: ACCOUNT_ID,
        });
        expect(result.newlyScheduled).toBe(true);

        const { db } = yield* Db;
        const rsvps = yield* Effect.promise(() =>
          db.select().from(eventRsvps).where(eq(eventRsvps.profileId, PROFILE_ID)),
        );
        expect(rsvps).toHaveLength(1);
        const cf = yield* Effect.promise(() =>
          db.select().from(pulseCloseFriends).where(eq(pulseCloseFriends.profileId, PROFILE_ID)),
        );
        expect(cf).toHaveLength(1);
        const cm = yield* Effect.promise(() =>
          db.select().from(eventComms).where(eq(eventComms.sentByProfileId, PROFILE_ID)),
        );
        expect(cm).toHaveLength(1);
        const pu = yield* Effect.promise(() =>
          db.select().from(pulseUsers).where(eq(pulseUsers.profileId, PROFILE_ID)),
        );
        expect(pu).toHaveLength(1);

        const ev = yield* Effect.promise(() =>
          db.select().from(events).where(eq(events.createdByProfileId, PROFILE_ID)),
        );
        expect(ev).toHaveLength(1);
        expect(ev[0].status).toBe("cancelled");
        expect(ev[0].cancelledAt).not.toBeNull();
        expect(ev[0].cancellationReason).toBe("host_left");
        expect(ev[0].hardDeleteAt).not.toBeNull();

        const jobs = yield* Effect.promise(() =>
          db.select().from(pulseDeletionJobs).where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
        );
        expect(jobs).toHaveLength(1);
        expect(jobs[0].accountId).toBe(ACCOUNT_ID);
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left", sentAt: null });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("hard-delete sweeper purges personal data after the 7-day grace window", () =>
    Effect.gen(function* () {
      const { eventId } = yield* seedPulseData();
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseAccountOnboarding).values({
          accountId: ACCOUNT_ID,
          interests: '["music"]',
        }),
      );
      yield* Effect.promise(() =>
        db.insert(pulseProfileAccounts).values({
          profileId: PROFILE_ID,
          accountId: ACCOUNT_ID,
        }),
      );
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId: PROFILE_ID,
          accountId: ACCOUNT_ID,
          softDeletedAt: 1_000,
          hardDeleteAt: 2_000,
          reason: "user_request",
        }),
      );
      const r = yield* accountErasure.runHardDeleteSweep({ nowMs: 5_000_000 });
      expect(r.purged).toBe(1);
      const rsvps = yield* Effect.promise(() =>
        db.select().from(eventRsvps).where(eq(eventRsvps.profileId, PROFILE_ID)),
      );
      expect(rsvps).toHaveLength(0);
      const cf = yield* Effect.promise(() =>
        db.select().from(pulseCloseFriends).where(eq(pulseCloseFriends.profileId, PROFILE_ID)),
      );
      expect(cf).toHaveLength(0);
      const pu = yield* Effect.promise(() =>
        db.select().from(pulseUsers).where(eq(pulseUsers.profileId, PROFILE_ID)),
      );
      expect(pu).toHaveLength(0);
      const ob = yield* Effect.promise(() =>
        db
          .select()
          .from(pulseAccountOnboarding)
          .where(eq(pulseAccountOnboarding.accountId, ACCOUNT_ID)),
      );
      expect(ob).toHaveLength(0);
      const pa = yield* Effect.promise(() =>
        db
          .select()
          .from(pulseProfileAccounts)
          .where(eq(pulseProfileAccounts.profileId, PROFILE_ID)),
      );
      expect(pa).toHaveLength(0);
      const jobs = yield* Effect.promise(() =>
        db.select().from(pulseDeletionJobs).where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
      );
      expect(jobs).toHaveLength(0);
      const ev = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, eventId)),
      );
      expect(ev).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("idempotent — second call returns the original schedule", () =>
    Effect.gen(function* () {
      yield* seedPulseData();
      const a = yield* accountErasure.requestErasure({
        profileId: PROFILE_ID,
        accountId: ACCOUNT_ID,
      });
      const b = yield* accountErasure.requestErasure({
        profileId: PROFILE_ID,
        accountId: ACCOUNT_ID,
      });
      expect(b.newlyScheduled).toBe(false);
      expect(b.scheduledFor).toBe(a.scheduledFor);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: two leaves at once", () => {
  it("the second leave to write answers that the first is already pending", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    await run(seedPulseData());

    const write = h.hold(/^update "events"/);
    const second = run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );
    await write.reached;
    await db.insert(pulseDeletionJobs).values({
      profileId: PROFILE_ID,
      accountId: ACCOUNT_ID,
      softDeletedAt: 1_000,
      hardDeleteAt: 9_000,
      reason: "user_request",
    });
    write.release();

    expect(await second).toEqual({
      profileId: PROFILE_ID,
      scheduledFor: 9_000,
      newlyScheduled: false,
      asked: false,
    });
  });
});

describe("pulse account-erasure: the leave notice at the hard delete", () => {
  const NOW_SEC = 5_000;
  const job = (profileId: string, accountId: string, hardDeleteAt = NOW_SEC - 10) => ({
    profileId,
    accountId,
    softDeletedAt: hardDeleteAt - 7 * 86_400,
    hardDeleteAt,
    reason: "user_request",
  });

  it.effect("deletes a left ask with the account's last leave job and keeps every other", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(pulseDeletionJobs)
          .values([
            job("usr_unsettled", "acc_unsettled"),
            job("usr_settled", "acc_settled"),
            job("usr_two_due", "acc_two"),
            job("usr_two_waiting", "acc_two", NOW_SEC + 86_400),
            job("usr_both_a", "acc_both"),
            job("usr_both_b", "acc_both"),
            job("usr_joined", "acc_joined"),
          ]),
      );
      yield* seedNotice("acc_unsettled", "left");
      yield* seedNotice("acc_settled", "left", 1_500);
      yield* seedNotice("acc_two", "left");
      yield* seedNotice("acc_both", "left");
      yield* seedNotice("acc_joined", "joined");

      expect(yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_SEC * 1_000 })).toEqual({
        purged: 6,
      });

      expect(yield* noticeOf("acc_unsettled")).toBeUndefined();
      expect(yield* noticeOf("acc_settled")).toBeUndefined();
      expect(yield* noticeOf("acc_both")).toBeUndefined();
      expect(yield* noticeOf("acc_two")).toMatchObject({ state: "left", sentAt: null });
      expect(yield* noticeOf("acc_joined")).toMatchObject({ state: "joined" });
      expect(vi.mocked(metricPulseEnrollmentNotice).mock.calls).toEqual([
        ["left", "abandoned"],
        ["left", "abandoned"],
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: the leave notice when another write lands mid-sweep", () => {
  const harness = () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    return { db, h, run };
  };
  const now = () => Math.floor(nowMs() / 1_000);

  it("counts the leave it deleted as abandoned, though a new ask lands after the delete", async () => {
    const { db, h, run } = harness();
    await run(seedPulseData());
    const { scheduledFor } = await run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );

    const last = h.hold(/^delete from "pulse_deletion_jobs"/);
    const sweep = run(accountErasure.runHardDeleteSweep({ nowMs: (scheduledFor + 1) * 1_000 }));
    await last.reached;
    await db
      .insert(pulseEnrollmentNotices)
      .values({ accountId: ACCOUNT_ID, state: "joined", requestedAt: now(), sentAt: null });
    last.release();
    await sweep;

    expect(vi.mocked(metricPulseEnrollmentNotice).mock.calls).toEqual([["left", "abandoned"]]);
  });

  it("counts nothing when an account erasure deleted the leave first", async () => {
    const { h, run } = harness();
    await run(seedPulseData());
    const { scheduledFor } = await run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );

    const purge = h.hold(/^delete from "event_rsvps"/);
    const sweep = run(accountErasure.runHardDeleteSweep({ nowMs: (scheduledFor + 1) * 1_000 }));
    await purge.reached;
    await run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    purge.release();
    await sweep;

    expect(await run(noticeOf(ACCOUNT_ID))).toBeUndefined();
    expect(metricPulseEnrollmentNotice).not.toHaveBeenCalled();
  });

  it("keeps the ask of a new leave that lands, after a restore, between the sweep's read and its purge", async () => {
    const { db, h, run } = harness();
    await run(seedPulseData());
    const first = now() + 100;
    await db.insert(pulseDeletionJobs).values({
      profileId: PROFILE_ID,
      accountId: ACCOUNT_ID,
      softDeletedAt: first - 7 * 86_400,
      hardDeleteAt: first,
      reason: "user_request",
    });
    await run(seedNotice(ACCOUNT_ID, "left"));

    const purge = h.hold(/^delete from "event_rsvps"/);
    const sweep = run(accountErasure.runHardDeleteSweep({ nowMs: (first + 1) * 1_000 }));
    await purge.reached;
    expect(await run(accountErasure.cancelErasure(PROFILE_ID))).toMatchObject({ cancelled: true });
    const again = await run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );
    purge.release();
    expect(await sweep).toEqual({ purged: 0 });

    const jobs = await db.select().from(pulseDeletionJobs);
    expect(jobs).toEqual([expect.objectContaining({ hardDeleteAt: again.scheduledFor })]);
    expect(await run(noticeOf(ACCOUNT_ID))).toMatchObject({ state: "left", sentAt: null });
    expect(metricPulseEnrollmentNotice).not.toHaveBeenCalled();
  });
});

describe("pulse account-erasure: one account, two profiles", () => {
  const OTHER_ID = "usr_pulse_test_other";
  const NOW_SEC = 5_000;

  const mapProfiles = (...profileIds: string[]) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(pulseProfileAccounts)
          .values(profileIds.map((profileId) => ({ profileId, accountId: ACCOUNT_ID }))),
      );
    });

  const seedOnboarding = () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseAccountOnboarding).values({ accountId: ACCOUNT_ID, interests: '["music"]' }),
      );
    });

  const seedJob = (profileId: string, hardDeleteAt: number) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId,
          accountId: ACCOUNT_ID,
          softDeletedAt: hardDeleteAt - 7 * 86_400,
          hardDeleteAt,
          reason: "user_request",
        }),
      );
    });

  const onboardingRows = () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.promise(() =>
        db
          .select({ accountId: pulseAccountOnboarding.accountId })
          .from(pulseAccountOnboarding)
          .where(eq(pulseAccountOnboarding.accountId, ACCOUNT_ID)),
      );
    });

  const mappedProfiles = () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.promise(() =>
        db
          .select({ profileId: pulseProfileAccounts.profileId })
          .from(pulseProfileAccounts)
          .where(eq(pulseProfileAccounts.accountId, ACCOUNT_ID)),
      );
      return rows.map((row) => row.profileId).toSorted();
    });

  const leave = (profileId: string) =>
    accountErasure.requestErasure({ profileId, accountId: ACCOUNT_ID });

  const joinSent = () => {
    const called = Promise.withResolvers<void>();
    vi.mocked(notifyAppJoined).mockImplementation((accountId) => {
      if (accountId === ACCOUNT_ID) called.resolve();
      return Effect.succeed({ enrolled: true });
    });
    return called.promise;
  };

  const harness = () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    return { db, h, run };
  };

  it.effect(
    "one profile's leave asks nothing, and its hard delete keeps the account's onboarding",
    () =>
      Effect.gen(function* () {
        yield* mapProfiles(PROFILE_ID, OTHER_ID);
        yield* seedOnboarding();
        yield* seedNotice(ACCOUNT_ID, "joined", 1_500);

        const { scheduledFor, asked } = yield* leave(PROFILE_ID);
        yield* sendPendingEnrollmentNotice(ACCOUNT_ID);

        expect(asked).toBe(false);
        expect(notifyAppLeft).not.toHaveBeenCalled();
        expect(notifyAppJoined).not.toHaveBeenCalled();
        expect(yield* noticeOf(ACCOUNT_ID)).toEqual({
          state: "joined",
          requestedAt: 1_000,
          sentAt: 1_500,
        });

        expect(
          yield* accountErasure.runHardDeleteSweep({ nowMs: (scheduledFor + 1) * 1_000 }),
        ).toEqual({ purged: 1 });
        expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);
        expect(yield* mappedProfiles()).toEqual([OTHER_ID]);
        expect(yield* noticeOf(ACCOUNT_ID)).toEqual({
          state: "joined",
          requestedAt: 1_000,
          sentAt: 1_500,
        });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "the account's last profile to leave asks left, and the last hard delete takes the onboarding row",
    () =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* mapProfiles(PROFILE_ID, OTHER_ID);
        yield* seedOnboarding();
        yield* seedNotice(ACCOUNT_ID, "joined", 1_500);

        expect((yield* leave(PROFILE_ID)).asked).toBe(false);
        yield* sendPendingEnrollmentNotice(ACCOUNT_ID);
        expect(notifyAppLeft).not.toHaveBeenCalled();

        const last = yield* leave(OTHER_ID);
        expect(last.asked).toBe(true);
        yield* sendPendingEnrollmentNotice(ACCOUNT_ID);
        expect(vi.mocked(notifyAppLeft).mock.calls).toEqual([[ACCOUNT_ID]]);
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left", sentAt: null });

        const firstDue = last.scheduledFor - 3_600;
        yield* Effect.promise(() =>
          db
            .update(pulseDeletionJobs)
            .set({ hardDeleteAt: firstDue })
            .where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
        );
        expect(yield* accountErasure.runHardDeleteSweep({ nowMs: firstDue * 1_000 })).toEqual({
          purged: 1,
        });
        expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left", sentAt: null });

        expect(
          yield* accountErasure.runHardDeleteSweep({ nowMs: last.scheduledFor * 1_000 }),
        ).toEqual({ purged: 1 });
        expect(yield* onboardingRows()).toEqual([]);
        expect(yield* noticeOf(ACCOUNT_ID)).toBeUndefined();
        expect(yield* mappedProfiles()).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it("of two leaves at once, the one that writes last sees the other's job and asks left", async () => {
    const { h, run } = harness();
    await run(mapProfiles(PROFILE_ID, OTHER_ID));
    await run(seedNotice(ACCOUNT_ID, "joined", 1_500));

    const jobWrite = h.hold(/^insert into "pulse_deletion_jobs"/);
    const first = run(leave(PROFILE_ID));
    await jobWrite.reached;
    await run(leave(OTHER_ID));
    expect(await run(noticeOf(ACCOUNT_ID))).toEqual({
      state: "joined",
      requestedAt: 1_000,
      sentAt: 1_500,
    });
    jobWrite.release();
    await first;

    const notice = await run(noticeOf(ACCOUNT_ID));
    expect(notice).toMatchObject({ state: "left", sentAt: null });
    expect(notice!.requestedAt).toBeGreaterThan(1_000);
  });

  it.effect(
    "a restore while the other profile's leave stands asks joined and keeps onboarding",
    () =>
      Effect.gen(function* () {
        yield* mapProfiles(PROFILE_ID, OTHER_ID);
        yield* seedOnboarding();
        yield* seedNotice(ACCOUNT_ID, "joined", 1_500);
        yield* leave(PROFILE_ID);
        const last = yield* leave(OTHER_ID);
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left" });

        expect(yield* accountErasure.cancelErasure(PROFILE_ID)).toEqual({
          cancelled: true,
          accountId: ACCOUNT_ID,
        });
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "joined", sentAt: null });

        expect(
          yield* accountErasure.runHardDeleteSweep({ nowMs: last.scheduledFor * 1_000 }),
        ).toEqual({ purged: 1 });
        expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);
        expect(yield* mappedProfiles()).toEqual([PROFILE_ID]);
        expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "joined", sentAt: null });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a profile Pulse had not mapped that leaves and restores still keeps onboarding", () =>
    Effect.gen(function* () {
      yield* mapProfiles(OTHER_ID);
      yield* seedOnboarding();
      yield* seedNotice(ACCOUNT_ID, "joined", 1_500);

      yield* leave(PROFILE_ID);
      expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "joined", sentAt: 1_500 });
      const last = yield* leave(OTHER_ID);
      expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left" });
      expect(yield* accountErasure.cancelErasure(PROFILE_ID)).toMatchObject({ cancelled: true });

      expect(
        yield* accountErasure.runHardDeleteSweep({ nowMs: last.scheduledFor * 1_000 }),
      ).toEqual({ purged: 1 });
      expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);
      expect(yield* mappedProfiles()).toEqual([PROFILE_ID]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "a left ask standing at the last job's hard delete while another profile uses Pulse becomes a join, sent at once",
    () =>
      Effect.gen(function* () {
        yield* mapProfiles(OTHER_ID);
        yield* seedOnboarding();
        yield* seedJob(PROFILE_ID, NOW_SEC - 10);
        yield* seedNotice(ACCOUNT_ID, "left", 1_500);
        const sent = joinSent();

        expect(yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_SEC * 1_000 })).toEqual({
          purged: 1,
        });
        yield* Effect.promise(() => sent);

        expect(yield* noticeOf(ACCOUNT_ID)).toEqual({
          state: "joined",
          requestedAt: NOW_SEC,
          sentAt: null,
        });
        expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);
        expect(metricPulseEnrollmentNotice).not.toHaveBeenCalledWith("left", "abandoned");
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a join that replaces a left asked later than the sweep's clock still asks later", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* mapProfiles(OTHER_ID);
      yield* seedJob(PROFILE_ID, NOW_SEC - 10);
      yield* seedNotice(ACCOUNT_ID, "left");
      yield* Effect.promise(() =>
        db
          .update(pulseEnrollmentNotices)
          .set({ requestedAt: NOW_SEC + 100 })
          .where(eq(pulseEnrollmentNotices.accountId, ACCOUNT_ID)),
      );

      yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_SEC * 1_000 });

      expect(yield* noticeOf(ACCOUNT_ID)).toEqual({
        state: "joined",
        requestedAt: NOW_SEC + 101,
        sentAt: null,
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "leave jobs with no mapping still count: onboarding goes with the account's last job",
    () =>
      Effect.gen(function* () {
        yield* seedOnboarding();
        yield* seedJob(PROFILE_ID, NOW_SEC - 10);
        yield* seedJob(OTHER_ID, NOW_SEC + 86_400);

        expect(yield* accountErasure.runHardDeleteSweep({ nowMs: NOW_SEC * 1_000 })).toEqual({
          purged: 1,
        });
        expect(yield* onboardingRows()).toEqual([{ accountId: ACCOUNT_ID }]);

        expect(
          yield* accountErasure.runHardDeleteSweep({ nowMs: (NOW_SEC + 86_400) * 1_000 }),
        ).toEqual({ purged: 1 });
        expect(yield* onboardingRows()).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it("a restore that lands around the other profile's leave ends joined at that leave's hard delete", async () => {
    const { h, run } = harness();
    await run(mapProfiles(PROFILE_ID, OTHER_ID));
    await run(seedOnboarding());
    await run(seedNotice(ACCOUNT_ID, "joined", 1_500));
    await run(leave(PROFILE_ID));

    const jobDelete = h.hold(/^delete from "pulse_deletion_jobs"/);
    const restore = run(accountErasure.cancelErasure(PROFILE_ID));
    await jobDelete.reached;
    const last = await run(leave(OTHER_ID));
    expect(await run(noticeOf(ACCOUNT_ID))).toMatchObject({ state: "left" });
    jobDelete.release();
    expect(await restore).toMatchObject({ cancelled: true });

    expect(
      await run(accountErasure.runHardDeleteSweep({ nowMs: last.scheduledFor * 1_000 })),
    ).toEqual({ purged: 1 });
    expect(await run(noticeOf(ACCOUNT_ID))).toMatchObject({ state: "joined", sentAt: null });
    expect(await run(onboardingRows())).toEqual([{ accountId: ACCOUNT_ID }]);
  });

  it.effect("a leave that lands after the account's erasure writes no mapping, job or ask", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* accountErasure.purgeAccount(ACCOUNT_ID, [OTHER_ID]);

      expect(yield* leave(PROFILE_ID)).toMatchObject({ newlyScheduled: false, asked: false });

      expect(yield* mappedProfiles()).toEqual([]);
      expect(yield* noticeOf(ACCOUNT_ID)).toBeUndefined();
      expect(
        yield* Effect.promise(() =>
          db.select().from(pulseDeletionJobs).where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
        ),
      ).toEqual([]);
      expect(metricPulseAccountDeletionCompleted).not.toHaveBeenCalledWith("soft", "user");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "the account's erasure deletes its onboarding and every mapping of the account, a profile osn-api no longer lists included",
    () =>
      Effect.gen(function* () {
        yield* mapProfiles(PROFILE_ID, OTHER_ID);
        yield* seedOnboarding();

        yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);

        expect(yield* mappedProfiles()).toEqual([]);
        expect(yield* onboardingRows()).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "an erasure naming no profile still deletes the account's onboarding and mappings",
    () =>
      Effect.gen(function* () {
        yield* mapProfiles(OTHER_ID);
        yield* seedOnboarding();
        yield* seedNotice(ACCOUNT_ID, "joined", 1_500);

        yield* accountErasure.purgeAccount(ACCOUNT_ID, []);

        expect(yield* mappedProfiles()).toEqual([]);
        expect(yield* onboardingRows()).toEqual([]);
        expect(yield* noticeOf(ACCOUNT_ID)).toBeUndefined();
      }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: purgeAccount (full-account fan-out)", () => {
  const DAY = 86_400;
  const soon = () => moment(nowMs() + DAY * 1_000);

  const eventRow = (id: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [row] = yield* Effect.promise(() => db.select().from(events).where(eq(events.id, id)));
      return row;
    });

  const seedSeries = (id: string, createdByProfileId = PROFILE_ID) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const now = moment();
      yield* Effect.promise(() =>
        db.insert(eventSeries).values({
          id,
          title: "Weekly run",
          rrule: "FREQ=WEEKLY",
          dtstart: now,
          materializedThrough: now,
          createdByProfileId,
          createdAt: now,
          updatedAt: now,
        }),
      );
    });

  it.effect(
    "keeps an upcoming hosted event for its guests by default, and erases the person's own data",
    () =>
      Effect.gen(function* () {
        const { eventId } = yield* seedPulseData();
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .insert(pulseAccountOnboarding)
            .values({ accountId: ACCOUNT_ID, interests: '["music"]' }),
        );
        yield* Effect.promise(() =>
          db.insert(pulseProfileAccounts).values({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
        );
        yield* seedNotice(ACCOUNT_ID, "joined");
        const before = Math.floor(nowMs() / 1_000);

        const result = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
        expect(yield* noticeOf(ACCOUNT_ID)).toBeUndefined();

        const kept = yield* eventRow(eventId);
        expect(kept).toMatchObject({ status: "cancelled", cancellationReason: "host_left" });
        expect(kept!.hardDeleteAt).toBeGreaterThanOrEqual(before + 14 * DAY);
        expect(result.kept).toEqual([
          {
            what: "1 event you hosted, shown to its guests as cancelled",
            erasedOn: kept!.hardDeleteAt,
            requestUrl: null,
          },
        ]);
        for (const table of [eventRsvps, eventComms, pulseUsers, pulseCloseFriends]) {
          expect(yield* Effect.promise(() => db.select().from(table))).toEqual([]);
        }
        expect(
          yield* Effect.promise(() =>
            db
              .select()
              .from(pulseAccountOnboarding)
              .where(eq(pulseAccountOnboarding.accountId, ACCOUNT_ID)),
          ),
        ).toEqual([]);
        expect(
          yield* Effect.promise(() =>
            db
              .select()
              .from(pulseProfileAccounts)
              .where(eq(pulseProfileAccounts.profileId, PROFILE_ID)),
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("deletes an event answered delete: on itself, on its series, or for all events", () =>
    Effect.gen(function* () {
      yield* seedSeries("srs_1");
      const own = yield* seedEvent({
        title: "Own",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
      });
      const inSeries = yield* seedEvent({
        title: "In series",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
        seriesId: "srs_1",
      });
      const overridden = yield* seedEvent({
        title: "Overridden",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
        seriesId: "srs_1",
      });
      const byAll = yield* seedEvent({
        title: "By all",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
      });

      const result = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID], {
        answers: {
          [`pulse:event:${own.id}`]: { choice: "delete" },
          "pulse:series:srs_1": { choice: "delete" },
          [`pulse:event:${overridden.id}`]: { choice: "cancel" },
          "pulse:events:all": { choice: "delete" },
        },
      });

      expect(yield* eventRow(own.id)).toBeUndefined();
      expect(yield* eventRow(inSeries.id)).toBeUndefined();
      expect(yield* eventRow(byAll.id)).toBeUndefined();
      expect(yield* eventRow(overridden.id)).toMatchObject({ status: "cancelled", seriesId: null });
      expect(result.kept).toHaveLength(1);
      const { db } = yield* Db;
      expect(yield* Effect.promise(() => db.select().from(eventSeries))).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("an event's series answer comes before the answer for all events", () =>
    Effect.gen(function* () {
      yield* seedSeries("srs_kept");
      const inSeries = yield* seedEvent({
        title: "Weekly",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
        seriesId: "srs_kept",
      });
      const alone = yield* seedEvent({
        title: "Alone",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
      });

      yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID], {
        answers: {
          "pulse:series:srs_kept": { choice: "cancel" },
          "pulse:events:all": { choice: "delete" },
        },
      });

      expect(yield* eventRow(inSeries.id)).toMatchObject({ status: "cancelled" });
      expect(yield* eventRow(alone.id)).toBeUndefined();
    }).pipe(Effect.provide(createTestLayer())),
  );

  const held = () => {
    const { db } = createTestLayerWithDb();
    const queries = holdQueries(db);
    return { ...queries, layer: Layer.succeed(Db, { db: queries.db }) };
  };

  it("deletes, and does not report, a kept event a guest's visit marked finished after the read", async () => {
    const h = held();
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(h.layer)));
    const event = await run(
      seedEvent({ title: "Ends", startTime: soon(), createdByProfileId: PROFILE_ID }),
    );

    const batch = h.hold(/^delete from "event_rsvps"/);
    const purge = run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    await batch.reached;
    await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.update(events).set({ status: "finished" }).where(eq(events.id, event.id)),
        );
      }),
    );
    batch.release();

    expect((await purge).kept).toEqual([]);
    expect(await run(eventRow(event.id))).toBeUndefined();
  });

  it("keeps, and reports, a cancellation made after the read as it was made", async () => {
    const h = held();
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(h.layer)));
    const event = await run(
      seedEvent({ title: "Left", startTime: soon(), createdByProfileId: PROFILE_ID }),
    );
    const leftUntil = Math.floor(nowMs() / 1_000) + 3 * DAY;

    const batch = h.hold(/^delete from "event_rsvps"/);
    const purge = run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    await batch.reached;
    await run(
      Effect.gen(function* () {
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .update(events)
            .set({
              status: "cancelled",
              cancelledAt: 1_000,
              cancellationReason: "host_left",
              hardDeleteAt: leftUntil,
            })
            .where(eq(events.id, event.id)),
        );
      }),
    );
    batch.release();

    expect((await purge).kept).toEqual([
      {
        what: "1 event you hosted, shown to its guests as cancelled",
        erasedOn: leftUntil,
        requestUrl: null,
      },
    ]);
    expect(await run(eventRow(event.id))).toMatchObject({
      status: "cancelled",
      cancelledAt: 1_000,
      hardDeleteAt: leftUntil,
    });
  });

  it("two overlapping erasures of one account both answer the same kept list", async () => {
    const h = held();
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(h.layer)));
    const event = await run(
      seedEvent({ title: "Kept", startTime: soon(), createdByProfileId: PROFILE_ID }),
    );

    const batch = h.hold(/^delete from "event_rsvps"/);
    const first = run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    await batch.reached;
    const second = await run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    const cancelledAt = (await run(eventRow(event.id)))!.cancelledAt;
    batch.release();

    const answered = await first;
    expect(second.kept).toHaveLength(1);
    expect(answered.kept).toEqual(second.kept);
    expect(await run(eventRow(event.id))).toMatchObject({ status: "cancelled", cancelledAt });
  });

  const forItsGuests = {
    status: "cancelled",
    cancellationReason: "host_left",
    seriesId: null,
    scheduled: true,
  };
  for (const [name, options, left] of [
    ["is cancelled for its guests", {}, [forItsGuests]],
    ["is deleted under delete everything", { deleteEverything: true }, []],
  ] as const) {
    it(`an event made after the read ${name}`, async () => {
      const h = held();
      const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
        Effect.runPromise(effect.pipe(Effect.provide(h.layer)));
      const before = Math.floor(nowMs() / 1_000);

      const batch = h.hold(/^delete from "event_rsvps"/);
      const purge = run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID], options));
      await batch.reached;
      await run(seedSeries("srs_late"));
      await run(
        seedEvent({
          title: "Late",
          startTime: soon(),
          createdByProfileId: PROFILE_ID,
          seriesId: "srs_late",
        }),
      );
      batch.release();

      expect((await purge).kept).toHaveLength(left.length);
      const rows = await h.db.select().from(events);
      expect(
        rows.map((row) => ({
          status: row.status,
          cancellationReason: row.cancellationReason,
          seriesId: row.seriesId,
          scheduled: (row.hardDeleteAt ?? 0) >= before + 14 * DAY,
        })),
      ).toEqual(left);
      expect(await h.db.select().from(eventSeries)).toEqual([]);
    });
  }

  it("schedules an event the organiser cancelled after the read, and keeps their cancellation", async () => {
    const h = held();
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(h.layer)));
    await run(seedSeries("srs_1"));
    const event = await run(
      seedEvent({
        title: "Off",
        startTime: soon(),
        createdByProfileId: PROFILE_ID,
        seriesId: "srs_1",
      }),
    );

    const batch = h.hold(/^delete from "event_rsvps"/);
    const purge = run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    await batch.reached;
    await run(updateEvent(event.id, { status: "cancelled" }, PROFILE_ID));
    batch.release();

    const [kept] = (await purge).kept;
    expect(await run(eventRow(event.id))).toMatchObject({
      status: "cancelled",
      cancellationReason: "organiser",
      hardDeleteAt: kept!.erasedOn,
      seriesId: null,
    });
  });

  it.effect("under delete everything deletes every hosted event and keeps nothing", () =>
    Effect.gen(function* () {
      const { eventId } = yield* seedPulseData();
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(eventLineup).values({
          id: "lnp_1",
          eventId,
          artistName: "DJ Test",
          role: "headliner",
          slotStart: moment(),
          slotEnd: moment(nowMs() + 3_600_000),
        }),
      );
      const result = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID], {
        answers: { [`pulse:event:${eventId}`]: { choice: "cancel" } },
        deleteEverything: true,
      });
      expect(yield* eventRow(eventId)).toBeUndefined();
      expect(yield* Effect.promise(() => db.select().from(eventLineup))).toEqual([]);
      expect(result.kept).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("deletes finished and cancelled hosted events whatever the answers", () =>
    Effect.gen(function* () {
      const finished = yield* seedEvent({
        title: "Done",
        startTime: moment(nowMs() - DAY * 1_000),
        status: "finished",
        createdByProfileId: PROFILE_ID,
      });
      const cancelled = yield* seedEvent({
        title: "Off",
        startTime: soon(),
        status: "cancelled",
        createdByProfileId: PROFILE_ID,
      });
      const result = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
      expect(yield* eventRow(finished.id)).toBeUndefined();
      expect(yield* eventRow(cancelled.id)).toBeUndefined();
      expect(result.kept).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("leaves another host's events and series alone", () =>
    Effect.gen(function* () {
      yield* seedSeries("srs_other", "usr_other");
      const theirs = yield* seedEvent({
        title: "Theirs",
        startTime: soon(),
        createdByProfileId: "usr_other",
        seriesId: "srs_other",
      });
      yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID], { deleteEverything: true });
      expect(yield* eventRow(theirs.id)).toMatchObject({
        status: "upcoming",
        seriesId: "srs_other",
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("deletes the person's web sessions and the mark their last revoke left", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* webSessionService.revokeAllForProfiles([PROFILE_ID]);
      yield* Effect.promise(() =>
        db.insert(pulseWebSessions).values({
          id: "pws_1",
          token: "hash-1",
          osnProfileId: PROFILE_ID,
          osnSub: "sub",
          expiresAt: moment(nowMs() + DAY * 1_000),
          createdAt: moment(),
        }),
      );
      expect(yield* Effect.promise(() => db.select().from(pulseWebSessions))).toHaveLength(2);
      yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
      expect(yield* Effect.promise(() => db.select().from(pulseWebSessions))).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a repeat writes nothing and answers the same kept list", () =>
    Effect.gen(function* () {
      yield* seedPulseData();
      const first = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
      expect(first.alreadyProcessed).toBe(false);
      const second = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
      expect(second.alreadyProcessed).toBe(true);
      expect(second.purged).toBe(0);
      expect(second.kept).toEqual(first.kept);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("answers one kept item for a long series, within the contract's bound", () =>
    Effect.gen(function* () {
      yield* seedSeries("srs_long");
      for (let i = 0; i < 260; i += 1) {
        yield* seedEvent({
          title: `Week ${i}`,
          startTime: moment(nowMs() + (i + 1) * 7 * DAY * 1_000),
          createdByProfileId: PROFILE_ID,
          seriesId: "srs_long",
        });
      }
      const result = yield* accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]);
      expect(result.kept).toHaveLength(1);
      expect(result.kept[0]!.what).toBe(
        "260 events you hosted, shown to their guests as cancelled",
      );
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("idempotent on empty profileIds", () =>
    Effect.gen(function* () {
      yield* seedNotice(ACCOUNT_ID, "joined", 1_500);
      const r = yield* accountErasure.purgeAccount(ACCOUNT_ID, []);
      expect(r.purged).toBe(0);
      expect(r.kept).toEqual([]);
      expect(yield* noticeOf(ACCOUNT_ID)).toBeUndefined();
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: previewDeletion", () => {
  const DELETES_AT = 1_900_000_000;
  const soon = (days: number) => moment(nowMs() + days * 86_400_000);

  it.effect(
    "lists one action per series and per other upcoming event, soonest first, cancel by default",
    () =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        const now = moment();
        yield* Effect.promise(() =>
          db.insert(eventSeries).values({
            id: "srs_1",
            title: "Weekly run",
            rrule: "FREQ=WEEKLY",
            dtstart: now,
            materializedThrough: now,
            createdByProfileId: PROFILE_ID,
            createdAt: now,
            updatedAt: now,
          }),
        );
        const picnic = yield* seedEvent({
          title: "Picnic",
          startTime: soon(1),
          createdByProfileId: PROFILE_ID,
        });
        yield* seedEvent({
          title: "Run 1",
          startTime: soon(2),
          createdByProfileId: PROFILE_ID,
          seriesId: "srs_1",
        });
        yield* seedEvent({
          title: "Run 2",
          startTime: soon(9),
          createdByProfileId: PROFILE_ID,
          seriesId: "srs_1",
        });
        yield* seedEvent({
          title: "Old",
          startTime: soon(-1),
          status: "finished",
          createdByProfileId: PROFILE_ID,
        });
        yield* seedEvent({
          title: "Off",
          startTime: soon(3),
          status: "cancelled",
          createdByProfileId: PROFILE_ID,
        });
        yield* seedEvent({
          title: "Not mine",
          startTime: soon(1),
          createdByProfileId: "usr_other",
        });

        const actions = yield* accountErasure.previewDeletion([PROFILE_ID], DELETES_AT);

        expect(actions.map((a) => [a.id, a.label])).toEqual([
          [`pulse:event:${picnic.id}`, `You host "Picnic", starting ${iso(soon(1)).slice(0, 10)}.`],
          ["pulse:series:srs_1", 'You host 2 upcoming events of "Weekly run".'],
        ]);
        for (const action of actions) {
          expect(action.defaultChoice).toBe("cancel");
          expect(action.choices.map((c) => [c.choice, c.erasedOn])).toEqual([
            ["cancel", DELETES_AT + 14 * 86_400],
            ["delete", null],
          ]);
        }
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("lists nothing for a profile that hosts nothing", () =>
    Effect.gen(function* () {
      yield* seedEvent({ title: "Not mine", startTime: soon(1), createdByProfileId: "usr_other" });
      expect(yield* accountErasure.previewDeletion([PROFILE_ID], DELETES_AT)).toEqual([]);
      expect(yield* accountErasure.previewDeletion([], DELETES_AT)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("reads at most 101 rows, one per series or other event, however many events the host holds", async () => {
    const { layer, captured } = createCapturingTestLayer();
    await Effect.runPromise(
      Effect.gen(function* () {
        for (let i = 0; i < 120; i += 1) {
          yield* seedEvent({
            title: `E${i}`,
            startTime: soon(i + 1),
            createdByProfileId: PROFILE_ID,
          });
        }
        captured.length = 0;
        const actions = yield* accountErasure.previewDeletion([PROFILE_ID], DELETES_AT);
        expect(actions.map((a) => a.label)).toEqual(["You host 120 upcoming events."]);
      }).pipe(Effect.provide(layer)),
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]!.sql).toMatch(/group by .* limit \?$/);
    expect(captured[0]!.params.at(-1)).toBe(101);
  });

  it.effect("lists 100 events as 100 actions", () =>
    Effect.gen(function* () {
      for (let i = 0; i < 100; i += 1) {
        yield* seedEvent({
          title: `E${i}`,
          startTime: soon(i + 1),
          createdByProfileId: PROFILE_ID,
        });
      }
      const actions = yield* accountErasure.previewDeletion([PROFILE_ID], DELETES_AT);
      expect(actions).toHaveLength(100);
      expect(actions.every((a) => a.id.startsWith("pulse:event:"))).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("past 100 actions, lists one action for every upcoming event", () =>
    Effect.gen(function* () {
      for (let i = 0; i < 101; i += 1) {
        yield* seedEvent({
          title: `E${i}`,
          startTime: soon(i + 1),
          createdByProfileId: PROFILE_ID,
        });
      }
      const actions = yield* accountErasure.previewDeletion([PROFILE_ID], DELETES_AT);
      expect(actions.map((a) => [a.id, a.label])).toEqual([
        ["pulse:events:all", "You host 101 upcoming events."],
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: cancellation + sweepers", () => {
  it.effect("cancelErasure restores cancelled events still inside their window", () =>
    Effect.gen(function* () {
      yield* seedPulseData();
      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      const asked = yield* noticeOf(ACCOUNT_ID);
      const cancelled = yield* accountErasure.cancelErasure(PROFILE_ID);
      expect(cancelled).toEqual({ cancelled: true, accountId: ACCOUNT_ID });
      const restored = yield* noticeOf(ACCOUNT_ID);
      expect(restored).toMatchObject({ state: "joined", sentAt: null });
      expect(restored!.requestedAt).toBeGreaterThan(asked!.requestedAt);
      const { db } = yield* Db;
      const ev = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.createdByProfileId, PROFILE_ID)),
      );
      expect(ev[0].cancelledAt).toBeNull();
      expect(ev[0].status).toBe("upcoming");
      expect(ev[0].cancellationReason).toBeNull();
      expect(ev[0].hardDeleteAt).toBeNull();
      const edited = yield* updateEvent(ev[0].id, { title: "Back" }, PROFILE_ID);
      expect(edited.title).toBe("Back");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("a leave cancel that lands as the account erasure runs leaves the erasure's kept event cancelled", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const layer = Layer.succeed(Db, { db: h.db });
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(layer)));
    const now = Math.floor(nowMs() / 1_000);
    const event = await run(
      seedEvent({
        title: "Kept",
        startTime: moment(nowMs() + 86_400_000),
        createdByProfileId: PROFILE_ID,
      }),
    );
    await db.insert(pulseDeletionJobs).values({
      profileId: PROFILE_ID,
      accountId: ACCOUNT_ID,
      softDeletedAt: now,
      hardDeleteAt: now + 7 * 86_400,
      reason: "user_request",
    });

    const write = h.hold(/^update "events"/);
    const cancel = run(accountErasure.cancelErasure(PROFILE_ID));
    await write.reached;
    const purged = await run(accountErasure.purgeAccount(ACCOUNT_ID, [PROFILE_ID]));
    expect(purged.kept).toHaveLength(1);
    write.release();
    await cancel;

    const [row] = await db.select().from(events).where(eq(events.id, event.id));
    expect(row).toMatchObject({ status: "cancelled", cancellationReason: "host_left" });
    expect(row!.hardDeleteAt).toBe(purged.kept[0]!.erasedOn);
  });

  it.effect("cancelErasure refuses once the job's hard-delete date has passed", () =>
    Effect.gen(function* () {
      yield* seedPulseData();
      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      const { db } = yield* Db;
      const past = Math.floor(nowMs() / 1_000) - 10;
      yield* Effect.promise(() =>
        db
          .update(pulseDeletionJobs)
          .set({ hardDeleteAt: past })
          .where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
      );

      expect(yield* accountErasure.cancelErasure(PROFILE_ID)).toEqual({ cancelled: false });
      expect(yield* noticeOf(ACCOUNT_ID)).toMatchObject({ state: "left" });
      expect(yield* accountErasure.cancelErasure("usr_never_left")).toEqual({ cancelled: false });
      expect(yield* Effect.promise(() => db.select().from(pulseEnrollmentNotices))).toHaveLength(1);

      const jobs = yield* Effect.promise(() =>
        db.select().from(pulseDeletionJobs).where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
      );
      expect(jobs).toHaveLength(1);
      const [ev] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.createdByProfileId, PROFILE_ID)),
      );
      expect(ev).toMatchObject({ status: "cancelled", cancellationReason: "host_left" });
      expect(ev!.hardDeleteAt).not.toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("a cancel whose job reaches its hard-delete date before the writes run changes nothing", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    await run(seedPulseData());
    await run(accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }));

    const write = h.hold(/^update "events"/);
    const cancel = run(accountErasure.cancelErasure(PROFILE_ID));
    await write.reached;
    await db
      .update(pulseDeletionJobs)
      .set({ hardDeleteAt: Math.floor(nowMs() / 1_000) - 1 })
      .where(eq(pulseDeletionJobs.profileId, PROFILE_ID));
    write.release();
    expect(await cancel).toEqual({ cancelled: false });

    expect(
      await db.select().from(pulseDeletionJobs).where(eq(pulseDeletionJobs.profileId, PROFILE_ID)),
    ).toHaveLength(1);
    const [ev] = await db.select().from(events).where(eq(events.createdByProfileId, PROFILE_ID));
    expect(ev).toMatchObject({ status: "cancelled", cancellationReason: "host_left" });
    expect(await run(noticeOf(ACCOUNT_ID))).toMatchObject({ state: "left" });
  });

  it("a cancel that lands between the hard-delete sweep's read and its purge keeps the person's data", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    await run(seedPulseData());
    const { scheduledFor } = await run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );

    const purge = h.hold(/^delete from "event_rsvps"/);
    const sweep = run(accountErasure.runHardDeleteSweep({ nowMs: (scheduledFor + 1) * 1_000 }));
    await purge.reached;
    expect(await run(accountErasure.cancelErasure(PROFILE_ID))).toEqual({
      cancelled: true,
      accountId: ACCOUNT_ID,
    });
    purge.release();
    expect(await sweep).toEqual({ purged: 0 });
    expect(metricPulseAccountDeletionCompleted).not.toHaveBeenCalledWith("hard", "sweeper");

    expect(
      await db.select().from(eventRsvps).where(eq(eventRsvps.profileId, PROFILE_ID)),
    ).toHaveLength(1);
    expect(
      await db.select().from(pulseUsers).where(eq(pulseUsers.profileId, PROFILE_ID)),
    ).toHaveLength(1);
    expect(
      await db.select().from(pulseCloseFriends).where(eq(pulseCloseFriends.profileId, PROFILE_ID)),
    ).toHaveLength(1);
    expect(await run(noticeOf(ACCOUNT_ID))).toMatchObject({ state: "joined", sentAt: null });
    expect(metricPulseEnrollmentNotice).not.toHaveBeenCalled();
  });

  it("a cancel the hard-delete sweep beats to the job answers that nothing was cancelled", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    await run(seedPulseData());
    const { scheduledFor } = await run(
      accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID }),
    );

    const write = h.hold(/^update "events"/);
    const cancel = run(accountErasure.cancelErasure(PROFILE_ID));
    await write.reached;
    await run(accountErasure.runHardDeleteSweep({ nowMs: (scheduledFor + 1) * 1_000 }));
    write.release();

    expect(await cancel).toEqual({ cancelled: false });
    expect(await run(noticeOf(ACCOUNT_ID))).toBeUndefined();
  });

  it.effect("event-cancellation sweeper hard-deletes events past hardDeleteAt", () =>
    Effect.gen(function* () {
      yield* seedPulseData();
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({ cancelledAt: 1_000, hardDeleteAt: 2_000, cancellationReason: "host_left" })
          .where(eq(events.createdByProfileId, PROFILE_ID)),
      );
      const r = yield* accountErasure.runEventCancellationSweep({ nowMs: 5_000_000 });
      expect(r.purged).toBe(1);
      const remaining = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.createdByProfileId, PROFILE_ID)),
      );
      expect(remaining).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: events the host had already cancelled", () => {
  const hostedCancelled = () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const event = yield* seedEvent({
        title: "Called off",
        startTime: moment(nowMs() + 86_400_000),
        createdByProfileId: PROFILE_ID,
      });
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({ status: "cancelled", cancelledAt: 1_000, cancellationReason: "organiser" })
          .where(eq(events.id, event.id)),
      );
      return event.id;
    });

  const row = (id: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [r] = yield* Effect.promise(() => db.select().from(events).where(eq(events.id, id)));
      return r;
    });

  it.effect(
    "requestErasure schedules the host's own cancelled events and cancelErasure unschedules them",
    () =>
      Effect.gen(function* () {
        const id = yield* hostedCancelled();
        const { eventId: liveId } = yield* seedPulseData();
        const before = Math.floor(nowMs() / 1_000);
        yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
        const after = Math.floor(nowMs() / 1_000);
        const scheduled = yield* row(id);
        const hostLeft = yield* row(liveId);
        expect(hostLeft.cancellationReason).toBe("host_left");
        expect(scheduled.hardDeleteAt).toBe(hostLeft.hardDeleteAt);
        expect(scheduled.hardDeleteAt).toBeGreaterThanOrEqual(
          before + accountErasure.EVENT_CANCELLATION_WINDOW_SECONDS,
        );
        expect(scheduled.hardDeleteAt).toBeLessThanOrEqual(
          after + accountErasure.EVENT_CANCELLATION_WINDOW_SECONDS,
        );
        expect(scheduled.cancellationReason).toBe("organiser");
        expect(scheduled.cancelledAt).toBe(1_000);

        yield* accountErasure.cancelErasure(PROFILE_ID);
        const kept = yield* row(id);
        expect(kept.hardDeleteAt).toBeNull();
        expect(kept.status).toBe("cancelled");
        expect(kept.cancellationReason).toBe("organiser");
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "the event-cancellation sweeper deletes the host's own cancelled events after the window",
    () =>
      Effect.gen(function* () {
        const id = yield* hostedCancelled();
        yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
        const scheduled = yield* row(id);
        yield* accountErasure.runEventCancellationSweep({ nowMs: nowMs() });
        expect((yield* row(id))?.id).toBe(id);
        yield* accountErasure.runEventCancellationSweep({
          nowMs: (scheduled.hardDeleteAt! - 1) * 1_000,
        });
        expect((yield* row(id))?.id).toBe(id);
        yield* accountErasure.runEventCancellationSweep({
          nowMs: (scheduled.hardDeleteAt! + 1) * 1_000,
        });
        expect(yield* row(id)).toBeUndefined();
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("requestErasure and cancelErasure leave another host's cancelled events alone", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* seedPulseData();
      yield* hostedCancelled();
      const seedOther = (values: Partial<typeof events.$inferInsert>) =>
        Effect.gen(function* () {
          const event = yield* seedEvent({
            title: "Someone else's",
            startTime: moment(nowMs() + 86_400_000),
            createdByProfileId: "usr_other",
          });
          yield* Effect.promise(() =>
            db
              .update(events)
              .set({ status: "cancelled", cancelledAt: 1_000, ...values })
              .where(eq(events.id, event.id)),
          );
          return event.id;
        });
      const otherOwn = yield* seedOther({ cancellationReason: "organiser", hardDeleteAt: null });
      const otherLeaving = yield* seedOther({
        cancellationReason: "host_left",
        hardDeleteAt: 9_999_999_999,
      });

      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      expect((yield* row(otherOwn)).hardDeleteAt).toBeNull();

      yield* accountErasure.cancelErasure(PROFILE_ID);
      const own = yield* row(otherOwn);
      expect(own.status).toBe("cancelled");
      expect(own.cancellationReason).toBe("organiser");
      expect(own.hardDeleteAt).toBeNull();
      const leaving = yield* row(otherLeaving);
      expect(leaving.status).toBe("cancelled");
      expect(leaving.cancelledAt).toBe(1_000);
      expect(leaving.cancellationReason).toBe("host_left");
      expect(leaving.hardDeleteAt).toBe(9_999_999_999);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("cancelErasure keeps a series-cancelled instance cancelled", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { eventId } = yield* seedPulseData();
      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      yield* Effect.promise(() =>
        db.update(events).set({ cancellationReason: "organiser" }).where(eq(events.id, eventId)),
      );
      yield* accountErasure.cancelErasure(PROFILE_ID);
      const r = yield* row(eventId);
      expect(r.status).toBe("cancelled");
      expect(r.cancellationReason).toBe("organiser");
      expect(r.hardDeleteAt).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: one pass over the host's events", () => {
  it.effect("requestErasure cancels and schedules the host's events in one UPDATE", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const { db } = yield* Db;
      const { eventId: liveId } = yield* seedPulseData();
      const ownCancel = yield* seedEvent({
        title: "Called off",
        startTime: moment(nowMs() + 86_400_000),
        createdByProfileId: PROFILE_ID,
      });
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({ status: "cancelled", cancelledAt: 1_000, cancellationReason: "organiser" })
          .where(eq(events.id, ownCancel.id)),
      );
      const finished = yield* seedEvent({
        title: "Done",
        startTime: moment(nowMs() - 2 * 86_400_000),
        createdByProfileId: PROFILE_ID,
        status: "finished",
      });
      captured.length = 0;
      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      const eventWrites = captured.filter((c) => /^update "events"/i.test(c.sql.trimStart()));
      expect(eventWrites).toHaveLength(1);
      expect(statementKinds(captured)).toEqual([
        "select",
        "update",
        "update",
        "insert",
        "insert",
        "insert",
        "delete",
      ]);
      expect(vi.mocked(metricPulseHostCancelled).mock.calls).toEqual([["ok", 2]]);

      const read = (id: string) =>
        Effect.promise(() => db.select().from(events).where(eq(events.id, id))).pipe(
          Effect.map((rows) => rows[0]!),
        );
      const live = yield* read(liveId);
      expect(live.status).toBe("cancelled");
      expect(live.cancellationReason).toBe("host_left");
      expect(live.cancelledAt).toBeTypeOf("number");
      const own = yield* read(ownCancel.id);
      expect(own.status).toBe("cancelled");
      expect(own.cancellationReason).toBe("organiser");
      expect(own.cancelledAt).toBe(1_000);
      expect(own.hardDeleteAt).toBe(live.hardDeleteAt);
      const done = yield* read(finished.id);
      expect(done.status).toBe("finished");
      expect(done.hardDeleteAt).toBeNull();
    }).pipe(Effect.provide(layer));
  });

  it.effect("cancelErasure unschedules a host-left event whose status moved off cancelled", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { eventId } = yield* seedPulseData();
      yield* accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
      yield* Effect.promise(() =>
        db.update(events).set({ status: "ongoing" }).where(eq(events.id, eventId)),
      );
      yield* accountErasure.cancelErasure(PROFILE_ID);
      const [r] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, eventId)),
      );
      expect(r!.hardDeleteAt).toBeNull();
      expect(r!.cancellationReason).toBeNull();
      expect(r!.cancelledAt).toBeNull();
      expect(r!.status).toBe("upcoming");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("pulse account-erasure: the event-cancellation sweep", () => {
  const NOW_SEC = 5_000;

  const seedDue = (count: number) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      for (let i = 0; i < count; i += 1) {
        const event = yield* seedEvent({
          title: `E${i}`,
          startTime: moment(nowMs() + 86_400_000),
          status: "cancelled",
          createdByProfileId: PROFILE_ID,
        });
        yield* Effect.promise(async () => {
          await db.insert(eventRsvps).values({
            id: `rsvp_${event.id}`,
            eventId: event.id,
            profileId: "usr_guest",
          });
          await db
            .update(events)
            .set({ hardDeleteAt: 2_000, cancellationReason: "host_left" })
            .where(eq(events.id, event.id));
        });
      }
    });

  it("leaves an event a restore brought back after the read, with its replies", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    await run(seedDue(2));

    const purge = h.hold(/^delete from "event_rsvps"/);
    const sweep = run(accountErasure.runEventCancellationSweep({ nowMs: NOW_SEC * 1_000 }));
    await purge.reached;
    const [back] = await db.select().from(events);
    await db
      .update(events)
      .set({ status: "upcoming", hardDeleteAt: null, cancellationReason: null })
      .where(eq(events.id, back!.id));
    purge.release();

    expect(await sweep).toEqual({ purged: 1 });
    expect(vi.mocked(metricPulseHostCancelledHardDelete).mock.calls).toEqual([["ok", 1]]);
    expect((await db.select().from(events)).map((e) => e.id)).toEqual([back!.id]);
    expect((await db.select().from(eventRsvps)).map((r) => r.eventId)).toEqual([back!.id]);
  });

  it.effect("deletes every due event with the same few statements, however many there are", () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      yield* seedDue(30);
      captured.length = 0;
      const swept = yield* accountErasure.runEventCancellationSweep({ nowMs: NOW_SEC * 1_000 });
      expect(swept).toEqual({ purged: 30 });
      expect(statementKinds(captured)).toEqual([
        "select",
        "delete",
        "delete",
        "delete",
        "delete",
        "delete",
      ]);
      captured.length = 0;
      const again = yield* accountErasure.runEventCancellationSweep({ nowMs: NOW_SEC * 1_000 });
      expect(again).toEqual({ purged: 0 });
      expect(statementKinds(captured)).toEqual(["select"]);
    }).pipe(Effect.provide(layer));
  });
});

describe("pulse account-erasure: the host's series", () => {
  const HOST = { createdByProfileId: PROFILE_ID, createdByName: "Host", createdByAvatar: null };
  const DAY = 86_400_000;
  const make = (title: string, creator = HOST) =>
    createSeries({ title, rrule: "FREQ=WEEKLY;COUNT=2", dtstart: iso(nowMs() + 2 * DAY) }, creator);
  const leave = accountErasure.requestErasure({ profileId: PROFILE_ID, accountId: ACCOUNT_ID });
  const statusOf = (id: string) => Effect.map(getSeries(id), (series) => series.status);
  const eventsOf = (seriesId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      return yield* Effect.promise(async () =>
        db.select().from(events).where(eq(events.seriesId, seriesId)).orderBy(events.startTime),
      );
    });
  const sweepAll = Effect.gen(function* () {
    const { db } = yield* Db;
    const [job] = yield* Effect.promise(async () => db.select().from(pulseDeletionJobs));
    yield* accountErasure.runHardDeleteSweep({ nowMs: job!.hardDeleteAt * 1_000 });
    const scheduled = yield* Effect.promise(async () => db.select().from(events));
    const last = Math.max(...scheduled.map((e) => e.hardDeleteAt ?? 0));
    yield* accountErasure.runEventCancellationSweep({ nowMs: last * 1_000 });
  });

  it.effect("a leave cancels it, and it goes with the last of its events", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* make("Run club");
      const theirs = yield* make("Theirs", { ...HOST, createdByProfileId: "usr_other" });
      const left = yield* leave;
      expect(yield* statusOf(series.id)).toBe("cancelled");
      expect(yield* statusOf(theirs.series.id)).toBe("active");

      yield* accountErasure.runHardDeleteSweep({ nowMs: left.scheduledFor * 1_000 });
      const instances = yield* eventsOf(series.id);
      expect(instances).toHaveLength(2);
      const soonest = instances[0]!.hardDeleteAt!;
      yield* Effect.promise(async () =>
        db
          .update(events)
          .set({ hardDeleteAt: soonest + 60 })
          .where(eq(events.id, instances[1]!.id)),
      );
      yield* accountErasure.runEventCancellationSweep({ nowMs: soonest * 1_000 });
      expect(yield* eventsOf(series.id)).toHaveLength(1);
      expect(yield* statusOf(series.id)).toBe("cancelled");
      yield* accountErasure.runEventCancellationSweep({ nowMs: (soonest + 60) * 1_000 });

      const rest = yield* Effect.promise(async () => db.select().from(eventSeries));
      expect(rest.map((r) => r.id)).toEqual([theirs.series.id]);
      expect(yield* eventsOf(theirs.series.id)).toHaveLength(2);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a series and an event made while the leave is pending go as the others do", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* leave;
      const { series } = yield* make("Made after leaving");
      const alone = yield* createEvent(
        { title: "Alone", startTime: iso(nowMs() + 30 * DAY) },
        HOST,
      );
      const [job] = yield* Effect.promise(async () => db.select().from(pulseDeletionJobs));
      vi.mocked(metricPulseHostCancelled).mockClear();
      yield* accountErasure.runHardDeleteSweep({ nowMs: job!.hardDeleteAt * 1_000 });

      expect(yield* statusOf(series.id)).toBe("cancelled");
      expect(vi.mocked(metricPulseHostCancelled).mock.calls).toEqual([["ok", 3]]);
      const made = yield* Effect.promise(async () => db.select().from(events));
      expect(made.map((e) => e.id)).toContain(alone.id);
      for (const event of made) {
        expect(event).toMatchObject({
          status: "cancelled",
          cancellationReason: "host_left",
          hardDeleteAt: job!.hardDeleteAt + accountErasure.EVENT_CANCELLATION_WINDOW_SECONDS,
        });
      }
      yield* accountErasure.runEventCancellationSweep({ nowMs: made[0]!.hardDeleteAt! * 1_000 });
      expect(yield* Effect.promise(async () => db.select().from(events))).toEqual([]);
      expect(yield* Effect.promise(async () => db.select().from(eventSeries))).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "a series with no event goes at the hard delete, and one with a finished event stays",
    () =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        const empty = yield* make("Empty");
        const run = yield* make("Ran once");
        yield* Effect.promise(async () => {
          await db.delete(events).where(eq(events.seriesId, empty.series.id));
          await db
            .update(events)
            .set({ status: "finished" })
            .where(eq(events.id, run.instances[0]!.id));
        });
        yield* leave;
        yield* sweepAll;
        const rest = yield* Effect.promise(async () => db.select().from(eventSeries));
        expect(rest.map((r) => [r.id, r.status])).toEqual([[run.series.id, "cancelled"]]);
        expect((yield* eventsOf(run.series.id)).map((e) => e.status)).toEqual(["finished"]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a restore opens it again with its events", () =>
    Effect.gen(function* () {
      const { series } = yield* make("Run club");
      yield* leave;
      expect((yield* accountErasure.cancelErasure(PROFILE_ID)).cancelled).toBe(true);
      expect(yield* statusOf(series.id)).toBe("active");
      expect((yield* eventsOf(series.id)).map((e) => e.status)).toEqual(["upcoming", "upcoming"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("a restore that lands after the hard-delete sweep's read keeps every series and event", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    const { series } = await run(make("Run club"));
    const empty = await run(make("Empty"));
    await db.delete(events).where(eq(events.seriesId, empty.series.id));
    const { scheduledFor } = await run(leave);
    vi.mocked(metricPulseHostCancelled).mockClear();

    const purge = h.hold(/^update "events"/);
    const sweep = run(accountErasure.runHardDeleteSweep({ nowMs: scheduledFor * 1_000 }));
    await purge.reached;
    expect((await run(accountErasure.cancelErasure(PROFILE_ID))).cancelled).toBe(true);
    purge.release();

    expect(await sweep).toEqual({ purged: 0 });
    expect(metricPulseHostCancelled).not.toHaveBeenCalled();
    expect(await run(statusOf(series.id))).toBe("active");
    expect((await run(eventsOf(series.id))).map((e) => e.status)).toEqual(["upcoming", "upcoming"]);
    expect(await db.select().from(eventSeries)).toHaveLength(2);
  });

  const startFirst = (seriesId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const [first] = yield* eventsOf(seriesId);
      yield* Effect.promise(async () =>
        db
          .update(events)
          .set({ startTime: moment(nowMs() - 3_600_000), status: "ongoing" })
          .where(eq(events.id, first!.id)),
      );
    });

  it.effect(
    "a restore keeps closed a series the host had cancelled, though an event comes back",
    () =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        const { series } = yield* make("Run club");
        yield* startFirst(series.id);
        expect(yield* cancelSeries(series.id, PROFILE_ID)).toEqual({ cancelled: 1 });
        yield* Effect.promise(async () =>
          db
            .update(eventSeries)
            .set({ updatedAt: moment(nowMs() - DAY) })
            .where(eq(eventSeries.id, series.id)),
        );
        yield* leave;
        yield* accountErasure.cancelErasure(PROFILE_ID);
        expect(yield* statusOf(series.id)).toBe("cancelled");
        expect((yield* eventsOf(series.id)).map((e) => e.status)).toEqual([
          "upcoming",
          "cancelled",
        ]);
      }).pipe(Effect.provide(createTestLayer())),
  );

  const frozen = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(moment("2030-06-15T12:00:00Z").epochMilliseconds);
      return effect;
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())));

  it.effect("a restore keeps closed a series the host cancelled in the second of the leave", () =>
    Effect.gen(function* () {
      const { series } = yield* make("Run club");
      yield* startFirst(series.id);
      yield* leave;
      expect(yield* cancelSeries(series.id, PROFILE_ID)).toEqual({ cancelled: 1 });
      expect(yield* cancelSeries(series.id, PROFILE_ID)).toEqual({ cancelled: 0 });
      yield* accountErasure.cancelErasure(PROFILE_ID);
      expect(yield* statusOf(series.id)).toBe("cancelled");
      expect((yield* eventsOf(series.id)).map((e) => e.status)).toEqual(["upcoming", "cancelled"]);
    }).pipe(frozen, Effect.provide(createTestLayer())),
  );

  it.effect(
    "a restore keeps closed a series the host cancelled and then left within one second",
    () =>
      Effect.gen(function* () {
        const { series } = yield* make("Run club");
        yield* startFirst(series.id);
        expect(yield* cancelSeries(series.id, PROFILE_ID)).toEqual({ cancelled: 1 });
        yield* leave;
        yield* accountErasure.cancelErasure(PROFILE_ID);
        expect(yield* statusOf(series.id)).toBe("cancelled");
        expect((yield* eventsOf(series.id)).map((e) => e.status)).toEqual([
          "upcoming",
          "cancelled",
        ]);
      }).pipe(frozen, Effect.provide(createTestLayer())),
  );

  const crossing = async (landed: "a leave" | "a restore") => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(moment("2030-06-15T12:00:00Z").epochMilliseconds);
    try {
      const { series } = await run(make("Run club"));
      await run(startFirst(series.id));
      if (landed === "a restore") await run(leave);
      const write = h.hold(/^update "event/);
      const cancelling = run(cancelSeries(series.id, PROFILE_ID));
      await write.reached;
      await run(
        landed === "a leave"
          ? Effect.asVoid(leave)
          : Effect.asVoid(accountErasure.cancelErasure(PROFILE_ID)),
      );
      write.release();
      const answer = await cancelling;
      if (landed === "a leave") await run(accountErasure.cancelErasure(PROFILE_ID));
      return {
        answer,
        series: await run(statusOf(series.id)),
        events: (await run(eventsOf(series.id))).map((e) => [e.status, e.cancellationReason]),
      };
    } finally {
      vi.useRealTimers();
    }
  };

  for (const landed of ["a leave", "a restore"] as const) {
    it(`a series cancel that ${landed} lands inside takes the series and its future events`, async () => {
      expect(await crossing(landed)).toEqual({
        answer: { cancelled: 1 },
        series: "cancelled",
        events: [
          ["upcoming", null],
          ["cancelled", "organiser"],
        ],
      });
    });
  }

  const nothingToBringBack = Effect.gen(function* () {
    const { db } = yield* Db;
    const finished = yield* make("Ran to its end");
    const calledOff = yield* make("Called off night by night");
    const empty = yield* make("Empty");
    yield* Effect.promise(async () => {
      await db
        .update(events)
        .set({ status: "finished" })
        .where(eq(events.seriesId, finished.series.id));
      await db
        .update(events)
        .set({ status: "cancelled", cancelledAt: 1_000, cancellationReason: "organiser" })
        .where(eq(events.seriesId, calledOff.series.id));
      await db.delete(events).where(eq(events.seriesId, empty.series.id));
    });
    return { finished, calledOff, empty };
  });
  const seriesRows = Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(async () => db.select().from(eventSeries));
    return new Map(rows.map((row) => [row.title, row.status]));
  });

  it.effect("a leave leaves open a series it cancels no event of, and so does a restore", () =>
    Effect.gen(function* () {
      const { finished } = yield* nothingToBringBack;
      const open = new Map([
        ["Ran to its end", "active"],
        ["Called off night by night", "active"],
        ["Empty", "active"],
      ]);
      yield* leave;
      expect(yield* seriesRows).toEqual(open);
      yield* accountErasure.cancelErasure(PROFILE_ID);
      expect(yield* seriesRows).toEqual(open);
      const edited = yield* updateSeries(finished.series.id, { title: "Again" }, PROFILE_ID);
      expect(edited.series.title).toBe("Again");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the hard delete closes those series, and the empty ones go", () =>
    Effect.gen(function* () {
      yield* nothingToBringBack;
      const { scheduledFor } = yield* leave;
      yield* accountErasure.runHardDeleteSweep({ nowMs: scheduledFor * 1_000 });
      expect(yield* seriesRows).toEqual(
        new Map([
          ["Ran to its end", "cancelled"],
          ["Called off night by night", "cancelled"],
        ]),
      );
    }).pipe(Effect.provide(createTestLayer())),
  );
});
