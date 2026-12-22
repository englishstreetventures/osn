import { metrics, type Attributes } from "@opentelemetry/api";
import { MeterProvider, MetricReader } from "@opentelemetry/sdk-metrics";

class OnDemandMetricReader extends MetricReader {
  protected override onForceFlush(): Promise<void> {
    return Promise.resolve();
  }
  protected override onShutdown(): Promise<void> {
    return Promise.resolve();
  }
}

const reader = new OnDemandMetricReader();
const provider = new MeterProvider({ readers: [reader] });

metrics.setGlobalMeterProvider(provider);

/** One counter's value for one set of attributes. */
export interface CounterPoint {
  readonly attributes: Attributes;
  readonly value: number;
}

const keyOf = (attributes: Attributes) => JSON.stringify(Object.entries(attributes).toSorted());

async function pointsOf(name: string): Promise<readonly CounterPoint[]> {
  if (metrics.getMeterProvider() !== provider) {
    throw new Error(`another MeterProvider is installed, so "${name}" would read as never written`);
  }
  const { resourceMetrics } = await reader.collect();
  return resourceMetrics.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter(({ descriptor }) => descriptor.name === name)
    .flatMap(({ dataPoints }) =>
      dataPoints.map(({ attributes, value }) => ({ attributes, value: Number(value) })),
    );
}

/**
 * Starts reading a counter of this process. The answer says what `name` has
 * gained since, for each set of attributes that gained anything.
 */
export async function counterGains(name: string): Promise<() => Promise<readonly CounterPoint[]>> {
  const before = new Map(
    (await pointsOf(name)).map(({ attributes, value }) => [keyOf(attributes), value]),
  );
  return async () =>
    (await pointsOf(name))
      .map(({ attributes, value }) => ({
        attributes,
        value: value - (before.get(keyOf(attributes)) ?? 0),
      }))
      .filter(({ value }) => value > 0)
      .toSorted((a, b) => keyOf(a.attributes).localeCompare(keyOf(b.attributes)));
}
