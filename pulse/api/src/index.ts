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

// Re-export the Eden treaty type so `@pulse/api` consumers and `./client` keep
// importing `App` from the package entry point.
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

/**
 * Client-IP trust policy for the per-IP limiters on the unauthenticated
 * discover / share / exposure surfaces. `PULSE_TRUSTED_PROXY_COUNT` is the
 * number of trusted reverse proxies in front of the Worker: the keying IP is
 * taken that many hops from the right of `x-forwarded-for` (the only
 * spoofing-resistant strategy). Unset → direct mode (socket peer). When fronted
 * by Cloudflare proper, key off `cf-connecting-ip` via `trustCloudflare`.
 */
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

// Build the Elysia graph once per isolate — `env` bindings are stable within an
// isolate, and `aot: false` means none of the graph is amortised by
// compilation. Rebuild defensively if the D1 binding identity ever changes.
// The logger is built alongside it, as a runtime, for the same reason and with
// the same lifetime: one per isolate, not one per log line. A runtime it
// replaces is left undisposed: its layer holds nothing to release, and a
// registration still running may yet write through it.
//
// Rate limiters use in-memory counters per isolate. The W4 limiters remain the
// correct policy + call sites; a globally-shared throttle on Workers belongs on
// a durable backing store (KV / Durable Object / Workers rate-limit binding) —
// tracked as an open issue. We never silently downgrade an explicitly-configured
// distributed limiter because none is wired here yet.
let cached: { app: App; dbBinding: D1Database; logs: LogRuntime } | undefined;

/**
 * The redacting logger for this Worker's own lines, its tier read from the
 * `env` binding, never `process.env`, which workerd fills only on first access
 * inside a handler. A tier that reads as `local` logs as `dev`: `local` is the
 * Bun host (`local.ts`), and anything running this file writes to Workers
 * Logs, where one structured object per entry is what can be queried.
 */
function loggerLayerFor(env: Env): Layer.Layer<never> {
  const tier = parseDeploymentEnvironment(env.OSN_ENV);
  return makeLoggerLayer(
    loadConfig({ serviceName: SERVICE_NAME, env: tier === "local" ? "dev" : tier }),
  );
}

// pulse-api's two outbound ARC keys, kept registered with osn-api by the
// requests this isolate serves (`lib/worker-arc-keys.ts`): a new isolate holds
// each request until both are registered or `BLOCK_BUDGET_MS` passes, and
// replaces a key before it ends.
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

  // Mirrors zap-api: fetching JWKS over plaintext HTTP in a deployed env
  // lets any process with network access serve a forged key set and mint
  // acceptable access tokens. Fail closed on a missing/plaintext URL.
  const jwksUrl = env.OSN_JWKS_URL;
  if (secure && (!jwksUrl || jwksUrl.startsWith("http://"))) {
    throw new Error("OSN_JWKS_URL must be set and use HTTPS in non-local environments");
  }

  // The JWKS proves a key is genuine; `iss` proves the token was minted for
  // this deployment rather than another OSN install. Required in a deployed
  // env for the same reason the JWKS URL is: an unset expected issuer is not
  // a soft default, it is the check not running. It must equal osn-api's own
  // `OSN_ISSUER_URL` byte for byte, so the two flip in the same deploy.
  // `||`, not `??`: an empty `OSN_ISSUER_URL` var is a misconfiguration, and
  // `??` would carry the empty string straight through to the verifier. The
  // presence check is ungated for the same reason as zap's — a tier that
  // reads as local because its env block is incomplete must still not run
  // with the check off.
  const issuerUrl = env.OSN_ISSUER_URL || DEFAULT_ISSUER_URL;
  if (secure && (!env.OSN_ISSUER_URL || issuerUrl.startsWith("http://"))) {
    throw new Error("OSN_ISSUER_URL must be set and use HTTPS in non-local environments");
  }

  // CORS allowlist — fail closed in non-local envs where PULSE_CORS_ORIGIN is
  // unset (an empty allowlist in a secure env is a misconfiguration).
  const corsOrigins = resolveCorsOrigins({ PULSE_CORS_ORIGIN: env.PULSE_CORS_ORIGIN }, secure);
  assertCorsOriginsConfigured(corsOrigins, secure);

  const rateLimiters: PulseRateLimiters = makeMemoryRateLimiters();

  // Browser sign-in (OIDC relying party). All five pieces or none — see
  // `lib/oidc.ts`. On a deployed tier an incomplete set is a misconfiguration
  // worth a log line, but not worth refusing to serve: every other route works
  // without it, and the sign-in legs answer `sign_in_unavailable`.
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
    // OpenAPI docs on `local` and `dev` only — see `AppOptions.includeOpenapi`.
    // Derived from the request-scoped binding, never `process.env`: workerd
    // leaves that empty during module evaluation, so a decision made at import
    // time would read every deployed tier as `local` and serve the docs
    // everywhere. Fails closed — `secure` treats anything that isn't exactly
    // `local` as deployed, and the parser answers `dev` only for
    // `dev`/`development`, so an unrecognised tier string is off, not on.
    includeOpenapi: !secure || parseDeploymentEnvironment(env.OSN_ENV) === "dev",
  };
  if (env.PULSE_LOGIN_URL) options.loginFallbackUrl = env.PULSE_LOGIN_URL;

  return createApp(options);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Fail closed at the edge if the D1 binding is missing rather than falling
    // back to the bun:sqlite `local` layer in a misconfigured deployment.
    if (!env.DB) return misconfigured("missing DB");

    if (!cached || cached.dbBinding !== env.DB) {
      const logs = ManagedRuntime.make(loggerLayerFor(env));
      cached = { dbBinding: env.DB, logs, app: buildApp(env, logs) };
    }

    await keepArcKeysRegistered(cached.logs, (work) => ctx.waitUntil(work));

    return cached.app.fetch(request);
  },
};
