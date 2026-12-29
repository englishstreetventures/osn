import { describe, expect, it, vi } from "vitest";

import {
  friendlyEnquiryError,
  getEnquiryMessages,
  listEnquiries,
  replyToEnquiry,
  QuoteChanged,
  QuoteCurrencyChanged,
  submitQuote,
} from "../../src/lib/enquiries-store";
import { formatMinor } from "../../src/lib/money";

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const baseEnquiry = {
  id: "e1",
  weddingId: "w1",
  directoryVendorId: "dv1",
  vendorId: "v1",
  canReply: true,
  willEmail: false,
  status: "open" as const,
  routing: "thread",
  emailed: false,
  quotedMinor: null,
  currency: "AUD",
  lastMessageAt: 1700000000000,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  vendorName: "Bloom Florals",
  category: "florist",
  weddingName: "Alice & Bob",
};

const QUOTED = {
  id: "m3",
  side: "vendor",
  mine: true,
  senderName: null,
  body: "Quote: A$1,500.00",
  createdAt: 1700000003000,
};
const QUOTE = { amountMinor: 1, currency: "AUD", seenMinor: null, key: "key_1" };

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

  it("getEnquiryMessages GETs /api/vendor/enquiries/:id/messages and returns the thread", async () => {
    const msg = {
      id: "m1",
      side: "couple",
      mine: false,
      senderName: null,
      body: "Hello!",
      createdAt: 1700000001000,
    };
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ messages: [msg], ended: false, quotedMinor: 150_000 }));
    expect(await getEnquiryMessages(authFetch, "e1")).toEqual({
      messages: [msg],
      ended: false,
      quotedMinor: 150_000,
    });
    expect(String(authFetch.mock.calls[0]![0])).toContain("/api/vendor/enquiries/e1/messages");
  });

  it("getEnquiryMessages says when the conversation has ended", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ messages: [], ended: true, quotedMinor: null }));
    expect(await getEnquiryMessages(authFetch, "e1")).toEqual({
      messages: [],
      ended: true,
      quotedMinor: null,
    });
  });

  it("replyToEnquiry POSTs {message, key} to /api/vendor/enquiries/:id/messages and returns body.message", async () => {
    const msg = {
      id: "m2",
      side: "vendor",
      mine: true,
      senderName: null,
      body: "Got it!",
      createdAt: 1700000002000,
    };
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ message: msg }, 201));
    const result = await replyToEnquiry(authFetch, "e1", "Got it!", "key_1");
    expect(result.id).toBe("m2");
    const call = authFetch.mock.calls[0]!;
    expect(String(call[0])).toContain("/api/vendor/enquiries/e1/messages");
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(call[1].body)).toEqual({ message: "Got it!", key: "key_1" });
  });

  it("submitQuote POSTs {amountMinor, currency, seenMinor, note, key} when note is defined and returns the enquiry and its message", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes(
          { enquiry: { ...baseEnquiry, status: "quoted", quotedMinor: 150000 }, message: QUOTED },
          201,
        ),
      );
    const result = await submitQuote(authFetch, "e1", {
      amountMinor: 150000,
      currency: "AUD",
      seenMinor: 120000,
      note: "Includes setup",
      key: "key_1",
    });
    expect(result.enquiry.status).toBe("quoted");
    expect(result.enquiry.quotedMinor).toBe(150000);
    expect(result.message).toEqual(QUOTED);
    const call = authFetch.mock.calls[0]!;
    expect(String(call[0])).toContain("/api/vendor/enquiries/e1/quote");
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(call[1].body)).toEqual({
      amountMinor: 150000,
      currency: "AUD",
      seenMinor: 120000,
      note: "Includes setup",
      key: "key_1",
    });
  });

  it("submitQuote omits note when undefined, and says when the answer holds no message", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(
        jsonRes({ enquiry: { ...baseEnquiry, status: "quoted", quotedMinor: 200000 } }, 201),
      );
    const { message } = await submitQuote(authFetch, "e1", {
      amountMinor: 200000,
      currency: "AUD",
      seenMinor: null,
      key: "key_1",
    });
    const body = JSON.parse(authFetch.mock.calls[0]![1].body);
    expect(body).toEqual({
      amountMinor: 200000,
      currency: "AUD",
      seenMinor: null,
      key: "key_1",
    });
    expect("note" in body).toBe(false);
    expect(message).toBeNull();
  });

  it("submitQuote says which currency the wedding has now when the API refuses the quote's", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ error: "quote_currency_changed", currency: "JPY" }, 409));
    const refused = await submitQuote(authFetch, "e1", QUOTE).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(QuoteCurrencyChanged);
    expect((refused as QuoteCurrencyChanged).currency).toBe("JPY");
    expect(friendlyEnquiryError(refused)).toBe(
      "The couple's currency is now JPY. Enter your quote in JPY.",
    );
  });

  it("submitQuote says what a colleague has just quoted when the price moved under it", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue(jsonRes({ error: "quote_changed", quotedMinor: 90_000 }, 409));
    const refused = await submitQuote(authFetch, "e1", QUOTE).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(QuoteChanged);
    expect(friendlyEnquiryError(refused)).toBe(
      `Someone at your organisation has just quoted ${formatMinor(90_000, "AUD")}. Check the conversation before you send yours.`,
    );
  });

  it("submitQuote reads another 409 as any other failure", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "awaiting_vendor" }, 409));
    const refused = await submitQuote(authFetch, "e1", QUOTE).catch((err: unknown) => err);
    expect(refused).not.toBeInstanceOf(QuoteCurrencyChanged);
    expect((refused as Error).message).toBe("awaiting_vendor");
  });

  it.each([
    ["forbidden", 403, "Something went wrong. Please try again."],
    [
      "conversation_ended",
      409,
      "This conversation has ended because the person who started it deleted their Musubi account.",
    ],
    ["awaiting_vendor", 409, "This conversation is still opening."],
    [
      "vendor_chat_unavailable",
      503,
      "Messaging is temporarily unavailable. Please try again shortly.",
    ],
  ])("submitQuote refused as %s says why", async (code, status, words) => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: code }, status));
    const refused = await submitQuote(authFetch, "e1", QUOTE).catch((err: unknown) => err);
    expect(friendlyEnquiryError(refused)).toBe(words);
  });

  it("listEnquiries throws the server error string on non-2xx", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "enquiry_not_found" }, 404));
    await expect(listEnquiries(authFetch)).rejects.toThrow(/enquiry_not_found/);
  });

  it("replyToEnquiry throws the server error string on non-2xx", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "enquiry_closed" }, 422));
    await expect(replyToEnquiry(authFetch, "e1", "Hi", "key_1")).rejects.toThrow(/enquiry_closed/);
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
