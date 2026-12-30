import { it, expect } from "@effect/vitest";
import {
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseProfileAccounts,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { vi, beforeEach, describe } from "vitest";

import { requestErasure } from "../../src/services/accountErasure";
import {
  completeOnboarding,
  getOnboardingStatus,
  resolveAccountId,
} from "../../src/services/onboarding";
import { createCapturingTestLayer, createTestLayer, createTestLayerWithDb } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { moment, nowMs } from "../helpers/time";

vi.mock("../../src/services/graphBridge", () => ({
  GraphBridgeError: class GraphBridgeError {
    _tag = "GraphBridgeError";
    constructor(public args: { cause: unknown }) {}
  },
  ProfileNotFoundError: class ProfileNotFoundError {
    _tag = "ProfileNotFoundError";
    constructor(public args: { profileId: string }) {}
  },
  getAccountIdForProfile: vi.fn(() => Effect.succeed("acc_default")),
}));

vi.mock("../../src/lib/osn-bridge", () => ({
  notifyAppJoined: vi.fn(() => Effect.succeed({ enrolled: true } as const)),
  notifyAppLeft: vi.fn(() => Effect.succeed({ closed: true } as const)),
}));

import * as osnBridge from "../../src/lib/osn-bridge";
import * as bridge from "../../src/services/graphBridge";

beforeEach(() => {
  vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_alice"));
  vi.mocked(osnBridge.notifyAppJoined).mockClear();
  vi.mocked(osnBridge.notifyAppJoined).mockReturnValue(Effect.succeed({ enrolled: true } as const));
  vi.mocked(osnBridge.notifyAppLeft).mockClear();
  vi.mocked(osnBridge.notifyAppLeft).mockReturnValue(Effect.succeed({ closed: true } as const));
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

const NO_PREFERENCES = {
  interests: [],
  notificationsOptIn: false,
  eventRemindersOptIn: false,
  notificationsPerm: "prompt",
  locationPerm: "prompt",
} as const;

const joinSentFor = (accountId: string, answer: ReturnType<typeof osnBridge.notifyAppJoined>) => {
  const called = Promise.withResolvers<void>();
  vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed(accountId));
  vi.mocked(osnBridge.notifyAppJoined).mockImplementation((id) => {
    if (id !== accountId) return Effect.succeed({ enrolled: true });
    called.resolve();
    return answer;
  });
  return Effect.promise(() => called.promise);
};
const leaveSentFor = (accountId: string) => {
  const called = Promise.withResolvers<void>();
  vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed(accountId));
  vi.mocked(osnBridge.notifyAppLeft).mockImplementation((id) => {
    if (id === accountId) called.resolve();
    return Effect.succeed({ closed: true });
  });
  return Effect.promise(() => called.promise);
};

describe("resolveAccountId", () => {
  it.effect("hits the bridge on first call and caches the result", () =>
    Effect.gen(function* () {
      const a1 = yield* resolveAccountId("usr_alice");
      const a2 = yield* resolveAccountId("usr_alice");
      expect(a1).toBe("acc_alice");
      expect(a2).toBe("acc_alice");
      expect(vi.mocked(bridge.getAccountIdForProfile)).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("propagates GraphBridgeError from the bridge (infra-failure signal)", () =>
    Effect.gen(function* () {
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(
        Effect.fail(new bridge.GraphBridgeError({ cause: new Error("upstream 500") })),
      );
      const err = yield* Effect.flip(resolveAccountId("usr_alice"));
      expect(err._tag).toBe("GraphBridgeError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  const leavingAccount = (accountId: string, leavingProfileId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId: leavingProfileId,
          accountId,
          softDeletedAt: 1_000,
          hardDeleteAt: 2_000_000_000,
          reason: "user_request",
        }),
      );
      yield* Effect.promise(() =>
        db
          .insert(pulseEnrollmentNotices)
          .values({ accountId, state: "left", requestedAt: 1_000, sentAt: 1_500 }),
      );
    });

  it.effect(
    "a profile Pulse first maps while the account's only other profile is leaving asks the join",
    () =>
      Effect.gen(function* () {
        yield* leavingAccount("acc_arrival", "usr_leaving_first");
        const sent = joinSentFor("acc_arrival", Effect.succeed({ enrolled: true }));

        yield* getOnboardingStatus("usr_arrival");

        yield* sent;
        const notice = yield* noticeOf("acc_arrival");
        expect(notice).toMatchObject({ state: "joined", sentAt: null });
        expect(notice!.requestedAt).toBeGreaterThan(1_000);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a profile Pulse first maps after its own leave asks nothing", () =>
    Effect.gen(function* () {
      yield* leavingAccount("acc_self_leaving", "usr_self_leaving");
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_self_leaving"));

      yield* resolveAccountId("usr_self_leaving");

      expect(yield* noticeOf("acc_self_leaving")).toEqual({
        state: "left",
        requestedAt: 1_000,
        sentAt: 1_500,
      });
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalledWith("acc_self_leaving");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a profile Pulse first maps while the account's ask is joined asks nothing", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(pulseEnrollmentNotices)
          .values({ accountId: "acc_joined", state: "joined", requestedAt: 1_000, sentAt: 1_500 }),
      );
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_joined"));

      yield* resolveAccountId("usr_second");

      expect(yield* noticeOf("acc_joined")).toEqual({
        state: "joined",
        requestedAt: 1_000,
        sentAt: 1_500,
      });
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalled();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a profile of an account Pulse has erased is not mapped", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(pulseAccountPurges)
          .values({ accountId: "acc_erased", processedAt: 1_000, profileCount: 1 }),
      );
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_erased"));

      expect(yield* resolveAccountId("usr_erased")).toBe("acc_erased");

      expect(
        yield* Effect.promise(() =>
          db
            .select()
            .from(pulseProfileAccounts)
            .where(eq(pulseProfileAccounts.accountId, "acc_erased")),
        ),
      ).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("a leave that asks left while another profile's first mapping waits ends joined", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
      Effect.runPromise(effect.pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))));
    vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_race"));

    const mapping = h.hold(/^insert into "pulse_profile_accounts"/);
    const arrival = run(resolveAccountId("usr_arriving"));
    await mapping.reached;
    expect(
      await run(requestErasure({ profileId: "usr_leaving", accountId: "acc_race" })),
    ).toMatchObject({ asked: true });
    expect(await run(noticeOf("acc_race"))).toMatchObject({ state: "left" });
    mapping.release();
    await arrival;

    expect(await run(noticeOf("acc_race"))).toMatchObject({ state: "joined", sentAt: null });
  });
});

describe("getOnboardingStatus", () => {
  it.effect("returns the stored row after completion", () =>
    Effect.gen(function* () {
      yield* completeOnboarding("usr_alice", {
        interests: ["music", "food"],
        notificationsOptIn: true,
        eventRemindersOptIn: false,
        notificationsPerm: "granted",
        locationPerm: "denied",
      });
      const status = yield* getOnboardingStatus("usr_alice");
      const age = nowMs() - status.completedAt!.epochMilliseconds;
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(60_000);
      expect(status.interests).toEqual(["music", "food"]);
      expect(status.notificationsOptIn).toBe(true);
      expect(status.eventRemindersOptIn).toBe(false);
      expect(status.notificationsPerm).toBe("granted");
      expect(status.locationPerm).toBe("denied");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("returned status object never carries accountId (privacy invariant)", () =>
    Effect.gen(function* () {
      const empty = yield* getOnboardingStatus("usr_alice");
      expect(Object.keys(empty)).not.toContain("accountId");
      expect(Object.keys(empty)).not.toContain("account_id");

      const completed = yield* completeOnboarding("usr_alice", {
        interests: ["music"],
        notificationsOptIn: true,
        eventRemindersOptIn: true,
        notificationsPerm: "granted",
        locationPerm: "granted",
      });
      expect(Object.keys(completed)).not.toContain("accountId");
      expect(Object.keys(completed)).not.toContain("account_id");

      const reread = yield* getOnboardingStatus("usr_alice");
      expect(Object.keys(reread)).not.toContain("accountId");
      expect(Object.keys(reread)).not.toContain("account_id");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("completeOnboarding", () => {
  it.effect("a first completion asks the join, sends it at once and leaves it for the sweep", () =>
    Effect.gen(function* () {
      const sent = joinSentFor("acc_first_join", Effect.succeed({ enrolled: true }));
      yield* completeOnboarding("usr_first_join", NO_PREFERENCES);

      yield* sent;
      expect(yield* noticeOf("acc_first_join")).toMatchObject({
        state: "joined",
        sentAt: null,
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a completion for an erased account stores nothing and asks no join", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_erased"));
      yield* Effect.promise(() =>
        db
          .insert(pulseAccountPurges)
          .values({ accountId: "acc_erased", processedAt: 1_000, profileCount: 1 }),
      );

      const error = yield* Effect.flip(completeOnboarding("usr_erased", NO_PREFERENCES));

      expect(error._tag).toBe("ProfileNotFoundError");
      expect(yield* noticeOf("acc_erased")).toBeUndefined();
      expect(
        yield* Effect.promise(() =>
          db
            .select()
            .from(pulseAccountOnboarding)
            .where(eq(pulseAccountOnboarding.accountId, "acc_erased")),
        ),
      ).toEqual([]);
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalledWith("acc_erased");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a repeat completion writes no ask and sends nothing", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_repeat"));
      yield* Effect.promise(() =>
        db.insert(pulseAccountOnboarding).values({ accountId: "acc_repeat", interests: "[]" }),
      );
      yield* Effect.promise(() =>
        db
          .insert(pulseProfileAccounts)
          .values({ profileId: "usr_repeat", accountId: "acc_repeat" }),
      );
      yield* Effect.promise(() =>
        db
          .insert(pulseEnrollmentNotices)
          .values({ accountId: "acc_repeat", state: "left", requestedAt: 1_000, sentAt: null }),
      );

      yield* completeOnboarding("usr_repeat", NO_PREFERENCES);

      expect(yield* noticeOf("acc_repeat")).toEqual({
        state: "left",
        requestedAt: 1_000,
        sentAt: null,
      });
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalledWith("acc_repeat");
      expect(vi.mocked(osnBridge.notifyAppLeft)).not.toHaveBeenCalledWith("acc_repeat");
    }).pipe(Effect.provide(createTestLayer())),
  );

  const pendingLeave = (profileId: string, accountId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId,
          accountId,
          softDeletedAt: 1_000,
          hardDeleteAt: 2_000_000_000,
          reason: "user_request",
        }),
      );
    });
  const mapped = (accountId: string, ...profileIds: string[]) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(pulseProfileAccounts)
          .values(profileIds.map((profileId) => ({ profileId, accountId }))),
      );
    });

  it.effect("a first completion while another profile's leave is pending asks the join", () =>
    Effect.gen(function* () {
      yield* mapped("acc_staying", "usr_staying", "usr_leaving_sibling");
      yield* pendingLeave("usr_leaving_sibling", "acc_staying");

      const sent = joinSentFor("acc_staying", Effect.succeed({ enrolled: true }));
      yield* completeOnboarding("usr_staying", NO_PREFERENCES);

      yield* sent;
      expect(yield* noticeOf("acc_staying")).toMatchObject({ state: "joined", sentAt: null });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a first completion by a profile whose own leave is pending asks no join", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* mapped("acc_leaving", "usr_leaving");
      yield* pendingLeave("usr_leaving", "acc_leaving");
      yield* Effect.promise(() =>
        db
          .insert(pulseEnrollmentNotices)
          .values({ accountId: "acc_leaving", state: "left", requestedAt: 1_000, sentAt: null }),
      );

      const sent = leaveSentFor("acc_leaving");
      yield* completeOnboarding("usr_leaving", NO_PREFERENCES);

      yield* sent;
      expect(yield* noticeOf("acc_leaving")).toMatchObject({ state: "left", requestedAt: 1_000 });
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalledWith("acc_leaving");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it("a first completion reads the row it stored in the batch that stored it", async () => {
    const { db } = createTestLayerWithDb();
    const batches: unknown[][] = [];
    const inBatches = new Proxy(db, {
      get: (target, prop, receiver) =>
        prop === "batch"
          ? async (statements: PromiseLike<unknown>[]) => {
              const results: unknown[] = [];
              for (const statement of statements) {
                // eslint-disable-next-line no-await-in-loop -- a batch runs in order
                results.push(await statement);
              }
              batches.push(results);
              return results;
            }
          : Reflect.get(target, prop, receiver),
      has: (target, prop) => prop === "batch" || prop in target,
    });
    await db
      .insert(pulseProfileAccounts)
      .values({ profileId: "usr_alice", accountId: "acc_alice" });
    const status = await Effect.runPromise(
      completeOnboarding("usr_alice", { ...NO_PREFERENCES, interests: ["music"] }).pipe(
        Effect.provide(Layer.succeed(Db, { db: inBatches })),
      ),
    );
    expect(status.interests).toEqual(["music"]);
    expect(batches[0]!.at(-1)).toMatchObject([{ accountId: "acc_alice", interests: '["music"]' }]);
  });

  it.effect("a completion that loses the race to store answers the row that won", () => {
    let landed = false;
    const { layer, captured } = createCapturingTestLayer((statement, sqlite) => {
      if (landed || !statement.startsWith('insert into "pulse_account_onboarding"')) return;
      landed = true;
      sqlite.run(
        `INSERT INTO pulse_account_onboarding (account_id, completed_at, interests, notifications_opt_in, event_reminders_opt_in, notifications_perm, location_perm)
         VALUES ('acc_alice', 1900000000, '["music"]', 1, 1, 'granted', 'granted')`,
      );
    });
    return Effect.gen(function* () {
      const result = yield* completeOnboarding("usr_alice", {
        interests: ["food", "arts"],
        notificationsOptIn: false,
        eventRemindersOptIn: false,
        notificationsPerm: "denied",
        locationPerm: "denied",
      });
      expect(landed).toBe(true);
      expect(result.completedAt!.epochMilliseconds).toBe(1_900_000_000_000);
      expect(result).toMatchObject({
        interests: ["music"],
        notificationsOptIn: true,
        eventRemindersOptIn: true,
        notificationsPerm: "granted",
        locationPerm: "granted",
      });
      expect(captured.some((c) => c.sql.startsWith('delete from "pulse_account_onboarding"'))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("two profiles on the same account share onboarding state", () =>
    Effect.gen(function* () {
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_shared"));

      yield* completeOnboarding("usr_first_profile", {
        interests: ["music"],
        notificationsOptIn: true,
        eventRemindersOptIn: true,
        notificationsPerm: "granted",
        locationPerm: "granted",
      });

      const status = yield* getOnboardingStatus("usr_second_profile");
      const age = nowMs() - status.completedAt!.epochMilliseconds;
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(60_000);
      expect(status.interests).toEqual(["music"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects unknown interest categories with ValidationError", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        completeOnboarding("usr_alice", {
          interests: ["definitely_not_a_category"],
          notificationsOptIn: false,
          eventRemindersOptIn: false,
          notificationsPerm: "prompt",
          locationPerm: "prompt",
        }),
      );
      expect(err._tag).toBe("OnboardingValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects more than 8 interests with ValidationError", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        completeOnboarding("usr_alice", {
          interests: [
            "music",
            "food",
            "sports",
            "arts",
            "tech",
            "community",
            "education",
            "social",
            "nightlife",
          ],
          notificationsOptIn: false,
          eventRemindersOptIn: false,
          notificationsPerm: "prompt",
          locationPerm: "prompt",
        }),
      );
      expect(err._tag).toBe("OnboardingValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("rejects unknown perm outcomes with ValidationError", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        completeOnboarding("usr_alice", {
          interests: [],
          notificationsOptIn: false,
          eventRemindersOptIn: false,
          notificationsPerm: "maybe",
          locationPerm: "prompt",
        }),
      );
      expect(err._tag).toBe("OnboardingValidationError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});
