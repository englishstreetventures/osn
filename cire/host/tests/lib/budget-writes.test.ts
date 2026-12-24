import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetBudgetCache,
  type BudgetItemRow,
  ensureBudget,
  peekCachedBudget,
  rereadBudget,
  setCachedBudget,
} from "../../src/lib/budget-store";
import {
  addVendorLine,
  budgetWriter,
  type BudgetWriter,
  linkLine,
  patchLine,
} from "../../src/lib/budget-writes";
import { inBudgetText, lineFigures, linesByVendor } from "../../src/lib/vendor-budget";
import { lineRow, NO_BUDGET, WEDDING } from "../test-support/vendor-budget-server";

const redirectToLogin = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin,
}));

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const authFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const reread = vi.fn();
const writer: BudgetWriter = { weddingId: WEDDING, authFetch, reread };

const sentBody = (call: number): unknown =>
  JSON.parse(String(authFetch.mock.calls[call]?.[1]?.body));
const cachedLine = (id: string): BudgetItemRow | undefined =>
  peekCachedBudget(WEDDING)?.items.find((line) => line.id === id);

beforeEach(() => {
  __resetBudgetCache();
  authFetch.mockReset();
  reread.mockReset();
  redirectToLogin.mockReset();
  setCachedBudget(WEDDING, { ...NO_BUDGET, items: [lineRow()] });
});

describe("a budget read asked for after a write", () => {
  it("keeps the rows when it fails", async () => {
    authFetch.mockResolvedValue(answer({}, 500));
    await expect(rereadBudget(WEDDING, authFetch)).rejects.toThrow("/budget 500");
    expect(cachedLine("bit_1")).toBeDefined();
  });

  it.each([401, 403, 404])("blanks them when the answer is %i", async (status) => {
    authFetch.mockResolvedValue(answer({}, status));
    await expect(rereadBudget(WEDDING, authFetch)).rejects.toThrow(`/budget ${status}`);
    expect(peekCachedBudget(WEDDING)).toBeNull();
  });

  it.each([
    ["an expired session", { _tag: "AuthExpiredError" }, 1],
    ["no answer", new TypeError("network"), 0],
  ])("goes to sign-in for an expired session alone: %s", async (_, failure, times) => {
    authFetch.mockRejectedValue(failure);
    budgetWriter(WEDDING, authFetch).reread();
    await expect(ensureBudget(WEDDING, authFetch)).rejects.toBe(failure);
    expect(authFetch).toHaveBeenCalledOnce();
    expect(redirectToLogin).toHaveBeenCalledTimes(times);
  });
});

describe("a write to a budget line", () => {
  it("says it failed, and reads again, when no answer comes", async () => {
    authFetch.mockRejectedValue(new TypeError("network"));
    expect(await patchLine(writer, "bit_1", { quotedMinor: 1 }, "Couldn't save that.")).toEqual({
      ok: false,
      refused: "Couldn't save that.",
    });
    expect(reread).toHaveBeenCalledOnce();
    expect(redirectToLogin).not.toHaveBeenCalled();
  });

  it("sends the couple to sign in on a 401, and says nothing", async () => {
    authFetch.mockResolvedValue(answer({}, 401));
    expect(await patchLine(writer, "bit_1", { quotedMinor: 1 }, "Couldn't save that.")).toEqual({
      ok: false,
      refused: null,
    });
    expect(redirectToLogin).toHaveBeenCalledOnce();
    expect(reread).not.toHaveBeenCalled();
  });

  it("does not hold back another line's write of the same field", async () => {
    setCachedBudget(WEDDING, { ...NO_BUDGET, items: [lineRow(), lineRow({ id: "bit_2" })] });
    authFetch.mockImplementation(async (url, init) => {
      const { quotedMinor } = JSON.parse(String(init?.body)) as { quotedMinor: number };
      return answer({ item: lineRow({ id: url.split("/").at(-1), quotedMinor }) });
    });
    await Promise.all([
      patchLine(writer, "bit_1", { quotedMinor: 11 }, "no"),
      patchLine(writer, "bit_2", { quotedMinor: 22 }, "no"),
    ]);
    expect([cachedLine("bit_1")?.quotedMinor, cachedLine("bit_2")?.quotedMinor]).toEqual([11, 22]);
  });
});

describe("linking a line", () => {
  it("names the last link that was saved, when the one before it was refused", async () => {
    setCachedBudget(WEDDING, { ...NO_BUDGET, items: [lineRow({ vendorId: "ven_a" })] });
    authFetch
      .mockResolvedValueOnce(answer({ item: lineRow({ vendorId: "ven_b" }) }))
      .mockResolvedValueOnce(answer({ error: "internal" }, 500))
      .mockResolvedValueOnce(answer({ item: lineRow({ vendorId: "ven_d" }) }));
    const results = await Promise.all([
      linkLine(writer, "bit_1", "ven_b"),
      linkLine(writer, "bit_1", "ven_c"),
      linkLine(writer, "bit_1", "ven_d"),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, false, true]);
    expect([0, 1, 2].map(sentBody)).toEqual([
      { vendorId: "ven_b", from: "ven_a" },
      { vendorId: "ven_c", from: "ven_b" },
      { vendorId: "ven_d", from: "ven_b" },
    ]);
  });

  it("forgets a saved link once nothing is waiting on it", async () => {
    authFetch.mockResolvedValue(answer({ item: lineRow({ vendorId: "ven_b" }) }));
    await linkLine(writer, "bit_1", "ven_b");
    setCachedBudget(WEDDING, { ...NO_BUDGET, items: [lineRow({ vendorId: "ven_cohost" })] });
    await linkLine(writer, "bit_1", null);
    expect(sentBody(1)).toEqual({ vendorId: null, from: "ven_cohost" });
  });

  it.each([
    [null, 500, "internal", "Couldn't unlink that line. Try again."],
    ["ven_b", 500, "internal", "Couldn't link that line. Try again."],
    ["ven_b", 404, "budget_item_not_found", "That line is no longer in the budget."],
    ["ven_b", 404, "vendor_not_found", "That vendor is no longer in My vendors."],
  ])("to %s says why a %i %s refused it", async (vendorId, status, error, refused) => {
    authFetch.mockResolvedValue(answer({ error }, status));
    expect(await linkLine(writer, "bit_1", vendorId)).toEqual({ ok: false, refused });
    expect(reread).toHaveBeenCalledOnce();
  });
});

describe("putting a vendor in the budget", () => {
  it("shows a line once when the answer is one already on screen", async () => {
    authFetch.mockResolvedValue(
      answer({ created: false, item: lineRow({ vendorId: "ven_1", quotedMinor: 7 }) }),
    );
    await addVendorLine(writer, "ven_1");
    expect(peekCachedBudget(WEDDING)?.items).toEqual([
      lineRow({ vendorId: "ven_1", quotedMinor: 7 }),
    ]);
  });
});

describe("a vendor's lines", () => {
  it("come with the first made first, whatever order the Budget has them in", () => {
    const lines = [
      lineRow({ id: "c", vendorId: "ven_1", createdAt: 9 }),
      lineRow({ id: "b", vendorId: "ven_1", createdAt: 2 }),
      lineRow({ id: "a", vendorId: "ven_1", createdAt: 2 }),
      lineRow({ id: "d", vendorId: null }),
    ];
    const of = linesByVendor({ ...NO_BUDGET, items: lines });
    expect(of("ven_1").map((line) => line.id)).toEqual(["a", "b", "c"]);
    expect(of("ven_2")).toEqual([]);
  });

  it("say the estimate when there is no quote", () => {
    const line = lineRow({ quotedMinor: null, estimateMinor: 120_000 });
    expect(lineFigures(line, { ...NO_BUDGET, items: [line] }, "AUD")).toMatch(
      /^estimate \D*1,200\.00$/,
    );
  });

  it("say so in an enquiry when the one line has no quote", () => {
    expect(inBudgetText([lineRow({ quotedMinor: null })], "AUD")).toBe(
      "In your budget, with no quote yet",
    );
  });
});
