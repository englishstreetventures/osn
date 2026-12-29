import { isMainThread } from "node:worker_threads";

import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createDayClock } from "../../src/lib/day-clock";
import { localDay } from "../../src/lib/days";
import { checklistCount } from "../../src/lib/rail-counts";

const FIRST_EVENING = isoToEpochMilliseconds("2026-10-01T23:59:00");

const dueIn15Days = [{ status: "open" as const, dueAt: "2026-10-16" }];

let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIRST_EVENING);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

describe("createDayClock", () => {
  it("moves just after local midnight, and a task 15 days out joins the 14-day count then", () => {
    const now = createRoot((done) => {
      dispose = done;
      return createDayClock();
    });
    expect(checklistCount(dueIn15Days, now())).toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(now()).toBe(FIRST_EVENING);
    vi.advanceTimersByTime(40_000);
    flush();
    expect(localDay(now())).toBe("2026-10-02");
    expect(checklistCount(dueIn15Days, now())?.shown).toBe("1 due");
  });

  it.runIf(isMainThread)("moves at the reader's midnight where UTC is a day ahead", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    vi.setSystemTime(isoToEpochMilliseconds("2026-10-02T05:30:00Z"));
    const now = createRoot((done) => {
      dispose = done;
      return createDayClock();
    });
    expect(localDay(now())).toBe("2026-10-01");
    vi.advanceTimersByTime(2 * 3_600_000);
    flush();
    expect(localDay(now())).toBe("2026-10-02");
  });

  it("stops with its owner", () => {
    const now = createRoot((done) => {
      dispose = done;
      return createDayClock();
    });
    dispose?.();
    dispose = undefined;
    vi.advanceTimersByTime(2 * 86_400_000);
    flush();
    expect(now()).toBe(FIRST_EVENING);
  });
});
