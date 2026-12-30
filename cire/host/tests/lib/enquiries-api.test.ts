import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EnquiryApiError,
  enquiryErrorMessage,
  fetchEnquiries,
  fetchMessages,
  moveEnquiry,
  openEnquiry,
  postEnquiryToBudget,
  replyEnquiry,
} from "../../src/lib/enquiries-api";
import { two } from "../test-support/two";

const jsonRes = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("fetchEnquiries", () => {
  it("GETs the correct URL and returns body.enquiries", async () => {
    const enquiries = [
      {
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
        status: "open" as const,
        createdBy: "p_1",
        quotedMinor: null,
        lastMessageAt: 1,
        createdAt: 1,
        updatedAt: 1,
        vendorName: "Blue Roses",
        category: "florals",
      },
    ];
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ enquiries, nextCursor: "1.enq_1" }));
    const result = await fetchEnquiries(authFetch, "wed_1");
    expect(result).toEqual({ enquiries, nextCursor: "1.enq_1" });
    const [url] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries$/);
    expect(authFetch.mock.calls[0]![1]).toBeUndefined();
  });

  it("asks for the page after a cursor, encoded into the query", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ enquiries: [], nextCursor: null }));
    await fetchEnquiries(authFetch, "wed_1", "1784541600.enq_a&b");
    const [url] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries\?cursor=1784541600\.enq_a%26b$/);
  });

  it("reads a response with no nextCursor as the last page", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ enquiries: [] }));
    expect(await fetchEnquiries(authFetch, "wed_1")).toEqual({ enquiries: [], nextCursor: null });
  });
});

describe("fetchMessages", () => {
  it("GETs the correct URL and returns the thread", async () => {
    const thread = {
      messages: [
        {
          id: "msg_1",
          side: "vendor",
          mine: false,
          senderName: "Priya Raman",
          body: "hi",
          createdAt: 1,
        },
      ],
      ended: false,
    };
    const authFetch = vi.fn().mockResolvedValue(jsonRes(thread));
    const result = await fetchMessages(authFetch, "wed_1", "enq_1");
    expect(result).toEqual(thread);
    const [url] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries\/enq_1\/messages$/);
  });

  it("says when the conversation has ended", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ messages: [], ended: true }));
    expect(await fetchMessages(authFetch, "wed_1", "enq_1")).toEqual({
      messages: [],
      ended: true,
    });
  });

  it("throws EnquiryApiError with code vendor_chat_unavailable on 503", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "vendor_chat_unavailable" }, 503));
    await expect(fetchMessages(authFetch, "wed_1", "enq_1")).rejects.toMatchObject({
      code: "vendor_chat_unavailable",
      status: 503,
    });
  });
});

describe("openEnquiry", () => {
  it("merges vendorName/category and posts the correct body", async () => {
    const authFetch = vi.fn().mockResolvedValue(
      jsonRes(
        {
          enquiry: {
            id: "enq_9",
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
            createdBy: "p",
            quotedMinor: null,
            lastMessageAt: 5,
            createdAt: 5,
            updatedAt: 5,
          },
        },
        201,
      ),
    );
    const item = await openEnquiry(authFetch, "wed_1", {
      directoryVendorId: "dv_1",
      category: "florals",
      message: "hi",
      vendorName: "Blue Roses",
      repliesByEmailShown: true,
    });
    expect(item.vendorName).toBe("Blue Roses");
    expect(item.category).toBe("florals");
    expect(item.id).toBe("enq_9");
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries$/);
    expect(init!.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({
      directoryVendorId: "dv_1",
      category: "florals",
      message: "hi",
      repliesByEmailShown: true,
    });
  });

  it("maps 409 awaiting_vendor to a typed error", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "awaiting_vendor" }, 409));
    await expect(
      openEnquiry(authFetch, "wed_1", {
        directoryVendorId: "dv_1",
        category: "florals",
        message: "hi",
        vendorName: "Blue Roses",
        repliesByEmailShown: false,
      }),
    ).rejects.toMatchObject({ code: "awaiting_vendor", status: 409 });
  });
});

describe("replyEnquiry", () => {
  it("POSTs the message under its key and returns what it answers", async () => {
    const message = {
      id: "msg_2",
      side: "couple",
      mine: true,
      senderName: null,
      body: "hello",
      createdAt: 2,
    };
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ message }, 201));
    const result = await replyEnquiry(authFetch, "wed_1", "enq_1", "hello", "key_1");
    expect(result).toEqual({ message, enquiry: null });
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries\/enq_1\/messages$/);
    expect(init!.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({ message: "hello", key: "key_1" });
  });

  it("returns the enquiry's row where the answer carries it", async () => {
    const answer = { message: { id: "msg_2" }, enquiry: { id: "enq_1", lastMessageAt: 2 } };
    const authFetch = vi.fn().mockResolvedValue(jsonRes(answer, 201));
    await expect(replyEnquiry(authFetch, "wed_1", "enq_1", "hello", "key_1")).resolves.toEqual(
      answer,
    );
  });

  it("maps 409 awaiting_vendor to a typed error", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "awaiting_vendor" }, 409));
    await expect(replyEnquiry(authFetch, "wed_1", "enq_9", "hi", "key_1")).rejects.toMatchObject({
      code: "awaiting_vendor",
    });
  });

  it("maps 503 vendor_chat_unavailable to a typed error", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "vendor_chat_unavailable" }, 503));
    await expect(replyEnquiry(authFetch, "wed_1", "enq_9", "hi", "key_1")).rejects.toMatchObject({
      code: "vendor_chat_unavailable",
    });
  });
});

describe("postEnquiryToBudget", () => {
  it("POSTs to add-to-budget and hands back the answer", async () => {
    const answer = jsonRes({ budgetItemId: "bi_1" }, 201);
    const authFetch = vi.fn().mockResolvedValue(answer);
    expect(await postEnquiryToBudget(authFetch, "wed_1", "enq_1")).toBe(answer);
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries\/enq_1\/add-to-budget$/);
    expect(init!.method).toBe("POST");
  });
});

describe("moveEnquiry", () => {
  const enquiry = { id: "enq_1", routing: "thread", zapChatId: "chat_1" };

  it("asks for the move with no message, and returns the enquiry and what came of it", async () => {
    const answer = { enquiry, outcome: "moved" };
    const authFetch = vi.fn().mockResolvedValue(jsonRes(answer, 201));
    expect(await moveEnquiry(authFetch, "wed_1", "enq_1")).toEqual(answer);
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/weddings\/wed_1\/enquiries\/enq_1\/move$/);
    expect(init).toEqual({ method: "POST" });
  });

  it("rejects with the API's code when the wedding has no such enquiry", async () => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes({ error: "enquiry_not_found" }, 404));
    await expect(moveEnquiry(authFetch, "wed_1", "enq_1")).rejects.toMatchObject({
      code: "enquiry_not_found",
      status: 404,
    });
  });
});

describe("a send refused until later", () => {
  const input = {
    directoryVendorId: "dv_1",
    category: "florals",
    message: "Hello",
    vendorName: "Blue Roses",
    repliesByEmailShown: false,
  };
  const refusal = async (body: object, status: number) => {
    const authFetch = vi.fn().mockResolvedValue(jsonRes(body, status));
    return openEnquiry(authFetch, "wed_1", input).catch((err: unknown) => err);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(isoToEpochMilliseconds("2026-12-25T09:00:00"));
  });
  afterEach(() => vi.useRealTimers());
  const at = (day: number, hour: number, minute: number) =>
    epochMillisecondsToIso(
      isoToEpochMilliseconds(`2026-12-${two(day)}T${two(hour)}:${two(minute)}:00`),
    );

  it.each([
    [
      { error: "enquiry_limit", limit: 20, nextAt: at(25, 16, 20) },
      429,
      "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one today at 4:20 pm.",
    ],
    [
      { error: "enquired_recently", nextAt: at(26, 9, 5) },
      409,
      "It's too soon to write to this vendor again. You can send your enquiry tomorrow at 9:05 am.",
    ],
    [
      { error: "enquiry_limit", limit: 20 },
      429,
      "This wedding has sent 20 enquiries in the last 24 hours.",
    ],
    [
      { error: "enquiry_limit", limit: 5, nextAt: at(26, 9, 5) },
      429,
      "This wedding has sent 5 enquiries in the last 24 hours. You can send the next one tomorrow at 9:05 am.",
    ],
    [{ error: "enquired_recently" }, 409, "It's too soon to write to this vendor again."],
    [
      { error: "enquiry_limit", limit: 20, scope: "wedding", nextAt: at(25, 16, 20) },
      429,
      "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one today at 4:20 pm.",
    ],
    [
      { error: "enquired_recently", scope: "wedding", nextAt: at(26, 9, 5) },
      409,
      "It's too soon to write to this vendor again. You can send your enquiry tomorrow at 9:05 am.",
    ],
    [
      { error: "enquiry_limit", limit: 40, scope: "sender", nextAt: at(25, 16, 20) },
      429,
      "Your weddings have sent 40 enquiries in the last 24 hours. You can send the next one today at 4:20 pm.",
    ],
    [
      { error: "enquiry_limit", scope: "sender" },
      429,
      "Your weddings have sent 40 enquiries in the last 24 hours.",
    ],
    [
      { error: "enquired_recently", scope: "sender", nextAt: at(25, 16, 20) },
      409,
      "Another of your weddings wrote to this vendor in the last 24 hours. You can send this enquiry today at 4:20 pm.",
    ],
    [
      { error: "enquired_recently", scope: "sender" },
      409,
      "Another of your weddings wrote to this vendor in the last 24 hours.",
    ],
    [
      { error: "enquired_recently", scope: "planet" },
      409,
      "It's too soon to write to this vendor again.",
    ],
    [
      { error: "enquired_recently", nextAt: 1_798_000_000 },
      409,
      "It's too soon to write to this vendor again.",
    ],
  ])("says so, and when the next can go: %o", async (body, status, words) => {
    expect(enquiryErrorMessage(await refusal(body, status))).toBe(words);
  });

  it("carries the instant the API gave", async () => {
    const nextAt = at(25, 16, 20);
    expect(await refusal({ error: "enquiry_limit", limit: 20, nextAt }, 429)).toMatchObject({
      code: "enquiry_limit",
      nextAt,
    });
    expect(await refusal({ error: "enquiry_limit" }, 429)).toMatchObject({ nextAt: null });
  });
});

describe("enquiryErrorMessage", () => {
  it("asks to try again when nobody can say yet whether an enquiry moves", () => {
    expect(enquiryErrorMessage(new EnquiryApiError("move_undecided", 503))).toBe(
      "We couldn't move your enquiry just now. Please try again shortly.",
    );
  });

  it("returns vendor_chat_unavailable copy for that code", () => {
    const err = new EnquiryApiError("vendor_chat_unavailable", 503);
    expect(enquiryErrorMessage(err)).toBe(
      "Messaging is temporarily unavailable. Please try again shortly.",
    );
  });

  it("returns read_only_role copy for that code", () => {
    const err = new EnquiryApiError("read_only_role", 403);
    expect(enquiryErrorMessage(err)).toBe("You have view-only access to this wedding.");
  });

  it.each([
    [
      "vendor_cannot_receive",
      409,
      "This vendor can't take enquiries yet: their listing has no email address.",
    ],
    [
      "couple_email_unavailable",
      503,
      "We couldn't check your email address just now. Please try again shortly.",
    ],
    [
      "couple_email_missing",
      409,
      "This vendor replies by email, and your account has no email address for them to reply to.",
    ],
  ] as const)("returns %s copy for that code", (code, status, copy) => {
    expect(enquiryErrorMessage(new EnquiryApiError(code, status))).toBe(copy);
  });

  it("returns generic copy for unknown errors", () => {
    expect(enquiryErrorMessage(new Error("boom"))).toBe("Something went wrong. Please try again.");
    expect(enquiryErrorMessage("string error")).toBe("Something went wrong. Please try again.");
  });
});
