import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createRsvpDeadlineState } from "../../src/components/createRsvpDeadlineState";
import type { RsvpDeadlineState } from "../../src/components/rsvp-deadline";
import type { RsvpDeadline } from "../../src/components/types";

const deadline = (over: Partial<RsvpDeadline> = {}): RsvpDeadline => ({
  date: "2026-09-01",
  timezone: "Australia/Sydney",
  closesAt: "2026-09-01T13:59:59.999Z",
  closed: false,
  ...over,
});

function mount(get: () => RsvpDeadline | null) {
  let state!: () => RsvpDeadlineState | null;
  let dispose!: () => void;
  createRoot((d) => {
    dispose = d;
    state = createRsvpDeadlineState(get);
  });
  flush();
  return { state, dispose };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createRsvpDeadlineState", () => {
  it("is null with no deadline and never schedules a timer", () => {
    vi.useFakeTimers();
    const { state, dispose } = mount(() => null);
    expect(state()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("flips to closed on its own when the deadline passes mid-session", () => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-09-01T13:59:00.000Z"));

    const { state, dispose } = mount(() => deadline());
    expect(state()).toBe("closing-soon");
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(61_000);

    flush();
    expect(state()).toBe("closed");
    dispose();
  });

  it("reports an already-passed deadline without waiting on a timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-10-01T00:00:00.000Z"));

    const { state, dispose } = mount(() => deadline({ closed: true }));
    expect(state()).toBe("closed");
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("does not schedule a deadline beyond setTimeout's 32-bit range", () => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-01-01T00:00:00.000Z"));

    const { state, dispose } = mount(() => deadline());
    expect(state()).toBe("open");
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("walks open → closing-soon → closed on one chained timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-08-02T13:59:59.999Z"));

    const { state, dispose } = mount(() => deadline());
    expect(state()).toBe("open");
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(23 * 24 * 60 * 60 * 1000 + 2000);

    flush();
    expect(state()).toBe("closing-soon");
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 2000);

    flush();
    expect(state()).toBe("closed");
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("ignores an unparseable closesAt rather than scheduling on NaN", () => {
    vi.useFakeTimers();
    const { state, dispose } = mount(() => deadline({ closesAt: "soon", closed: false }));
    expect(state()).toBe("open");
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("clears its timer on dispose", () => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-09-01T13:59:00.000Z"));

    const { dispose } = mount(() => deadline());
    expect(vi.getTimerCount()).toBe(1);
    dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
