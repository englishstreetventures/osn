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
 * The cumulative value of one counter data point, or 0 when nothing has recorded
 * it yet. `attrs` must be the data point's WHOLE attribute set, not a subset.
 *
 * Throws rather than answering 0 when this harness is not the installed
 * provider: a NoOp meter records nothing, so every assertion would otherwise
 * fail as "expected 1, received 0" with nothing to say the harness never ran.
 */
export async function counterValue(name: string, attrs: Attributes = {}): Promise<number> {
  if (metrics.getMeterProvider() !== provider) {
    throw new Error(
      `metrics harness is not the installed MeterProvider — counter "${name}" would read 0 whatever the code does. ` +
        `Run through \`bun run --cwd cire/api test\`, which preloads tests/test-helpers/metrics-harness.ts.`,
    );
  }
  const metric = (await collectAll()).find((m) => m.descriptor.name === name);
  if (!metric) return 0;
  const point = metric.dataPoints.find((p) => sameAttributes(p.attributes, attrs));
  return typeof point?.value === "number" ? point.value : 0;
}

/**
 * How many values one histogram data point has recorded, and their sum; zeros
 * when nothing has recorded it yet. `attrs` is the point's whole attribute set,
 * as for {@link counterValue}, and the same delta rule applies to both fields.
 */
export async function histogramPoint(
  name: string,
  attrs: Attributes = {},
): Promise<{ count: number; sum: number }> {
  if (metrics.getMeterProvider() !== provider) {
    throw new Error(
      `metrics harness is not the installed MeterProvider — histogram "${name}" would read 0 whatever the code does. ` +
        `Run through \`bun run --cwd cire/api test\`, which preloads tests/test-helpers/metrics-harness.ts.`,
    );
  }
  const metric = (await collectAll()).find((m) => m.descriptor.name === name);
  const point = metric?.dataPoints.find((p) => sameAttributes(p.attributes, attrs));
  const value = point?.value;
  if (typeof value !== "object" || value === null || !("count" in value)) {
    return { count: 0, sum: 0 };
  }
  return { count: value.count, sum: value.sum ?? 0 };
}
