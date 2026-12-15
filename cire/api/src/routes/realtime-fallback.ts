import type { RateLimiterBackend } from "@shared/rate-limit";
import {
  MAX_FALLBACK_BEACON_BYTES,
  readFallbackOutcome,
  recordClientFallback,
} from "@shared/realtime/server";
import { Elysia } from "elysia";

import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { readBoundedText } from "../lib/webhook-body";
import { runCire } from "../observability";

export interface RealtimeFallbackRouteOptions {
  /** Per-IP rate limiter. A refusal, a miss or an error drops the beacon. */
  limiter: RateLimiterBackend;
}

/** `POST /api/realtime/fallback` — count one fallen-back subscription. Always 204. */
export const createRealtimeFallbackRoutes = ({ limiter }: RealtimeFallbackRouteOptions) =>
  new Elysia({ prefix: "/api/realtime" }).post(
    "/fallback",
    { parse: () => ({}) },
    async ({ request, set }) => {
      set.status = 204;

      const declared = request.headers.get("content-length");
      if (declared) {
        const length = Number.parseInt(declared, 10);
        if (Number.isFinite(length) && length > MAX_FALLBACK_BEACON_BYTES) return null;
      }

      try {
        const ip = getClientIp(request.headers);
        if (isUnresolvedIp(ip) || !(await limiter.check(ip))) return null;
      } catch {
        return null;
      }

      let text: string | null;
      try {
        text = await readBoundedText(request, MAX_FALLBACK_BEACON_BYTES);
      } catch {
        return null;
      }
      if (text === null) return null;

      const outcome = readFallbackOutcome(text);
      if (outcome === null) return null;

      try {
        await runCire(recordClientFallback("cire", outcome));
      } catch {}
      return null;
    },
  );
