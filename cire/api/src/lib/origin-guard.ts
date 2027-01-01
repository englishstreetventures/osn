import { Elysia } from "elysia";

import { metricOriginGuardRejection } from "../metrics";

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const EXEMPT_PATHS = new Set(["/api/stripe/webhook"]);

/** The path of a request's URL, as it was sent and without its query. */
export function pathnameOf(url: string): string {
  const start = url.indexOf("/", url.indexOf("//") + 2);
  if (start < 0) return "/";
  const path = url.slice(start);
  const query = path.indexOf("?");
  return query < 0 ? path : path.slice(0, query);
}

/**
 * Elysia plugin that 403s state-changing requests whose `Origin` is missing or
 * not in `allowedOrigins`. An empty allowlist disables the guard (dev).
 */
export function originGuard(allowedOrigins: readonly string[]) {
  const allow = new Set(allowedOrigins);
  return new Elysia().onBeforeHandle("global", ({ request, set }) => {
    if (!STATE_CHANGING.has(request.method)) return;
    if (allow.size === 0) return;
    if (EXEMPT_PATHS.has(pathnameOf(request.url))) return;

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
