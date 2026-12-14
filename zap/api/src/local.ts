import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { initObservability, PrettyLoggerLive } from "@shared/observability";
import { Effect } from "effect";

import { createApp, SERVICE_NAME } from "./app";
import { assertCorsOriginsConfigured, isNonLocalEnv, resolveCorsOrigins } from "./lib/cors-config";
import { DEFAULT_JWKS_URL, DEFAULT_VERIFICATION } from "./lib/jwks";
import { registerWithOsnApi } from "./services/zapGraphBridge";

const { layer: observabilityLayer } = initObservability({ serviceName: SERVICE_NAME });

const nonLocal = isNonLocalEnv(process.env);

if (nonLocal && DEFAULT_JWKS_URL.startsWith("http://")) {
  throw new Error("OSN_JWKS_URL must use HTTPS in non-local environments");
}

const corsOrigins = resolveCorsOrigins(process.env);
assertCorsOriginsConfigured(corsOrigins, nonLocal);

const bucket = memoryDeletionRecordBucket();
const app = createApp({
  verification: DEFAULT_VERIFICATION,
  corsOrigins,
  deletionRecords: r2DeletionRecordStore(bucket),
  deletionRecordBucket: bucket,
  clientIpConfig: {},
});

const port = process.env.PORT || 3002;

app.listen({ port, reusePort: false });

void Effect.runPromise(
  Effect.logInfo("zap-api listening (local / bun:sqlite)").pipe(
    Effect.annotateLogs({ port: String(port), service: SERVICE_NAME }),
    Effect.provide(PrettyLoggerLive),
    Effect.provide(observabilityLayer),
  ),
);

void registerWithOsnApi()
  .then((registered) => {
    if (registered) return;
    return Effect.runPromise(
      Effect.logWarning(
        "zap-api: ARC key registration skipped — INTERNAL_SERVICE_SECRET is unset. " +
          "Social-graph consent checks will fail closed (chats reject members) until it is set.",
      ).pipe(
        Effect.annotateLogs({ service: SERVICE_NAME }),
        Effect.provide(PrettyLoggerLive),
        Effect.provide(observabilityLayer),
      ),
    ).catch(() => undefined);
  })
  .catch((err: unknown) => {
    void Effect.runPromise(
      Effect.logError("zap-api: failed to register ARC key with osn/api", err).pipe(
        Effect.annotateLogs({ service: SERVICE_NAME }),
        Effect.provide(PrettyLoggerLive),
        Effect.provide(observabilityLayer),
      ),
    ).catch(() => undefined);
  });
