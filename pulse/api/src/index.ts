import type { D1Database, ExecutionContext } from "@cloudflare/workers-types";
import { makeDbD1Live } from "@pulse/db/service";
import { loadConfig, parseDeploymentEnvironment } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import type { ClientIpOptions } from "@shared/rate-limit";
import { Effect, ManagedRuntime, type Layer } from "effect";

import { createApp, SERVICE_NAME, type App, type AppOptions } from "./app";
import { assertCorsOriginsConfigured, resolveCorsOrigins } from "./lib/cors-config";
import { DEFAULT_ISSUER_URL, DEFAULT_JWKS_URL } from "./lib/jwks";
import { buildPulseOidcConfig } from "./lib/oidc";
import { registerNewLeaveAppKey } from "./lib/outbound-arc";
import { makeMemoryRateLimiters, type PulseRateLimiters } from "./lib/rate-limit";
import { makeArcKeyKeeper, type LogRuntime } from "./lib/worker-arc-keys";
import { registerNewGraphKey } from "./services/graphBridge";

export type { App };
export { createApp } from "./app";

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars]);
 * regenerate with `bunx wrangler types` when bindings change. `DB` is optional
 * so a misconfigured deployment fails at the edge with a 503, not a type lie.
 *
 * NOTE: the leave-app sweepers (`accountErasure.runLeaveSweeps`) run on the
 * long-lived `local` host (`local.ts`) only; the Worker has no `scheduled`
 * handler.
 * Bounded until englishstreetventures/osn#644 lands.
 */
export interface Env {
  DB?: D1Database;
  /** JWKS endpoint of the OSN issuer that signs access tokens. */
  OSN_JWKS_URL?: string;
  /** CORS allowlist (P3), comma-separated. */
  PULSE_CORS_ORIGIN?: string;
  /** Number of trusted reverse proxies in front of the Worker. */
  PULSE_TRUSTED_PROXY_COUNT?: string;
  /** Environment discriminator — `local` vs anything else. */
  OSN_ENV?: string;
  /** OSN issuer origin — the OIDC provider this app is a relying party of. */
  OSN_ISSUER_URL?: string;
  /**
   * Public origin of this Worker. The registered redirect URI is
   * `${PULSE_API_ORIGIN}/api/auth/oidc/callback`, and the session cookie is
   * host-scoped to it — so it must be same-site with the Pulse web origin
   * (`api.<pulse-domain>`) or a `SameSite=Lax` cookie is never sent.
   */
  PULSE_API_ORIGIN?: string;
  /** OIDC client id registered with osn-api (var). */
  OSN_OIDC_CLIENT_ID?: string;
  /** OIDC client secret (secret, never a var). */
  OSN_OIDC_CLIENT_SECRET?: string;
  /** Absolute URL of the Pulse web login page — the `?auth_error` landing. */
  PULSE_LOGIN_URL?: string;
}

function resolveClientIpConfig(env: Env): Omit<ClientIpOptions, "socketIp"> {
  const raw = env.PULSE_TRUSTED_PROXY_COUNT;
  if (raw === undefined || raw.trim() === "") return { trustedProxyCount: 0 };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `PULSE_TRUSTED_PROXY_COUNT must be a non-negative integer (got ${JSON.stringify(raw)})`,
    );
  }
  return { trustedProxyCount: n };
}

let cached: { app: App; dbBinding: D1Database; logs: LogRuntime } | undefined;

function loggerLayerFor(env: Env): Layer.Layer<never> {
  const tier = parseDeploymentEnvironment(env.OSN_ENV);
  return makeLoggerLayer(
    loadConfig({ serviceName: SERVICE_NAME, env: tier === "local" ? "dev" : tier }),
  );
}

const keepArcKeysRegistered = makeArcKeyKeeper([
  { name: "graph", register: registerNewGraphKey },
  { name: "leave-app", register: registerNewLeaveAppKey },
]);

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

function buildApp(env: Env, logs: LogRuntime): App {
  const secure = !!env.OSN_ENV && env.OSN_ENV !== "local";

  const jwksUrl = env.OSN_JWKS_URL;
  if (secure && (!jwksUrl || jwksUrl.startsWith("http://"))) {
    throw new Error("OSN_JWKS_URL must be set and use HTTPS in non-local environments");
  }

  const issuerUrl = env.OSN_ISSUER_URL || DEFAULT_ISSUER_URL;
  if (secure && (!env.OSN_ISSUER_URL || issuerUrl.startsWith("http://"))) {
    throw new Error("OSN_ISSUER_URL must be set and use HTTPS in non-local environments");
  }

  const corsOrigins = resolveCorsOrigins({ PULSE_CORS_ORIGIN: env.PULSE_CORS_ORIGIN }, secure);
  assertCorsOriginsConfigured(corsOrigins, secure);

  const rateLimiters: PulseRateLimiters = makeMemoryRateLimiters();

  const oidc = buildPulseOidcConfig(env, corsOrigins);
  if (secure && !oidc) {
    void logs
      .runPromise(
        Effect.logError(
          "pulse-api: OIDC sign-in disabled — set OSN_ISSUER_URL, OSN_JWKS_URL, PULSE_API_ORIGIN, OSN_OIDC_CLIENT_ID and OSN_OIDC_CLIENT_SECRET to enable it",
        ),
      )
      .catch(() => undefined);
  }

  const options: AppOptions = {
    dbLayer: makeDbD1Live(env.DB as D1Database),
    verification: { jwksUrl: jwksUrl || DEFAULT_JWKS_URL, issuer: issuerUrl },
    rateLimiters,
    clientIpConfig: resolveClientIpConfig(env),
    corsOrigins,
    oidc,
    secureCookies: secure,
    includeOpenapi: !secure || parseDeploymentEnvironment(env.OSN_ENV) === "dev",
  };
  if (env.PULSE_LOGIN_URL) options.loginFallbackUrl = env.PULSE_LOGIN_URL;

  return createApp(options);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.DB) return misconfigured("missing DB");

    if (!cached || cached.dbBinding !== env.DB) {
      const logs = ManagedRuntime.make(loggerLayerFor(env));
      cached = { dbBinding: env.DB, logs, app: buildApp(env, logs) };
    }

    await keepArcKeysRegistered(cached.logs, (work) => ctx.waitUntil(work));

    return cached.app.fetch(request);
  },
};
