import type { EnquiryDetails } from "@cire/dietary/enquiry-details";

import { apiUrl, friendlyError } from "./api";

type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface VendorEnquiryListItem {
  id: string;
  weddingId: string;
  directoryVendorId: string;
  vendorId: string;
  zapChatId: string | null;
  status: "open" | "quoted" | "closed";
  createdBy: string;
  quotedMinor: number | null;
  /** The wedding's currency, which every quote is in. Absent from an API older than the field: no quote can be read or sent then. */
  currency?: string;
  /** Whether the caller may reply and quote. Absent from an API older than the field, which refuses a sender who may not. */
  canReply?: boolean;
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
  senderProfileId: string;
  body: string;
  createdAt: number;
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
): Promise<VendorEnquiryMessage[]> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/messages`));
  await ensureOk(res);
  const body = await safeJson<{ messages: VendorEnquiryMessage[] }>(res);
  return body?.messages ?? [];
}

export async function replyToEnquiry(
  authFetch: AuthFetch,
  id: string,
  message: string,
): Promise<VendorEnquiryMessage> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/messages`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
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
  note?: string;
}

/** The couple changed their currency after the quote's was read: nothing was stored. */
export class QuoteCurrencyChanged extends Error {
  /** `currency` is the one the wedding uses now. */
  constructor(readonly currency: string) {
    super("quote_currency_changed");
  }
}

export async function submitQuote(
  authFetch: AuthFetch,
  id: string,
  quote: QuoteDraft,
): Promise<VendorEnquiryListItem> {
  const res = await authFetch(apiUrl(`/api/vendor/enquiries/${encodeURIComponent(id)}/quote`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(quote),
  });
  if (res.status === 409) {
    const refusal = await safeJson<{ currency?: string }>(res.clone());
    if (refusal?.error === "quote_currency_changed" && refusal.currency) {
      throw new QuoteCurrencyChanged(refusal.currency);
    }
  }
  await ensureOk(res);
  const body = await safeJson<{ enquiry: VendorEnquiryListItem }>(res);
  if (!body?.enquiry) throw new Error("Invalid response submitting quote");
  return body.enquiry;
}

interface EnquiryFriendlyMessages {
  readonly [marker: string]: string;
}

/** Said in place of the reply and quote forms, and when the API refuses the sender. */
export const ONLY_THE_CLAIMANT =
  "Only the person who claimed this listing can reply or send a quote.";

const ENQUIRY_FRIENDLY: EnquiryFriendlyMessages = {
  enquiry_closed: "This enquiry is closed and can no longer receive messages.",
  not_claimant: ONLY_THE_CLAIMANT,
  enquiry_not_found: "This enquiry could not be found.",
  quote_already_submitted: "A quote has already been submitted for this enquiry.",
} satisfies Record<string, string>;

export function friendlyEnquiryError(err: unknown): string {
  if (err instanceof QuoteCurrencyChanged) {
    return `The couple's currency is now ${err.currency}. Enter your quote in ${err.currency}.`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return ENQUIRY_FRIENDLY[msg] ?? friendlyError(err);
}
