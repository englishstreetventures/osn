import { loadConfig } from "@shared/observability/config";
import { makeLoggerLayer } from "@shared/observability/logger";
import { WorkersTracingLive } from "@shared/observability/tracing";
import { Layer, ManagedRuntime, type Effect } from "effect";

let built: Layer.Layer<never> | undefined;

const layer: Layer.Layer<never> = Layer.suspend(() => {
  built ??= Layer.merge(
    makeLoggerLayer(loadConfig({ serviceName: "musubi-support" })),
    WorkersTracingLive,
  );
  return built;
});

const runtime = ManagedRuntime.make(layer);

/** Runs an effect on the Worker's one `ManagedRuntime`, with its logger and tracer. */
export const runSupport = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  runtime.runPromise(effect);
