import { createRateLimiter, type RateLimiterBackend } from "@shared/rate-limit";

import { metricWriteRateLimited, type PulseWriteEndpoint } from "../metrics";

const ONE_MINUTE_MS = 60_000;
const FIVE_MINUTES_MS = 5 * 60_000;
const ONE_HOUR_MS = 60 * 60_000;

/**
 * Limit values per write endpoint. Starting points justified inline; tuned
 * to be generous for legitimate organiser / attendee flows but tight enough
 * to make scripted abuse uneconomic. See `[[wiki/shared/rate-limiting]]`.
 */
export const PULSE_WRITE_LIMITS = {
  event_create: { maxRequests: 20, windowMs: FIVE_MINUTES_MS },
  event_update: { maxRequests: 60, windowMs: ONE_MINUTE_MS },
  event_delete: { maxRequests: 60, windowMs: ONE_MINUTE_MS },
  rsvp_upsert: { maxRequests: 30, windowMs: ONE_MINUTE_MS },
  event_invite: { maxRequests: 10, windowMs: ONE_MINUTE_MS },
  comms_blast: { maxRequests: 5, windowMs: ONE_MINUTE_MS },
  series_create: { maxRequests: 10, windowMs: ONE_HOUR_MS },
  series_update: { maxRequests: 60, windowMs: ONE_HOUR_MS },
  series_delete: { maxRequests: 60, windowMs: ONE_HOUR_MS },
  close_friend_mutate: { maxRequests: 60, windowMs: ONE_MINUTE_MS },
} as const satisfies Record<PulseWriteEndpoint, { maxRequests: number; windowMs: number }>;

/**
 * Per-IP budgets for the unauthenticated surfaces, each over one minute. The
 * routes' default limiters and {@link makeMemoryRateLimiters} both read them.
 */
export const PULSE_IP_LIMITS = {
  discovery: { maxRequests: 60, windowMs: ONE_MINUTE_MS },
  share: { maxRequests: 60, windowMs: ONE_MINUTE_MS },
  exposure: { maxRequests: 120, windowMs: ONE_MINUTE_MS },
  authStart: { maxRequests: 20, windowMs: ONE_MINUTE_MS },
  authSession: { maxRequests: 120, windowMs: ONE_MINUTE_MS },
} as const satisfies Record<string, { maxRequests: number; windowMs: number }>;

/** Build a default in-memory limiter for the given write endpoint. */
export function createDefaultWriteRateLimiter(endpoint: PulseWriteEndpoint): RateLimiterBackend {
  return createRateLimiter(PULSE_WRITE_LIMITS[endpoint]);
}

/** One per-user limiter per write endpoint. */
export type PulseWriteRateLimiters = Readonly<Record<PulseWriteEndpoint, RateLimiterBackend>>;

/**
 * Every rate limiter the Pulse app graph needs: the per-user write limiters
 * and the per-IP limiters on the unauthenticated surfaces.
 */
export interface PulseRateLimiters {
  readonly write: PulseWriteRateLimiters;
  readonly discovery: RateLimiterBackend;
  readonly share: RateLimiterBackend;
  readonly exposure: RateLimiterBackend;
  /** Redirect legs of the OIDC sign-in (`/api/auth/oidc/*`) — tight bucket. */
  readonly authStart: RateLimiterBackend;
  /** Session probe + sign-out (`/api/auth/session`, `/api/auth/signout`). */
  readonly authSession: RateLimiterBackend;
}

/**
 * A fresh set of in-memory limiters, one per endpoint, from
 * {@link PULSE_WRITE_LIMITS} and {@link PULSE_IP_LIMITS}. A refused hit is
 * not counted, and expired keys are swept once a limiter holds more than
 * 10,000 (`createRateLimiter`).
 */
export function makeMemoryRateLimiters(): PulseRateLimiters {
  const write = Object.fromEntries(
    (Object.keys(PULSE_WRITE_LIMITS) as PulseWriteEndpoint[]).map((endpoint) => [
      endpoint,
      createDefaultWriteRateLimiter(endpoint),
    ]),
  ) as Record<PulseWriteEndpoint, RateLimiterBackend>;
  return {
    write,
    discovery: createRateLimiter(PULSE_IP_LIMITS.discovery),
    share: createRateLimiter(PULSE_IP_LIMITS.share),
    exposure: createRateLimiter(PULSE_IP_LIMITS.exposure),
    authStart: createRateLimiter(PULSE_IP_LIMITS.authStart),
    authSession: createRateLimiter(PULSE_IP_LIMITS.authSession),
  };
}

/**
 * Run the per-user rate-limit check for a write endpoint. Returns `true`
 * when the request is allowed, `false` when it should be rejected with 429.
 * Fail-closed: a thrown / rejected backend check counts as rate-limited and
 * records the `pulse.write.rate_limited` counter so the deny is observable.
 */
export async function checkWriteRateLimit(
  limiter: RateLimiterBackend,
  endpoint: PulseWriteEndpoint,
  profileId: string,
): Promise<boolean> {
  let allowed: boolean;
  try {
    allowed = await limiter.check(profileId);
  } catch {
    allowed = false;
  }
  if (!allowed) metricWriteRateLimited(endpoint);
  return allowed;
}
