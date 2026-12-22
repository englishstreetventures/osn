import { onCleanup } from "solid-js";

import { apiUrl, redirectToLogin, weddingPath } from "./api";
import type { RsvpChanges } from "./rsvp-changes";
import type { RsvpFilterEvent } from "./rsvp-filter";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";

/** One event's replies and tallies as `GET …/rsvps` gives them. */
export interface RsvpEvent extends RsvpFilterEvent {
  id: string;
  name: string;
  invited: number;
  attending: number;
  declined: number;
  maybe: number;
  responded: number;
  noResponse: number;
}

export interface RsvpReplies {
  events: RsvpEvent[];
  /** Read by the RSVP table together with its badge rows. */
  withBadges: boolean;
}

const replies = createWeddingCache<RsvpReplies>({ maxAgeMs: CACHE_MAX_AGE_MS });

export const rsvpsAccessor = (weddingId: string) => replies.accessor(weddingId);
/** Fresh replies the table read with its badges: a visit to the table that
 *  finds these has nothing to mark and nothing to read. */
export const hasTableRsvps = (weddingId: string) =>
  replies.has(weddingId) && replies.peek(weddingId)?.withBadges === true;
export const peekCachedRsvps = (weddingId: string) => replies.peek(weddingId);
export const ensureRsvpsLoaded = (weddingId: string, fetcher: () => Promise<RsvpReplies>) =>
  replies.ensureLoaded(weddingId, fetcher);

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The wedding's replies, read once and shared: a fresh value answers at once
 * with no request, and every caller that arrives while a read is out joins
 * that read. The rail's Guests count and the Overview read through here; the
 * RSVP table writes what it reads into the same cache. `GET …/rsvps` sits
 * behind the export limiter, so a read here spends one of the organiser's
 * export allowance.
 */
export function ensureReplies(weddingId: string, authFetch: AuthFetch): Promise<boolean> {
  return ensureRsvpsLoaded(weddingId, repliesFetcher(weddingId, authFetch));
}

const repliesFetcher =
  (weddingId: string, authFetch: AuthFetch) => async (): Promise<RsvpReplies> => {
    const res = await authFetch(apiUrl(weddingPath(weddingId, "/rsvps")));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`/rsvps ${res.status}`);
    return { events: ((await res.json()) as { events: RsvpEvent[] }).events, withBadges: false };
  };

/** How often the replies are read again while the tab is in front: guests
 *  reply on the invitation with no push to the portal, so the host sees them
 *  arrive within about this long. Sized to `GET …/rsvps`'s own per-user
 *  limit in cire-api (60 a minute), with room for several tabs. */
export const REPLIES_REFRESH_MS = 60_000;

/** A tab coming back to the front reads the replies again once they are
 *  older than this, so switching tabs and straight back sends nothing. */
export const REPLIES_FOCUS_FRESH_MS = 10_000;

/**
 * Keep the wedding's replies live while the tab is in front: read again every
 * {@link REPLIES_REFRESH_MS} (unless a reader read them in the last half of
 * that) and when the tab comes back to the front, never while it is hidden. A read already out is joined, never doubled, and a
 * fresh value sends nothing; every reader of the cache sees the answer. Call
 * inside a component; the timer and the listener stop with its owner.
 * `onError` gets a read that failed.
 */
export function watchReplies(
  weddingId: string,
  authFetch: AuthFetch,
  onError: (err: unknown) => void,
): void {
  if (typeof document === "undefined") return;
  const read = (olderThanMs: number) => {
    if (document.visibilityState !== "visible") return;
    replies.refresh(weddingId, repliesFetcher(weddingId, authFetch), olderThanMs).catch(onError);
  };
  const timer = setInterval(() => read(REPLIES_REFRESH_MS / 2), REPLIES_REFRESH_MS);
  const onVisible = () => read(REPLIES_FOCUS_FRESH_MS);
  document.addEventListener("visibilitychange", onVisible);
  onCleanup(() => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  });
}

/** The replies and invitations summed over every event, as the Overview's
 *  RSVP card and the rail's Guests count both show them. */
export interface RsvpTotals {
  invited: number;
  attending: number;
  declined: number;
  maybe: number;
  responded: number;
  noResponse: number;
  eventCount: number;
}

/** Sum each event's tally into one {@link RsvpTotals}. */
export function rsvpTotals(events: readonly RsvpEvent[]): RsvpTotals {
  return events.reduce<RsvpTotals>(
    (acc, e) => ({
      invited: acc.invited + e.invited,
      attending: acc.attending + e.attending,
      declined: acc.declined + e.declined,
      maybe: acc.maybe + e.maybe,
      responded: acc.responded + e.responded,
      noResponse: acc.noResponse + e.noResponse,
      eventCount: acc.eventCount + 1,
    }),
    { invited: 0, attending: 0, declined: 0, maybe: 0, responded: 0, noResponse: 0, eventCount: 0 },
  );
}

/** Replace the events after a reply the table recorded: a new array, never the
 *  table's own store objects. */
export function setCachedRsvpEvents(weddingId: string, events: RsvpEvent[]): void {
  const now = replies.peek(weddingId);
  if (now) replies.setCached(weddingId, { ...now, events });
}

export const invalidateRsvps = (weddingId: string) => replies.invalidate(weddingId);
/** A read of the table's was refused: nobody draws the cached replies. */
export const refuseRsvps = (weddingId: string) => replies.refuse(weddingId);

const changes = createWeddingCache<RsvpChanges>({ maxAgeMs: CACHE_MAX_AGE_MS });

export const rsvpChangesAccessor = (weddingId: string) => changes.accessor(weddingId);
export const ensureRsvpChangesLoaded = (weddingId: string, fetcher: () => Promise<RsvpChanges>) =>
  changes.ensureLoaded(weddingId, fetcher);
/** The card after a change of its own (the digest switch). */
export const setCachedRsvpChanges = (weddingId: string, next: RsvpChanges) =>
  changes.setCached(weddingId, next);
/**
 * The RSVP table marked changes seen, so the card's count is out of date: it
 * is read again on the Overview's next visit. When the table read and marked
 * every change there was, the card says nothing is unseen meanwhile, rather
 * than naming households the organiser has just looked at.
 */
export function noteRsvpChangesSeen(weddingId: string, everyChangeSeen: boolean): void {
  const card = changes.peek(weddingId);
  if (everyChangeSeen && card) {
    changes.setCached(weddingId, { ...card, households: 0, truncated: false, items: [] });
  }
  changes.invalidate(weddingId);
}

export function dropRsvps(weddingId: string): void {
  replies.drop(weddingId);
  changes.drop(weddingId);
}

/** Test-only. */
export function __resetRsvpsCache(): void {
  replies.reset();
  changes.reset();
}
