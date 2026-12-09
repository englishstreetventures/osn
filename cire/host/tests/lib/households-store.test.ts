import { afterEach, describe, expect, it, vi } from "vitest";

import {
  __resetHouseholdsCache,
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
  householdsAccessor,
  invalidateHouseholds,
  type OrganiserHouseholdRow,
} from "../../src/lib/households-store";

const ROW = { familyId: "fam_1", publicId: "P1" } as unknown as OrganiserHouseholdRow;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("ensureHouseholdsLoaded", () => {
  afterEach(() => {
    __resetHouseholdsCache();
  });

  it("dedupes concurrent callers onto one fetch", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await Promise.all([
      ensureHouseholdsLoaded("wed_1", fetcher),
      ensureHouseholdsLoaded("wed_1", fetcher),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });

  it("resolves immediately on a cache hit without refetching", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await expect(ensureHouseholdsLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureHouseholdsLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network down");
    });
    const [a, b] = await Promise.allSettled([
      ensureHouseholdsLoaded("wed_1", failing),
      ensureHouseholdsLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(failing).toHaveBeenCalledTimes(1);
    expect(hasCachedHouseholds("wed_1")).toBe(false);

    const recovering = vi.fn(async () => [ROW]);
    await ensureHouseholdsLoaded("wed_1", recovering);
    expect(recovering).toHaveBeenCalledTimes(1);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });

  it("keys strictly by weddingId — no cross-wedding sharing", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    await ensureHouseholdsLoaded("wed_2", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("hasCachedHouseholds is false after invalidate, so the next load refetches", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
    invalidateHouseholds("wed_1");
    expect(hasCachedHouseholds("wed_1")).toBe(false);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    const stale = deferred<OrganiserHouseholdRow[]>();
    const first = vi.fn(() => stale.promise);
    const pending = ensureHouseholdsLoaded("wed_1", first);

    invalidateHouseholds("wed_1");
    stale.resolve([{ ...ROW, familyId: "fam_stale" }]);
    await pending;

    const fresh = vi.fn(async () => [{ ...ROW, familyId: "fam_fresh" }]);
    await ensureHouseholdsLoaded("wed_1", fresh);

    expect(fresh).toHaveBeenCalledTimes(1);
    expect(householdsAccessor("wed_1")()?.map((h) => h.familyId)).toEqual(["fam_fresh"]);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });

  it("a mounted consumer's captured accessor keeps the previous rows after invalidate", async () => {
    const fetcher = vi.fn(async () => [ROW]);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    const mounted = householdsAccessor("wed_1");
    expect(mounted()).toEqual([ROW]);
    invalidateHouseholds("wed_1");
    expect(mounted()).toEqual([ROW]);
    expect(hasCachedHouseholds("wed_1")).toBe(false);
  });

  it("ensureHouseholdsLoaded refetches after invalidate and replaces the stale rows on success", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [{ ...ROW, familyId: "a" }]);
    invalidateHouseholds("wed_1");
    await expect(
      ensureHouseholdsLoaded("wed_1", async () => [{ ...ROW, familyId: "b" }]),
    ).resolves.toBe(true);
    expect(householdsAccessor("wed_1")()?.map((h) => h.familyId)).toEqual(["b"]);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });

  it("ensureHouseholdsLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [ROW]);
    invalidateHouseholds("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureHouseholdsLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(householdsAccessor("wed_1")()).toBeNull();
  });

  it("__resetHouseholdsCache clears the cache so a previously-invalidated wedding behaves as never-loaded", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [ROW]);
    invalidateHouseholds("wed_1");
    __resetHouseholdsCache();
    expect(hasCachedHouseholds("wed_1")).toBe(false);
    expect(householdsAccessor("wed_1")()).toBeNull();
    const fetcher = vi.fn(async () => [{ ...ROW, familyId: "fam_after_reset" }]);
    await ensureHouseholdsLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [{ ...ROW, familyId: "seed" }]);
    invalidateHouseholds("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureHouseholdsLoaded("wed_1", async () => {
      await gate;
      return [{ ...ROW, familyId: "abandoned" }];
    });

    invalidateHouseholds("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(householdsAccessor("wed_1")()?.map((h) => h.familyId)).toEqual(["seed"]);
    expect(hasCachedHouseholds("wed_1")).toBe(false);
  });
});
