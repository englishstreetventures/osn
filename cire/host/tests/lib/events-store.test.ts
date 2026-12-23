import { afterEach, describe, expect, it, vi } from "vitest";

import {
  __resetEventsCache,
  dropEvents,
  ensureEventsLoaded,
  type EventRow,
  eventsAccessor,
  eventsFailedAccessor,
  hasCachedEvents,
  invalidateEvents,
  noteEventsUnread,
  setCachedEvents,
} from "../../src/lib/events-store";
import {
  __resetWeddingScope,
  closeWeddingScope,
  openWeddingScope,
} from "../../src/lib/wedding-scope";

const ROW = { id: "evt_1", name: "Reception" } as unknown as EventRow;

describe("ensureEventsLoaded", () => {
  afterEach(() => {
    __resetEventsCache();
  });

  it("dedupes concurrent callers onto one fetch", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await Promise.all([ensureEventsLoaded("wed_1", fetcher), ensureEventsLoaded("wed_1", fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(hasCachedEvents("wed_1")).toBe(true);
  });

  it("resolves immediately on a cache hit without refetching", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureEventsLoaded("wed_1", fetcher);
    await ensureEventsLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await expect(ensureEventsLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureEventsLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network down");
    });
    const [a, b] = await Promise.allSettled([
      ensureEventsLoaded("wed_1", failing),
      ensureEventsLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(failing).toHaveBeenCalledTimes(1);
    expect(hasCachedEvents("wed_1")).toBe(false);

    const recovering = vi.fn(async () => [ROW]);
    await ensureEventsLoaded("wed_1", recovering);
    expect(recovering).toHaveBeenCalledTimes(1);
    expect(hasCachedEvents("wed_1")).toBe(true);
  });

  it("keys strictly by weddingId — no cross-wedding sharing", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureEventsLoaded("wed_1", fetcher);
    await ensureEventsLoaded("wed_2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    let resolveStale!: (rows: EventRow[]) => void;
    const stale = new Promise<EventRow[]>((r) => {
      resolveStale = r;
    });
    const pending = ensureEventsLoaded("wed_1", () => stale);

    invalidateEvents("wed_1");
    resolveStale([{ ...ROW, id: "stale" }]);
    await pending;

    const fresh = vi.fn(async () => [{ ...ROW, id: "fresh" }]);
    await ensureEventsLoaded("wed_1", fresh);

    expect(fresh).toHaveBeenCalledTimes(1);
    expect(eventsAccessor("wed_1")()?.map((r) => r.id)).toEqual(["fresh"]);
    expect(hasCachedEvents("wed_1")).toBe(true);
  });

  it("a mounted consumer's captured accessor keeps the previous rows after invalidate", async () => {
    await ensureEventsLoaded("wed_1", async () => [ROW]);
    const mounted = eventsAccessor("wed_1");
    expect(mounted()).toEqual([ROW]);
    invalidateEvents("wed_1");
    expect(mounted()).toEqual([ROW]);
    expect(hasCachedEvents("wed_1")).toBe(false);
  });

  it("ensureEventsLoaded refetches after invalidate and replaces the stale rows on success", async () => {
    await ensureEventsLoaded("wed_1", async () => [{ ...ROW, id: "a" }]);
    invalidateEvents("wed_1");
    await expect(ensureEventsLoaded("wed_1", async () => [{ ...ROW, id: "b" }])).resolves.toBe(
      true,
    );
    expect(eventsAccessor("wed_1")()?.map((r) => r.id)).toEqual(["b"]);
    expect(hasCachedEvents("wed_1")).toBe(true);
  });

  it("ensureEventsLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    await ensureEventsLoaded("wed_1", async () => [ROW]);
    invalidateEvents("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureEventsLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(eventsAccessor("wed_1")()).toBeNull();
  });

  it("__resetEventsCache clears the stale flag along with the cache", async () => {
    await ensureEventsLoaded("wed_1", async () => [ROW]);
    invalidateEvents("wed_1");
    __resetEventsCache();
    setCachedEvents("wed_1", [{ ...ROW, id: "b" }]);
    expect(hasCachedEvents("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureEventsLoaded("wed_1", async () => [{ ...ROW, id: "seed" }]);
    invalidateEvents("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureEventsLoaded("wed_1", async () => {
      await gate;
      return [{ ...ROW, id: "abandoned" }];
    });

    invalidateEvents("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(eventsAccessor("wed_1")()?.map((r) => r.id)).toEqual(["seed"]);
    expect(hasCachedEvents("wed_1")).toBe(false);
  });
});

describe("eventsFailedAccessor", () => {
  afterEach(() => {
    __resetEventsCache();
  });

  const failed = () => eventsFailedAccessor("wed_1")();
  const refusedRead = () => ensureEventsLoaded("wed_1", () => Promise.reject(new Error("500")));

  it("says the last read failed, until rows arrive by a read or a write", async () => {
    expect(failed()).toBe(false);
    await expect(refusedRead()).rejects.toThrow("500");
    expect(failed()).toBe(true);
    await ensureEventsLoaded("wed_1", async () => [ROW]);
    expect(failed()).toBe(false);
    invalidateEvents("wed_1");
    await expect(refusedRead()).rejects.toThrow("500");
    setCachedEvents("wed_1", [ROW]);
    expect(failed()).toBe(false);
  });

  it.each([
    ["an invalidate", invalidateEvents],
    ["a dropped wedding", dropEvents],
  ])("is not set by a read from before %s", async (_name, supersede) => {
    let reject!: (err: Error) => void;
    const load = ensureEventsLoaded(
      "wed_1",
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        }),
    );
    supersede("wed_1");
    reject(new Error("late"));
    await expect(load).rejects.toThrow("late");
    expect(failed()).toBe(false);
  });

  it("is forgotten with the wedding, by a view that still holds the old accessor", async () => {
    const held = eventsFailedAccessor("wed_1");
    await expect(refusedRead()).rejects.toThrow("500");
    dropEvents("wed_1");
    expect(held()).toBe(false);
  });
});

describe("noteEventsUnread", () => {
  afterEach(() => {
    __resetEventsCache();
    __resetWeddingScope();
  });

  it("marks a wedding whose events were never asked for", () => {
    noteEventsUnread("wed_1");
    expect(eventsFailedAccessor("wed_1")()).toBe(true);
  });

  it("leaves a read already out to set the mark itself", async () => {
    let fail!: (err: Error) => void;
    const read = new Promise<EventRow[]>((_resolve, reject) => {
      fail = reject;
    });
    const loading = ensureEventsLoaded("wed_1", () => read);
    noteEventsUnread("wed_1");
    expect(eventsFailedAccessor("wed_1")()).toBe(false);
    fail(new Error("500"));
    await expect(loading).rejects.toThrow("500");
    expect(eventsFailedAccessor("wed_1")()).toBe(true);
  });

  it("says nothing of a wedding that was left, so its next opening starts unmarked", () => {
    closeWeddingScope("wed_1");
    dropEvents("wed_1");
    noteEventsUnread("wed_1");
    openWeddingScope("wed_1");
    expect(eventsFailedAccessor("wed_1")()).toBe(false);
  });
});
