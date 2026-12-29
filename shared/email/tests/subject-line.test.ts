import { describe, expect, it } from "vitest";

import { renderTemplate, type RenderedEmail } from "../src/templates";

const char = (code: number) => String.fromCodePoint(code);

const enquiry = { vendorName: "Bloom & Co", message: "Hi", unclaimed: false } as const;

const subjects: [string, (name: string) => RenderedEmail, string][] = [
  [
    "a new enquiry with a thread",
    (weddingName) =>
      renderTemplate("enquiry-new", {
        ...enquiry,
        weddingName,
        threadUrl: "https://example.test/thread/1",
      }),
    "New enquiry from Ama Bcc: x@example.test",
  ],
  [
    "a new enquiry with no thread",
    (weddingName) =>
      renderTemplate("enquiry-new", {
        emailOnly: true,
        vendorName: "Bloom & Co",
        weddingName,
        message: "Hi",
      }),
    "New enquiry from Ama Bcc: x@example.test",
  ],
  [
    "a reply",
    (senderName) =>
      renderTemplate("enquiry-reply", {
        recipientName: "Ama",
        senderName,
        message: "We are.",
        threadUrl: "https://example.test/thread/1",
      }),
    "New reply from Ama Bcc: x@example.test",
  ],
  [
    "a quote",
    (vendorName) =>
      renderTemplate("enquiry-quote", {
        vendorName,
        amountFormatted: "A$1,200.00",
        threadUrl: "https://example.test/thread/1",
      }),
    "You received a quote from Ama Bcc: x@example.test",
  ],
  [
    "a gift record",
    (weddingName) =>
      renderTemplate("registry-gift-summary", {
        weddingName,
        retainedFrom: { rule: "final-event", on: "2025-05-10" },
        sweptOn: "2026-05-11",
        giftCount: 0,
        giftCurrency: "AUD",
        giftTotals: [],
        gifts: [],
        giftsUnlisted: 0,
        listPurchased: 0,
        listReserved: 0,
      }),
    "Your gift record from Ama Bcc: x@example.test",
  ],
  [
    "an RSVP digest",
    (weddingName) =>
      renderTemplate("rsvp-change-digest", {
        weddingName,
        households: 1,
        counts: { reply_new: 1 },
        rsvpUrl: "https://example.test/#/w/wed_1/guests/rsvps",
      }),
    "RSVP changes for Ama Bcc: x@example.test",
  ],
  [
    "a deleted wedding",
    (weddingName) =>
      renderTemplate("wedding-delete-started", {
        weddingName,
        actorName: "Ama Mensah (@ama)",
        audience: "owner",
        restoreUntil: "9 October 2026, 14:05 UTC",
        restoreDays: 7,
        portalUrl: "https://host.example.test",
      }),
    "Ama Bcc: x@example.test has been deleted",
  ],
];

describe.each(subjects)("the subject of %s", (_, render, subject) => {
  it.each([
    ["CR LF", "\r\n"],
    ["NUL", char(0)],
    ["ESC", char(0x1b)],
    ["DEL", char(0x7f)],
    ["NEL", char(0x85)],
    ["the line separator", char(0x2028)],
    ["the paragraph separator", char(0x2029)],
  ])("is one line, with a space for %s", (_name, gap) => {
    expect(render(`Ama${gap}Bcc: x@example.test`).subject).toBe(subject);
  });

  it.each([
    ["a soft hyphen", 0x00ad],
    ["the Arabic letter mark", 0x061c],
    ["a zero-width space", 0x200b],
    ["a right-to-left mark", 0x200f],
    ["an override", 0x202e],
    ["a word joiner", 0x2060],
    ["an isolate", 0x2066],
    ["the end of an isolate", 0x2069],
    ["a zero-width no-break space", 0xfeff],
  ])("leaves out %s", (_name, code) => {
    const hidden = char(code);
    expect(render(`Ama${hidden}\r\nBcc: ${hidden}x@example.test`).subject).toBe(subject);
  });

  it("holds no gap at either end", () => {
    const { subject: line } = render(`${char(0)}Ama\n`);
    expect(line).toBe(line.trim());
  });
});

it("keeps the characters that join letters and emoji", () => {
  const name = `Zoë ${["👩", "👧"].join(char(0x200d))}`;
  const { subject } = renderTemplate("enquiry-reply", {
    recipientName: "Ama",
    senderName: name,
    message: "Hi",
    threadUrl: "https://example.test/thread/1",
  });
  expect(subject).toBe(`New reply from ${name}`);
});
