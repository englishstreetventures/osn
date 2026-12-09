import type { OriginGuardRejectionReason } from "@shared/observability/metrics";
import type { Context as ElysiaContext } from "elysia";

import { metricOriginGuardRejection } from "../metrics";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const S2S_PREFIXES = ["/graph/internal", "/organisations/internal", "/internal"];

const OAUTH_S2S_PREFIXES = ["/oidc/token"];

const DEV_FORM_PATHS = new Set(["/dev/login/form"]);

function matchesPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => {
    if (!path.startsWith(prefix)) return false;
    const next = path.charAt(prefix.length);
    return next === "" || next === "/" || next === "?";
  });
}

interface OriginGuardConfig {
  /** Allowed origins (from OSN_CORS_ORIGIN). Empty = skip validation (dev mode). */
  allowedOrigins: Set<string>;
}

function recordRejection(reason: OriginGuardRejectionReason): void {
  metricOriginGuardRejection(reason);
}

/**
 * Returns an Elysia `beforeHandle` hook that validates the Origin header.
 */
export function createOriginGuard(config: OriginGuardConfig) {
  return ({ request, set }: Pick<ElysiaContext, "request" | "set">) => {
    if (!STATE_CHANGING_METHODS.has(request.method)) return;

    const authorization = request.headers.get("authorization");
    if (authorization && /^ARC\s/i.test(authorization)) return;

    const pathStart = request.url.indexOf("/", request.url.indexOf("//") + 2);
    const path = pathStart >= 0 ? request.url.slice(pathStart) : request.url;
    if (authorization && /^Bearer\s/i.test(authorization) && matchesPrefix(path, S2S_PREFIXES)) {
      return;
    }
    if (matchesPrefix(path, OAUTH_S2S_PREFIXES)) return;
    if (DEV_FORM_PATHS.has(path.split("?", 1)[0] ?? "")) return;

    if (config.allowedOrigins.size === 0) return;

    const origin = request.headers.get("origin");

    if (!origin) {
      recordRejection("missing");
      set.status = 403;
      return { error: "forbidden", message: "Missing Origin header" };
    }

    if (!config.allowedOrigins.has(origin)) {
      recordRejection("mismatch");
      set.status = 403;
      return { error: "forbidden", message: "Origin not allowed" };
    }
  };
}
