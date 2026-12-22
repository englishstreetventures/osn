import { describe, expect, it, vi } from "vitest";

import {
  friendlyEnquiryError,
  getEnquiryMessages,
  listEnquiries,
  replyToEnquiry,
  QuoteCurrencyChanged,
  submitQuote,
} from "../../src/lib/enquiries-store";

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const baseEnquiry = {
  id: "e1",
  weddingId: "w1",
  directoryVendorId: "dv1",
  vendorId: "v1",
  zapChatId: null,
  status: "open" as const,
  createdBy: "p1",
  quotedMinor: null,
  currency: "AUD",
  lastMessageAt: 1700000000000,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  vendorName: "Bloom Florals",
  category: "florist",
  weddingName: "Alice & Bob",
};

describe("enquiries-store", () => {
  it("listEnquiries GETs /api/vendor/enquiries and returns the page", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ enquiries: [baseEnquiry], nextCursor: "1700000000.e1" }));
    const result = await listEnquiries(authFetch);
    expect(result.enquiries).toHaveLength(1);
    expect(result.enquiries[0]!.id).toBe("e1");
    expect(result.enquiries[0]!.weddingName).toBe("Alice & Bob");
    expect(result.nextCursor).toBe("1700000000.e1");
    expect(String(authFetch.mock.calls[0]![0])).toMatch(/\/api\/vendor\/enquiries$/);
  });

  it("listEnquiries asks for the page after a cursor, encoded into the query", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ enquiries: [], nextCursor: null }));
    await listEnquiries(authFetch, "1700000000.e1&x");
    expect(String(authFetch.mock.calls[0]![0])).toMatch(
      /\/api\/vendor\/enquiries\?cursor=1700000000\.e1%26x$/,
    );
  });

  it("listEnquiries reads a response with no nextCursor as the last page", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ enquiries: [baseEnquiry] }));
    expect((await listEnquiries(authFetch)).nextCursor).toBeNull();
  });

  it("getEnquiryMessages GETs /api/vendor/enquiries/:id/messages and returns body.messages", async () => {
    const msg = { id: "m1", senderProfileId: "p1", body: "Hello!", createdAt: 1700000001000 };
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ messages: [msg] }));
    const result = await getEnquiryMessages(authFetch, "e1");
    expect(result).toHaveLength(1);
    expect(result[0]!.body).toBe("Hello!");
    expect(String(authFetch.mock.calls[0]![0])).toContain("/api/vendor/enquiries/e1/messages");
  });

  it("replyToEnquiry POSTs {message} to /api/vendor/enquiries/:id/messages and returns body.message", async () => {
    const msg = { id: "m2", senderProfileId: "p1", body: "Got it!", createdAt: 1700000002000 };
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ message: msg }, 201));
    const result = await replyToEnquiry(authFetch, "e1", "Got it!");
    expect(result.id).toBe("m2");
    const call = authFetch.mock.calls[0]!;
    expect(String(call[0])).toContain("/api/vendor/enquiries/e1/messages");
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(call[1].body)).toEqual({ message: "Got it!" });
  });

  it("submitQuote POSTs {amountMinor, currency, note} when note is defined and returns body.enquiry", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes({ enquiry: { ...baseEnquiry, status: "quoted", quotedMinor: 150000 } }, 201),
      );
    const result = await submitQuote(authFetch, "e1", {
      amountMinor: 150000,
      currency: "AUD",
      note: "Includes setup",
    });
    expect(result.status).toBe("quoted");
    expect(result.quotedMinor).toBe(150000);
    const call = authFetch.mock.calls[0]!;
    expect(String(call[0])).toContain("/api/vendor/enquiries/e1/quote");
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(call[1].body)).toEqual({
      amountMinor: 150000,
      currency: "AUD",
      note: "Includes setup",
    });
  });

  it("submitQuote omits note when undefined", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes({ enquiry: { ...baseEnquiry, status: "quoted", quotedMinor: 200000 } }, 201),
      );
    await submitQuote(authFetch, "e1", { amountMinor: 200000, currency: "AUD" });
    const body = JSON.parse(authFetch.mock.calls[0]![1].body);
    expect(body).toEqual({ amountMinor: 200000, currency: "AUD" });
    expect("note" in body).toBe(false);
  });

  it("submitQuote says which currency the wedding has now when the API refuses the quote's", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ error: "quote_currency_changed", currency: "JPY" }, 409));
    const refused = await submitQuote(authFetch, "e1", { amountMinor: 1, currency: "AUD" }).catch(
      (err: unknown) => err,
    );
    expect(refused).toBeInstanceOf(QuoteCurrencyChanged);
    expect((refused as QuoteCurrencyChanged).currency).toBe("JPY");
    expect(friendlyEnquiryError(refused)).toBe(
      "The couple's currency is now JPY. Enter your quote in JPY.",
    );
  });

  it("submitQuote reads another 409 as any other failure", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "awaiting_vendor" }, 409));
    const refused = await submitQuote(authFetch, "e1", { amountMinor: 1, currency: "AUD" }).catch(
      (err: unknown) => err,
    );
    expect(refused).not.toBeInstanceOf(QuoteCurrencyChanged);
    expect((refused as Error).message).toBe("awaiting_vendor");
  });

  it("submitQuote says who may quote when the API refuses the sender", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "not_claimant" }, 403));
    const refused = await submitQuote(authFetch, "e1", { amountMinor: 1, currency: "AUD" }).catch(
      (err: unknown) => err,
    );
    expect(friendlyEnquiryError(refused)).toBe(
      "Only the person who claimed this listing can reply or send a quote.",
    );
  });

  it("listEnquiries throws the server error string on non-2xx", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "enquiry_not_found" }, 404));
    await expect(listEnquiries(authFetch)).rejects.toThrow(/enquiry_not_found/);
  });

  it("replyToEnquiry throws the server error string on non-2xx", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "enquiry_closed" }, 422));
    await expect(replyToEnquiry(authFetch, "e1", "Hi")).rejects.toThrow(/enquiry_closed/);
  });

  it("friendlyEnquiryError maps known codes to friendly strings", () => {
    expect(friendlyEnquiryError(new Error("enquiry_closed"))).not.toBe(
      "Something went wrong. Please try again.",
    );
    expect(friendlyEnquiryError(new Error("enquiry_closed"))).toContain("closed");
  });

  it("friendlyEnquiryError falls back for unknown errors", () => {
    expect(friendlyEnquiryError(new Error("mystery_code"))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});
