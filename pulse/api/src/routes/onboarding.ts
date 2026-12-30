import { DbLive, type Db } from "@pulse/db/service";
import { createRateLimiter, getClientIp, type RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { makeCallerResolver } from "../lib/caller";
import { toIso } from "../lib/clock";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import {
  completeOnboarding,
  getOnboardingStatus,
  type InterestCategory,
  type OnboardingStatus,
} from "../services/onboarding";

const COMPLETE_RATE_LIMIT_MAX = 10;
const COMPLETE_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

export function createDefaultOnboardingCompleteRateLimiter(): RateLimiterBackend {
  return createRateLimiter({
    maxRequests: COMPLETE_RATE_LIMIT_MAX,
    windowMs: COMPLETE_RATE_LIMIT_WINDOW_MS,
  });
}

const STATUS_RATE_LIMIT_MAX = 60;
const STATUS_RATE_LIMIT_WINDOW_MS = 60 * 1000;

export function createDefaultOnboardingStatusRateLimiter(): RateLimiterBackend {
  return createRateLimiter({
    maxRequests: STATUS_RATE_LIMIT_MAX,
    windowMs: STATUS_RATE_LIMIT_WINDOW_MS,
  });
}

const interestLiteral = t.Union([
  t.Literal("music"),
  t.Literal("food"),
  t.Literal("sports"),
  t.Literal("arts"),
  t.Literal("tech"),
  t.Literal("community"),
  t.Literal("education"),
  t.Literal("social"),
  t.Literal("nightlife"),
  t.Literal("outdoor"),
  t.Literal("family"),
]);
const permLiteral = t.Union([
  t.Literal("granted"),
  t.Literal("denied"),
  t.Literal("prompt"),
  t.Literal("unsupported"),
]);

export interface OnboardingStatusWire {
  completedAt: string | null;
  interests: InterestCategory[];
  notificationsOptIn: boolean;
  eventRemindersOptIn: boolean;
  notificationsPerm: "granted" | "denied" | "prompt" | "unsupported";
  locationPerm: "granted" | "denied" | "prompt" | "unsupported";
}

const toWire = (status: OnboardingStatus): OnboardingStatusWire => ({
  completedAt: status.completedAt ? toIso(status.completedAt) : null,
  interests: [...status.interests],
  notificationsOptIn: status.notificationsOptIn,
  eventRemindersOptIn: status.eventRemindersOptIn,
  notificationsPerm: status.notificationsPerm,
  locationPerm: status.locationPerm,
});

/**
 * Pulse first-run onboarding routes.
 *
 * Both endpoints require a valid bearer access token. Onboarding state is
 * keyed server-side by OSN accountId so a user with multiple profiles only
 * onboards once; the JWT-asserted profileId is resolved to its accountId
 * over ARC and cached locally (see `services/onboarding.ts:resolveAccountId`).
 *
 * Privacy: `accountId` is intentionally never returned to the client (see
 * `osn/api/tests/privacy.test.ts`). The wire shape only carries opt-in
 * flags, interests, and the completion timestamp.
 */
export const createOnboardingRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  _testKey?: CryptoKey,
  completeRateLimiter: RateLimiterBackend = createDefaultOnboardingCompleteRateLimiter(),
  statusRateLimiter: RateLimiterBackend = createDefaultOnboardingStatusRateLimiter(),
  secureCookies: boolean = false,
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const resolveCaller = makeCallerResolver({
    runtime,
    verification,
    testKey: _testKey,
    secureCookies,
  });
  return new Elysia({ prefix: "/me/onboarding" })
    .get(
      "/",
      {
        response: {
          200: t.Object({
            completedAt: t.Nullable(t.String({ format: "date-time" })),
            interests: t.Array(interestLiteral),
            notificationsOptIn: t.Boolean(),
            eventRemindersOptIn: t.Boolean(),
            notificationsPerm: permLiteral,
            locationPerm: permLiteral,
          }),
          401: t.Object({ message: t.String() }),
          429: t.Object({ error: t.String() }),
          503: t.Object({ error: t.String() }),
        },
        detail: { operationId: "getOnboardingStatus", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set }) => {
        const ip = getClientIp(headers);
        let allowed: boolean;
        try {
          allowed = await statusRateLimiter.check(ip);
        } catch {
          allowed = false;
        }
        if (!allowed) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        set.headers["cache-control"] = "private, max-age=30";
        const result = await runtime.runPromise(
          getOnboardingStatus(claims.profileId).pipe(
            Effect.match({
              onSuccess: (status) => ({ ok: true as const, status }),
              onFailure: (e) => ({ ok: false as const, tag: e._tag }),
            }),
          ),
        );
        if (!result.ok) {
          if (result.tag === "ProfileNotFoundError") {
            set.status = 401;
            return { message: "Unauthorized" } as const;
          }
          set.status = 503;
          return { error: "Onboarding status unavailable" } as const;
        }
        return toWire(result.status);
      },
    )
    .post(
      "/complete",
      {
        parse: "application/json",
        body: t.Object({
          interests: t.Array(interestLiteral, { maxItems: 8 }),
          notificationsOptIn: t.Boolean(),
          eventRemindersOptIn: t.Boolean(),
          notificationsPerm: permLiteral,
          locationPerm: permLiteral,
        }),
        response: {
          200: t.Object({
            completedAt: t.Nullable(t.String({ format: "date-time" })),
            interests: t.Array(interestLiteral),
            notificationsOptIn: t.Boolean(),
            eventRemindersOptIn: t.Boolean(),
            notificationsPerm: permLiteral,
            locationPerm: permLiteral,
          }),
          401: t.Object({ message: t.String() }),
          422: t.Object({ error: t.String() }),
          429: t.Object({ error: t.String() }),
          500: t.Object({ error: t.String() }),
        },
        detail: { operationId: "completeOnboarding", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set }) => {
        const ip = getClientIp(headers);
        let allowed: boolean;
        try {
          allowed = await completeRateLimiter.check(ip);
        } catch {
          allowed = false;
        }
        if (!allowed) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        const result = await runtime.runPromise(
          completeOnboarding(claims.profileId, body).pipe(
            Effect.match({
              onSuccess: (status) => ({ ok: true as const, status }),
              onFailure: (e) => ({ ok: false as const, tag: e._tag }),
            }),
          ),
        );
        if (!result.ok) {
          if (result.tag === "OnboardingValidationError") {
            set.status = 422;
            return { error: "Invalid onboarding payload" } as const;
          }
          if (result.tag === "ProfileNotFoundError") {
            set.status = 401;
            return { message: "Unauthorized" } as const;
          }
          set.status = 500;
          return { error: "Failed to complete onboarding" } as const;
        }
        return toWire(result.status);
      },
    );
};
