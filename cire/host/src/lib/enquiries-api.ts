import { EVENT_NAMES_CONSENT } from "@cire/dietary/enquiry-details";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";

import { apiUrl, weddingPath } from "./api";
import type {
  ClosedAfter,
  EnquiryConversation,
  EnquiryListItem,
  EnquiryMessage,
  EnquiryPage,
} from "./enquiries-store";
import { nextSendWords } from "./next-send";

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

const base = (weddingId: string) => weddingPath(weddingId, "/enquiries");

/**
 * Why a send must wait: the API's code, `nextAt`, the ISO instant the next one
 * can go, `limit`, how many may go in 24 hours, and `scope`, what the limit is
 * on: the `wedding`, or every wedding the `sender` made. Each is `null` where
 * the API did not say.
 */
export interface SendWait {
  code: string;
  nextAt: string | null;
  limit: number | null;
  scope: "wedding" | "sender" | null;
}

interface WaitBody {
  error?: unknown;
  nextAt?: unknown;
  limit?: unknown;
  scope?: unknown;
}

const waitOf = (code: string, body: WaitBody | null): SendWait => ({
  code,
  nextAt: typeof body?.nextAt === "string" ? body.nextAt : null,
  limit: typeof body?.limit === "number" ? body.limit : null,
  scope: body?.scope === "wedding" || body?.scope === "sender" ? body.scope : null,
});

/** The API refused. A send that must wait carries the rest of a {@link SendWait}. */
export class EnquiryApiError extends Error implements SendWait {
  constructor(
    public code: string,
    public status: number,
    public nextAt: string | null = null,
    public limit: number | null = null,
    public scope: SendWait["scope"] = null,
  ) {
    super(code);
    this.name = "EnquiryApiError";
  }
}

/** Throws an {@link EnquiryApiError} that carries the API's own code, unless `res` is a success. */
export async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as WaitBody | null;
  const code = typeof body?.error === "string" ? body.error : `http_${res.status}`;
  const { nextAt, limit, scope } = waitOf(code, body);
  throw new EnquiryApiError(code, res.status, nextAt, limit, scope);
}

/**
 * One page of the inbox, newest first: page one without a cursor, the page
 * after it with the `nextCursor` it returned. An API that predates paging
 * sends no `nextCursor`, which reads as the last page.
 */
export async function fetchEnquiries(
  authFetch: AuthFetch,
  weddingId: string,
  cursor?: string,
): Promise<EnquiryPage> {
  const query = cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  const res = await authFetch(apiUrl(`${base(weddingId)}${query}`));
  await ensureOk(res);
  const body = (await res.json()) as { enquiries?: EnquiryListItem[]; nextCursor?: unknown };
  return {
    enquiries: body.enquiries ?? [],
    nextCursor: typeof body.nextCursor === "string" ? body.nextCursor : null,
  };
}

export async function fetchMessages(
  authFetch: AuthFetch,
  weddingId: string,
  enquiryId: string,
): Promise<EnquiryConversation> {
  const res = await authFetch(
    apiUrl(`${base(weddingId)}/${encodeURIComponent(enquiryId)}/messages`),
  );
  await ensureOk(res);
  const body = (await res.json()) as Partial<EnquiryConversation>;
  return { messages: body.messages ?? [], ended: body.ended === true };
}

/** One of the wedding's events as the composer lists it. */
export interface OfferedEvent {
  id: string;
  /** As a vendor would read it: one line, cut when it is very long. Empty for an event with no name. */
  name: string;
  /** The calendar day it starts, `YYYY-MM-DD`. */
  date: string;
  /** False when only its date can go: the name is empty, or holds a place or a link. */
  canSendName: boolean;
}

/** What the couple may choose to send with an enquiry, and whether they already sent one. */
export interface EnquirySharing {
  events: OfferedEvent[];
  /** The guest number in Settings, for the couple to press; never filled in for them. */
  guestCountEstimate: number | null;
  /**
   * Set once the wedding has written to this vendor: a second send changes
   * nothing, or moves the first message into a thread. `sender_left` changes
   * nothing either: whoever wrote it cannot read the wedding's enquiries.
   */
  enquired: "stands" | "can_move" | "sender_left" | null;
}

/** The details a couple chose. A picked event carries what the composer showed, for the server to check against its own. */
export interface ChosenDetails {
  events?: { id: string; date: string; name?: string }[];
  area?: string;
  guestCount?: number;
}

/** What the composer tells the couple about a listing before they send. */
export interface EnquiryReach {
  /** The vendor replies by email, and so gets the couple's email address. */
  repliesByEmail: boolean;
  /** The vendor can take an enquiry at all. */
  canReceive: boolean;
  /** Absent when the read failed, or from an API that takes no details and would drop them. */
  sharing?: EnquirySharing;
  /** The vendor has left Cire, so there is nothing to write to. */
  gone?: boolean;
  /** Why a new enquiry would be refused now; `null` when it would not. Absent when the read failed. */
  mustWait?: SendWait | null;
}

const UNKNOWN_REACH: EnquiryReach = { repliesByEmail: false, canReceive: true };

/**
 * Whether a listing's vendor replies by email, and whether it can take an
 * enquiry, as cire-api would route one now. Never rejects: a listing that is
 * not there reads as `gone`, and any other failure, an aborted read included,
 * as {@link UNKNOWN_REACH}, so a failed read never blocks a send. A thread asks
 * `forThread`: it wants to know only whether its enquiry can move.
 */
export async function fetchEnquiryReach(
  authFetch: AuthFetch,
  weddingId: string,
  directoryVendorId: string,
  options: { signal?: AbortSignal; forThread?: boolean } = {},
): Promise<EnquiryReach> {
  try {
    const res = await authFetch(
      apiUrl(weddingPath(weddingId, `/directory/${encodeURIComponent(directoryVendorId)}/reach`)),
      options.forThread
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ for: "thread" }),
          }
        : { method: "POST", signal: options.signal },
    );
    await ensureOk(res);
    const body = (await res.json()) as {
      listing?: { repliesByEmail?: unknown; canReceive?: unknown };
      sharing?: EnquirySharing;
      mustWait?: WaitBody | null;
    };
    const reach: EnquiryReach = {
      repliesByEmail: body.listing?.repliesByEmail === true,
      canReceive: body.listing?.canReceive !== false,
    };
    if (body.sharing) reach.sharing = body.sharing;
    if (body.mustWait === null) reach.mustWait = null;
    else if (typeof body.mustWait?.error === "string") {
      reach.mustWait = waitOf(body.mustWait.error, body.mustWait);
    }
    return reach;
  } catch (err) {
    return listingNotFound(err) ? { ...UNKNOWN_REACH, gone: true } : UNKNOWN_REACH;
  }
}

/** The enquiry a send came to. */
export interface SentEnquiry extends EnquiryListItem {
  /** The wedding had already written to this vendor, so this message went nowhere. */
  alreadyThere: boolean;
}

export async function openEnquiry(
  authFetch: AuthFetch,
  weddingId: string,
  input: {
    directoryVendorId: string;
    category: string;
    message: string;
    vendorName: string;
    /** The composer showed the couple that this vendor replies by email and gets their address. */
    repliesByEmailShown: boolean;
    /** What the couple chose to send with it. Leave out when they chose nothing. */
    details?: ChosenDetails | undefined;
  },
): Promise<SentEnquiry> {
  const res = await authFetch(apiUrl(base(weddingId)), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      directoryVendorId: input.directoryVendorId,
      category: input.category,
      message: input.message,
      repliesByEmailShown: input.repliesByEmailShown,
      details: input.details,
      nameConsentVersion: input.details?.events?.some((event) => event.name !== undefined)
        ? EVENT_NAMES_CONSENT.version
        : undefined,
    }),
  });
  await ensureOk(res);
  const body = (await res.json()) as {
    enquiry: Omit<EnquiryListItem, "vendorName" | "category">;
    created?: boolean;
  };
  return {
    ...body.enquiry,
    vendorName: input.vendorName,
    category: input.category,
    alreadyThere: body.created === false,
  };
}

/** An enquiry as a move or a reply left it. Its vendor's name and category are not in the answer. */
export type WrittenEnquiry = Omit<EnquiryListItem, "vendorName" | "category">;

/** One enquiry's address, for its DELETE. */
export const enquiryUrl = (weddingId: string, enquiryId: string): string =>
  apiUrl(`${base(weddingId)}/${encodeURIComponent(enquiryId)}`);

/**
 * What came of a move: the enquiry is a conversation now, its vendor does not
 * take enquiries in Cire after all, or whoever wrote it cannot read the
 * wedding's enquiries any more, so a conversation cannot open in their name.
 */
export type MoveOutcome = "moved" | "by_email" | "sender_left";

/** Move an email enquiry to a conversation, with the message it was sent with. */
export async function moveEnquiry(
  authFetch: AuthFetch,
  weddingId: string,
  enquiryId: string,
): Promise<{ enquiry: WrittenEnquiry; outcome: MoveOutcome }> {
  const res = await authFetch(apiUrl(`${base(weddingId)}/${encodeURIComponent(enquiryId)}/move`), {
    method: "POST",
  });
  await ensureOk(res);
  return (await res.json()) as { enquiry: WrittenEnquiry; outcome: MoveOutcome };
}

/** What a move that worked tells the couple: that they can talk now, or that it opens later. */
export const movedWords = (enquiry: Pick<EnquiryListItem, "zapChatId">): string =>
  enquiry.zapChatId
    ? "Your enquiry is now a conversation in Cire"
    : "Your enquiry moves to a conversation in Cire, usually within a day";

/** A reply once sent. `enquiry` is its row as the reply left it, `null` where the API gave none. */
export interface SentReply {
  message: EnquiryMessage;
  enquiry: WrittenEnquiry | null;
}

/** Send a reply. A reply sent again under the `key` it failed with is stored once. */
export async function replyEnquiry(
  authFetch: AuthFetch,
  weddingId: string,
  enquiryId: string,
  message: string,
  key: string,
): Promise<SentReply> {
  const res = await authFetch(
    apiUrl(`${base(weddingId)}/${encodeURIComponent(enquiryId)}/messages`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, key }),
    },
  );
  await ensureOk(res);
  const body = (await res.json()) as { message: EnquiryMessage; enquiry?: WrittenEnquiry | null };
  return { message: body.message, enquiry: body.enquiry ?? null };
}

/** Ask for the enquiry's vendor to be put in the budget, at the enquiry's quote.
 *  The answer is `addLine`'s to read (`budget-writes.ts`). */
export function postEnquiryToBudget(
  authFetch: AuthFetch,
  weddingId: string,
  enquiryId: string,
): Promise<Response> {
  return authFetch(apiUrl(`${base(weddingId)}/${encodeURIComponent(enquiryId)}/add-to-budget`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

/** Said in place of the messages and the reply box once the conversation has ended. */
export const CONVERSATION_ENDED =
  "This conversation has ended because the person who started it deleted their Musubi account. You can still reach the vendor through the contact details on their listing.";

const CLOSED_WORDS = {
  conversation: (vendor) => `${vendor} has left Cire, so you can't write to them here any more.`,
  conversation_and_email: (vendor) =>
    `${vendor} has left Cire, so you can't write to them here any more. They can still reply to the email we sent them.`,
  email_with_address: (vendor) =>
    `We emailed your message to ${vendor}. They have since left Cire, but can still reply to that email.`,
  email: (vendor) => `We emailed your message to ${vendor}. They have since left Cire.`,
  email_unsure: (vendor) =>
    `We tried to email your message to ${vendor}, but we can't tell whether it arrived. They have since left Cire.`,
  nothing: (vendor) => `${vendor} left Cire before your message reached them.`,
} satisfies Record<ClosedAfter, (vendor: string) => string>;

/** What a thread says once its vendor has deleted their listing, in place of the reply box. */
export const closedWords = (closedAfter: ClosedAfter, vendorName: string): string =>
  CLOSED_WORDS[closedAfter](vendorName);

/** Said of a listing found gone, where it was offered. */
export const VENDOR_GONE = "This vendor is no longer on Cire.";

/** Whether the API answered that the directory has no such listing, which a wedding it cannot read is not. */
export const listingNotFound = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.code === "listing_not_found";

/** Whether the API refused because the vendor has deleted their listing. */
export const listingIsGone = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.code === "listing_gone";

/** Whether the API refused because the conversation has ended. */
export const endedConversation = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.code === "conversation_ended";

/** Whether the API refused because the vendor has not had the first message yet. */
export const awaitingVendor = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.code === "awaiting_vendor";

/** Whether the API answered that the wedding has no such enquiry. */
export const enquiryIsGone = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.code === "enquiry_not_found";

/** Whether a wait the API told of still holds: its time has not passed on the reader's clock. */
export const stillWaits = (wait: SendWait): boolean =>
  !(isoToEpochMilliseconds(wait.nextAt ?? "") < epochMilliseconds());

/** Whether the API refused because this session has ended. */
export const enquirySignedOut = (err: unknown): boolean =>
  err instanceof EnquiryApiError && err.status === 401;

/** Whether the API refused because this seat can no longer see the wedding's enquiries. */
export const enquiriesLostAccess = (err: unknown): boolean =>
  err instanceof EnquiryApiError && [401, 403, 404].includes(err.status);

/** {@link SendWait} in words, the time in the reader's own zone. `null` for a refusal that is no wait. */
export function waitWords({ code, nextAt, limit, scope }: SendWait): string | null {
  const when = nextAt === null ? null : nextSendWords(nextAt, epochMilliseconds());
  if (code === "enquiry_limit") {
    const why =
      scope === "sender"
        ? `Your weddings have sent ${limit ?? 40} enquiries in the last 24 hours.`
        : `This wedding has sent ${limit ?? 20} enquiries in the last 24 hours.`;
    return when ? `${why} You can send the next one ${when}.` : why;
  }
  if (code === "enquired_recently" && scope === "sender") {
    const why = "Another of your weddings wrote to this vendor in the last 24 hours.";
    return when ? `${why} You can send this enquiry ${when}.` : why;
  }
  if (code === "enquired_recently") {
    const why = "It's too soon to write to this vendor again.";
    return when ? `${why} You can send your enquiry ${when}.` : why;
  }
  return null;
}

/** The same of a send the API refused. `null` when it refused for another reason, or did not refuse. */
export const waitToSend = (err: unknown): string | null =>
  err instanceof EnquiryApiError ? waitWords(err) : null;

export function enquiryErrorMessage(err: unknown): string {
  const wait = waitToSend(err);
  if (wait !== null) return wait;
  const code = err instanceof EnquiryApiError ? err.code : "";
  if (code === "vendor_chat_unavailable")
    return "Messaging is temporarily unavailable. Please try again shortly.";
  if (code === "move_undecided")
    return "We couldn't move your enquiry just now. Please try again shortly.";
  if (code === "conversation_ended") return CONVERSATION_ENDED;
  if (code === "read_only_role") return "You have view-only access to this wedding.";
  if (code === "vendor_cannot_receive")
    return "This vendor can't take enquiries yet: their listing has no email address.";
  if (code === "couple_email_unavailable")
    return "We couldn't check your email address just now. Please try again shortly.";
  if (code === "couple_email_missing")
    return "This vendor replies by email, and your account has no email address for them to reply to.";
  if (code === "replies_by_email")
    return "Nothing was sent: this vendor replies by email and would receive your email address.";
  if (code === "event_details_changed") return "Nothing was sent: your events changed.";
  if (code === "area_names_place")
    return "Nothing was sent: the area reads as a venue, a street address or a link.";
  if (code === "event_names_consent_outdated")
    return "Nothing was sent: this page is out of date. Reload it and try again.";
  return "Something went wrong. Please try again.";
}
