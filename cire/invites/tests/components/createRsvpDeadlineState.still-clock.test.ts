import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createRsvpDeadlineState } from "../../src/components/createRsvpDeadlineState";

const MINUTE_BEFORE = isoToEpochMilliseconds("2026-09-01T13:59:00.000Z");
const WAIT = 59_999 + 1000;

beforeEach(() => {
  vi.useFakeTimers({ now: MINUTE_BEFORE });
});
afterEach(() => {
  vi.useRealTimers();
});

it("waits again when the timer fires at the very moment it was set, the clock put back meanwhile", () => {
  const { state, dispose } = createRoot((end) => ({
    dispose: end,
    state: createRsvpDeadlineState(() => ({
      date: "2026-09-01",
      timezone: "Australia/Sydney",
      closesAt: "2026-09-01T13:59:59.999Z",
      closed: false,
    })),
  }));
  flush();
  expect(vi.getTimerCount()).toBe(1);

  vi.setSystemTime(MINUTE_BEFORE - WAIT);
  vi.advanceTimersByTime(WAIT);
  flush();
  expect(state()).toBe("closing-soon");
  expect(vi.getTimerCount()).toBe(1);

  vi.advanceTimersByTime(WAIT);
  flush();
  expect(state()).toBe("closed");
  dispose();
});
