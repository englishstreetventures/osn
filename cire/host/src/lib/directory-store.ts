import type { PackagePrice } from "@cire/places";
import { epochMilliseconds } from "@shared/temporal/now";
import { untrack } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";
import { isWeddingClosed } from "./wedding-scope";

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

/** One photo of a listing. The first is its cover. */
export interface ListingPhoto {
  id: string;
  /** Empty when the vendor has not described it. */
  altText: string;
}

/** What a vendor offers for a price, or with none said. */
export interface ListingPackage {
  id: string;
  name: string;
  description: string | null;
  price: PackagePrice | null;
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
  inWedding: boolean;
  /**
   * Whether the wedding has an enquiry with this listing's vendor. Optional
   * because the portal can deploy before the API that sends it; absent reads
   * as not written to.
   */
  enquired?: boolean;
  /**
   * The couple's events on days this vendor has marked, by day. Optional
   * because the portal can deploy before the API that sends it; absent, the
   * listing shows nothing of its calendar.
   */
  availability?: EventAvailability[];
  /**
   * The listing's first photo; `null` when it has none. Optional because the
   * portal can deploy before the API that sends it; absent reads as none.
   */
  cover?: ListingPhoto | null;
}

/** How to reach a vendor outside Cire. Either is `null` where the listing has none. */
export interface ListingContact {
  email: string | null;
  phone: string | null;
}

/**
 * What a listing shows once it is opened: its contact details, and its photos
 * and packages in the vendor's order. Those two are optional because the
 * portal can deploy before the API that sends them; absent reads as none.
 */
export interface OpenedListing extends ListingContact {
  photos?: ListingPhoto[];
  packages?: ListingPackage[];
}

export interface DirectoryPage {
  listings: BrowseListing[];
  /** How many listings match, which the API counts for the first page alone. */
  total: number;
}

const cache = createWeddingCache<DirectoryPage>({ maxAgeMs: CACHE_MAX_AGE_MS });

/** The unfiltered first page, when still fresh. */
export function freshDirectoryPage(weddingId: string): DirectoryPage | null {
  return cache.has(weddingId) ? cache.peek(weddingId) : null;
}

const placeOf = (weddingId: string, listingId: string) => `${weddingId}:${listingId}`;

let gone: ReadonlyMap<string, symbol> = new Map();

/**
 * The unfiltered first page, just read. One that was out when a listing on it
 * was found gone is not held, so Browse reads again when it next opens.
 */
export function setFreshDirectoryPage(weddingId: string, page: DirectoryPage): void {
  if (gone.size > 0 && page.listings.some(({ id }) => gone.has(placeOf(weddingId, id)))) return;
  cache.setFresh(weddingId, page);
}

const [left, setLeft] = createSharedSignal<ReadonlyMap<string, symbol>>(new Map());

/**
 * Whether the wedding deleted this listing's vendor in this tab. A Browse page
 * read before the delete still marks the listing as in the wedding. Reactive.
 */
export const hasLeftWedding = (weddingId: string, listingId: string): boolean =>
  left().has(placeOf(weddingId, listingId));

const [sent, setSent] = createSharedSignal<ReadonlyMap<string, symbol>>(new Map());

interface Unsent {
  mark: symbol;
  waiting: boolean;
}
const [unsent, setUnsent] = createSharedSignal<ReadonlyMap<string, Unsent>>(new Map());

const without = <T>(places: ReadonlyMap<string, T>, place: string): ReadonlyMap<string, T> => {
  const rest = new Map(places);
  rest.delete(place);
  return rest;
};

/**
 * Whether the enquiry sent to this listing's vendor is being deleted, or is
 * gone, whatever a page read before that says of it. Reactive.
 */
export const hasDeletedEnquiry = (weddingId: string, listingId: string): boolean =>
  unsent().has(placeOf(weddingId, listingId));

/** The enquiry sent to this listing's vendor is being deleted, and can be taken back. */
export function markDirectoryEnquiryLeaving(weddingId: string, listingId: string): void {
  const place = placeOf(weddingId, listingId);
  setUnsent((places) => new Map(places).set(place, { mark: Symbol(), waiting: true }));
}

/** The enquiry stays after all: Undo, or a refused delete. */
export function markDirectoryEnquiryKept(weddingId: string, listingId: string): void {
  setUnsent((places) => without(places, placeOf(weddingId, listingId)));
}

/** The wedding has no enquiry with this listing's vendor any more. The vendor stays. */
export function markDirectoryEnquiryGone(weddingId: string, listingId: string): void {
  const place = placeOf(weddingId, listingId);
  setUnsent((places) => new Map(places).set(place, { mark: Symbol(), waiting: false }));
  setSent((places) => without(places, place));
  invalidateDirectoryPage(weddingId);
}

/** The wedding now has this listing's vendor. */
export function markDirectoryListingAdded(weddingId: string, listingId: string): void {
  landOnListing(weddingId, listingId, { inWedding: true });
}

/** The wedding has written to this listing's vendor, and so has them. */
export function markDirectoryListingEnquired(weddingId: string, listingId: string): void {
  setSent((places) => new Map(places).set(placeOf(weddingId, listingId), Symbol()));
  markDirectoryEnquiryKept(weddingId, listingId);
  landOnListing(weddingId, listingId, { inWedding: true, enquired: true });
}

function landOnListing(
  weddingId: string,
  listingId: string,
  now: Partial<Pick<BrowseListing, "inWedding" | "enquired">>,
): void {
  setLeft((places) => without(places, placeOf(weddingId, listingId)));
  const page = cache.peek(weddingId);
  if (!page) return;
  cache.setCached(weddingId, {
    ...page,
    listings: page.listings.map((l) => (l.id === listingId ? Object.assign({}, l, now) : l)),
  });
}

/** What the page says of the wedding is out of date. */
export const invalidateDirectoryPage = (weddingId: string) => cache.invalidate(weddingId);

/** The listing is no longer on Cire, and an answer has just said so. */
export function markDirectoryListingGone(weddingId: string, listingId: string): void {
  gone = new Map(gone).set(placeOf(weddingId, listingId), Symbol());
  invalidateDirectoryPage(weddingId);
}

/** A vendor left the wedding, and with it its listing, when it has one. */
export function markDirectoryListingLeft(weddingId: string, listingId: string | null): void {
  if (listingId) {
    setLeft((places) => new Map(places).set(placeOf(weddingId, listingId), Symbol()));
    setSent((places) => without(places, placeOf(weddingId, listingId)));
  }
  invalidateDirectoryPage(weddingId);
}

/**
 * A directory read is going out. Call what this returns with the listings it
 * brings, and keep what comes back. A read made after a vendor left knows of
 * it, and of a co-host who has added the listing again since, so it is
 * believed. One that was out when the vendor left is not: that listing comes
 * back as out of the wedding, so no copy of it outlives the mark. Nor is one
 * that was out when an enquiry was sent or deleted: its listing comes back as
 * written to, or not. The mark of an enquiry whose delete the server has not
 * answered stays, since any read may still find the enquiry there. The mark of
 * a listing found gone stays until a read made after it brings that listing.
 */
export function beginDirectoryRead(
  weddingId: string,
): (listings: BrowseListing[]) => BrowseListing[] {
  const before = untrack(left);
  const sentBefore = untrack(sent);
  const unsentBefore = untrack(unsent);
  const goneBefore = gone;
  return (listings) => {
    const brought = new Set(listings.map(({ id }) => placeOf(weddingId, id)));
    gone = new Map(
      [...gone].filter(([place, mark]) => !brought.has(place) || mark !== goneBefore.get(place)),
    );
    const marks = untrack(left);
    const leftSince = (place: string) => marks.has(place) && marks.get(place) !== before.get(place);
    setLeft(
      (places) => new Map([...places].filter(([place]) => !brought.has(place) || leftSince(place))),
    );
    const unsentNow = untrack(unsent);
    const deletedSince = (place: string) => {
      const now = unsentNow.get(place);
      return now !== undefined && !now.waiting && now.mark !== unsentBefore.get(place)?.mark;
    };
    setUnsent(
      (places) =>
        new Map(
          [...places].filter(
            ([place, { waiting }]) => !brought.has(place) || waiting || deletedSince(place),
          ),
        ),
    );
    const sentNow = untrack(sent);
    return listings.map((l) => {
      const place = placeOf(weddingId, l.id);
      if (leftSince(place)) return { ...l, inWedding: false, enquired: false };
      if (sentNow.has(place) && sentNow.get(place) !== sentBefore.get(place))
        return { ...l, inWedding: true, enquired: true };
      if (deletedSince(place)) return { ...l, enquired: false };
      return l;
    });
  };
}

/** A directory read was refused: the cached page is not drawn again. */
export const refuseDirectoryPage = (weddingId: string) => cache.refuse(weddingId);

interface HeldListing {
  askedAt: number;
  read: Promise<OpenedListing>;
  listing: OpenedListing | null;
}
const openedListings = new Map<string, HeldListing>();

const heldListing = (weddingId: string, listingId: string): HeldListing | null => {
  const held = openedListings.get(placeOf(weddingId, listingId));
  return held && epochMilliseconds() - held.askedAt < CACHE_MAX_AGE_MS ? held : null;
};

/** An opened listing's details, when they have been read and are still fresh. */
export const freshOpenedListing = (weddingId: string, listingId: string): OpenedListing | null =>
  heldListing(weddingId, listingId)?.listing ?? null;

/**
 * An opened listing's details, asked for once while what was asked is as fresh
 * as the page may be: a listing opened again before they land waits for the
 * same answer. A failed read is not held.
 */
export function readOpenedListing(
  weddingId: string,
  listingId: string,
  fetcher: () => Promise<OpenedListing>,
): Promise<OpenedListing> {
  const held = heldListing(weddingId, listingId);
  if (held) return held.read;
  const place = placeOf(weddingId, listingId);
  const read = fetcher().then(
    (listing) => {
      if (openedListings.get(place) === asked) asked.listing = listing;
      return listing;
    },
    (error: unknown) => {
      if (openedListings.get(place) === asked) openedListings.delete(place);
      throw error;
    },
  );
  const asked: HeldListing = { askedAt: epochMilliseconds(), read, listing: null };
  if (!isWeddingClosed(weddingId)) openedListings.set(place, asked);
  return read;
}

/** Forget the wedding's page, and what its opened listings hold. */
export const dropDirectoryPage = (weddingId: string) => {
  cache.drop(weddingId);
  const theirs = placeOf(weddingId, "");
  for (const place of openedListings.keys()) {
    if (place.startsWith(theirs)) openedListings.delete(place);
  }
};
/** Test-only. */
export const __resetDirectoryCache = () => {
  setLeft(new Map<string, symbol>());
  setSent(new Map<string, symbol>());
  setUnsent(new Map<string, Unsent>());
  gone = new Map();
  openedListings.clear();
  cache.reset();
};
