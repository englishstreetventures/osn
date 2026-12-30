import { afterEach, describe, expect, it } from "vitest";

import { hideVendor } from "../../src/lib/deleted-vendors";
import {
  estimateFor,
  quoteWords,
  servicesToBook,
  stillToBook,
  vendorServices,
} from "../../src/lib/vendor-services";
import { __resetVendorsCache, type VendorRow } from "../../src/lib/vendors-store";
import { lineRow, NO_BUDGET, vendorRow } from "../test-support/vendor-budget-server";

const at = (id: string, category: string, over: Partial<VendorRow> = {}) =>
  vendorRow({ id, name: id, category, quotedMinor: null, ...over });
const budget = (...items: ReturnType<typeof lineRow>[]) => ({ ...NO_BUDGET, items });
const free = (id: string, category: string, over = {}) =>
  lineRow({ id, name: id, category, quotedMinor: null, ...over });
const keys = (services: { key: string }[]) => services.map((service) => service.key);
const money = (minor: number) => `$${minor / 100}`;

afterEach(__resetVendorsCache);

describe("which services a wedding needs", () => {
  it("needs one that has a vendor, whatever their status, or an item nobody has", () => {
    const services = vendorServices(
      [at("a", "cake", { status: "declined" }), at("b", "venue", { status: "booked" })],
      budget(free("c", "transport")),
    );
    expect(keys(services)).toEqual(["venue", "cake", "transport"]);
  });

  it("does not need one for an item with a final price, or an item that is a vendor's", () => {
    const items = [
      free("rings", "attire", { actualMinor: 90_000 }),
      free("theirs", "transport", { vendorId: "b" }),
    ];
    expect(keys(vendorServices([at("b", "venue")], budget(...items)))).toEqual(["venue"]);
  });

  it("does not need one for a cost added from the list couples often miss", () => {
    const items = budget(free("stamps", "stationery", { extraKey: "postage" }));
    expect(servicesToBook([], items)).toBe(0);
  });

  it("counts an item as nobody's while its vendor is being deleted", () => {
    const items = budget(free("theirs", "transport", { vendorId: "gone" }));
    expect(keys(vendorServices([], items))).toEqual([]);
    hideVendor("gone");
    expect(keys(vendorServices([], items))).toEqual(["transport"]);
  });

  it("puts a vendor or an item of an unknown service in Other", () => {
    const [other, ...rest] = vendorServices([at("a", "juggling")], budget(free("b", "fireworks")));
    expect(other).toMatchObject({ key: "other", label: "Other" });
    expect(other!.choosing.map((v) => v.id)).toEqual(["a"]);
    expect(other!.free.map((item) => item.id)).toEqual(["b"]);
    expect(rest).toEqual([]);
  });

  it("knows none from the budget until that is read", () => {
    expect(keys(vendorServices([at("a", "cake")], null))).toEqual(["cake"]);
  });
});

describe("what is still to book", () => {
  it("is every needed service with nobody booked, one whose vendors all declined included", () => {
    const rows = [
      at("a", "venue", { status: "booked" }),
      at("b", "venue"),
      at("c", "cake", { status: "declined" }),
    ];
    expect(keys(stillToBook(vendorServices(rows, NO_BUDGET)))).toEqual(["cake"]);
    expect(servicesToBook(rows, budget(free("d", "florals")))).toBe(2);
  });

  it("starts with services that have a quote, then a vendor, then nobody", () => {
    const rows = [
      at("no quote", "catering"),
      at("quoted", "transport", { quotedMinor: 100 }),
      at("quoted too", "cake", { quotedMinor: 100 }),
      at("declined with a quote", "photography", { quotedMinor: 100, status: "declined" }),
    ];
    const services = vendorServices(rows, budget(free("nobody", "venue")));
    expect(keys(stillToBook(services))).toEqual([
      "cake",
      "transport",
      "catering",
      "venue",
      "photography",
    ]);
  });
});

describe("a service's vendors", () => {
  it("stand cheapest first, with no quote last, and ties in the couple's order", () => {
    const rows = [
      at("unknown", "florals"),
      at("dear", "florals", { quotedMinor: 480_000 }),
      at("second", "florals", { quotedMinor: 300_000, sortOrder: 2 }),
      at("first", "florals", { quotedMinor: 300_000, sortOrder: 1 }),
      at("free", "florals", { quotedMinor: 0 }),
    ];
    const [florals] = vendorServices(rows, null);
    expect(florals!.choosing.map((v) => v.id)).toEqual([
      "free",
      "first",
      "second",
      "dear",
      "unknown",
    ]);
  });

  it("are booked, still being chosen from, or declined: every one is in one list", () => {
    const rows = ["researching", "contacted", "quoted", "booked", "declined", "a new one"].map(
      (status) => at(status, "florals", { status }),
    );
    const [florals] = vendorServices(rows, null);
    expect(florals!.booked.map((v) => v.id)).toEqual(["booked"]);
    expect(florals!.declined.map((v) => v.id)).toEqual(["declined"]);
    expect(florals!.choosing.map((v) => v.id)).toEqual([
      "researching",
      "contacted",
      "quoted",
      "a new one",
    ]);
  });

  it.each([
    [[300_000, 480_000, null, 350_000], "3 quotes, $3000 to $4800"],
    [[300_000, 300_000], "2 quotes, both $3000"],
    [[300_000, 300_000, 300_000], "3 quotes, all $3000"],
    [[0, null], "1 quote"],
    [[null], "No quotes yet"],
    [[], "Nobody yet"],
  ])("%j reads as %s", (quotes, words) => {
    const rows = quotes.map((quotedMinor, k) => at(`v${k}`, "florals", { quotedMinor }));
    const declined = at("no", "florals", { status: "declined", quotedMinor: 1 });
    const [florals] = vendorServices([...rows, declined], null);
    expect(quoteWords(florals!, money)).toBe(words);
  });
});

describe("the estimate a quote is held against", () => {
  const vendor = at("a", "florals", { quotedMinor: 480_000 });
  const against = (...items: ReturnType<typeof lineRow>[]) => estimateFor(vendor, budget(...items));

  it("is the one item's that booking them would take", () => {
    expect(against(free("flowers", "florals", { estimateMinor: 400_000 }))).toBe(400_000);
  });

  it("is not hidden by a cost couples often miss in the same service", () => {
    const items = [
      free("flowers", "florals", { estimateMinor: 400_000 }),
      free("delivery", "florals", { extraKey: "delivery-pack-down" }),
    ];
    expect(against(...items)).toBe(400_000);
  });

  it("is their own item's where they have one", () => {
    const items = [
      free("flowers", "florals", { estimateMinor: 400_000 }),
      free("theirs", "florals", { estimateMinor: 450_000, vendorId: "a" }),
    ];
    expect(against(...items)).toBe(450_000);
  });

  it.each([
    ["no item", []],
    ["an item with no estimate", [free("flowers", "florals")]],
    [
      "two items it could be",
      [
        free("flowers", "florals", { estimateMinor: 400_000 }),
        free("arch", "florals", { estimateMinor: 90_000 }),
      ],
    ],
    ["an item with a final price", [free("x", "florals", { estimateMinor: 1, actualMinor: 1 })]],
    ["an item of another service", [free("x", "venue", { estimateMinor: 1 })]],
  ])("is unknown with %s", (_, items) => {
    expect(against(...items)).toBeNull();
  });

  it("is unknown in Other, where booking takes nothing", () => {
    const other = at("a", "other", { quotedMinor: 100 });
    expect(estimateFor(other, budget(free("x", "other", { estimateMinor: 1 })))).toBeNull();
  });

  it("follows the guests on an item priced per head", () => {
    const item = free("flowers", "florals", {
      unitPriceMinor: 1_000,
      headcount: { expected: 80, confirmed: 60 },
    });
    expect(against(item)).toBe(80_000);
    expect(estimateFor(vendor, { ...budget(item), rsvpsClosed: true })).toBe(60_000);
  });
});
