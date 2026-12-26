import type { EnquiryDetails } from "@cire/dietary/enquiry-details";

import { apiUrl, friendlyError } from "./api";
import { formatMinor } from "./money";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface VendorEnquiryListItem {
  id: string;
  weddingId: string;
  directoryVendorId: string;
  vendorId: string;
  status: "open" | "quoted" | "closed";
  /** `thread`: a conversation in Cire, or one still opening. `email`: sent to the listing's address, and answered there. */
  routing: "thread" | "email";
  /** Whether that email has gone. One moved into a conversation later keeps it. */
  emailed: boolean;
  quotedMinor: number | null;
  /** The wedding's currency, which every quote is in. Absent from an API older than the field: no quote can be read or sent then. */
  currency?: string;
  /** Whether there is a conversation to reply and quote in. */
  canReply: boolean;
  /** Whether an email will tell the vendor when that conversation opens. */
  willEmail: boolean;
  lastMessageAt: number;
  createdAt: number;
  updatedAt: number;
  vendorName: string;
  category: string;
  weddingName: string;
  /** What the couple chose to send with it, as it was then. Absent when they chose nothing, and a detail they left out has no key. */
  details?: EnquiryDetails;
}

export interface VendorEnquiryMessage {
  id: string;
  side: "couple" | "vendor";
  /** Whether the reader wrote it, from either side. */
  mine: boolean;
  /** Who wrote it for the vendor. Null for the couple's, and where no name is known. */
  senderName: string | null;
  body: string;
  createdAt: number;
}

/** What an enquiry's conversation holds. Once it has ended there are no messages to read. */
export interface VendorEnquiryConversation {
  messages: VendorEnquiryMessage[];
  ended: boolean;
  /** The price the enquiry holds. Null while nobody has quoted. */
  quotedMinor: number | null;
}

async function safeJson<T>(res: Response): Promise<(T & { error?: string }) | null> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return null;
  }
}

async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = await safeJson<{ error?: string }>(res);
  const msg =
    typeof body?.error === "string" && body.error.length > 0
      ? body.error
      : `Request failed: ${res.status}`;
  throw new Error(msg.length > 200 ? `${msg.slice(0, 200)}…` : msg);
}

/** One page of the inbox. `nextCursor` continues after its last row; `null` on the last page. */
export interface VendorEnquiryPage {
  enquiries: VendorEnquiryListItem[];
  nextCursor: string | null;
}

/**
 * One page of the inbox, newest first: page one without a cursor, the page
 * after it with the `nextCursor` it returned. An API that predates paging
 * sends no `nextCursor`, which reads as the last page.
 */
export async function listEnquiries(
  authFetch: AuthFetch,
  cursor?: string,
): Promise<VendorEnquiryPage> {
  const query = cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  const res = await authFetch(apiUrl(`/api/vendor/enquiries${query}`));
  await ensureOk(res);
  const body = await safeJson<{ enquiries?: VendorEnquiryListItem[]; nextCursor?: unknown }>(res);
  return {
    enquiries: body?.enquiries ?? [],
    nextCursor: typeof body?.nextCursor === "string" ? body.nextCursor : null,
  };
}

export async function getEnquiryMessages(
  authFetch: AuthFetch,
  id: string,
): Promise<VendorEnquiryConversation> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/messages`));
  await ensureOk(res);
  const body = await safeJson<Partial<VendorEnquiryConversation>>(res);
  return {
    messages: body?.messages ?? [],
    ended: body?.ended === true,
    quotedMinor: body?.quotedMinor ?? null,
  };
}

/** Send a reply. A reply sent again under the `key` it failed with is stored once. */
export async function replyToEnquiry(
  authFetch: AuthFetch,
  id: string,
  message: string,
  key: string,
): Promise<VendorEnquiryMessage> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, key }),
  });
  await ensureOk(res);
  const body = await safeJson<{ message: VendorEnquiryMessage }>(res);
  if (!body?.message) throw new Error("Invalid response replying to enquiry");
  return body.message;
}

/** A quote as it is sent. `currency` is the one `amountMinor` was typed in. */
export interface QuoteDraft {
  amountMinor: number;
  currency: string;
  /** The price its sender was last shown for the enquiry, or null when they were shown none. It replaces no other. */
  seenMinor: number | null;
  note?: string;
  /** A quote sent again under the key it failed with is stored once. */
  key: string;
}

/** The couple changed their currency after the quote's was read: nothing was stored. */
export class QuoteCurrencyChanged extends Error {
  /** `currency` is the one the wedding uses now. */
  constructor(readonly currency: string) {
    super("quote_currency_changed");
  }
}

/** The enquiry holds a price this quote's sender had not been shown: the quote was not stored. */
export class QuoteChanged extends Error {
  /** `quotedMinor` is the price that stands, in the `currency` this quote was typed in. */
  constructor(
    readonly quotedMinor: number,
    readonly currency: string,
  ) {
    super("quote_changed");
  }
}

/** What a quote came to. */
export interface SentQuote {
  enquiry: VendorEnquiryListItem;
  /** The message it put in the conversation. Null from an API that does not say. */
  message: VendorEnquiryMessage | null;
}

export async function submitQuote(
  authFetch: AuthFetch,
  id: string,
  quote: QuoteDraft,
): Promise<SentQuote> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/quote`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(quote),
  });
  if (res.status === 409) {
    const refusal = await safeJson<{ currency?: string; quotedMinor?: number }>(res.clone());
    if (refusal?.error === "quote_currency_changed" && refusal.currency) {
      throw new QuoteCurrencyChanged(refusal.currency);
    }
    if (refusal?.error === "quote_changed" && refusal.quotedMinor !== undefined) {
      throw new QuoteChanged(refusal.quotedMinor, quote.currency);
    }
  }
  await ensureOk(res);
  const body = await safeJson<Partial<SentQuote>>(res);
  if (!body?.enquiry) throw new Error("Invalid response submitting quote");
  return { enquiry: body.enquiry, message: body.message ?? null };
}

interface EnquiryFriendlyMessages {
  readonly [marker: string]: string;
}

/** Said in place of the forms while the conversation opens, and when a quote is sent before it has. */
export const STILL_OPENING = "This conversation is still opening.";

/** Said in place of the messages and the forms once the conversation has ended. */
export const CONVERSATION_ENDED =
  "This conversation has ended because the person who started it deleted their Musubi account.";

/** Whether the API refused because the conversation has ended. */
export const endedConversation = (err: unknown): boolean =>
  err instanceof Error && err.message === "conversation_ended";

const ENQUIRY_FRIENDLY: EnquiryFriendlyMessages = {
  enquiry_closed: "This enquiry is closed and can no longer receive messages.",
  awaiting_vendor: STILL_OPENING,
  conversation_ended: CONVERSATION_ENDED,
  vendor_chat_unavailable: "Messaging is temporarily unavailable. Please try again shortly.",
  enquiry_not_found: "This enquiry could not be found.",
  quote_already_submitted: "A quote has already been submitted for this enquiry.",
} satisfies Record<string, string>;

export function friendlyEnquiryError(err: unknown): string {
  if (err instanceof QuoteCurrencyChanged) {
    return `The couple's currency is now ${err.currency}. Enter your quote in ${err.currency}.`;
  }
  if (err instanceof QuoteChanged) {
    return `Someone at your organisation has just quoted ${formatMinor(err.quotedMinor, err.currency)}. Check the conversation before you send yours.`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return ENQUIRY_FRIENDLY[msg] ?? friendlyError(err);
}
