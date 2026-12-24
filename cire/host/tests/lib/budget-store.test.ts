import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetBudgetCache,
  type BudgetItemRow,
  type BudgetSnapshot,
  budgetAccessor,
  clearVendorLinks,
  ensureBudgetLoaded,
  hasCachedBudget,
  hideLine,
  invalidateBudget,
  itemSpend,
  landBudget,
  lineEstimate,
  type PaymentRow,
  peekCachedBudget,
  revalidateBudget,
  setCachedBudget,
  showLine,
  spentSoFar,
  upcomingPayments,
} from "../../src/lib/budget-store";
import { ReadFailed } from "../../src/lib/wedding-read";

const item = (over: Partial<BudgetItemRow>): BudgetItemRow => ({
  id: "bit_1",
  weddingId: "wed_1",
  category: "venue",
  name: "Venue",
  estimateMinor: null,
  quotedMinor: null,
  actualMinor: null,
  notes: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const payment = (over: Partial<PaymentRow>): PaymentRow => ({
  id: "pay_1",
  budgetItemId: "bit_1",
  label: "Deposit",
  amountMinor: 1000,
  dueAt: null,
  paidAt: null,
  createdAt: 1,
  ...over,
});

const snap = (over: Partial<BudgetSnapshot>): BudgetSnapshot => ({
  items: [],
  payments: [],
  budgetTotalMinor: null,
  currency: "AUD",
  ...over,
});

beforeEach(() => __resetBudgetCache());

describe("budget-store", () => {
  it("loads once and reuses the cache", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return snap({ items: [item({})] });
    };
    await ensureBudgetLoaded("wed_1", fetcher);
    await ensureBudgetLoaded("wed_1", fetcher);
    expect(calls).toBe(1);
    expect(budgetAccessor("wed_1")()?.items.length).toBe(1);
  });

  it("spentSoFar uses actual ?? quoted ?? estimate, null before load", async () => {
    expect(spentSoFar("wed_1")).toBeNull();
    await ensureBudgetLoaded("wed_1", async () =>
      snap({
        items: [
          item({ id: "a", estimateMinor: 1000, quotedMinor: 1200, actualMinor: 1250 }),
          item({ id: "b", estimateMinor: 1800 }),
        ],
      }),
    );
    expect(spentSoFar("wed_1")).toBe(1250 + 1800);
  });

  it("spentSoFar counts payments that a line's price does not cover", async () => {
    await ensureBudgetLoaded("wed_1", async () =>
      snap({
        items: [item({ id: "a", actualMinor: 1000 }), item({ id: "b" })],
        payments: [
          payment({ id: "p1", budgetItemId: "a", amountMinor: 400, paidAt: 5 }),
          payment({ id: "p2", budgetItemId: "a", amountMinor: 900 }),
          payment({ id: "p3", budgetItemId: "b", amountMinor: 70 }),
        ],
      }),
    );
    expect(spentSoFar("wed_1")).toBe(1300 + 70);
  });

  it("upcomingPayments returns only unpaid, earliest due first", async () => {
    await ensureBudgetLoaded("wed_1", async () =>
      snap({
        payments: [
          payment({ id: "p1", dueAt: "2026-08-15", paidAt: null }),
          payment({ id: "p2", dueAt: "2026-03-01", paidAt: null }),
          payment({ id: "p3", dueAt: "2026-01-01", paidAt: 5 }),
        ],
      }),
    );
    expect(upcomingPayments("wed_1").map((p) => p.id)).toEqual(["p2", "p1"]);
  });

  it("a mounted consumer's captured accessor keeps the previous snapshot after invalidate", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({})] }));
    const mounted = budgetAccessor("wed_1");
    expect(mounted()).not.toBeNull();
    invalidateBudget("wed_1");
    expect(mounted()).not.toBeNull();
    expect(hasCachedBudget("wed_1")).toBe(false);
  });

  it("ensureBudgetLoaded resolves true after a normal load, and true again on a cache hit without refetching", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return snap({ items: [item({})] });
    };
    await expect(ensureBudgetLoaded("wed_1", fetcher)).resolves.toBe(true);
    await expect(ensureBudgetLoaded("wed_1", fetcher)).resolves.toBe(true);
    expect(calls).toBe(1);
  });

  it("hasCachedBudget is false after invalidate, so the next load refetches", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({}));
    expect(hasCachedBudget("wed_1")).toBe(true);
    invalidateBudget("wed_1");
    expect(hasCachedBudget("wed_1")).toBe(false);
    let calls = 0;
    await ensureBudgetLoaded("wed_1", async () => {
      calls += 1;
      return snap({});
    });
    expect(calls).toBe(1);
  });

  it("does not adopt a fetch that was in flight when the cache was invalidated", async () => {
    let resolveStale!: (s: BudgetSnapshot) => void;
    const staleFetch = new Promise<BudgetSnapshot>((r) => {
      resolveStale = r;
    });
    const pending = ensureBudgetLoaded("wed_1", () => staleFetch);

    invalidateBudget("wed_1");
    resolveStale(snap({ items: [item({ id: "stale" })] }));
    await pending;

    const fresh = async () => snap({ items: [item({ id: "fresh" })] });
    await ensureBudgetLoaded("wed_1", fresh);

    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["fresh"]);
    expect(hasCachedBudget("wed_1")).toBe(true);
  });

  it("peekCachedBudget reflects fresh data after an invalidate/reload cycle", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "a" })] }));
    invalidateBudget("wed_1");
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "b" })] }));
    expect(peekCachedBudget("wed_1")?.items.map((i) => i.id)).toEqual(["b"]);
  });

  it("rejects every waiter on failure, caches nothing, and retries next call", async () => {
    let calls = 0;
    const failing = async () => {
      calls += 1;
      throw new Error("network down");
    };
    const [a, b] = await Promise.allSettled([
      ensureBudgetLoaded("wed_1", failing),
      ensureBudgetLoaded("wed_1", failing),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("rejected");
    expect(calls).toBe(1);
    expect(hasCachedBudget("wed_1")).toBe(false);

    let recoveringCalls = 0;
    await ensureBudgetLoaded("wed_1", async () => {
      recoveringCalls += 1;
      return snap({ items: [item({})] });
    });
    expect(recoveringCalls).toBe(1);
  });

  it("ensureBudgetLoaded refetches after invalidate and replaces the stale snapshot on success", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "a" })] }));
    invalidateBudget("wed_1");
    await expect(
      ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "b" })] })),
    ).resolves.toBe(true);
    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["b"]);
    expect(hasCachedBudget("wed_1")).toBe(true);
  });

  it("a settling stale load does not clear a newer load's in-flight slot", async () => {
    let resolveA!: (s: BudgetSnapshot) => void;
    const aPromise = new Promise<BudgetSnapshot>((r) => {
      resolveA = r;
    });
    const loadA = ensureBudgetLoaded("wed_1", () => aPromise);

    invalidateBudget("wed_1");

    let resolveB!: (s: BudgetSnapshot) => void;
    const bPromise = new Promise<BudgetSnapshot>((r) => {
      resolveB = r;
    });
    const loadB = ensureBudgetLoaded("wed_1", () => bPromise);

    resolveA(snap({ items: [item({ id: "stale" })] }));
    await loadA;

    let thirdCalls = 0;
    const thirdCaller = ensureBudgetLoaded("wed_1", async () => {
      thirdCalls += 1;
      return snap({ items: [item({ id: "third" })] });
    });
    expect(thirdCalls).toBe(0);

    resolveB(snap({ items: [item({ id: "fresh-b" })] }));
    await Promise.all([loadB, thirdCaller]);

    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["fresh-b"]);
  });

  it("ensureBudgetLoaded blanks the signal and rethrows when the refetch is refused", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "a" })] }));
    invalidateBudget("wed_1");
    const refusal = new Error("403");
    await expect(
      ensureBudgetLoaded("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(budgetAccessor("wed_1")()).toBeNull();
  });

  it("__resetBudgetCache clears the stale flag along with the cache", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "a" })] }));
    invalidateBudget("wed_1");
    __resetBudgetCache();
    setCachedBudget("wed_1", snap({ items: [item({ id: "b" })] }));
    expect(hasCachedBudget("wed_1")).toBe(true);
  });
  it("a generation-stale success writes no rows and leaves the wedding stale", async () => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "seed" })] }));
    invalidateBudget("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureBudgetLoaded("wed_1", async () => {
      await gate;
      return snap({ items: [item({ id: "abandoned" })] });
    });

    invalidateBudget("wed_1");
    release();
    await expect(pending).resolves.toBe(false);

    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["seed"]);
    expect(hasCachedBudget("wed_1")).toBe(false);
  });

  it.each<[string, Error, (pending: Promise<boolean>) => Promise<unknown>]>([
    [
      "answers false, since the newer read speaks for the budget",
      new Error("500"),
      (pending) => expect(pending).resolves.toBe(false),
    ],
    [
      "is still thrown when it means signing in again",
      new ReadFailed("/budget", 401),
      (pending) => expect(pending).rejects.toBeInstanceOf(ReadFailed),
    ],
  ])("a read replaced before it fails %s, and blanks nothing", async (_, refusal, answers) => {
    await ensureBudgetLoaded("wed_1", async () => snap({ items: [item({ id: "seed" })] }));
    invalidateBudget("wed_1");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pending = ensureBudgetLoaded("wed_1", async () => {
      await gate;
      throw refusal;
    });

    invalidateBudget("wed_1");
    release();

    await answers(pending);
    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["seed"]);
  });
});

describe("per-head lines", () => {
  const perHead = (over: Partial<BudgetItemRow> = {}) =>
    item({
      id: "bit_ph",
      category: "catering",
      unitPriceMinor: 5_000,
      eventIds: null,
      headcount: { expected: 120, confirmed: 80 },
      ...over,
    });

  it("prices expected guests while RSVPs are open and confirmed guests once closed", () => {
    expect(lineEstimate(perHead(), false)).toBe(600_000);
    expect(lineEstimate(perHead(), true)).toBe(400_000);
    expect(lineEstimate(item({ estimateMinor: 7_000 }), false)).toBe(7_000);
  });

  it("lets a quote or an actual win over the per-head amount", () => {
    expect(itemSpend(perHead(), false)).toBe(600_000);
    expect(itemSpend(perHead({ quotedMinor: 550_000 }), false)).toBe(550_000);
    expect(itemSpend(perHead({ actualMinor: 1 }), true)).toBe(1);
  });

  it("spentSoFar follows the snapshot's RSVP state", () => {
    setCachedBudget("wed_1", snap({ items: [perHead()], rsvpsClosed: false }));
    expect(spentSoFar("wed_1")).toBe(600_000);
    setCachedBudget("wed_1", snap({ items: [perHead()], rsvpsClosed: true }));
    expect(spentSoFar("wed_1")).toBe(400_000);
  });

  it("revalidateBudget refetches a cached budget that holds a per-head line", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return snap({ items: [perHead({ headcount: { expected: calls, confirmed: 0 } })] });
    };
    await revalidateBudget("wed_1", fetcher);
    await revalidateBudget("wed_1", fetcher);
    expect(calls).toBe(2);
    expect(peekCachedBudget("wed_1")?.items[0]?.headcount?.expected).toBe(2);
  });

  it("revalidateBudget loads a budget with no per-head line once", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return snap({ items: [item({})] });
    };
    await revalidateBudget("wed_1", fetcher);
    await revalidateBudget("wed_1", fetcher);
    expect(calls).toBe(1);
  });

  it("revalidateBudget blanks a cached per-head budget when the refetch is refused", async () => {
    setCachedBudget("wed_1", snap({ items: [perHead()] }));
    const refusal = new Error("403");
    await expect(
      revalidateBudget("wed_1", async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(peekCachedBudget("wed_1")).toBeNull();
  });

  it("revalidateBudget joins a load already in flight instead of discarding it", async () => {
    setCachedBudget("wed_1", snap({ items: [perHead()] }));
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetcher = async () => {
      calls += 1;
      await gate;
      return snap({ items: [perHead({ headcount: { expected: 7, confirmed: 7 } })] });
    };
    const first = revalidateBudget("wed_1", fetcher);
    const second = revalidateBudget("wed_1", fetcher);
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(calls).toBe(1);
    expect(peekCachedBudget("wed_1")?.items[0]?.headcount?.expected).toBe(7);
  });
});

describe("a line being deleted", () => {
  const paymentOn = (id: string, budgetItemId: string): PaymentRow => ({
    id,
    budgetItemId,
    label: id,
    amountMinor: 100,
    dueAt: null,
    paidAt: null,
    createdAt: 1,
  });
  const both = () =>
    snap({
      items: [item({ id: "a", actualMinor: 500 }), item({ id: "b", actualMinor: 70 })],
      payments: [paymentOn("pa", "a"), paymentOn("pb", "b")],
    });

  it("is off every total and list with its payments, whichever read lands meanwhile", async () => {
    setCachedBudget("wed_1", both());
    hideLine("a");
    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["b"]);
    expect(budgetAccessor("wed_1")()?.payments.map((p) => p.id)).toEqual(["pb"]);
    expect(spentSoFar("wed_1")).toBe(100);
    expect(upcomingPayments("wed_1").map((p) => p.id)).toEqual(["pb"]);

    invalidateBudget("wed_1");
    await ensureBudgetLoaded("wed_1", async () => both());
    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["b"]);
  });

  it("comes back as the cache holds it by then", () => {
    setCachedBudget("wed_1", both());
    hideLine("a");
    landBudget("wed_1", (s) => ({
      ...s,
      items: s.items.map((line) => (line.id === "a" ? { ...line, quotedMinor: 9 } : line)),
    }));
    showLine("a");
    expect(budgetAccessor("wed_1")()?.items.map((i) => [i.id, i.quotedMinor])).toEqual([
      ["a", 9],
      ["b", null],
    ]);
  });
});

describe("landBudget", () => {
  it("keeps a write's answer when a read sent before it lands after, and reads again", async () => {
    setCachedBudget("wed_1", snap({ items: [item({ id: "a" })] }));
    invalidateBudget("wed_1");
    let landOld!: (s: BudgetSnapshot) => void;
    const old = ensureBudgetLoaded("wed_1", () => new Promise((resolve) => (landOld = resolve)));
    let rereads = 0;
    landBudget(
      "wed_1",
      (s) => ({ ...s, items: [...s.items, item({ id: "new" })] }),
      () => {
        rereads += 1;
      },
    );
    landOld(snap({ items: [item({ id: "a" })] }));
    await old;
    expect(budgetAccessor("wed_1")()?.items.map((i) => i.id)).toEqual(["a", "new"]);
    expect(rereads).toBe(1);
  });

  it("asks for no read when none was out", () => {
    setCachedBudget("wed_1", snap({ items: [] }));
    const reread = vi.fn();
    landBudget("wed_1", (s) => s, reread);
    expect(reread).not.toHaveBeenCalled();
  });
});

describe("clearVendorLinks", () => {
  it("takes the vendor off their own lines and leaves every figure", () => {
    const mine = item({ id: "a", vendorId: "ven_1", quotedMinor: 5 });
    const theirs = item({ id: "b", vendorId: "ven_2" });
    setCachedBudget("wed_1", snap({ items: [mine, theirs] }));
    clearVendorLinks("wed_1", "ven_1");
    expect(budgetAccessor("wed_1")()?.items).toEqual([{ ...mine, vendorId: null }, theirs]);
  });
});
