import type { D1Database } from "@cloudflare/workers-types";
import { arcKidMacSecret } from "@shared/crypto/arc-kid";
import { loadConfig, parseDeploymentEnvironment } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { Effect, type Layer } from "effect";
import { Compiled } from "elysia";

import "./aot-capture";
import { SERVICE_NAME, type App } from "./app";
import { isNonLocalEnv } from "./lib/cors-config";
import { findMissingZapRateLimitBinding } from "./lib/native-rate-limiters";
import { registerWithOsnApi } from "./services/zapGraphBridge";
import { buildApp, type Env } from "./worker-app";

export type { App, Env };
export { createApp } from "./app";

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

let keptAppWarned = false;

function warnOfKeptApp(loggerLayer: Layer.Layer<never>): void {
  if (keptAppWarned) return;
  keptAppWarned = true;
  try {
    Effect.runSync(
      Effect.logWarning("zap-api kept its precompiled app across a changed binding", {
        binding: "DB",
      }).pipe(Effect.annotateLogs({ service: SERVICE_NAME }), Effect.provide(loggerLayer)),
    );
  } catch {}
}

function build(env: Env, dbBinding: D1Database): NonNullable<typeof cached> {
  const loggerLayer = loggerLayerFor(env);
  return { dbBinding, loggerLayer, app: buildApp(env) };
}

const misconfigured = (detail: string): Response =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });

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

    if (isNonLocalEnv({ ZAP_ENV: env.ZAP_ENV, OSN_ENV: env.OSN_ENV })) {
      const missingRateLimit = findMissingZapRateLimitBinding(env);
      if (missingRateLimit) return misconfigured(`missing ${missingRateLimit} binding`);
    }

    if (!cached) {
      cached = build(env, env.DB);
      warnOfUncheckedKids(env, cached.loggerLayer);
    } else if (cached.dbBinding !== env.DB) {
      if (Compiled.hasProgram(cached.app["~programId"])) {
        warnOfKeptApp(cached.loggerLayer);
      } else {
        cached = build(env, env.DB);
        warnOfUncheckedKids(env, cached.loggerLayer);
      }
    }

    void ensureRegistered(cached.loggerLayer);

    return cached.app.fetch(request);
  },
};
