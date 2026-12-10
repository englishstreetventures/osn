import { metrics, type Attributes } from "@opentelemetry/api";
import {
  MeterProvider,
  MetricReader,
  type CollectionResult,
  type MetricData,
} from "@opentelemetry/sdk-metrics";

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

async function collectAll(): Promise<MetricData[]> {
  const result: CollectionResult = await reader.collect();
  return result.resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
}

function sameAttributes(a: Attributes, b: Attributes): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

/**
 * The cumulative value of one counter data point, or 0 when nothing has
 * recorded it yet. `attrs` is the data point's whole attribute set. Every file
 * a vitest worker runs shares this provider, so read a delta, never an
 * absolute: {@link counterDelta}.
 *
 * Throws when this harness is not the installed provider (vitest loads it
 * through `setupFiles`): a NoOp meter reads 0 whatever the code does.
 */
export async function counterValue(name: string, attrs: Attributes = {}): Promise<number> {
  if (metrics.getMeterProvider() !== provider) {
    throw new Error(
      `metrics harness is not the installed MeterProvider, so counter "${name}" would read 0 whatever the code does. Run through vitest, whose setupFiles load tests/support/metrics.ts.`,
    );
  }
  const metric = (await collectAll()).find((m) => m.descriptor.name === name);
  const point = metric?.dataPoints.find((p) => sameAttributes(p.attributes, attrs));
  return typeof point?.value === "number" ? point.value : 0;
}

/** Reads one counter data point now; the answer reads how far it has moved since. */
export async function counterDelta(name: string, attrs: Attributes) {
  const before = await counterValue(name, attrs);
  return async () => (await counterValue(name, attrs)) - before;
}
