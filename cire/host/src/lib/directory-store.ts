import { untrack } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";

/** What a couple is told of a vendor's day. */
export type CoupleDayStatus = "available" | "tentative" | "unavailable";

/** One of the couple's events, on the local day it starts, `YYYY-MM-DD`. */
export interface EventDay {
  eventId: string;
  eventName: string;
  day: string;
}

/** An event whose day the vendor has marked. */
export interface EventAvailability extends EventDay {
  status: CoupleDayStatus;
}

/** A listing's calendar as a couple sees it, with their events to come, marked or not. */
export interface CoupleCalendar {
  first: string;
  last: string;
  days: { date: string; status: CoupleDayStatus }[];
  events: EventDay[];
}

export interface BrowseListing {
  id: string;
  name: string;
  description: string | null;
  categories: string[];
  locationText: string | null;
  priceBand: string | null;
  priceMinMinor: number | null;
  priceMaxMinor: number | null;
  website: string | null;
  instagram: string | null;
  email: string | null;
  phone: string | null;
  inWedding: boolean;
  /**
   * Whether the wedding has written to this listing's vendor, and still has
   * them. Optional because the portal can deploy before the API that sends it;
   * absent reads as not written to.
   */
  enquired?: boolean;
  /**
   * The couple's events on days this vendor has marked, by day. Optional
   * because the portal can deploy before the API that sends it; absent, the
   * listing shows nothing of its calendar.
   */
  availability?: EventAvailability[];
}

export interface DirectoryPage {
  listings: BrowseListing[];
  total: number;
}

const cache = createWeddingCache<DirectoryPage>({ maxAgeMs: CACHE_MAX_AGE_MS });

/** The unfiltered first page, when still fresh. */
export function freshDirectoryPage(weddingId: string): DirectoryPage | null {
  return cache.has(weddingId) ? cache.peek(weddingId) : null;
}

/** The unfiltered first page, just read. */
export const setFreshDirectoryPage = (weddingId: string, page: DirectoryPage) =>
  cache.setFresh(weddingId, page);

const [left, setLeft] = createSharedSignal<ReadonlyMap<string, symbol>>(new Map());
const placeOf = (weddingId: string, listingId: string) => `${weddingId}:${listingId}`;

/**
 * Whether the wedding deleted this listing's vendor in this tab. A Browse page
 * read before the delete still marks the listing as in the wedding. Reactive.
 */
export const hasLeftWedding = (weddingId: string, listingId: string): boolean =>
  left().has(placeOf(weddingId, listingId));

const [sent, setSent] = createSharedSignal<ReadonlyMap<string, symbol>>(new Map());

/** The wedding now has this listing's vendor. */
export function markDirectoryListingAdded(weddingId: string, listingId: string): void {
  landOnListing(weddingId, listingId, { inWedding: true });
}

/** The wedding has written to this listing's vendor, and so has them. */
export function markDirectoryListingEnquired(weddingId: string, listingId: string): void {
  setSent((places) => new Map(places).set(placeOf(weddingId, listingId), Symbol()));
  landOnListing(weddingId, listingId, { inWedding: true, enquired: true });
}

function landOnListing(
  weddingId: string,
  listingId: string,
  now: Partial<Pick<BrowseListing, "inWedding" | "enquired">>,
): void {
  setLeft((places) => {
    const rest = new Map(places);
    rest.delete(placeOf(weddingId, listingId));
    return rest;
  });
  const page = cache.peek(weddingId);
  if (!page) return;
  cache.setCached(weddingId, {
    ...page,
    listings: page.listings.map((l) => (l.id === listingId ? Object.assign({}, l, now) : l)),
  });
}

/** What the page says of the wedding is out of date. */
export const invalidateDirectoryPage = (weddingId: string) => cache.invalidate(weddingId);

/** A vendor left the wedding, and with it its listing, when it has one. */
export function markDirectoryListingLeft(weddingId: string, listingId: string | null): void {
  if (listingId) {
    setLeft((places) => new Map(places).set(placeOf(weddingId, listingId), Symbol()));
    setSent((places) => {
      const rest = new Map(places);
      rest.delete(placeOf(weddingId, listingId));
      return rest;
    });
  }
  invalidateDirectoryPage(weddingId);
}

/**
 * A directory read is going out. Call what this returns with the listings it
 * brings, and keep what comes back. A read made after a vendor left knows of
 * it, and of a co-host who has added the listing again since, so it is
 * believed. One that was out when the vendor left is not: that listing comes
 * back as out of the wedding, so no copy of it outlives the mark. Nor is one
 * that was out when an enquiry was sent: its listing comes back as written to.
 */
export function beginDirectoryRead(
  weddingId: string,
): (listings: BrowseListing[]) => BrowseListing[] {
  const before = untrack(left);
  const sentBefore = untrack(sent);
  return (listings) => {
    const brought = new Set(listings.map(({ id }) => placeOf(weddingId, id)));
    const marks = untrack(left);
    const leftSince = (place: string) => marks.has(place) && marks.get(place) !== before.get(place);
    setLeft(
      (places) => new Map([...places].filter(([place]) => !brought.has(place) || leftSince(place))),
    );
    const sentNow = untrack(sent);
    return listings.map((l) => {
      const place = placeOf(weddingId, l.id);
      if (leftSince(place)) return { ...l, inWedding: false, enquired: false };
      if (sentNow.has(place) && sentNow.get(place) !== sentBefore.get(place))
        return { ...l, inWedding: true, enquired: true };
      return l;
    });
  };
}

/** A directory read was refused: the cached page is not drawn again. */
export const refuseDirectoryPage = (weddingId: string) => cache.refuse(weddingId);
export const dropDirectoryPage = (weddingId: string) => cache.drop(weddingId);
/** Test-only. */
export const __resetDirectoryCache = () => {
  setLeft(new Map<string, symbol>());
  setSent(new Map<string, symbol>());
  cache.reset();
};
