import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDayClock } from "../../src/lib/day-clock";
import { checklistCount } from "../../src/lib/rail-counts";

const FIRST_EVENING = new Date(2026, 9, 1, 23, 59, 0).getTime();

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
    expect(new Date(now()).getDate()).toBe(2);
    expect(checklistCount(dueIn15Days, now())?.shown).toBe("1 due");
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
