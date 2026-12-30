import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import { budgetFigures, dueGroups } from "../../src/lib/budget-figures";
import type { BudgetItemRow, BudgetSnapshot, PaymentRow } from "../../src/lib/budget-store";
import { dueWords } from "../../src/lib/due-dates";
import { lineRow, paymentRow } from "../test-support/vendor-budget-server";

const item = (over: Partial<BudgetItemRow>) => lineRow({ quotedMinor: null, ...over });

const figures = (
  items: BudgetItemRow[],
  payments: PaymentRow[] = [],
  over: Partial<BudgetSnapshot> = {},
  booked: string[] = [],
) =>
  budgetFigures({ items, payments, budgetTotalMinor: null, currency: "AUD", ...over }, (id) =>
    booked.includes(id),
  );

const split = (of: ReturnType<typeof figures>) => [of.paid, of.agreed, of.estimated];

const NOON = isoToEpochMilliseconds("2026-12-24T12:00:00");
const due = (id: string, dueAt: string | null) => paymentRow({ id, dueAt, amountMinor: 1_000 });
const grouped = (payments: PaymentRow[]) =>
  dueGroups(payments, NOON).map((g) => [g.key, g.payments.map((p) => p.id).join(" "), g.sum]);

describe("what a budget comes to", () => {
  it("counts a quote as estimated until its vendor is booked", () => {
    const quoted = item({ quotedMinor: 5_000, vendorId: "ven_1" });
    expect(split(figures([quoted]))).toEqual([0, 0, 5_000]);
    expect(split(figures([quoted], [], {}, ["ven_1"]))).toEqual([0, 5_000, 0]);
    expect(split(figures([item({ quotedMinor: 5_000 })], [], {}, ["ven_1"]))).toEqual([
      0, 0, 5_000,
    ]);
  });

  it("counts a final price as agreed with nobody booked", () => {
    const line = item({ estimateMinor: 100, quotedMinor: 5_000, actualMinor: 6_000 });
    expect(split(figures([line]))).toEqual([0, 6_000, 0]);
  });

  it("counts a final price of nothing as agreed, not as no price", () => {
    const of = figures([item({ quotedMinor: 5_000, actualMinor: 0 })]);
    expect(split(of)).toEqual([0, 0, 0]);
    expect(of.lines.get("bit_1")).toMatchObject({ agreed: true, word: "final", cost: 0 });
  });

  it("never counts the couple's own estimate as agreed, though the vendor is booked", () => {
    const guess = item({ estimateMinor: 900, vendorId: "ven_1" });
    const perHead = item({
      id: "bit_2",
      unitPriceMinor: 100,
      headcount: { expected: 7, confirmed: 3 },
      vendorId: "ven_1",
    });
    expect(split(figures([guess, perHead], [], {}, ["ven_1"]))).toEqual([0, 0, 1_600]);
  });

  it("prices a per-head line on confirmed guests once RSVPs close", () => {
    const perHead = item({ unitPriceMinor: 100, headcount: { expected: 7, confirmed: 3 } });
    expect(split(figures([perHead], [], { rsvpsClosed: true }))).toEqual([0, 0, 300]);
  });

  it("takes what is paid out of what is still to pay, once", () => {
    const payments = [
      paymentRow({ id: "a", amountMinor: 1_000, paidAt: 5 }),
      paymentRow({ id: "b", amountMinor: 2_000 }),
    ];
    expect(split(figures([item({ actualMinor: 5_000 })], payments))).toEqual([1_000, 4_000, 0]);
    expect(split(figures([item({ estimateMinor: 5_000 })], payments))).toEqual([1_000, 0, 4_000]);
  });

  it("counts payments on a line with no price", () => {
    const of = figures([item({})], [paymentRow({ amountMinor: 5_000 })]);
    expect(split(of)).toEqual([0, 0, 5_000]);
    expect(of.lines.get("bit_1")).toMatchObject({ cost: 5_000, word: "payments" });
  });

  it("counts payments that come to more than the price", () => {
    const payments = [
      paymentRow({ id: "a", amountMinor: 9_000, paidAt: 5 }),
      paymentRow({ id: "b", amountMinor: 3_000 }),
    ];
    const of = figures([item({ actualMinor: 10_000 })], payments);
    expect(split(of)).toEqual([9_000, 3_000, 0]);
    expect(of.lines.get("bit_1")).toMatchObject({ cost: 12_000, undated: -2_000 });
  });

  it.each([
    ["with no price", {}],
    ["on an estimate", { estimateMinor: 8_000 }],
    ["on a final price", { actualMinor: 8_000 }],
    ["below what is scheduled", { actualMinor: 1_000 }],
  ])("marking a payment paid moves its amount and nothing else, %s", (_, price) => {
    const before = figures([item(price)], [paymentRow({ amountMinor: 5_000 })], {
      budgetTotalMinor: 20_000,
    });
    const after = figures([item(price)], [paymentRow({ amountMinor: 5_000, paidAt: 5 })], {
      budgetTotalMinor: 20_000,
    });
    expect(after.paid - before.paid).toBe(5_000);
    expect(before.agreed + before.estimated - after.agreed - after.estimated).toBe(5_000);
    expect(after.left).toBe(before.left);
  });

  it("adds up: the three figures, the lines, and what is left", () => {
    const of = figures(
      [
        item({ id: "a", actualMinor: 7_000 }),
        item({ id: "b", quotedMinor: 4_000, vendorId: "ven_1" }),
        item({ id: "c", estimateMinor: 500 }),
      ],
      [
        paymentRow({ id: "p", budgetItemId: "a", amountMinor: 2_500, paidAt: 5 }),
        paymentRow({ id: "q", budgetItemId: "c", amountMinor: 900 }),
      ],
      { budgetTotalMinor: 10_000 },
      ["ven_1"],
    );
    const lines = [...of.lines.values()].reduce((sum, line) => sum + line.cost, 0);
    expect(split(of)).toEqual([2_500, 8_500, 900]);
    expect(lines).toBe(11_900);
    expect(of.cost).toBe(lines);
    expect(of.left).toBe(-1_900);
  });

  it("has nothing left to say with no total set, and does with a total of nothing", () => {
    expect(figures([item({ actualMinor: 1 })]).left).toBeNull();
    expect(figures([item({ actualMinor: 1 })], [], { budgetTotalMinor: 0 }).left).toBe(-1);
  });

  it("says how much of a price has no payment", () => {
    const payments = [paymentRow({ amountMinor: 3_000 })];
    expect(figures([item({ quotedMinor: 5_000 })], payments).lines.get("bit_1")!.undated).toBe(
      2_000,
    );
  });

  it.each([
    ["final", { actualMinor: 1, quotedMinor: 1, vendorId: "ven_1" }],
    ["agreed", { quotedMinor: 1, vendorId: "ven_1" }],
    ["quote", { quotedMinor: 1 }],
    ["estimate", { estimateMinor: 1 }],
    ["no price yet", {}],
  ])("calls a line's amount %s", (word, price) => {
    expect(figures([item(price)], [], {}, ["ven_1"]).lines.get("bit_1")!.word).toBe(word);
  });
});

describe("the payments due", () => {
  it("puts yesterday in overdue, today and day 30 in the next 30 days, day 31 in later", () => {
    expect(
      grouped([
        due("day31", "2027-01-24"),
        due("day30", "2027-01-23"),
        due("today", "2026-12-24"),
        due("yesterday", "2026-12-23"),
      ]),
    ).toEqual([
      ["overdue", "yesterday", 1_000],
      ["soon", "today day30", 2_000],
      ["later", "day31", 1_000],
    ]);
  });

  it("keeps a payment with no date, or one that is not a date, last in later", () => {
    expect(
      grouped([due("none", null), due("words", "after the show"), due("far", "2027-06-01")]),
    ).toEqual([["later", "far none words", 3_000]]);
  });

  it("leaves out what is paid, and a group with nothing in it", () => {
    expect(
      grouped([{ ...due("done", "2026-12-01"), paidAt: 5 }, due("soon", "2026-12-30")]),
    ).toEqual([["soon", "soon", 1_000]]);
  });

  it.each([
    ["2026-12-23", { late: true, text: "1 day late" }],
    ["2026-12-04", { late: true, text: "20 days late" }],
    ["2026-12-24", { late: false, text: "today" }],
    ["2026-12-25", { late: false, text: "tomorrow" }],
    ["2026-12-30", { late: false, text: "30 Dec" }],
    ["2027-01-15", { late: false, text: "15 Jan 2027" }],
    ["after the show", { late: false, text: null }],
    [null, { late: false, text: null }],
  ])("says when %s is", (dueAt, words) => {
    expect(dueWords(dueAt, NOON)).toEqual(words);
  });
});
