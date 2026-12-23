import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Duration, Effect, Layer, Schema } from "effect";
import { Elysia } from "elysia";

import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";

/** The part of the Musubi AI Worker's `AiAccount` this probe asks. */
export interface AiHealthProbe {
  health(): Promise<{ readonly ok: boolean }>;
}

const HEALTH_TIMEOUT_MS = 5_000;

const HealthAnswer = Schema.Struct({ ok: Schema.Boolean });

type Unhealthy = "not_bound" | "threw" | "timed_out" | "refused" | "answer_outside_contract";

const checkHealth = (ai: AiHealthProbe | null): Effect.Effect<void, Unhealthy> =>
  ai === null
    ? Effect.fail("not_bound")
    : Effect.tryPromise({ try: async () => ai.health(), catch: () => "threw" as const }).pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(HEALTH_TIMEOUT_MS),
          orElse: () => Effect.fail("timed_out" as const),
        }),
        Effect.flatMap((raw) =>
          Schema.decodeUnknownEffect(HealthAnswer)(raw).pipe(
            Effect.mapError(() => "answer_outside_contract" as const),
          ),
        ),
        Effect.flatMap(({ ok }) => (ok ? Effect.void : Effect.fail("refused" as const))),
      );

/**
 * `GET /health/ai`: asks the Musubi AI Worker, which has no public host of its
 * own, for one read of its database. 200 `{ ok: true }` when it answers, 503
 * `{ ok: false }` when none is bound, it throws, it refuses, it answers outside
 * its contract or it does not answer in five seconds. The answer says nothing
 * of whether AI is on or keyed, which the Worker reports beside `ok`, nor of
 * why it failed: each 503 logs one error whose reason is one of `Unhealthy`,
 * never the text the Worker threw. Dev's post-deploy smoke check asks it; no
 * Worker is bound on production, and nothing asks there.
 *
 * Guarded as `GET /health/coordination` is: `INTERNAL_SERVICE_SECRET` as a
 * bearer (401 without it, 501 where it is unset), then the same per-IP
 * limiter, on a count of its own, so one deploy's two checks never spend each
 * other's budget.
 */
export function createAiHealthRoutes(
  ai: AiHealthProbe | null,
  limiter: RateLimiterBackend,
  internalServiceSecret: string | undefined,
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  loggerLayer: Layer.Layer<never> = Layer.empty,
  runtime?: AppRuntime,
) {
  const { run } = makeAppRunner(runtime, loggerLayer);
  return new Elysia().get("/health/ai", async ({ headers, set, server, request }) => {
    set.headers["cache-control"] = "no-store";
    if (!internalServiceSecret) {
      set.status = 501;
      return { error: "not_configured" };
    }
    if (!timingSafeEqualString(headers["authorization"] ?? "", `Bearer ${internalServiceSecret}`)) {
      set.status = 401;
      return { error: "unauthorized" };
    }

    const ip = getClientIp(headers, {
      ...clientIpConfig,
      socketIp: server?.requestIP?.(request)?.address ?? null,
    });
    let allowed = false;
    if (!isUnresolvedIp(ip)) {
      try {
        allowed = await limiter.check(`ai:${ip}`);
      } catch {
        allowed = false;
      }
    }
    if (!allowed) {
      set.status = 429;
      return { error: "rate_limited" };
    }

    const ok = await run(
      checkHealth(ai).pipe(
        Effect.as(true),
        Effect.catch((reason) =>
          Effect.logError("Musubi AI health check failed", { reason }).pipe(Effect.as(false)),
        ),
      ),
    ).catch(() => false);
    if (!ok) set.status = 503;
    return { ok };
  });
}
