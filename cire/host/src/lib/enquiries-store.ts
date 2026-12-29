import type { EnquiryDetails } from "@cire/dietary/enquiry-details";
import { type Accessor, type Setter } from "solid-js";

import { isEnquiryDeleted } from "./deleted-enquiries";
import { withoutDeleted } from "./deleted-vendors";
import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/**
 * What became of the couple's message to a listing since deleted: a
 * conversation holds it, and with `conversation_and_email` the vendor was
 * emailed it with the couple's address too; the vendor was emailed it, with
 * that address or without; an email was tried and nobody can say it arrived;
 * or it never left Cire.
 */
export type ClosedAfter =
  | "conversation"
  | "conversation_and_email"
  | "email_with_address"
  | "email"
  | "email_unsure"
  | "nothing";

/** One enquiry row as the organiser API returns it (timestamps are ms-epoch numbers). */
export interface EnquiryListItem {
  id: string;
  weddingId: string;
  directoryVendorId: string;
  vendorId: string;
  zapChatId: string | null;
  /** `thread`: a conversation in Cire, or one waiting for its vendor. `email`: sent to the vendor as an email. */
  routing: "thread" | "email";
  /**
   * Whether its email carried the address of `createdBy`, so the vendor
   * replies to them there. False on an enquiry that has only ever been a
   * thread; a re-open that made an email enquiry a thread keeps it.
   */
  emailCarriesAddress: boolean;
  /**
   * Whether its email has gone. False on an enquiry that has only ever been
   * a thread; a re-open that made an email enquiry a thread keeps it.
   */
  emailed: boolean;
  /** Whether Cire gave its email up, so the vendor never got it. */
  emailFailed: boolean;
  /**
   * Whether its first message went by email to a vendor who has not joined
   * Cire yet, so it waits here for them to join.
   */
  emailedUnclaimed: boolean;
  /**
   * Whether it has no conversation and its sender may not read the wedding's
   * enquiries, so none can open in their name.
   */
  senderLeft: boolean;
  /** open | quoted | closed */
  status: "open" | "quoted" | "closed";
  /**
   * What became of the message, once the vendor has deleted its listing; `null`
   * on any other enquiry. Optional because the portal can deploy before the API
   * that sends it; absent reads as one that still stands.
   */
  closedAfter?: ClosedAfter | null;
  createdBy: string;
  quotedMinor: number | null;
  lastMessageAt: number;
  createdAt: number;
  updatedAt: number;
  vendorName: string;
  category: string;
  /** What the couple chose to send with it, as it was then. Absent when they chose nothing. */
  details?: EnquiryDetails;
}

/** One page of the inbox. `nextCursor` continues after its last row; `null` on the last page. */
export interface EnquiryPage {
  enquiries: EnquiryListItem[];
  nextCursor: string | null;
}

export interface EnquiryMessage {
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
export interface EnquiryConversation {
  messages: EnquiryMessage[];
  ended: boolean;
}

interface CacheEntry {
  enquiries: Accessor<EnquiryListItem[] | null>;
  setEnquiries: Setter<EnquiryListItem[] | null>;
  nextCursor: Accessor<string | null>;
  setNextCursor: Setter<string | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [enquiries, setEnquiries] = createSharedSignal<EnquiryListItem[] | null>(null);
    const [nextCursor, setNextCursor] = createSharedSignal<string | null>(null);
    entry = { enquiries, setEnquiries, nextCursor, setNextCursor };
    cache.set(weddingId, entry);
  }
  return entry;
}

function byNewestFirst(a: EnquiryListItem, b: EnquiryListItem): number {
  return b.lastMessageAt - a.lastMessageAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** The cursor for the next page, or `null` when the inbox is fully loaded (or not loaded). */
export function enquiriesNextCursor(weddingId: string): Accessor<string | null> {
  return entryFor(weddingId).nextCursor;
}

/** The inbox, without an enquiry that is being deleted, or whose vendor is. */
export function enquiriesAccessor(weddingId: string): Accessor<EnquiryListItem[] | null> {
  const { enquiries } = entryFor(weddingId);
  return () => {
    const rows = withoutDeleted(enquiries(), (enquiry) => enquiry.vendorId);
    return rows?.some(({ id }) => isEnquiryDeleted(id))
      ? rows.filter(({ id }) => !isEnquiryDeleted(id))
      : rows;
  };
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedEnquiries(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.enquiries() != null;
}

export function setCachedEnquiries(weddingId: string, items: EnquiryListItem[]): void {
  if (isWeddingClosed(weddingId)) return;
  entryFor(weddingId).setEnquiries(items);
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function peekCachedEnquiries(weddingId: string): EnquiryListItem[] | null {
  return cache.get(weddingId)?.enquiries() ?? null;
}

export function invalidateEnquiries(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  moreInflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

/**
 * Fold one row the server just returned into the rows loaded, if any are. A
 * read of page one that is out may have gone before the write, so it is
 * dropped, and whoever waits for it reads again.
 */
export function upsertCachedEnquiry(weddingId: string, next: EnquiryListItem): void {
  const cur = peekCachedEnquiries(weddingId);
  if (cur != null) {
    const without = cur.filter((e) => e.id !== next.id);
    setCachedEnquiries(weddingId, [next, ...without].toSorted(byNewestFirst));
  }
  if (inflight.has(weddingId)) invalidateEnquiries(weddingId);
}

/**
 * A vendor's name and category as they were just saved, on their enquiry too.
 * A read that is out may answer with the old ones, so it is dropped, and the
 * inbox reads again when it next opens.
 */
export function landVendorOnEnquiry(
  weddingId: string,
  vendor: { id: string; name: string; category: string },
): void {
  const cur = peekCachedEnquiries(weddingId);
  if (cur?.some((e) => e.vendorId === vendor.id)) {
    setCachedEnquiries(
      weddingId,
      cur.map((e) =>
        e.vendorId === vendor.id
          ? Object.assign({}, e, { vendorName: vendor.name, category: vendor.category })
          : e,
      ),
    );
  }
  if (inflight.has(weddingId) || moreInflight.has(weddingId)) invalidateEnquiries(weddingId);
}

const inflight = new Map<string, Promise<boolean>>();
const moreInflight = new Map<string, Promise<boolean>>();

/**
 * Page one: the rows, and the cursor that continues after them. Resolves
 * `false` when the read was dropped, so nothing came of it: a view that waits
 * for the rows asks again, unless the wedding is closed.
 */
export function ensureEnquiriesLoaded(
  weddingId: string,
  fetcher: () => Promise<EnquiryPage>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedEnquiries(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (page) => {
          if (generationOf(weddingId) !== startedAt) return false;
          setCachedEnquiries(weddingId, page.enquiries);
          entryFor(weddingId).setNextCursor(page.nextCursor);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) blank(weddingId);
          throw err;
        },
      )
      .finally(() => {
        if (inflight.get(weddingId) === load) inflight.delete(weddingId);
      });
    pending = load;
    inflight.set(weddingId, pending);
  }
  return pending;
}

function blank(weddingId: string): void {
  const entry = entryFor(weddingId);
  entry.setEnquiries(null);
  entry.setNextCursor(null);
  stale.delete(weddingId);
}

/**
 * The next page, merged into the rows already loaded. Resolves `false`, and
 * fetches nothing, when there is no next page, nothing is loaded yet, the
 * wedding is closed, or the wedding is stale — page one is due to be read
 * again, and a page fetched from the old cursor would land after the new page
 * one with the rows between them missing.
 *
 * The page is merged into the rows as they are when it ARRIVES, so a row
 * written meanwhile (a reply, a new enquiry) survives; where the page and the
 * cache hold the same enquiry, the page's copy wins, and the result is put in
 * {@link byNewestFirst} order.
 *
 * Fetching the next page is a server check like the refetch in
 * {@link ensureEnquiriesLoaded}, so a refusal blanks the rows the same way and
 * rethrows: an organiser who has lost access stops seeing the inbox. Both
 * outcomes are dropped when an invalidation or a drop lands first.
 */
export function loadMoreEnquiries(
  weddingId: string,
  fetcher: (cursor: string) => Promise<EnquiryPage>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (stale.has(weddingId)) return Promise.resolve(false);
  const entry = entryFor(weddingId);
  const cursor = entry.nextCursor();
  if (cursor === null || entry.enquiries() === null) return Promise.resolve(false);
  let pending = moreInflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher(cursor)
      .then(
        (page) => {
          if (generationOf(weddingId) !== startedAt) return false;
          const current = peekCachedEnquiries(weddingId);
          if (current === null) return false;
          const arrived = new Set(page.enquiries.map((e) => e.id));
          setCachedEnquiries(
            weddingId,
            [...current.filter((e) => !arrived.has(e.id)), ...page.enquiries].toSorted(
              byNewestFirst,
            ),
          );
          entryFor(weddingId).setNextCursor(page.nextCursor);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) blank(weddingId);
          throw err;
        },
      )
      .finally(() => {
        if (moreInflight.get(weddingId) === load) moreInflight.delete(weddingId);
      });
    pending = load;
    moreInflight.set(weddingId, pending);
  }
  return pending;
}

/**
 * Forget a wedding: release its rows and cursor, drop its in-flight slots, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache what it fetched.
 */
export function dropEnquiries(weddingId: string): void {
  cache.get(weddingId)?.setEnquiries(null);
  cache.get(weddingId)?.setNextCursor(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  moreInflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetEnquiriesCache(): void {
  cache.clear();
  inflight.clear();
  moreInflight.clear();
  generation.clear();
  stale.clear();
}
