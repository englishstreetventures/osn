import { loadConfig } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { WorkersTracingLive } from "@shared/observability/tracing";
import { Layer, ManagedRuntime, type Effect } from "effect";

/**
 * The Worker's runtime: the shared redacting logger, and `WorkersTracingLive`
 * to mirror each `Effect.withSpan` into the invocation's Cloudflare trace once
 * the handler has installed `ctx.tracing`.
 *
 * Built once per isolate, and lazily: `Layer.suspend` defers `loadConfig`
 * to the first effect run inside a handler. On workerd,
 * `nodejs_compat_populate_process_env` fills `process.env` (`OSN_ENV`,
 * `OSN_LOG_LEVEL`) only on first access in a request, so a config read at
 * module load would pin every tier to `local`.
 */
let built: Layer.Layer<never> | undefined;

const layer: Layer.Layer<never> = Layer.suspend(() => {
  built ??= Layer.merge(
    makeLoggerLayer(loadConfig({ serviceName: "billing-api" })),
    WorkersTracingLive,
  );
  return built;
});

const runtime = ManagedRuntime.make(layer);

/** Runs an effect with the Worker's logger and tracer. */
export const runBilling = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  runtime.runPromise(effect);
