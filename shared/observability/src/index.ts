import { Layer } from "effect";

import { loadConfig, type ConfigOverrides, type ObservabilityConfig } from "./config";
import { makeLoggerLayer } from "./logger/layer";
import { makeTracingLayer } from "./tracing/layer";

export { loadConfig, type ObservabilityConfig, type ConfigOverrides } from "./config";

export {
  makeLoggerLayer,
  PrettyLoggerLive,
  redact,
  REDACT_KEYS,
  REDACTION_PLACEHOLDER,
} from "./logger";

export {
  createCounter,
  createHistogram,
  createUpDownCounter,
  LATENCY_BUCKETS_SECONDS,
  BYTE_BUCKETS,
  recordHttpRequest,
  httpServerRequests,
  httpServerRequestDuration,
  httpServerActiveRequests,
  type Counter,
  type Histogram,
  type UpDownCounter,
  type CounterOpts,
  type HistogramOpts,
  type HttpAttrs,
  type HttpInFlightAttrs,
  type Result,
  type AuthMethod,
  type RegisterStep,
  type ArcVerifyResult,
  type GraphConnectionAction,
  type GraphBlockAction,
  type EventStatus,
} from "./metrics";

export { makeTracingLayer, otlpExporterUrl } from "./tracing/layer";
export {
  installWorkersTracing,
  NoopTracingLive,
  WorkersTracingLive,
  type WorkersSpan,
  type WorkersTracing,
} from "./tracing";

export { observabilityPlugin, healthRoutes, type HealthRoutesOptions } from "./elysia";

/**
 * Combined Bun observability layer — the redacting logger + the NodeSdk OTLP
 * layer. Build it once into the application's `ManagedRuntime` at boot, never
 * per request (`wiki/shared/backend-patterns.md`):
 *
 *   const runtime = ManagedRuntime.make(makeObservabilityLayer(config));
 *   const app = new Elysia().use(observabilityPlugin()).use(routes(runtime));
 */
export const makeObservabilityLayer = (config: ObservabilityConfig): Layer.Layer<never> =>
  Layer.mergeAll(makeLoggerLayer(config), makeTracingLayer(config));

/** The config + layer pair handed back by {@link initObservability}. */
export interface ObservabilityBootstrap {
  readonly config: ObservabilityConfig;
  readonly layer: Layer.Layer<never>;
}

/**
 * One-shot bootstrap: load config from env, build the combined layer,
 * and return both. Call at service start:
 *
 *   const { config, layer } = initObservability({ serviceName: "pulse-api" });
 */
export const initObservability = (overrides: ConfigOverrides = {}): ObservabilityBootstrap => {
  const config = loadConfig(overrides);
  const layer = makeObservabilityLayer(config);
  return { config, layer };
};
