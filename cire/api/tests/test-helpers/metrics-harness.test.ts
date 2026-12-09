import { afterEach, describe, expect, it } from "bun:test";

import { metrics } from "@opentelemetry/api";

import { CIRE_METRICS, metricDietaryPreset, metricR2ReconcileBatch } from "../../src/metrics";
import { counterValue, histogramPoint } from "./metrics-harness";

const installed = metrics.getMeterProvider();
afterEach(() => {
  if (metrics.getMeterProvider() !== installed) {
    metrics.disable();
    metrics.setGlobalMeterProvider(installed);
  }
});

describe("counterValue", () => {
  it("answers 0 for a metric nothing has recorded", async () => {
    expect(await counterValue("cire.no.such.metric", { reason: "none" })).toBe(0);
  });

  it("matches on the WHOLE attribute set, never a subset", async () => {
    metricDietaryPreset("sesame");
    expect(await counterValue(CIRE_METRICS.dietaryPreset, { preset: "sesame" })).toBeGreaterThan(0);
    expect(await counterValue(CIRE_METRICS.dietaryPreset, { preset: "sesame", extra: "x" })).toBe(
      0,
    );
    expect(await counterValue(CIRE_METRICS.dietaryPreset, {})).toBe(0);
  });

  it("throws rather than answering 0 when this harness is not the provider", async () => {
    metrics.disable();
    expect(metrics.getMeterProvider()).not.toBe(installed);
    await expect(counterValue(CIRE_METRICS.dietaryPreset, { preset: "sesame" })).rejects.toThrow(
      /not the installed MeterProvider/,
    );
  });

  it("reads again correctly once the provider is back", async () => {
    expect(metrics.getMeterProvider()).toBe(installed);
    const before = await counterValue(CIRE_METRICS.dietaryPreset, { preset: "sesame" });
    metricDietaryPreset("sesame");
    expect(await counterValue(CIRE_METRICS.dietaryPreset, { preset: "sesame" })).toBe(before + 1);
  });
});

describe("histogramPoint", () => {
  it("reads a histogram's count and sum, on the whole attribute set", async () => {
    const before = await histogramPoint(CIRE_METRICS.r2ReconcileBatchSize, { bucket: "assets" });
    metricR2ReconcileBatch("assets", 3);
    metricR2ReconcileBatch("assets", 4);
    expect(await histogramPoint(CIRE_METRICS.r2ReconcileBatchSize, { bucket: "assets" })).toEqual({
      count: before.count + 2,
      sum: before.sum + 7,
    });
    expect(
      await histogramPoint(CIRE_METRICS.r2ReconcileBatchSize, { bucket: "assets", extra: "x" }),
    ).toEqual({ count: 0, sum: 0 });
  });

  it("throws rather than answering zeros when this harness is not the provider", async () => {
    metrics.disable();
    await expect(
      histogramPoint(CIRE_METRICS.r2ReconcileBatchSize, { bucket: "assets" }),
    ).rejects.toThrow(/not the installed MeterProvider/);
  });
});
