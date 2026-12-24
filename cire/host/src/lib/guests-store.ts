import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/** One guest row as the organiser API returns it (repeats per family member —
 *  the table dedupes to households). */
export interface OrganiserGuestRow {
  /** The guest DB id (`guests.id`). Stable across renames — the editor draft
   *  (E5) keeps it so a first-name/nickname fix is an UPDATE, not remove+create
   *  (which would rotate nothing on guests but drop the guest's RSVPs). */
  guestId: string;
  familyId: string;
  publicId: string;
  familyName: string;
  firstName: string;
  lastName: string;
  /** Optional single-guest greeting name; `null` ⇒ use firstName. Carried so a
   *  draft-save preserves it instead of blanking it. */
  nickname: string | null;
  events: string[];
  /** Whether this guest may bring a plus-one. Optional here only because the
   *  portal can be deployed before the API that serves it. */
  plusOneAllowed?: boolean;
  /** Set on a plus-one's row: the guest id of the member who brought them. A
   *  plus-one is the household's, not the organiser's sheet — the editor draft
   *  leaves them out. */
  plusOneOf?: string | null;
  codeSharedAt: number | null;
  firstOpenedAt: number | null;
  deactivatedAt: number | null;
  /** The guest's address in its stored form, or `null` for none. Absent from
   *  an API older than the column: the editor then sends no address at all. */
  email?: string | null;
  /** Who gave the address: the guest on the invite, or an organiser. */
  emailSource?: "guest" | "organiser_attested" | null;
  /** The guest removed or replaced this address: guest comms will not mail
   *  it. */
  emailOptedOut?: boolean;
  /** This address was unsubscribed, and gets only an email asking it to confirm
   *  until it does; with no address, an unsubscribe took it off the guest. */
  emailUnsubscribed?: boolean;
}

interface CacheEntry {
  guests: Accessor<OrganiserGuestRow[] | null>;
  setGuests: Setter<OrganiserGuestRow[] | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [guests, setGuests] = createSharedSignal<OrganiserGuestRow[] | null>(null);
    entry = { guests, setGuests };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** Reactive accessor for a wedding's cached guest rows (`null` until first load). */
export function guestsAccessor(weddingId: string): Accessor<OrganiserGuestRow[] | null> {
  return entryFor(weddingId).guests;
}

/** Has this wedding's guest list already been fetched in this session? When true
 *  a remounting `GuestTable` can skip the network round-trip entirely.
 *  Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedGuests(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.guests() != null;
}

/** Replace the cached guest rows for a wedding (used after a successful fetch or
 *  an in-place optimistic mutation that must survive a tab switch). */
export function setCachedGuests(weddingId: string, guests: OrganiserGuestRow[]): void {
  if (isWeddingClosed(weddingId)) return;
  entryFor(weddingId).setGuests(guests);
}

/** Read the current cached rows for an in-place patch. Subscribes only when
 *  the entry already exists — a read from a cold cache registers no
 *  dependency. Never use it for a value a view must track; use the accessor
 *  for that. */
export function peekCachedGuests(weddingId: string): OrganiserGuestRow[] | null {
  return cache.get(weddingId)?.guests() ?? null;
}

/** Drop a wedding's cached guest list so the next read refetches. Call after a
 *  mutation that can change the roster — e.g. an import apply. */
export function invalidateGuests(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

const inflight = new Map<string, Promise<boolean>>();

/**
 * Load a wedding's guest rows into the cache exactly once. A cache hit returns
 * immediately; concurrent callers await the same in-flight fetch. `fetcher` is
 * caller-supplied so each panel keeps its own auth/redirect handling — a fetcher
 * that throws rejects every waiter and caches nothing (the next mount retries).
 */
export function ensureGuestsLoaded(
  weddingId: string,
  fetcher: () => Promise<OrganiserGuestRow[]>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedGuests(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (rows) => {
          if (generationOf(weddingId) !== startedAt) return false;
          setCachedGuests(weddingId, rows);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) {
            entryFor(weddingId).setGuests(null);
            stale.delete(weddingId);
          }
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

/**
 * Forget a wedding: release its rows, drop its in-flight slot, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache what it fetched.
 */
export function dropGuests(weddingId: string): void {
  cache.get(weddingId)?.setGuests(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetGuestsCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
}
