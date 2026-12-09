import { describe, it, expect } from "vitest";

import { renderTemplate } from "../src/templates";
import type { RegistryGiftSummaryData } from "../src/templates/gift-summary";

const base: RegistryGiftSummaryData = {
  weddingName: "Ama & Jonah",
  retainedFrom: { rule: "final-event", on: "2025-05-10" },
  sweptOn: "2026-05-11",
  giftCount: 2,
  giftCurrency: "AUD",
  giftTotals: [{ currency: "AUD", total: "A$1,450.00", count: 2 }],
  gifts: [
    { on: "2025-05-11", amount: "A$1,000.00", otherCurrency: null },
    { on: "2025-05-12", amount: "A$450.00", otherCurrency: null },
  ],
  giftsUnlisted: 0,
  listPurchased: 5,
  listReserved: 3,
};

const mixed: RegistryGiftSummaryData = {
  ...base,
  giftCount: 5,
  giftTotals: [
    { currency: "AUD", total: "A$1,134.50", count: 4 },
    { currency: "USD", total: "US$50.00", count: 1 },
  ],
  gifts: [
    { on: "2025-03-02", amount: "US$50.00", otherCurrency: "USD" },
    { on: "2025-05-11", amount: "A$500.00", otherCurrency: null },
  ],
  giftsUnlisted: 3,
};

describe("registry-gift-summary", () => {
  it("prints the money count and total in both bodies", () => {
    const out = renderTemplate("registry-gift-summary", base);

    expect(out.subject).toContain("Ama & Jonah");
    for (const body of [out.text, out.html]) {
      expect(body).toContain("Money gifts: 2, totalling A$1,450.00");
    }
    expect(out.text).toContain("5 bought, 3 reserved");
    expect(out.html).toContain("5 bought, 3 reserved");
    expect(out.html.startsWith("<!doctype html>")).toBe(true);
  });

  it("lists each money gift by its day, in both bodies", () => {
    const out = renderTemplate("registry-gift-summary", base);
    for (const body of [out.text, out.html]) {
      expect(body).toContain("2025-05-11");
      expect(body).toContain("A$1,000.00");
      expect(body).toContain("2025-05-12");
      expect(body).toContain("A$450.00");
    }
    expect(out.html).not.toContain("<details");
  });

  it("puts each currency's count with its own total, never one count beside a smaller total", () => {
    const out = renderTemplate("registry-gift-summary", mixed);
    for (const body of [out.text, out.html]) {
      expect(body).toContain(
        "Money gifts: 5 — 4 in AUD, totalling A$1,134.50; 1 in USD, totalling US$50.00",
      );
      expect(body).not.toContain("Money gifts: 5, totalling");
    }
  });

  it("says a gift in another currency is outside the couple's total, in smaller text beneath", () => {
    const out = renderTemplate("registry-gift-summary", mixed);
    expect(out.text).toContain("Given in USD — outside the AUD total");
    expect(out.html).toMatch(
      /US\$50\.00<br><span style="font-size:13px;color:#666">Given in USD — outside the AUD total<\/span>/,
    );
    expect(out.html).toMatch(/A\$500\.00<\/li>/);
  });

  it("drops the comparison when no gift came in the couple's currency", () => {
    const out = renderTemplate("registry-gift-summary", {
      ...base,
      giftCount: 1,
      giftTotals: [{ currency: "USD", total: "US$50.00", count: 1 }],
      gifts: [{ on: "2025-03-02", amount: "US$50.00", otherCurrency: "USD" }],
    });
    expect(out.text).toContain("Money gifts: 1 — 1 in USD, totalling US$50.00");
    expect(out.text).toContain("Given in USD");
    expect(out.text).not.toContain("outside the AUD total");
  });

  it("names a total without a count by its currency alone", () => {
    const out = renderTemplate("registry-gift-summary", {
      ...mixed,
      giftTotals: [
        { currency: "AUD", total: "A$1,134.50", count: null },
        { currency: "USD", total: "US$50.00", count: null },
      ],
    });
    expect(out.text).toContain(
      "Money gifts: 5 — in AUD, totalling A$1,134.50; in USD, totalling US$50.00",
    );
  });

  it("says how many gifts are counted but not listed one by one", () => {
    const out = renderTemplate("registry-gift-summary", mixed);
    for (const body of [out.text, out.html]) {
      expect(body).toContain("And 3 more money gifts, counted above but not listed one by one.");
    }
    const one = renderTemplate("registry-gift-summary", { ...mixed, giftsUnlisted: 1 });
    expect(one.text).toContain("And 1 more money gift, counted above but not listed one by one.");
    expect(renderTemplate("registry-gift-summary", base).text).not.toContain("not listed");
  });

  it("says the gifts are counted but not listed, with no empty list, when none is listed", () => {
    const out = renderTemplate("registry-gift-summary", { ...mixed, gifts: [], giftsUnlisted: 5 });
    for (const body of [out.text, out.html]) {
      expect(body).toContain("5 money gifts are counted above but not listed one by one.");
      expect(body).not.toContain("Each money gift");
      expect(body).not.toContain("And 5 more");
    }
    const one = renderTemplate("registry-gift-summary", {
      ...base,
      giftCount: 1,
      gifts: [],
      giftsUnlisted: 1,
    });
    expect(one.text).toContain("1 money gift is counted above but not listed one by one.");
  });

  it("says 'none' when no money gift settled", () => {
    const out = renderTemplate("registry-gift-summary", {
      ...base,
      giftCount: 0,
      giftTotals: [],
      gifts: [],
    });
    expect(out.text).toContain("Money gifts: none");
    expect(out.html).toContain("Money gifts: none");
    expect(out.text).not.toContain("totalling");
    expect(out.text).not.toContain("Each money gift");
  });

  it("escapes the wedding name and every amount in HTML and leaves them raw in text", () => {
    const out = renderTemplate("registry-gift-summary", {
      ...base,
      weddingName: "<script>Ben & Jo",
      gifts: [{ on: "2025-05-11", amount: "<b>A$1</b>", otherCurrency: "<i>" }],
    });

    expect(out.html).not.toContain("<script>");
    expect(out.html).not.toContain("<b>");
    expect(out.html).not.toContain("<i>");
    expect(out.html).toContain("&lt;script&gt;Ben &amp; Jo");
    expect(out.text).toContain("<script>Ben & Jo");
  });

  it("says when the guest data went and the day it counted from, by the rule that applied", () => {
    const year = renderTemplate("registry-gift-summary", base);
    const created = renderTemplate("registry-gift-summary", {
      ...base,
      retainedFrom: { rule: "created", on: "2023-05-01" },
    });

    for (const body of [year.text, year.html]) {
      expect(body).toContain("A year has passed since the last event of Ama &");
      expect(body).toContain("on 2025-05-10.");
    }
    for (const body of [created.text, created.html]) {
      expect(body).toContain("Three years have passed since Ama &");
      expect(body).toContain(
        "was created on Cire, on 2023-05-01, and we could not read the dates of all its events, or it has none.",
      );
      expect(body).not.toContain("A year has passed");
      expect(body).not.toContain("last event");
    }
  });

  it("says who gave and what they wrote are unrecoverable, and never suggests otherwise", () => {
    const out = renderTemplate("registry-gift-summary", base);

    for (const body of [out.text, out.html]) {
      expect(body).toContain("We kept the amount and the day of each money gift");
      expect(body).toContain("We have not kept a copy and we cannot get them back");
      const lowered = body.toLowerCase();
      expect(lowered).not.toContain("archived");
      expect(lowered).not.toContain("cold storage");
      expect(lowered).not.toContain("contact support");
    }
  });

  it("stays under the size at which Gmail clips a message, at a full list", () => {
    const gifts = Array.from({ length: 200 }, (_, i) => ({
      on: "2025-05-11",
      amount: `US$${(100_000 + i).toLocaleString("en-US")}.00`,
      otherCurrency: "USD",
    }));
    const out = renderTemplate("registry-gift-summary", {
      ...mixed,
      weddingName: "W".repeat(200),
      gifts,
      giftCount: 200,
    });
    expect(new TextEncoder().encode(out.html).length).toBeLessThan(102_000);
  });
});
