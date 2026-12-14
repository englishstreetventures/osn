import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { arcKidMacSecret } from "@shared/crypto/arc-kid";
import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { loadConfig, parseDeploymentEnvironment } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { makeDbD1Live } from "@zap/db/service";
import { Effect, type Layer } from "effect";

import { createApp, SERVICE_NAME, type App } from "./app";
import { assertCorsOriginsConfigured, isNonLocalEnv, resolveCorsOrigins } from "./lib/cors-config";
import { DEFAULT_ISSUER_URL, DEFAULT_JWKS_URL } from "./lib/jwks";
import { registerWithOsnApi } from "./services/zapGraphBridge";

export type { App };
export { createApp } from "./app";

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars]);
 * regenerate the full set with `bunx wrangler types` when bindings change.
 * `DB` is optional so a misconfigured deployment fails at the edge with a 503
 * rather than a type lie.
 */
export interface Env {
  DB?: D1Database;
  /**
   * The `zap-deletion-records` R2 bucket: each account erasure is recorded
   * here before Zap erases anything, so a D1 restore cannot lose it. Absent ⇒
   * every erasure answers 503, on every tier.
   */
  DELETION_RECORDS?: R2Bucket;
  /**
   * The bearer of the operator's replay of the deletion records after a
   * restore (`routes/deletionReplay.ts`), read from `process.env` per request.
   * Optional, production only; unset or under 32 characters ⇒ 501.
   */
  ZAP_DELETION_REPLAY_SECRET?: string;
  /**
   * The secret osn-api keys the MAC on its ARC key ids with (the SAME value
   * osn-api holds), read from `process.env` per request by the internal
   * routes. Shorter than 32 characters ⇒ no key id is checked, logged once per
   * app build ({@link warnOfUncheckedKids}).
   */
  OSN_ARC_KID_SECRET?: string;
  /**
   * JWKS endpoint of the OSN issuer that signs access tokens (W1/W2 — ES256
   * verification). Required in deployed envs so the Worker verifies Bearer
   * tokens against the real OSN key set; an unset URL would otherwise leave
   * token verification unanchored.
   */
  OSN_JWKS_URL?: string;
  /** Expected `iss` on access tokens — osn-api's own `OSN_ISSUER_URL`. */
  OSN_ISSUER_URL?: string;
  /** CORS allowlist, comma-separated. */
  ZAP_CORS_ORIGIN?: string;
  /** Environment discriminator — `local` vs anything else. */
  ZAP_ENV?: string;
  OSN_ENV?: string;
}

let cached: { app: App; dbBinding: D1Database; loggerLayer: Layer.Layer<never> } | undefined;

function loggerLayerFor(env: Env): Layer.Layer<never> {
  const tier = parseDeploymentEnvironment(env.ZAP_ENV ?? env.OSN_ENV);
  return makeLoggerLayer(
    loadConfig({ serviceName: SERVICE_NAME, env: tier === "local" ? "dev" : tier }),
  );
}

function warnOfUncheckedKids(env: Env, loggerLayer: Layer.Layer<never>): void {
  const kidSecret = env.OSN_ARC_KID_SECRET;
  if (kidSecret === undefined || arcKidMacSecret(kidSecret) !== undefined) return;
  try {
    Effect.runSync(
      Effect.logWarning(
        "osn-api's ARC key ids are not checked: OSN_ARC_KID_SECRET is shorter than 32 characters",
        {
          detail:
            "set the value osn-api holds, from `openssl rand -base64 32`, and redeploy the Worker",
        },
      ).pipe(Effect.annotateLogs({ service: SERVICE_NAME }), Effect.provide(loggerLayer)),
    );
  } catch {}
}

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

/** Constructs the Zap Worker Elysia app for the given environment bindings. */
export function buildApp(env: Env): App {
  const nonLocal = isNonLocalEnv({ ZAP_ENV: env.ZAP_ENV, OSN_ENV: env.OSN_ENV });

  const jwksUrl = env.OSN_JWKS_URL;
  if (nonLocal && (!jwksUrl || jwksUrl.startsWith("http://"))) {
    throw new Error("OSN_JWKS_URL must be set and use HTTPS in non-local environments");
  }

  const issuer = env.OSN_ISSUER_URL || DEFAULT_ISSUER_URL;
  if (nonLocal && (!env.OSN_ISSUER_URL || issuer.startsWith("http://"))) {
    throw new Error("OSN_ISSUER_URL must be set and use HTTPS in non-local environments");
  }

  const corsOrigins = resolveCorsOrigins({
    ZAP_CORS_ORIGIN: env.ZAP_CORS_ORIGIN,
    ZAP_ENV: env.ZAP_ENV,
    OSN_ENV: env.OSN_ENV,
  });
  assertCorsOriginsConfigured(corsOrigins, nonLocal);

  return createApp({
    dbLayer: makeDbD1Live(env.DB as D1Database),
    verification: { jwksUrl: jwksUrl ?? DEFAULT_JWKS_URL, issuer },
    corsOrigins,
    deletionRecords: env.DELETION_RECORDS
      ? r2DeletionRecordStore(env.DELETION_RECORDS)
      : missingDeletionRecordStore(),
    deletionRecordBucket: env.DELETION_RECORDS ?? null,
    clientIpConfig: { trustCloudflare: true },
  });
}

let _registration: Promise<void> | undefined;

function ensureRegistered(loggerLayer: Layer.Layer<never>): Promise<void> {
  _registration ??= registerWithOsnApi()
    .then((registered) => {
      if (registered) return;
      return Effect.runPromise(
        Effect.logWarning(
          "zap-api: ARC key registration skipped — INTERNAL_SERVICE_SECRET is unset. " +
            "Social-graph consent checks will fail closed (chats reject members) until it is set.",
        ).pipe(Effect.annotateLogs({ service: SERVICE_NAME }), Effect.provide(loggerLayer)),
      ).catch(() => undefined);
    })
    .catch((err: unknown) => {
      _registration = undefined;
      return Effect.runPromise(
        Effect.logError("zap-api: failed to register ARC key with osn/api", err).pipe(
          Effect.annotateLogs({ service: SERVICE_NAME }),
          Effect.provide(loggerLayer),
        ),
      ).catch(() => undefined);
    });
  return _registration;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.DB) return misconfigured("missing DB");

    if (!cached || cached.dbBinding !== env.DB) {
      cached = { dbBinding: env.DB, app: buildApp(env), loggerLayer: loggerLayerFor(env) };
      warnOfUncheckedKids(env, cached.loggerLayer);
    }

    void ensureRegistered(cached.loggerLayer);

    return cached.app.fetch(request);
  },
};
