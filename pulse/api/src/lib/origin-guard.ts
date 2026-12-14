import { Elysia } from "elysia";

import { metricOriginGuardRejection } from "../metrics";
import { hasWebSessionCookie } from "./cookie";

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Elysia plugin that 403s cookie-carrying state-changing requests whose
 * `Origin` is missing or not in `allowedOrigins`. An empty allowlist disables
 * the guard (local dev, where `createApp` is called without `corsOrigins`).
 */
export function originGuard(allowedOrigins: readonly string[], secureCookies: boolean = false) {
  const allow = new Set(allowedOrigins);
  return new Elysia().onBeforeHandle({ as: "global" }, ({ request, set }) => {
    if (!STATE_CHANGING.has(request.method)) return;
    if (allow.size === 0) return;
    if (!hasWebSessionCookie(request.headers.get("cookie"), secureCookies)) return;

    const origin = request.headers.get("origin");
    if (!origin) {
      metricOriginGuardRejection("missing");
      set.status = 403;
      return { error: "forbidden", message: "Missing Origin header" };
    }
    if (!allow.has(origin)) {
      metricOriginGuardRejection("mismatch");
      set.status = 403;
      return { error: "forbidden", message: "Origin not allowed" };
    }
  });
}
