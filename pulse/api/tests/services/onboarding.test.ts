import { it, expect } from "@effect/vitest";
import {
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { vi, beforeEach, describe } from "vitest";

import {
  completeOnboarding,
  getOnboardingStatus,
  resolveAccountId,
} from "../../src/services/onboarding";
import { createTestLayer } from "../helpers/db";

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

/**
 * Onboarding sends its ask in the background, so a send from an earlier case
 * can still be running: each case below uses its own account and waits for the
 * call made for it. osn-api answers that call with `answer`.
 */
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

// ---------------------------------------------------------------------------
// resolveAccountId
// ---------------------------------------------------------------------------

describe("resolveAccountId", () => {
  it.effect("hits the bridge on first call and caches the result", () =>
    Effect.gen(function* () {
      const a1 = yield* resolveAccountId("usr_alice");
      const a2 = yield* resolveAccountId("usr_alice");
      expect(a1).toBe("acc_alice");
      expect(a2).toBe("acc_alice");
      // Second call should hit the cache, not the bridge.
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
});

// ---------------------------------------------------------------------------
// getOnboardingStatus
// ---------------------------------------------------------------------------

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
      expect(status.completedAt).toBeInstanceOf(Date);
      expect(status.interests).toEqual(["music", "food"]);
      expect(status.notificationsOptIn).toBe(true);
      expect(status.eventRemindersOptIn).toBe(false);
      expect(status.notificationsPerm).toBe("granted");
      expect(status.locationPerm).toBe("denied");
    }).pipe(Effect.provide(createTestLayer())),
  );

  // Privacy invariant — defence-in-depth at the service layer. The route
  // layer also asserts this on the wire shape, but a field added here for
  // "convenience" would still pass the wire test if `toWire` strips it.
  // Asserting on the service surface keeps the invariant one-deep at every
  // boundary. Mirrors osn/api/tests/privacy.test.ts.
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

// ---------------------------------------------------------------------------
// completeOnboarding
// ---------------------------------------------------------------------------

describe("completeOnboarding", () => {
  // The join is asked in the batch that stores the completion and sent at
  // once; the answer to that send does not settle it, so the sweep sends it
  // again later.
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

  // An account Pulse has erased stays erased: a completion that resolved it
  // before the erasure ran stores nothing and asks nothing.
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

  // A completion for an account that already has its onboarding row returns
  // what is stored and asks nothing: it must not undo a leave asked since.
  it.effect("a repeat completion writes no ask and sends nothing", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_repeat"));
      yield* Effect.promise(() =>
        db.insert(pulseAccountOnboarding).values({ accountId: "acc_repeat", interests: "[]" }),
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

  // Completing onboarding does not cancel a leave pending for the account, so
  // it must not replace the leave's ask with a join.
  it.effect("a first completion while the account has a pending leave asks no join", () =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(pulseDeletionJobs).values({
          profileId: "usr_leaving_other",
          accountId: "acc_leaving",
          softDeletedAt: 1_000,
          hardDeleteAt: 2_000_000_000,
          reason: "user_request",
        }),
      );
      yield* Effect.promise(() =>
        db
          .insert(pulseEnrollmentNotices)
          .values({ accountId: "acc_leaving", state: "left", requestedAt: 1_000, sentAt: null }),
      );

      // The send carries the ask the row still holds: the pending leave.
      const sent = leaveSentFor("acc_leaving");
      yield* completeOnboarding("usr_leaving", NO_PREFERENCES);

      yield* sent;
      expect(yield* noticeOf("acc_leaving")).toMatchObject({ state: "left", requestedAt: 1_000 });
      expect(vi.mocked(osnBridge.notifyAppJoined)).not.toHaveBeenCalledWith("acc_leaving");
    }).pipe(Effect.provide(createTestLayer())),
  );

  // With `onConflictDoNothing` two concurrent first-time completes both
  // pass the "no row exists" check, both attempt to insert, and one wins.
  // The service re-reads the row before it answers, so the loser sees the
  // winner's state, not a payload that was never stored.
  it.effect("race-loser receives the persisted (winner's) state, not their own input", () =>
    Effect.gen(function* () {
      // Pre-seed the row directly to simulate the winner having already
      // committed by the time the loser's "no row exists" read fires.
      const { db } = yield* Db;
      yield* Effect.tryPromise({
        try: () =>
          db.insert(pulseAccountOnboarding).values({
            accountId: "acc_alice",
            completedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
            interests: '["music"]',
            notificationsOptIn: true,
            eventRemindersOptIn: true,
            notificationsPerm: "granted",
            locationPerm: "granted",
          }),
        catch: () => new Error("seed failed"),
      });
      // Now call complete with a *different* payload — it should return
      // the winner's state, not the input we passed.
      const result = yield* completeOnboarding("usr_alice", {
        interests: ["food", "arts"],
        notificationsOptIn: false,
        eventRemindersOptIn: false,
        notificationsPerm: "denied",
        locationPerm: "denied",
      });
      expect(result.interests).toEqual(["music"]);
      expect(result.notificationsOptIn).toBe(true);
      expect(result.notificationsPerm).toBe("granted");
      expect(result.locationPerm).toBe("granted");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("two profiles on the same account share onboarding state", () =>
    Effect.gen(function* () {
      // Both profiles resolve to acc_shared.
      vi.mocked(bridge.getAccountIdForProfile).mockReturnValue(Effect.succeed("acc_shared"));

      yield* completeOnboarding("usr_first_profile", {
        interests: ["music"],
        notificationsOptIn: true,
        eventRemindersOptIn: true,
        notificationsPerm: "granted",
        locationPerm: "granted",
      });

      // Different profile, same account — should already be onboarded.
      const status = yield* getOnboardingStatus("usr_second_profile");
      expect(status.completedAt).toBeInstanceOf(Date);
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
