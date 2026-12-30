import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetRsvpsCache,
  ensureReplies,
  ensureRsvpsLoaded,
  hasTableRsvps,
  peekCachedRsvps,
  REPLIES_REFRESH_MS,
  type RsvpEvent,
  rsvpTotals,
  watchReplies,
} from "../../src/lib/rsvps-store";
import { RETURN_FRESH_MS } from "../../src/lib/wedding-cache";

const event = (over: Partial<RsvpEvent>): RsvpEvent => ({
  id: "evt",
  name: "Event",
  invited: 0,
  attending: 0,
  declined: 0,
  maybe: 0,
  responded: 0,
  noResponse: 0,
  guests: [],
  unresponded: [],
  ...over,
});

const reads = vi.fn(
  async () =>
    new Response(JSON.stringify({ events: [event({ invited: 2, responded: 1, attending: 1 })] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
);

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

let dispose: (() => void) | undefined;

const watch = () =>
  createRoot((done) => {
    dispose = done;
    watchReplies("wed_1", reads, () => {});
  });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(isoToEpochMilliseconds("2026-10-01T09:00:00Z"));
  __resetRsvpsCache();
  reads.mockClear();
  setVisibility("visible");
  await ensureReplies("wed_1", reads);
  reads.mockClear();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  Reflect.deleteProperty(document, "visibilityState");
  vi.useRealTimers();
});

describe("watchReplies", () => {
  it("reads the replies once a minute while the tab is in front", async () => {
    watch();
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(reads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("skips a tick that comes within half a minute of a read", async () => {
    watch();
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS - 20_000);
    await ensureReplies("wed_1", reads);
    expect(reads).not.toHaveBeenCalled();
    setVisibility("hidden");
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while the tab is hidden, however long", async () => {
    watch();
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(10 * REPLIES_REFRESH_MS);
    expect(reads).not.toHaveBeenCalled();
  });

  it("reads on the tab's return once the replies are ten seconds old, and not before", async () => {
    watch();
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(RETURN_FRESH_MS - 1_000);
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).not.toHaveBeenCalled();
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(2_000);
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("keeps the replies shown when a poll fails, and empties them when the seat lost access", async () => {
    const errors: unknown[] = [];
    createRoot((done) => {
      dispose = done;
      watchReplies("wed_1", reads, (err) => errors.push(err));
    });
    reads.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(errors).toHaveLength(1);
    expect(peekCachedRsvps("wed_1")?.events).toHaveLength(1);
    reads.mockResolvedValueOnce(new Response("{}", { status: 403 }));
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(errors).toHaveLength(2);
    expect(peekCachedRsvps("wed_1")).toBeNull();
  });

  it("keeps the held replies, badges and all, when a poll answers the same, and takes a changed answer", async () => {
    __resetRsvpsCache();
    await ensureRsvpsLoaded("wed_1", async () => ({
      events: [event({ invited: 2, responded: 1, attending: 1 })],
      withBadges: true,
    }));
    const held = peekCachedRsvps("wed_1");
    watch();
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(peekCachedRsvps("wed_1")).toBe(held);
    expect(hasTableRsvps("wed_1")).toBe(true);
    reads.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ events: [event({ invited: 2, responded: 2, attending: 2 })] }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS);
    expect(peekCachedRsvps("wed_1")?.events[0]?.responded).toBe(2);
    expect(peekCachedRsvps("wed_1")?.withBadges).toBe(false);
  });

  it("reads on a tick when the last read was more than half a minute before", async () => {
    watch();
    await vi.advanceTimersByTimeAsync(RETURN_FRESH_MS + 10_000);
    setVisibility("hidden");
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REPLIES_REFRESH_MS - RETURN_FRESH_MS - 10_000);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("stops its timer and its listener with its owner", async () => {
    watch();
    dispose?.();
    dispose = undefined;
    await vi.advanceTimersByTimeAsync(5 * REPLIES_REFRESH_MS);
    setVisibility("hidden");
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("rsvpTotals", () => {
  it("sums every tally over every event", () => {
    expect(
      rsvpTotals([
        event({ invited: 40, attending: 30, declined: 4, maybe: 1, responded: 35, noResponse: 5 }),
        event({ invited: 70, attending: 60, declined: 1, maybe: 0, responded: 61, noResponse: 9 }),
      ]),
    ).toEqual({
      invited: 110,
      attending: 90,
      declined: 5,
      maybe: 1,
      responded: 96,
      noResponse: 14,
      eventCount: 2,
    });
  });
});
