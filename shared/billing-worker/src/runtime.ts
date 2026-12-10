import { loadConfig } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { WorkersTracingLive } from "@shared/observability/tracing";
import { Layer, ManagedRuntime, type Effect } from "effect";

/** Runs an effect with the Worker's logger and tracer. */
export type RunBilling = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;

/**
 * The Worker's one `ManagedRuntime`, its logger built from an observability
 * config naming `serviceName`, and the function that runs on it. Build it
 * once per isolate, at module load.
 */
export function makeRunBilling(serviceName: string): RunBilling {
  let built: Layer.Layer<never> | undefined;
  const layer: Layer.Layer<never> = Layer.suspend(() => {
    built ??= Layer.merge(makeLoggerLayer(loadConfig({ serviceName })), WorkersTracingLive);
    return built;
  });
  const runtime = ManagedRuntime.make(layer);
  return (effect) => runtime.runPromise(effect);
}
