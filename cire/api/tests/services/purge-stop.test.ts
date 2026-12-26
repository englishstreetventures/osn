import { describe, expect, it } from "bun:test";

import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  SWEEP_STOP_KEY,
} from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { Effect, Logger } from "effect";

import { type PurgeStopOptions, purgeUnlessStopped } from "../../src/services/purge-stop";
import { r2Uploaded } from "../test-helpers/library-dates";

const NOW_MS = Temporal.Instant.from("2026-12-08T04:00:00.000Z").epochMilliseconds;
const DAY_MS = 86_400_000;

const UNREADABLE = "deletion sweep stop unreadable; the wedding purge waits";
const STOPPED = "deletion sweeps stopped";

const stoppedSince = (uploaded: number): Pick<DeletionRecordBucket, "head"> => ({
  head: async () => ({ uploaded: r2Uploaded(Temporal.Instant.fromEpochMilliseconds(uploaded)) }),
});

async function runStop(options: Partial<PurgeStopOptions>) {
  let ran = 0;
  const logs: Array<{ level: string; message: unknown }> = [];
  const capture = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      logs.push({ level: logLevel, message });
    }),
  ]);
  await Effect.runPromise(
    purgeUnlessStopped(
      Effect.sync(() => {
        ran += 1;
      }),
      { bucket: undefined, deployed: true, nowMs: NOW_MS, ...options },
    ).pipe(Effect.provide(capture)),
  );
  return { ran, logs };
}

describe("purgeUnlessStopped", () => {
  it("runs the purge, and logs nothing, while the bucket holds no stop", async () => {
    const { ran, logs } = await runStop({ bucket: memoryDeletionRecordBucket() });
    expect(ran).toBe(1);
    expect(logs).toEqual([]);
  });

  it("skips the purge while sweep/stop stands, with a warning that counts its age", async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const { ran, logs } = await runStop({
      bucket,
      nowMs: Temporal.Now.instant().epochMilliseconds,
    });
    expect(ran).toBe(0);
    expect(logs).toEqual([{ level: "Warn", message: [STOPPED, { age_days: 0 }] }]);
  });

  it("logs a stop at error level from exactly one day old, the runbook's limit", async () => {
    const young = await runStop({ bucket: stoppedSince(NOW_MS - DAY_MS + 1) });
    expect(young.logs).toEqual([{ level: "Warn", message: [STOPPED, { age_days: 0 }] }]);

    const dayOld = await runStop({ bucket: stoppedSince(NOW_MS - DAY_MS) });
    expect(dayOld.ran).toBe(0);
    expect(dayOld.logs).toEqual([{ level: "Error", message: [STOPPED, { age_days: 1 }] }]);
  });

  it("a failing bucket stops the purge", async () => {
    const { ran, logs } = await runStop({
      bucket: { head: () => Promise.reject(new Error("r2 down")) },
    });
    expect(ran).toBe(0);
    expect(logs).toEqual([{ level: "Error", message: [UNREADABLE] }]);
  });

  it("a bucket that never answers stops the purge once the timeout passes", async () => {
    const { ran, logs } = await runStop({
      bucket: { head: () => new Promise<never>(() => undefined) },
      timeoutMs: 5,
    });
    expect(ran).toBe(0);
    expect(logs).toEqual([{ level: "Error", message: [UNREADABLE] }]);
  });

  it("stops the purge on a deployed tier with no bucket bound", async () => {
    const { ran, logs } = await runStop({ bucket: undefined, deployed: true });
    expect(ran).toBe(0);
    expect(logs).toEqual([{ level: "Error", message: [UNREADABLE] }]);
  });

  it("runs the purge, and says nothing of a stop, on a local run with no bucket bound", async () => {
    const { ran, logs } = await runStop({ bucket: undefined, deployed: false });
    expect(ran).toBe(1);
    expect(logs).toEqual([]);
  });

  it("reads a bound bucket on a local run too", async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const { ran, logs } = await runStop({
      bucket,
      deployed: false,
      nowMs: Temporal.Now.instant().epochMilliseconds,
    });
    expect(ran).toBe(0);
    expect(logs).toEqual([{ level: "Warn", message: [STOPPED, { age_days: 0 }] }]);
  });
});
