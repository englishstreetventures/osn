import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetEnquiriesCache,
  enquiriesAccessor,
  ensureEnquiriesLoaded,
  hasCachedEnquiries,
  peekCachedEnquiries,
  setCachedEnquiries,
  invalidateEnquiries,
  landVendorOnEnquiry,
  upsertCachedEnquiry,
  enquiriesNextCursor,
  loadMoreEnquiries,
  refreshEnquiries,
  removeCachedEnquiry,
  type EnquiryListItem,
  type EnquiryPage,
} from "../../src/lib/enquiries-store";
import { __resetWeddingScope, closeWeddingScope } from "../../src/lib/wedding-scope";

const item = (over: Partial<EnquiryListItem> = {}): EnquiryListItem => ({
  id: "enq_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  vendorId: "v_1",
  zapChatId: null,
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open",
  createdBy: "p_1",
  quotedMinor: null,
  lastMessageAt: 1,
  createdAt: 1,
  updatedAt: 1,
  vendorName: "Blue Roses",
  category: "florals",
  ...over,
});

const page = (enquiries: EnquiryListItem[], nextCursor: string | null = null): EnquiryPage => ({
  enquiries,
  nextCursor,
});

function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  __resetEnquiriesCache();
  __resetWeddingScope();
});

describe("enquiries-store", () => {
  it("caches and reads back per wedding", () => {
    setCachedEnquiries("wed_1", [item()]);
    expect(peekCachedEnquiries("wed_1")).toHaveLength(1);
    expect(enquiriesAccessor("wed_1")()![0]!.vendorName).toBe("Blue Roses");
  });

  it("ensureEnquiriesLoaded fetches once and dedups concurrent calls", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return page([item()]);
    };
    await Promise.all([
      ensureEnquiriesLoaded("wed_1", fetcher),
      ensureEnquiriesLoaded("wed_1", fetcher),
    ]);
    expect(calls).toBe(1);
    expect(peekCachedEnquiries("wed_1")).toHaveLength(1);
  });

  it("upsertCachedEnquiry replaces by id and prepends new ones", () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_1", status: "open" })]);
    upsertCachedEnquiry("wed_1", item({ id: "enq_1", status: "quoted", quotedMinor: 5000 }));
    upsertCachedEnquiry("wed_1", item({ id: "enq_2" }));
    const rows = peekCachedEnquiries("wed_1")!;
    expect(rows.find((r) => r.id === "enq_1")!.status).toBe("quoted");
    expect(rows.map((r) => r.id)).toContain("enq_2");
  });

  it("upsertCachedEnquiry is a no-op against a cold cache (the EnquireDialog path)", () => {
    upsertCachedEnquiry("wed_1", item({ id: "enq_1" }));
    expect(hasCachedEnquiries("wed_1")).toBe(false);
    expect(enquiriesAccessor("wed_1")()).toBeNull();
  });

  it("upsertCachedEnquiry is a no-op after a refused refetch has nulled the signal", async () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_1" })]);
    invalidateEnquiries("wed_1");
    await expect(
      ensureEnquiriesLoaded("wed_1", async () => {
        throw new Error("403");
      }),
    ).rejects.toThrow("403");
    expect(enquiriesAccessor("wed_1")()).toBeNull();

    upsertCachedEnquiry("wed_1", item({ id: "enq_2" }));
    expect(hasCachedEnquiries("wed_1")).toBe(false);
    expect(enquiriesAccessor("wed_1")()).toBeNull();
  });

  it("upsertCachedEnquiry keeps a row the server wrote later than the one given", () => {
    setCachedEnquiries("wed_1", [
      item({ status: "quoted", quotedMinor: 480_000, lastMessageAt: 500, updatedAt: 500 }),
    ]);
    upsertCachedEnquiry("wed_1", item({ lastMessageAt: 400, updatedAt: 400 }));
    expect(peekCachedEnquiries("wed_1")).toMatchObject([
      { status: "quoted", quotedMinor: 480_000, lastMessageAt: 500, updatedAt: 500 },
    ]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });

  it("upsertCachedEnquiry takes a row written in the same second, and has the inbox read again", () => {
    setCachedEnquiries("wed_1", [item({ status: "quoted", updatedAt: 500 })]);
    upsertCachedEnquiry("wed_1", item({ status: "open", updatedAt: 500 }));
    expect(peekCachedEnquiries("wed_1")![0]!.status).toBe("open");
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });

  it("removeCachedEnquiry takes one row out, and drops a read that may still hold it", async () => {
    setCachedEnquiries("wed_1", [item({ id: "a" }), item({ id: "b" })]);
    removeCachedEnquiry("wed_1", "a");
    expect(peekCachedEnquiries("wed_1")!.map((e) => e.id)).toEqual(["b"]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);

    invalidateEnquiries("wed_1");
    const answer = held<EnquiryPage>();
    const loading = ensureEnquiriesLoaded("wed_1", () => answer.promise);
    removeCachedEnquiry("wed_1", "b");
    answer.resolve(page([item({ id: "b" })]));
    await expect(loading).resolves.toBe(false);
    expect(peekCachedEnquiries("wed_1")).toEqual([]);
  });

  it("invalidateEnquiries clears the cache so a reload refetches", async () => {
    setCachedEnquiries("wed_1", [item()]);
    invalidateEnquiries("wed_1");
    let calls = 0;
    await ensureEnquiriesLoaded("wed_1", async () => {
      calls++;
      return page([]);
    });
    expect(calls).toBe(1);
  });

  it("ensureEnquiriesLoaded refetches after invalidate and replaces the stale rows on success", async () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_a" })]);
    invalidateEnquiries("wed_1");
    await expect(
      ensureEnquiriesLoaded("wed_1", async () => page([item({ id: "enq_b" })])),
    ).resolves.toBe(true);
    expect(enquiriesAccessor("wed_1")()?.map((e) => e.id)).toEqual(["enq_b"]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });

  it("a mounted consumer's captured accessor keeps the previous rows after invalidate", () => {
    setCachedEnquiries("wed_1", [item()]);
    const mounted = enquiriesAccessor("wed_1");
    expect(mounted()).toHaveLength(1);
    invalidateEnquiries("wed_1");
    expect(mounted()).toHaveLength(1);
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });

  it("ensureEnquiriesLoaded resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return page([item()]);
    };
    await expect(ensureEnquiriesLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureEnquiriesLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(calls).toBe(1);
  });

  it("hasCachedEnquiries is false after invalidate", () => {
    setCachedEnquiries("wed_1", [item()]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
    invalidateEnquiries("wed_1");
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    let resolveStale!: (p: EnquiryPage) => void;
    const stale = new Promise<EnquiryPage>((r) => {
      resolveStale = r;
    });
    const pending = ensureEnquiriesLoaded("wed_1", () => stale);

    invalidateEnquiries("wed_1");
    resolveStale(page([item({ id: "stale" })]));
    await pending;

    const fresh = async () => page([item({ id: "fresh" })]);
    await ensureEnquiriesLoaded("wed_1", fresh);

    expect(peekCachedEnquiries("wed_1")?.map((r) => r.id)).toEqual(["fresh"]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });

  it("upsertCachedEnquiry and peekCachedEnquiries still work after an invalidate/reload cycle", async () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_1" })]);
    invalidateEnquiries("wed_1");
    await ensureEnquiriesLoaded("wed_1", async () => page([item({ id: "enq_1" })]));
    upsertCachedEnquiry("wed_1", item({ id: "enq_2" }));
    expect(peekCachedEnquiries("wed_1")?.map((r) => r.id)).toContain("enq_2");
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    let calls = 0;
    const failing = async () => {
      calls++;
      throw new Error("network down");
    };
    const [a, b] = await Promise.allSettled([
      ensureEnquiriesLoaded("wed_1", failing),
      ensureEnquiriesLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(calls).toBe(1);
    expect(hasCachedEnquiries("wed_1")).toBe(false);

    let recoveringCalls = 0;
    await ensureEnquiriesLoaded("wed_1", async () => {
      recoveringCalls++;
      return page([item()]);
    });
    expect(recoveringCalls).toBe(1);
  });

  it("ensureEnquiriesLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_1" })]);
    invalidateEnquiries("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureEnquiriesLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(enquiriesAccessor("wed_1")()).toBeNull();
  });

  it("__resetEnquiriesCache clears the stale flag along with the cache", async () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_1" })]);
    invalidateEnquiries("wed_1");
    __resetEnquiriesCache();
    setCachedEnquiries("wed_1", [item({ id: "enq_2" })]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureEnquiriesLoaded("wed_1", async () => page([item({ id: "seed" })]));
    invalidateEnquiries("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureEnquiriesLoaded("wed_1", async () => {
      await gate;
      return page([item({ id: "abandoned" })]);
    });

    invalidateEnquiries("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(enquiriesAccessor("wed_1")()?.map((r) => r.id)).toEqual(["seed"]);
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });
});

describe("enquiries-store paging", () => {
  async function loadPageOne() {
    await ensureEnquiriesLoaded("wed_1", async () =>
      page(
        [
          item({ id: "enq_c", lastMessageAt: 300_000 }),
          item({ id: "enq_b", lastMessageAt: 200_000 }),
        ],
        "200.enq_b",
      ),
    );
  }

  it("keeps page one's cursor beside its rows", async () => {
    await loadPageOne();
    expect(enquiriesNextCursor("wed_1")()).toBe("200.enq_b");
  });

  it("appends the next page in inbox order and moves the cursor on", async () => {
    await loadPageOne();
    const cursors: string[] = [];
    await expect(
      loadMoreEnquiries("wed_1", async (cursor) => {
        cursors.push(cursor);
        return page([item({ id: "enq_a", lastMessageAt: 100_000 })]);
      }),
    ).resolves.toBe(true);
    expect(cursors).toEqual(["200.enq_b"]);
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_c", "enq_b", "enq_a"]);
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
  });

  it("keeps one copy of an enquiry both hold, the page's, in its place in the order", async () => {
    await loadPageOne();
    upsertCachedEnquiry("wed_1", item({ id: "enq_old", lastMessageAt: 50_000, status: "open" }));
    await loadMoreEnquiries("wed_1", async () =>
      page([
        item({ id: "enq_a", lastMessageAt: 100_000 }),
        item({ id: "enq_old", lastMessageAt: 50_000, status: "quoted" }),
      ]),
    );
    const rows = peekCachedEnquiries("wed_1")!;
    expect(rows.map((e) => e.id)).toEqual(["enq_c", "enq_b", "enq_a", "enq_old"]);
    expect(rows.find((e) => e.id === "enq_old")!.status).toBe("quoted");
  });

  it("sorts a cached row older than the new page below that page's rows", async () => {
    await loadPageOne();
    upsertCachedEnquiry("wed_1", item({ id: "enq_old", lastMessageAt: 50_000 }));
    await loadMoreEnquiries("wed_1", async () =>
      page([item({ id: "enq_a", lastMessageAt: 100_000 })], "100.enq_a"),
    );
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual([
      "enq_c",
      "enq_b",
      "enq_a",
      "enq_old",
    ]);
  });

  it("orders a tie within one millisecond by id, greater first, as the server does", () => {
    setCachedEnquiries("wed_1", [item({ id: "enq_b", lastMessageAt: 5 })]);
    upsertCachedEnquiry("wed_1", item({ id: "enq_a", lastMessageAt: 5 }));
    upsertCachedEnquiry("wed_1", item({ id: "enq_c", lastMessageAt: 5 }));
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_c", "enq_b", "enq_a"]);
  });

  it("merges into the rows as they are when the page arrives, not when it was asked for", async () => {
    await loadPageOne();
    const next = held<EnquiryPage>();
    const pending = loadMoreEnquiries("wed_1", () => next.promise);
    upsertCachedEnquiry("wed_1", item({ id: "enq_new", lastMessageAt: 400_000 }));
    next.resolve(page([item({ id: "enq_a", lastMessageAt: 100_000 })]));
    await pending;
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual([
      "enq_new",
      "enq_c",
      "enq_b",
      "enq_a",
    ]);
  });

  it("shares one request between clicks that overlap", async () => {
    await loadPageOne();
    let calls = 0;
    const next = held<EnquiryPage>();
    const fetcher = () => {
      calls++;
      return next.promise;
    };
    const both = Promise.all([
      loadMoreEnquiries("wed_1", fetcher),
      loadMoreEnquiries("wed_1", fetcher),
    ]);
    next.resolve(page([item({ id: "enq_a", lastMessageAt: 100_000 })]));
    expect(await both).toEqual([true, true]);
    expect(calls).toBe(1);
    expect(peekCachedEnquiries("wed_1")).toHaveLength(3);
  });

  it("fetches nothing when there is no next page, nothing loaded, or the wedding is closed", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return page([]);
    };
    expect(await loadMoreEnquiries("wed_1", fetcher)).toBe(false);
    await ensureEnquiriesLoaded("wed_1", async () => page([item()]));
    expect(await loadMoreEnquiries("wed_1", fetcher)).toBe(false);
    await ensureEnquiriesLoaded("wed_2", async () => page([item()], "1.enq_1"));
    closeWeddingScope("wed_2");
    expect(await loadMoreEnquiries("wed_2", fetcher)).toBe(false);
    expect(calls).toBe(0);
  });

  it("fetches nothing while page one is stale", async () => {
    await loadPageOne();
    invalidateEnquiries("wed_1");
    let calls = 0;
    expect(
      await loadMoreEnquiries("wed_1", async () => {
        calls++;
        return page([]);
      }),
    ).toBe(false);
    expect(calls).toBe(0);
  });

  it("asks for the next page again once a reload has replaced page one", async () => {
    await loadPageOne();
    const abandoned = held<EnquiryPage>();
    void loadMoreEnquiries("wed_1", () => abandoned.promise);
    invalidateEnquiries("wed_1");
    await ensureEnquiriesLoaded("wed_1", async () =>
      page([item({ id: "enq_c", lastMessageAt: 300_000 })], "300.enq_c"),
    );

    const cursors: string[] = [];
    await expect(
      loadMoreEnquiries("wed_1", async (cursor) => {
        cursors.push(cursor);
        return page([item({ id: "enq_b", lastMessageAt: 200_000 })]);
      }),
    ).resolves.toBe(true);
    expect(cursors).toEqual(["300.enq_c"]);
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_c", "enq_b"]);
  });

  it("drops a page that lands after an invalidation", async () => {
    await loadPageOne();
    const next = held<EnquiryPage>();
    const pending = loadMoreEnquiries("wed_1", () => next.promise);
    invalidateEnquiries("wed_1");
    next.resolve(page([item({ id: "enq_a", lastMessageAt: 100_000 })]));
    expect(await pending).toBe(false);
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_c", "enq_b"]);
  });

  it("drops a page asked for before the vendor on it was saved", async () => {
    await loadPageOne();
    const next = held<EnquiryPage>();
    const pending = loadMoreEnquiries("wed_1", () => next.promise);
    landVendorOnEnquiry("wed_1", { id: "v_1", name: "Fern", category: "venue" });
    next.resolve(page([item({ id: "enq_a", lastMessageAt: 100_000 })]));
    expect(await pending).toBe(false);
    expect(hasCachedEnquiries("wed_1")).toBe(false);
    expect(peekCachedEnquiries("wed_1")?.map((e) => [e.vendorName, e.category])).toEqual([
      ["Fern", "venue"],
      ["Fern", "venue"],
    ]);
  });

  it("blanks the rows and the cursor and rethrows when the next page is refused", async () => {
    await loadPageOne();
    const refusal = new Error("403");
    await expect(
      loadMoreEnquiries("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(enquiriesAccessor("wed_1")()).toBeNull();
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });

  it("keeps the rows and the cursor when the next page fails in a way that must not blank them", async () => {
    await loadPageOne();
    const before = peekCachedEnquiries("wed_1");
    const cursor = enquiriesNextCursor("wed_1")();
    await expect(
      loadMoreEnquiries(
        "wed_1",
        () => Promise.reject(new Error("503")),
        () => false,
      ),
    ).rejects.toThrow("503");
    expect(peekCachedEnquiries("wed_1")).toBe(before);
    expect(cursor).not.toBeNull();
    expect(enquiriesNextCursor("wed_1")()).toBe(cursor);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });

  it("leaves rows a newer load owns alone when a superseded page is refused", async () => {
    await loadPageOne();
    const next = held<EnquiryPage>();
    const pending = loadMoreEnquiries("wed_1", () => next.promise);
    invalidateEnquiries("wed_1");
    await ensureEnquiriesLoaded("wed_1", async () => page([item({ id: "enq_fresh" })], "9.enq_x"));
    next.reject(new Error("network down"));
    await expect(pending).rejects.toThrow("network down");
    expect(peekCachedEnquiries("wed_1")?.map((e) => e.id)).toEqual(["enq_fresh"]);
    expect(enquiriesNextCursor("wed_1")()).toBe("9.enq_x");
  });

  it("a refused reload clears the cursor too", async () => {
    await loadPageOne();
    invalidateEnquiries("wed_1");
    await expect(
      ensureEnquiriesLoaded("wed_1", async () => {
        throw new Error("403");
      }),
    ).rejects.toThrow("403");
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
  });
});

describe("enquiries-store refresh", () => {
  const FRESH_MS = 10_000;
  const at = (id: string, seconds: number, over: Partial<EnquiryListItem> = {}) =>
    item({ id, lastMessageAt: seconds * 1000, ...over });
  const ids = () => peekCachedEnquiries("wed_1")?.map((e) => e.id);
  const refresh = (
    fetcher: () => Promise<EnquiryPage>,
    over: { clearsOnError?: (err: unknown) => boolean; keep?: () => string | null } = {},
  ) =>
    refreshEnquiries("wed_1", fetcher, {
      olderThanMs: FRESH_MS,
      clearsOnError: () => false,
      ...over,
    });

  async function loadTwoPages(end: string | null = "100.enq_a") {
    await ensureEnquiriesLoaded("wed_1", async () =>
      page([at("enq_d", 400), at("enq_c", 300)], "300.enq_c"),
    );
    await loadMoreEnquiries("wed_1", async () => page([at("enq_b", 200), at("enq_a", 100)], end));
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads again once the list is as old as it may be, and not before", async () => {
    const fetcher = vi.fn(async () => page([at("enq_a", 100)]));
    await ensureEnquiriesLoaded("wed_1", fetcher);
    vi.advanceTimersByTime(FRESH_MS - 1);
    await expect(refresh(fetcher)).resolves.toBe("fresh");
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await expect(refresh(fetcher)).resolves.toBe("read");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await refresh(fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reads a stale list again however young it is", async () => {
    await ensureEnquiriesLoaded("wed_1", async () => page([at("enq_a", 100)]));
    invalidateEnquiries("wed_1");
    await refresh(async () => page([at("enq_b", 200), at("enq_a", 100)]));
    expect(ids()).toEqual(["enq_b", "enq_a"]);
    expect(hasCachedEnquiries("wed_1")).toBe(true);
  });

  it("joins a read that is already out", async () => {
    const first = held<EnquiryPage>();
    const loading = ensureEnquiriesLoaded("wed_1", () => first.promise);
    const second = vi.fn(async () => page([]));
    const refreshing = refresh(second);
    first.resolve(page([at("enq_a", 100)]));
    await expect(Promise.all([loading, refreshing])).resolves.toEqual([true, "read"]);
    expect(second).not.toHaveBeenCalled();
  });

  it("keeps the later pages, the cursor and every row that has not changed", async () => {
    await loadTwoPages();
    const before = peekCachedEnquiries("wed_1")!;
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () =>
      page(
        [at("enq_a", 500, { status: "quoted" }), at("enq_d", 400), at("enq_c", 300)],
        "300.enq_c",
      ),
    );
    const after = peekCachedEnquiries("wed_1")!;
    expect(ids()).toEqual(["enq_a", "enq_d", "enq_c", "enq_b"]);
    expect(after[0]!.status).toBe("quoted");
    expect(after[1]).toBe(before[0]);
    expect(enquiriesNextCursor("wed_1")()).toBe("100.enq_a");
  });

  it("keeps the very list it holds when nothing has changed", async () => {
    await loadTwoPages();
    const before = peekCachedEnquiries("wed_1");
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () => page([at("enq_d", 400), at("enq_c", 300)], "300.enq_c"));
    expect(peekCachedEnquiries("wed_1")).toBe(before);
  });

  it("still offers no next page once every page is loaded", async () => {
    await loadTwoPages(null);
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () =>
      page([at("enq_e", 500), at("enq_d", 400), at("enq_c", 300)], "300.enq_c"),
    );
    expect(ids()).toEqual(["enq_e", "enq_d", "enq_c", "enq_b", "enq_a"]);
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
  });

  it("drops a row that page one would hold and does not", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () => page([at("enq_c", 300), at("enq_b", 200)], "200.enq_b"));
    expect(ids()).toEqual(["enq_c", "enq_b", "enq_a"]);
  });

  it("takes page one as the whole list when no page follows it", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () => page([at("enq_d", 400)]));
    expect(ids()).toEqual(["enq_d"]);
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
  });

  it.each([
    { what: "and another page follows", next: "200.enq_b" },
    { what: "and it is the last page", next: null },
  ])("keeps the row it is told to when page one does not hold it, $what", async ({ next }) => {
    await loadTwoPages(null);
    vi.advanceTimersByTime(FRESH_MS);
    const answer = held<EnquiryPage>();
    let open = "enq_c";
    const refreshing = refresh(() => answer.promise, { keep: () => open });
    open = "enq_d";
    answer.resolve(page([at("enq_e", 500), at("enq_b", 200)], next));
    await refreshing;
    expect(ids()).toEqual(["enq_e", "enq_d", "enq_b", ...(next ? ["enq_a"] : [])]);
  });

  it("goes on from page one's cursor when every row on it is new, keeping the rows loaded", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () => page([at("enq_h", 800), at("enq_g", 700)], "700.enq_g"));
    expect(ids()).toEqual(["enq_h", "enq_g", "enq_d", "enq_c", "enq_b", "enq_a"]);
    expect(enquiriesNextCursor("wed_1")()).toBe("700.enq_g");
  });

  it("goes on from page one's cursor where its last row ties with the newest one held", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    await refresh(async () => page([at("enq_h", 800), at("enq_d", 400)], "400.enq_d"));
    expect(ids()).toEqual(["enq_h", "enq_d", "enq_c", "enq_b", "enq_a"]);
    expect(enquiriesNextCursor("wed_1")()).toBe("400.enq_d");
  });

  it("keeps the rows when the read fails, and tries again the next time", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    await expect(refresh(() => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(ids()).toEqual(["enq_d", "enq_c", "enq_b", "enq_a"]);
    await refresh(async () => page([at("enq_e", 500), at("enq_d", 400)], "400.enq_d"));
    expect(ids()?.[0]).toBe("enq_e");
  });

  it("empties the list on a failure the caller says must", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    const refused = refresh(() => Promise.reject(new Error("forbidden")), {
      clearsOnError: (err) => err instanceof Error && err.message === "forbidden",
    });
    await expect(refused).rejects.toThrow("forbidden");
    expect(peekCachedEnquiries("wed_1")).toBeNull();
    expect(enquiriesNextCursor("wed_1")()).toBeNull();
  });

  it("drops what it read when a row is written meanwhile", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    const answer = held<EnquiryPage>();
    const refreshing = refresh(() => answer.promise);
    upsertCachedEnquiry("wed_1", at("enq_b", 900));
    answer.resolve(page([at("enq_d", 400), at("enq_c", 300)], "300.enq_c"));
    await expect(refreshing).resolves.toBe("dropped");
    expect(ids()).toEqual(["enq_b", "enq_d", "enq_c", "enq_a"]);
    expect(hasCachedEnquiries("wed_1")).toBe(false);
  });

  it("leaves the rows alone when a read that a write overtook is refused", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    const answer = held<EnquiryPage>();
    const refreshing = refresh(() => answer.promise, { clearsOnError: () => true });
    upsertCachedEnquiry("wed_1", at("enq_b", 900));
    answer.reject(new Error("forbidden"));
    await expect(refreshing).rejects.toThrow("forbidden");
    expect(ids()).toEqual(["enq_b", "enq_d", "enq_c", "enq_a"]);
  });

  it("reads nothing for a wedding that is closed", async () => {
    await loadTwoPages();
    vi.advanceTimersByTime(FRESH_MS);
    closeWeddingScope("wed_1");
    const fetcher = vi.fn(async () => page([]));
    await expect(refresh(fetcher)).resolves.toBe("dropped");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("lets a later page that lands after it change neither a newer row nor the cursor it set", async () => {
    await ensureEnquiriesLoaded("wed_1", async () =>
      page([at("enq_d", 400), at("enq_c", 300)], "300.enq_c"),
    );
    vi.advanceTimersByTime(FRESH_MS);
    const later = held<EnquiryPage>();
    const more = loadMoreEnquiries("wed_1", () => later.promise);
    await refresh(async () =>
      page([at("enq_b", 800, { status: "quoted" }), at("enq_g", 700)], "700.enq_g"),
    );
    later.resolve(page([at("enq_b", 200), at("enq_a", 100)], "100.enq_a"));
    await more;
    expect(ids()).toEqual(["enq_b", "enq_g", "enq_d", "enq_c", "enq_a"]);
    expect(peekCachedEnquiries("wed_1")![0]!.status).toBe("quoted");
    expect(enquiriesNextCursor("wed_1")()).toBe("700.enq_g");
  });
});
