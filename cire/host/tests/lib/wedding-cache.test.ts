import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWeddingCache } from "../../src/lib/wedding-cache";
import {
  __resetWeddingScope,
  closeWeddingScope,
  openWeddingScope,
} from "../../src/lib/wedding-scope";

const MAX_AGE = 60_000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createWeddingCache", () => {
  let cache = createWeddingCache<string>({ maxAgeMs: MAX_AGE });

  beforeEach(() => {
    cache = createWeddingCache<string>({ maxAgeMs: MAX_AGE });
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-10-01T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    __resetWeddingScope();
  });

  it("sends no second request while the wedding is fresh", async () => {
    const fetcher = vi.fn(async () => "rows");
    await cache.ensureLoaded("wed_1", fetcher);
    await expect(cache.ensureLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.accessor("wed_1")()).toBe("rows");
  });

  it("shares one request between two loads at once", async () => {
    const fetcher = vi.fn(async () => "rows");
    await Promise.all([cache.ensureLoaded("wed_1", fetcher), cache.ensureLoaded("wed_1", fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps the value shown after an invalidate, and reads again on the next load", async () => {
    await cache.ensureLoaded("wed_1", async () => "old");
    cache.invalidate("wed_1");
    expect(cache.has("wed_1")).toBe(false);
    expect(cache.accessor("wed_1")()).toBe("old");
    const fetcher = vi.fn(async () => "new");
    await cache.ensureLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.accessor("wed_1")()).toBe("new");
  });

  it("caches nothing from a load in flight across an invalidate", async () => {
    const first = deferred<string>();
    const load = cache.ensureLoaded("wed_1", () => first.promise);
    cache.invalidate("wed_1");
    first.resolve("before the write");
    await expect(load).resolves.toBe(false);
    expect(cache.accessor("wed_1")()).toBeNull();
    expect(cache.has("wed_1")).toBe(false);
  });

  it("blanks the value and rethrows when a refetch is refused", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    cache.invalidate("wed_1");
    await expect(
      cache.ensureLoaded("wed_1", async () => {
        throw new Error("403");
      }),
    ).rejects.toThrow("403");
    expect(cache.accessor("wed_1")()).toBeNull();
  });

  it("reads again on the next load after a refused refetch, inside the max age", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    cache.invalidate("wed_1");
    await expect(
      cache.ensureLoaded("wed_1", async () => {
        throw new Error("403");
      }),
    ).rejects.toThrow("403");
    const fetcher = vi.fn(async () => "read again");
    await expect(cache.ensureLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.accessor("wed_1")()).toBe("read again");
  });

  it("rejects with the read's own error when a first load fails", async () => {
    await expect(
      cache.ensureLoaded("wed_1", async () => {
        throw new Error("403");
      }),
    ).rejects.toThrow("403");
    expect(cache.peek("wed_1")).toBeNull();
  });

  it("reads again on the next load after refuse drops a load in flight", async () => {
    const inFlight = deferred<string>();
    const old = cache.ensureLoaded("wed_1", () => inFlight.promise);
    cache.refuse("wed_1");
    const fetcher = vi.fn(async () => "read again");
    const next = cache.ensureLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    inFlight.resolve("read before the refusal");
    await expect(old).resolves.toBe(false);
    await expect(next).resolves.toBe(true);
    expect(cache.accessor("wed_1")()).toBe("read again");
  });

  it("keeps a newer load shared when an older one settles after an invalidate", async () => {
    const first = deferred<string>();
    const firstLoad = cache.ensureLoaded("wed_1", () => first.promise);
    cache.invalidate("wed_1");
    const second = deferred<string>();
    const secondFetcher = vi.fn(() => second.promise);
    const secondLoad = cache.ensureLoaded("wed_1", secondFetcher);
    first.resolve("before the invalidate");
    await expect(firstLoad).resolves.toBe(false);
    const thirdFetcher = vi.fn(async () => "third");
    const thirdLoad = cache.ensureLoaded("wed_1", thirdFetcher);
    expect(thirdLoad).toBe(secondLoad);
    expect(thirdFetcher).not.toHaveBeenCalled();
    expect(secondFetcher).toHaveBeenCalledTimes(1);
    second.resolve("after the invalidate");
    await expect(thirdLoad).resolves.toBe(true);
    expect(cache.accessor("wed_1")()).toBe("after the invalidate");
  });

  it("counts a write's answer after an invalidate as fresh", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    cache.invalidate("wed_1");
    cache.setFresh("wed_1", "the write's answer");
    expect(cache.has("wed_1")).toBe(true);
  });

  it("reads again for a wedding dropped and reopened while its old load is out", async () => {
    const old = deferred<string>();
    const oldLoad = cache.ensureLoaded("wed_1", () => old.promise);
    cache.drop("wed_1");
    const fetcher = vi.fn(async () => "reopened");
    const reopened = cache.ensureLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(reopened).resolves.toBe(true);
    expect(cache.accessor("wed_1")()).toBe("reopened");
    old.resolve("before the drop");
    await expect(oldLoad).resolves.toBe(false);
    expect(cache.accessor("wed_1")()).toBe("reopened");
  });

  it("lets a failed load from before a newer invalidate touch nothing", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    cache.invalidate("wed_1");
    const old = deferred<string>();
    const oldLoad = cache.ensureLoaded("wed_1", () => old.promise);
    cache.invalidate("wed_1");
    await cache.ensureLoaded("wed_1", async () => "newer");
    old.reject(new Error("late failure"));
    await expect(oldLoad).rejects.toThrow("late failure");
    expect(cache.accessor("wed_1")()).toBe("newer");
    expect(cache.has("wed_1")).toBe(true);
  });

  it("reads a value older than its max age again, showing it meanwhile", async () => {
    await cache.ensureLoaded("wed_1", async () => "old");
    vi.advanceTimersByTime(MAX_AGE - 1);
    expect(cache.has("wed_1")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(cache.has("wed_1")).toBe(false);
    expect(cache.accessor("wed_1")()).toBe("old");
    const next = deferred<string>();
    const load = cache.ensureLoaded("wed_1", () => next.promise);
    expect(cache.accessor("wed_1")()).toBe("old");
    next.resolve("new");
    await load;
    expect(cache.has("wed_1")).toBe(true);
  });

  it("restarts the age on setFresh, and not on setCached", async () => {
    await cache.ensureLoaded("wed_1", async () => "read");
    vi.advanceTimersByTime(MAX_AGE - 10);
    cache.setCached("wed_1", "patched");
    vi.advanceTimersByTime(10);
    expect(cache.has("wed_1")).toBe(false);
    cache.setFresh("wed_1", "answered");
    vi.advanceTimersByTime(MAX_AGE - 1);
    expect(cache.has("wed_1")).toBe(true);
  });

  it("loads nothing and takes no writes for a closed wedding", async () => {
    closeWeddingScope("wed_1");
    const fetcher = vi.fn(async () => "rows");
    await expect(cache.ensureLoaded("wed_1", fetcher)).resolves.toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    cache.setCached("wed_1", "late");
    cache.setFresh("wed_1", "late");
    expect(cache.peek("wed_1")).toBeNull();
    openWeddingScope("wed_1");
  });

  it("forgets a dropped wedding, and a load from before the drop caches nothing", async () => {
    await cache.ensureLoaded("wed_2", async () => "other wedding");
    const inFlight = deferred<string>();
    const accessor = cache.accessor("wed_1");
    const load = cache.ensureLoaded("wed_1", () => inFlight.promise);
    cache.drop("wed_1");
    inFlight.resolve("after the drop");
    await expect(load).resolves.toBe(false);
    expect(accessor()).toBeNull();
    expect(cache.peek("wed_1")).toBeNull();
    expect(cache.accessor("wed_2")()).toBe("other wedding");
  });

  it("drops a load in flight when setFresh answers first", async () => {
    const inFlight = deferred<string>();
    const load = cache.ensureLoaded("wed_1", () => inFlight.promise);
    cache.setFresh("wed_1", "the write's answer");
    inFlight.resolve("older read");
    await expect(load).resolves.toBe(false);
    expect(cache.accessor("wed_1")()).toBe("the write's answer");
    expect(cache.has("wed_1")).toBe(true);
  });

  it("stops showing a value whose reader's own read was refused", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    const inFlight = deferred<string>();
    cache.invalidate("wed_1");
    const load = cache.ensureLoaded("wed_1", () => inFlight.promise);
    cache.refuse("wed_1");
    expect(cache.accessor("wed_1")()).toBeNull();
    inFlight.resolve("read before the refusal");
    await expect(load).resolves.toBe(false);
    expect(cache.accessor("wed_1")()).toBeNull();
    expect(cache.has("wed_1")).toBe(false);
  });

  it("drops a load in flight when a patch lands first, and reads again on the next load", async () => {
    await cache.ensureLoaded("wed_1", async () => "read");
    cache.invalidate("wed_1");
    const inFlight = deferred<string>();
    const load = cache.ensureLoaded("wed_1", () => inFlight.promise);
    cache.setCached("wed_1", "patched");
    inFlight.resolve("read before the write");
    await expect(load).resolves.toBe(false);
    expect(cache.peek("wed_1")).toBe("patched");
    expect(cache.has("wed_1")).toBe(false);
    const fetcher = vi.fn(async () => "read after the write");
    await expect(cache.ensureLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.peek("wed_1")).toBe("read after the write");
  });

  it("keeps a fresh value fresh through a patch with no load in flight", async () => {
    await cache.ensureLoaded("wed_1", async () => "read");
    cache.setCached("wed_1", "patched");
    expect(cache.has("wed_1")).toBe(true);
    expect(cache.peek("wed_1")).toBe("patched");
  });

  it("keeps a stale mark through setCached", async () => {
    await cache.ensureLoaded("wed_1", async () => "rows");
    cache.invalidate("wed_1");
    cache.setCached("wed_1", "patched");
    expect(cache.has("wed_1")).toBe(false);
    expect(cache.accessor("wed_1")()).toBe("patched");
  });

  describe("whether the last read failed", () => {
    const failed = () => cache.failed("wed_1")();
    const refusedRead = () => cache.ensureLoaded("wed_1", () => Promise.reject(new Error("500")));

    it("says so once a load rejects, until a value answers", async () => {
      expect(failed()).toBe(false);
      await expect(refusedRead()).rejects.toThrow("500");
      expect(failed()).toBe(true);
      await cache.ensureLoaded("wed_1", async () => "rows");
      expect(failed()).toBe(false);
    });

    it.each([
      ["a value a save answered", () => cache.setFresh("wed_1", "saved")],
      ["a patched value", () => cache.setCached("wed_1", "patched")],
    ])("is cleared by %s", async (_name, write) => {
      await expect(refusedRead()).rejects.toThrow("500");
      write();
      expect(failed()).toBe(false);
    });

    it("follows a refresh that fails over a held value, and the same answer after it", async () => {
      await cache.ensureLoaded("wed_1", async () => "rows");
      await expect(
        cache.refresh("wed_1", () => Promise.reject(new Error("500")), 0),
      ).rejects.toThrow("500");
      expect(cache.peek("wed_1")).toBe("rows");
      expect(failed()).toBe(true);
      await cache.refresh("wed_1", async () => "rows", 0, { same: (a, b) => a === b });
      expect(failed()).toBe(false);
    });

    it("says so for a reader that refused its own read", () => {
      cache.refuse("wed_1");
      expect(failed()).toBe(true);
    });

    it("says nothing for a reader that refused after the wedding was left", () => {
      closeWeddingScope("wed_1");
      cache.drop("wed_1");
      cache.refuse("wed_1");
      openWeddingScope("wed_1");
      expect(failed()).toBe(false);
    });

    it.each([
      ["an invalidate", () => cache.invalidate("wed_1")],
      ["a dropped wedding", () => cache.drop("wed_1")],
    ])("is not set by a load from before %s", async (_name, supersede) => {
      const inFlight = deferred<string>();
      const load = cache.ensureLoaded("wed_1", () => inFlight.promise);
      supersede();
      inFlight.reject(new Error("late"));
      await expect(load).rejects.toThrow("late");
      expect(failed()).toBe(false);
    });

    it("is not set by a refresh from before an invalidate", async () => {
      await cache.ensureLoaded("wed_1", async () => "rows");
      const inFlight = deferred<string>();
      const read = cache.refresh("wed_1", () => inFlight.promise, 0);
      cache.invalidate("wed_1");
      inFlight.reject(new Error("late"));
      await expect(read).rejects.toThrow("late");
      expect(failed()).toBe(false);
    });

    it("is forgotten with the wedding, by a view that still holds the old accessor", async () => {
      const held = cache.failed("wed_1");
      await expect(refusedRead()).rejects.toThrow("500");
      cache.drop("wed_1");
      expect(held()).toBe(false);
      expect(failed()).toBe(false);
    });
  });

  describe("refresh", () => {
    const loaded = async () => {
      await cache.ensureLoaded("wed_1", async () => "rows");
    };

    it("joins a read already out rather than sending a second", async () => {
      await loaded();
      vi.advanceTimersByTime(MAX_AGE);
      const out = deferred<string>();
      const fetcher = vi.fn(() => out.promise);
      const first = cache.refresh("wed_1", fetcher, 10_000);
      const second = cache.refresh("wed_1", fetcher, 10_000);
      expect(second).toBe(first);
      out.resolve("new");
      await first;
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.peek("wed_1")).toBe("new");
    });

    it("sends nothing for a value younger than it asks, and reads a stale one", async () => {
      await loaded();
      const fetcher = vi.fn(async () => "new");
      vi.advanceTimersByTime(5_000);
      await cache.refresh("wed_1", fetcher, 10_000);
      expect(fetcher).not.toHaveBeenCalled();
      vi.advanceTimersByTime(6_000);
      await cache.refresh("wed_1", fetcher, 10_000);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.peek("wed_1")).toBe("new");
    });

    it("keeps the held value and its readers asleep when the answer is the same", async () => {
      const objects = createWeddingCache<{ n: number }>({ maxAgeMs: MAX_AGE });
      const held = { n: 1 };
      await objects.ensureLoaded("wed_1", async () => held);
      vi.advanceTimersByTime(20_000);
      await objects.refresh("wed_1", async () => ({ n: 1 }), 10_000, {
        same: (a, b) => a.n === b.n,
      });
      expect(objects.peek("wed_1")).toBe(held);
      expect(objects.has("wed_1")).toBe(true);
      await objects.refresh("wed_1", async () => ({ n: 2 }), 0, {
        same: (a, b) => a.n === b.n,
      });
      expect(objects.peek("wed_1")).toEqual({ n: 2 });
    });

    it("keeps the value and its age through a failed read", async () => {
      await loaded();
      vi.advanceTimersByTime(20_000);
      const failed = new Error("500");
      await expect(cache.refresh("wed_1", async () => Promise.reject(failed), 10_000)).rejects.toBe(
        failed,
      );
      expect(cache.peek("wed_1")).toBe("rows");
      expect(cache.has("wed_1")).toBe(true);
    });

    it("blanks the value when the failure says the seat lost access", async () => {
      await loaded();
      vi.advanceTimersByTime(20_000);
      const refused = new Error("403");
      await expect(
        cache.refresh("wed_1", async () => Promise.reject(refused), 10_000, {
          clearsOnError: (err) => err === refused,
        }),
      ).rejects.toBe(refused);
      expect(cache.peek("wed_1")).toBeNull();
    });

    it("blanks on a failed first read, as ensureLoaded does", async () => {
      const failed = new Error("500");
      await expect(cache.refresh("wed_1", async () => Promise.reject(failed), 10_000)).rejects.toBe(
        failed,
      );
      expect(cache.peek("wed_1")).toBeNull();
    });

    it("resolves true and makes a stale value fresh when it lands", async () => {
      await loaded();
      cache.invalidate("wed_1");
      expect(cache.has("wed_1")).toBe(false);
      await expect(cache.refresh("wed_1", async () => "new", 0)).resolves.toBe(true);
      expect(cache.has("wed_1")).toBe(true);
    });

    it("writes nothing when the wedding moved on while it was out", async () => {
      await loaded();
      vi.advanceTimersByTime(20_000);
      const out = deferred<string>();
      const read = cache.refresh("wed_1", () => out.promise, 10_000);
      cache.setFresh("wed_1", "newer");
      out.resolve("late");
      await expect(read).resolves.toBe(false);
      expect(cache.peek("wed_1")).toBe("newer");
    });

    it("blanks nothing for a refused read the wedding moved past", async () => {
      await loaded();
      vi.advanceTimersByTime(20_000);
      const out = deferred<string>();
      const refused = new Error("403");
      const read = cache.refresh("wed_1", () => out.promise, 10_000, {
        clearsOnError: () => true,
      });
      cache.setFresh("wed_1", "newer");
      out.reject(refused);
      await expect(read).rejects.toBe(refused);
      expect(cache.peek("wed_1")).toBe("newer");
    });
  });
});
