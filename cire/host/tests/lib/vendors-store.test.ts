import { createEffect, createRoot, flush } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetVendorsCache,
  ensureVendorsLoaded,
  hasCachedVendors,
  invalidateVendors,
  peekCachedVendors,
  setCachedVendors,
  upsertCachedVendor,
  vendorCount,
  vendorsAccessor,
  type VendorRow,
} from "../../src/lib/vendors-store";
import { __resetWeddingScope, closeWeddingScope } from "../../src/lib/wedding-scope";

const vendor = (over: Partial<VendorRow>): VendorRow => ({
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Florist",
  category: "florals",
  status: "researching",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

beforeEach(() => {
  __resetVendorsCache();
  __resetWeddingScope();
});

describe("vendors-store", () => {
  it("loads once and reuses the cache", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [vendor({})];
    };
    await ensureVendorsLoaded("wed_1", fetcher);
    await ensureVendorsLoaded("wed_1", fetcher);
    expect(calls).toBe(1);
    expect(vendorsAccessor("wed_1")()?.length).toBe(1);
  });

  it("vendorCount is null before load, then the row count", async () => {
    expect(vendorCount("wed_1")).toBeNull();
    await ensureVendorsLoaded("wed_1", async () => [
      vendor({ id: "a" }),
      vendor({ id: "b" }),
      vendor({ id: "c" }),
    ]);
    expect(vendorCount("wed_1")).toBe(3);
  });

  it("a tracking computation reading only vendorCount re-runs once the cold load resolves", async () => {
    const seen: (number | null)[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => vendorCount("wed_1"),
        (count) => {
          seen.push(count);
        },
      );
      return d;
    });
    flush();
    await ensureVendorsLoaded("wed_1", async () => [
      vendor({ id: "a" }),
      vendor({ id: "b" }),
      vendor({ id: "c" }),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    dispose();
    expect(seen).toEqual([null, 3]);
  });

  it("invalidateVendors marks the cache stale without nulling the raw signal", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({})]);
    expect(peekCachedVendors("wed_1")).not.toBeNull();
    invalidateVendors("wed_1");
    expect(hasCachedVendors("wed_1")).toBe(false);
    expect(peekCachedVendors("wed_1")).not.toBeNull();
    expect(vendorCount("wed_1")).toBe(1);
  });

  it("ensureVendorsLoaded resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [vendor({})];
    };
    await expect(ensureVendorsLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureVendorsLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(calls).toBe(1);
  });

  it("inflight deduplication: two concurrent calls fire fetcher once", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [vendor({})];
    };
    const [p1, p2] = [ensureVendorsLoaded("wed_2", fetcher), ensureVendorsLoaded("wed_2", fetcher)];
    await Promise.all([p1, p2]);
    expect(calls).toBe(1);
  });

  it("a mounted consumer's captured accessor keeps the previous vendors after invalidate", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({})]);
    const mounted = vendorsAccessor("wed_1");
    expect(mounted()).not.toBeNull();
    invalidateVendors("wed_1");
    expect(mounted()).not.toBeNull();
    expect(hasCachedVendors("wed_1")).toBe(false);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    let resolveStale!: (rows: VendorRow[]) => void;
    const stale = new Promise<VendorRow[]>((r) => {
      resolveStale = r;
    });
    const pending = ensureVendorsLoaded("wed_1", () => stale);

    invalidateVendors("wed_1");
    resolveStale([vendor({ id: "stale" })]);
    await pending;

    const fresh = async () => [vendor({ id: "fresh" })];
    await ensureVendorsLoaded("wed_1", fresh);

    expect(vendorsAccessor("wed_1")()?.map((v) => v.id)).toEqual(["fresh"]);
    expect(hasCachedVendors("wed_1")).toBe(true);
  });

  it("peekCachedVendors reflects fresh rows after an invalidate/reload cycle", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "a" })]);
    invalidateVendors("wed_1");
    await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "b" })]);
    expect(peekCachedVendors("wed_1")?.map((v) => v.id)).toEqual(["b"]);
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    let calls = 0;
    const failing = async () => {
      calls += 1;
      throw new Error("network down");
    };
    const [a, b] = await Promise.allSettled([
      ensureVendorsLoaded("wed_1", failing),
      ensureVendorsLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(calls).toBe(1);
    expect(peekCachedVendors("wed_1")).toBeNull();

    let recoveringCalls = 0;
    await ensureVendorsLoaded("wed_1", async () => {
      recoveringCalls += 1;
      return [vendor({})];
    });
    expect(recoveringCalls).toBe(1);
  });

  it("ensureVendorsLoaded refetches after invalidate and replaces the stale rows on success", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "a" })]);
    invalidateVendors("wed_1");
    await expect(ensureVendorsLoaded("wed_1", async () => [vendor({ id: "b" })])).resolves.toBe(
      true,
    );
    expect(vendorsAccessor("wed_1")()?.map((v) => v.id)).toEqual(["b"]);
    expect(hasCachedVendors("wed_1")).toBe(true);
  });

  it("ensureVendorsLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({})]);
    invalidateVendors("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureVendorsLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(vendorsAccessor("wed_1")()).toBeNull();
  });

  it("__resetVendorsCache clears the stale flag along with the cache", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "a" })]);
    invalidateVendors("wed_1");
    __resetVendorsCache();
    setCachedVendors("wed_1", [vendor({ id: "b" })]);
    expect(hasCachedVendors("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "seed" })]);
    invalidateVendors("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureVendorsLoaded("wed_1", async () => {
      await gate;
      return [vendor({ id: "abandoned" })];
    });

    invalidateVendors("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(vendorsAccessor("wed_1")()?.map((v) => v.id)).toEqual(["seed"]);
    expect(hasCachedVendors("wed_1")).toBe(false);
  });

  describe("upsertCachedVendor", () => {
    it("replaces a row by id, or appends one it does not hold", () => {
      setCachedVendors("wed_1", [vendor({ id: "a", name: "Old" }), vendor({ id: "b" })]);

      upsertCachedVendor("wed_1", vendor({ id: "a", name: "New" }));
      upsertCachedVendor("wed_1", vendor({ id: "c" }));

      expect(peekCachedVendors("wed_1")?.map((v) => [v.id, v.name])).toEqual([
        ["a", "New"],
        ["b", "Florist"],
        ["c", "Florist"],
      ]);
      expect(hasCachedVendors("wed_1")).toBe(true);
    });

    it("does not invent a list for a wedding that was never loaded", () => {
      upsertCachedVendor("wed_1", vendor({ id: "a" }));
      expect(peekCachedVendors("wed_1")).toBeNull();
      expect(hasCachedVendors("wed_1")).toBe(false);
    });

    it("discards a load in flight from before the write, rather than let it drop the row", async () => {
      let settle: (rows: VendorRow[]) => void = () => {};
      const pending = ensureVendorsLoaded(
        "wed_1",
        () => new Promise<VendorRow[]>((resolve) => (settle = resolve)),
      );

      upsertCachedVendor("wed_1", vendor({ id: "new" }));
      settle([vendor({ id: "old" })]);

      expect(await pending).toBe(false);
      expect(hasCachedVendors("wed_1")).toBe(false);
      let calls = 0;
      await ensureVendorsLoaded("wed_1", async () => {
        calls += 1;
        return [vendor({ id: "old" }), vendor({ id: "new" })];
      });
      expect(calls).toBe(1);
      expect(peekCachedVendors("wed_1")?.map((v) => v.id)).toEqual(["old", "new"]);
    });

    it("leaves a stale list for its refetch instead of patching it", async () => {
      await ensureVendorsLoaded("wed_1", async () => [vendor({ id: "a" })]);
      invalidateVendors("wed_1");
      let settle: (rows: VendorRow[]) => void = () => {};
      const pending = ensureVendorsLoaded(
        "wed_1",
        () => new Promise<VendorRow[]>((resolve) => (settle = resolve)),
      );

      upsertCachedVendor("wed_1", vendor({ id: "b" }));
      settle([vendor({ id: "a" })]);

      expect(await pending).toBe(false);
      expect(hasCachedVendors("wed_1")).toBe(false);
    });

    it("writes nothing for a closed wedding", () => {
      setCachedVendors("wed_1", [vendor({ id: "a" })]);
      closeWeddingScope("wed_1");
      upsertCachedVendor("wed_1", vendor({ id: "b" }));
      expect(peekCachedVendors("wed_1")?.map((v) => v.id)).toEqual(["a"]);
    });
  });
});
