import { loadConfig } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { WorkersTracingLive } from "@shared/observability/tracing";
import { Layer, ManagedRuntime, type Effect } from "effect";

let builtLayer: Layer.Layer<never> | undefined;

export const osnLoggerLayer: Layer.Layer<never> = Layer.suspend(() => {
  builtLayer ??= Layer.merge(
    makeLoggerLayer(loadConfig({ serviceName: "osn-api" })),
    WorkersTracingLive,
  );
  return builtLayer;
});

const osnRuntime = ManagedRuntime.make(osnLoggerLayer);

/**
 * Run a fully-resolved osn effect to a Promise with the redacting logger
 * installed. The effect must already have its services (`DbService`,
 * `EmailService`, …) provided and its typed errors handled — this only swaps in
 * the logger. Use on the Workers path instead of bare `Effect.runPromise` so no
 * log line escapes redaction.
 */
export const runOsn = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
  osnRuntime.runPromise(effect);

/**
 * Synchronous counterpart for framework error boundaries and startup banners,
 * where there is no Promise to await.
 */
export const runOsnSync = <A, E>(effect: Effect.Effect<A, E, never>): A =>
  osnRuntime.runSync(effect);
