import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Elysia } from "elysia";

/** The part of the Musubi AI Worker's `AiAccount` this probe asks. */
export interface AiHealthProbe {
  health(): Promise<{ readonly ok: boolean }>;
}

/**
 * `GET /health/ai`: asks the Musubi AI Worker, which has no public host of its
 * own, for one read of its database. 200 `{ ok: true }` when it answers, 503
 * `{ ok: false }` when none is bound, it throws or it refuses. The answer says
 * nothing of whether AI is on or keyed, which the Worker reports beside `ok`.
 * The post-deploy smoke check asks it.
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
) {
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

    let ok = false;
    try {
      ok = (await ai?.health())?.ok === true;
    } catch {
      ok = false;
    }
    if (!ok) set.status = 503;
    return { ok };
  });
}
