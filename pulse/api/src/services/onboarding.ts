import {
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseProfileAccounts,
  type PulseAccountOnboarding,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { commitBatch, commitBatchResults, rowsChanged } from "@shared/db-utils";
import { epochSecondsToInstant, toEpochSeconds } from "@shared/db-utils/instant";
import type { Temporal } from "@shared/temporal";
import { and, eq, exists, sql } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import { currentTime } from "../lib/clock";
import {
  metricOnboardingCompleted,
  metricOnboardingProfileAccountResolved,
  metricOnboardingStatusFetched,
} from "../metrics";
import {
  askJoinedOnArrival,
  askJoinedOnOnboarding,
  mapProfile,
  sendPendingEnrollmentNotice,
} from "./enrollmentNotices";
import { getAccountIdForProfile, GraphBridgeError, ProfileNotFoundError } from "./graphBridge";

class DatabaseError extends Data.TaggedError("OnboardingDatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("OnboardingValidationError")<{
  readonly cause: unknown;
}> {}

/**
 * Allowed interest categories. Mirrors the subset of `ALLOWED_CATEGORIES`
 * from `metrics.ts` that the UI exposes — `none` and `other` are excluded
 * because they're metric-side bucketing artefacts, not user-pickable
 * categories. Must stay in sync with the UI's `INTEREST_CATEGORIES`.
 */
export const INTEREST_CATEGORIES = [
  "music",
  "food",
  "sports",
  "arts",
  "tech",
  "community",
  "education",
  "social",
  "nightlife",
  "outdoor",
  "family",
] as const;

export type InterestCategory = (typeof INTEREST_CATEGORIES)[number];

const PermOutcomeSchema = Schema.Literals(["granted", "denied", "prompt", "unsupported"]);
export type PermOutcome = Schema.Schema.Type<typeof PermOutcomeSchema>;

const InterestSchema = Schema.Literals(INTEREST_CATEGORIES);

const CompleteOnboardingSchema = Schema.Struct({
  interests: Schema.Array(InterestSchema).check(Schema.isMaxLength(8)),
  notificationsOptIn: Schema.Boolean,
  eventRemindersOptIn: Schema.Boolean,
  notificationsPerm: PermOutcomeSchema,
  locationPerm: PermOutcomeSchema,
});

export interface OnboardingStatus {
  completedAt: Temporal.Instant | null;
  interests: readonly InterestCategory[];
  notificationsOptIn: boolean;
  eventRemindersOptIn: boolean;
  notificationsPerm: PermOutcome;
  locationPerm: PermOutcome;
}

const DEFAULT_STATUS: OnboardingStatus = {
  completedAt: null,
  interests: [],
  notificationsOptIn: false,
  eventRemindersOptIn: false,
  notificationsPerm: "prompt",
  locationPerm: "prompt",
};

/**
 * Resolves the OSN accountId for `profileId`, hitting the local
 * `pulse_profile_accounts` cache first and falling through to an ARC S2S
 * call to `osn/api` on miss. The mapping is immutable (OSN does not move
 * profiles between accounts), so a cache hit is authoritative — no
 * staleness handling is needed.
 *
 * A miss stores the mapping, which marks the profile as one that uses Pulse,
 * unless Pulse has erased the account, and in the same batch asks osn-api to reopen the account's Pulse enrolment
 * when its last ask is `left` and this profile has no leave pending
 * (`askJoinedOnArrival`); that ask is sent in the background.
 *
 * Privacy invariant: `accountId` is server-side-only (see
 * `osn/api/tests/privacy.test.ts`). It must never appear in HTTP responses
 * or any value that crosses back to the client.
 */
export const resolveAccountId = (
  profileId: string,
): Effect.Effect<string, ProfileNotFoundError | GraphBridgeError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const cached = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ accountId: pulseProfileAccounts.accountId })
          .from(pulseProfileAccounts)
          .where(eq(pulseProfileAccounts.profileId, profileId))
          .limit(1),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (cached[0]) {
      metricOnboardingProfileAccountResolved("cache", "ok");
      return cached[0].accountId;
    }

    const accountId = yield* getAccountIdForProfile(profileId).pipe(
      Effect.tapError((e) =>
        Effect.sync(() => {
          metricOnboardingProfileAccountResolved(
            "bridge",
            e._tag === "ProfileNotFoundError" ? "validation_error" : "error",
          );
        }),
      ),
    );

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          mapProfile(db, profileId, accountId, currentTime()),
          askJoinedOnArrival(db, accountId, profileId, toEpochSeconds(currentTime())),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rowsChanged(results[1]) > 0) {
      yield* Effect.forkDetach(sendPendingEnrollmentNotice(accountId));
    }
    metricOnboardingProfileAccountResolved("bridge", "ok");
    return accountId;
  }).pipe(Effect.withSpan("pulse.onboarding.profile_account.resolve"));

const parseInterests = (raw: string): readonly InterestCategory[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = new Set<string>(INTEREST_CATEGORIES);
    return parsed.filter((v): v is InterestCategory => typeof v === "string" && valid.has(v));
  } catch {
    return [];
  }
};

const rowToStatus = (row: PulseAccountOnboarding): OnboardingStatus => ({
  completedAt: row.completedAt,
  interests: parseInterests(row.interests),
  notificationsOptIn: row.notificationsOptIn,
  eventRemindersOptIn: row.eventRemindersOptIn,
  notificationsPerm: row.notificationsPerm,
  locationPerm: row.locationPerm,
});

/**
 * Returns the onboarding status for the account that owns `profileId`.
 * When no row exists yet, returns sane defaults so callers don't have to
 * check for null.
 */
export const getOnboardingStatus = (
  profileId: string,
): Effect.Effect<OnboardingStatus, ProfileNotFoundError | GraphBridgeError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const accountId = yield* resolveAccountId(profileId);
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(pulseAccountOnboarding)
          .where(eq(pulseAccountOnboarding.accountId, accountId))
          .limit(1),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const row = rows[0];
    if (!row) {
      metricOnboardingStatusFetched(false);
      return DEFAULT_STATUS;
    }
    metricOnboardingStatusFetched(row.completedAt !== null);
    return rowToStatus(row);
  }).pipe(Effect.withSpan("pulse.onboarding.status.get"));

/**
 * Marks onboarding complete for the account that owns `profileId`.
 *
 * Idempotent: a second call returns the existing row's `completedAt`
 * without overwriting it, so reloading the finish step or a duplicate
 * client submission doesn't reset captured preferences. Updating
 * preferences after completion is a separate (future) settings flow.
 *
 * A first completion also asks osn-api to open the account's Pulse enrolment
 * (`askJoinedOnOnboarding`, in the batch that stores the row) and sends the
 * ask in the background; the enrolment-notice sweep sends it again until
 * osn-api has it. A second call asks nothing. An account this Pulse has
 * erased stores nothing and fails `ProfileNotFoundError`.
 */
export const completeOnboarding = (
  profileId: string,
  data: unknown,
): Effect.Effect<
  OnboardingStatus,
  ValidationError | ProfileNotFoundError | GraphBridgeError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const validated = yield* Schema.decodeUnknownEffect(CompleteOnboardingSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const accountId = yield* resolveAccountId(profileId);
    const { db } = yield* Db;

    const existing = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(pulseAccountOnboarding)
          .where(eq(pulseAccountOnboarding.accountId, accountId))
          .limit(1),
      catch: (cause) => new DatabaseError({ cause }),
    });

    if (existing[0]) {
      metricOnboardingCompleted({
        result: "ok",
        notificationsOptIn: existing[0].notificationsOptIn,
        eventRemindersOptIn: existing[0].eventRemindersOptIn,
        notificationsPerm: existing[0].notificationsPerm,
        locationPerm: existing[0].locationPerm,
        interestsCount: parseInterests(existing[0].interests).length,
      });
      return rowToStatus(existing[0]);
    }

    const now = epochSecondsToInstant(toEpochSeconds(currentTime()));
    const interestsJson = JSON.stringify(validated.interests);
    yield* Effect.tryPromise({
      try: () =>
        commitBatch(db, [
          db
            .insert(pulseAccountOnboarding)
            .values({
              accountId,
              completedAt: now,
              interests: interestsJson,
              notificationsOptIn: validated.notificationsOptIn,
              eventRemindersOptIn: validated.eventRemindersOptIn,
              notificationsPerm: validated.notificationsPerm,
              locationPerm: validated.locationPerm,
            })
            .onConflictDoNothing(),
          askJoinedOnOnboarding(db, accountId, profileId, toEpochSeconds(now)),
          db.delete(pulseAccountOnboarding).where(
            and(
              eq(pulseAccountOnboarding.accountId, accountId),
              exists(
                db
                  .select({ one: sql`1` })
                  .from(pulseAccountPurges)
                  .where(eq(pulseAccountPurges.accountId, accountId)),
              ),
            ),
          ),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });

    const finalRows = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(pulseAccountOnboarding)
          .where(eq(pulseAccountOnboarding.accountId, accountId))
          .limit(1),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const finalRow = finalRows[0];
    if (!finalRow) return yield* Effect.fail(new ProfileNotFoundError({ profileId }));
    const finalStatus = rowToStatus(finalRow);

    metricOnboardingCompleted({
      result: "ok",
      notificationsOptIn: finalStatus.notificationsOptIn,
      eventRemindersOptIn: finalStatus.eventRemindersOptIn,
      notificationsPerm: finalStatus.notificationsPerm,
      locationPerm: finalStatus.locationPerm,
      interestsCount: finalStatus.interests.length,
    });

    yield* Effect.forkDetach(sendPendingEnrollmentNotice(accountId));

    return finalStatus;
  }).pipe(
    Effect.tapError((e) =>
      Effect.gen(function* () {
        if (e._tag === "OnboardingValidationError") {
          metricOnboardingCompleted({
            result: "validation_error",
            notificationsOptIn: false,
            eventRemindersOptIn: false,
            notificationsPerm: "prompt",
            locationPerm: "prompt",
            interestsCount: 0,
          });
          return;
        }
        yield* Effect.logError("onboarding complete failed", e);
        metricOnboardingCompleted({
          result: "error",
          notificationsOptIn: false,
          eventRemindersOptIn: false,
          notificationsPerm: "prompt",
          locationPerm: "prompt",
          interestsCount: 0,
        });
      }),
    ),
    Effect.withSpan("pulse.onboarding.complete"),
  );
