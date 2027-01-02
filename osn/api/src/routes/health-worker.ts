import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Cause, Effect, Layer, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { askWorker, type WorkerCallFailure } from "../lib/ask-worker";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";

/** The part of a bound Worker its health route asks. */
export interface WorkerHealthProbe {
  health(): Promise<{ readonly ok: boolean }>;
}

/** What every bound Worker's health route takes after its probe. */
export type WorkerHealthGuards = readonly [
  limiter: RateLimiterBackend,
  internalServiceSecret: string | undefined,
  clientIpConfig?: Omit<ClientIpOptions, "socketIp">,
  loggerLayer?: Layer.Layer<never>,
  runtime?: AppRuntime,
];

const HEALTH_TIMEOUT_MS = 5_000;

const HealthAnswer = Schema.Struct({ ok: Schema.Boolean });

type Unhealthy = WorkerCallFailure | "not_bound" | "refused";

const checkHealth = (probe: WorkerHealthProbe | null): Effect.Effect<void, Unhealthy> =>
  probe === null
    ? Effect.fail("not_bound")
    : askWorker(() => probe.health(), HealthAnswer, HEALTH_TIMEOUT_MS).pipe(
        Effect.flatMap(({ ok }) => (ok ? Effect.void : Effect.fail("refused" as const))),
      );

/**
 * A health route for a Worker osn-api reaches over a service binding: asks it
 * for one read of its database. 200 `{ ok: true }` when it answers, 503
 * `{ ok: false }` when none is bound, it throws, it refuses, it answers outside
 * its contract or it does not answer in five seconds. The answer never says
 * why. Each 503 logs one error, "`service` health check failed", whose reason
 * is one of `Unhealthy`, or `defect` for a fault of any other kind, and never
 * the text that was thrown. Only a runtime that cannot run at all answers 503
 * and logs nothing, since the log needs it too.
 *
 * Guarded as `GET /health/coordination` is: `INTERNAL_SERVICE_SECRET` as a
 * bearer (401 without it, 501 where it is unset), then the same per-IP limiter.
 * `limiterPrefix` gives the route a count of its own there, so a deploy's
 * checks never spend each other's budget.
 */
export function createWorkerHealthRoutes<const Path extends string>(
  {
    path,
    limiterPrefix,
    service,
    probe,
  }: {
    readonly path: Path;
    readonly limiterPrefix: string;
    readonly service: string;
    readonly probe: WorkerHealthProbe | null;
  },
  ...[
    limiter,
    internalServiceSecret,
    clientIpConfig = {},
    loggerLayer = Layer.empty,
    runtime,
  ]: WorkerHealthGuards
) {
  const { run } = makeAppRunner(runtime, loggerLayer);
  return new Elysia().get(path, async ({ headers, set, server, request }) => {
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
        allowed = await limiter.check(`${limiterPrefix}:${ip}`);
      } catch {
        allowed = false;
      }
    }
    if (!allowed) {
      set.status = 429;
      return { error: "rate_limited" };
    }

    const ok = await run(
      checkHealth(probe).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logError(`${service} health check failed`, {
            reason: Option.getOrElse(Cause.findErrorOption(cause), () => "defect" as const),
          }).pipe(Effect.as(false)),
        ),
      ),
    ).catch(() => false);
    if (!ok) set.status = 503;
    return { ok };
  });
}
