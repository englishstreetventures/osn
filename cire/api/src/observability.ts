import { loadConfig } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { WorkersTracingLive } from "@shared/observability/tracing";
import { Layer, ManagedRuntime, type Effect } from "effect";

let builtLayer: Layer.Layer<never> | undefined;

const cireLoggerLayer: Layer.Layer<never> = Layer.suspend(() => {
  builtLayer ??= Layer.merge(
    makeLoggerLayer(loadConfig({ serviceName: "cire-api" })),
    WorkersTracingLive,
  );
  return builtLayer;
});

const cireRuntime = ManagedRuntime.make(cireLoggerLayer);

/**
 * Run a fully-resolved cire effect to a Promise with the redacting logger
 * installed. The effect must already have its services (`DbService`,
 * `R2Service`, `AssetsR2Service`, …) provided and its typed errors handled —
 * this only swaps in the logger. Use everywhere instead of bare
 * `Effect.runPromise` so no log line escapes redaction.
 */
export const runCire = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
  cireRuntime.runPromise(effect);

/**
 * Synchronous counterpart for the framework error boundary (`app.ts` onError)
 * and the local dev-server banners, where there is no Promise to await.
 */
export const runCireSync = <A, E>(effect: Effect.Effect<A, E, never>): A =>
  cireRuntime.runSync(effect);
