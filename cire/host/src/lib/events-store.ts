import { type Accessor, type Setter } from "solid-js";

import type { AuthFetch } from "./api";
import { recordBasis } from "./change-basis";
import { invalidateDirectoryPage } from "./directory-store";
import type { ChildrenPolicy, PlusOnePolicy } from "./event-guest-details";
import type { ImageCrop } from "./image-crop";
import type { EventPlace } from "./place-names";
import { createSharedSignal } from "./shared-signal";
import { readWedding } from "./wedding-read";
import { isWeddingClosed } from "./wedding-scope";

export interface DressSwatch {
  name: string;
  color: string;
}

export interface EventRow {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  startAt: string;
  endAt: string;
  timezone: string;
  /** The venue's name. Optional: an API older than the column sends none. */
  venueName?: string | null;
  address: string | null;
  /** The town and country chosen for it. Optional: an API older than them
   *  sends none. */
  place?: EventPlace | null;
  description: string;
  /**
   * The run of show in the organiser's order, each time a 24-hour `HH:MM` in
   * the event's zone; the getting-there notes; and the guest policy's presets
   * and note. Optional: an API older than them sends none.
   */
  runOfShow?: readonly { time: string; label: string }[];
  gettingThere?: string | null;
  childrenPolicy?: ChildrenPolicy | null;
  plusOnePolicy?: PlusOnePolicy | null;
  guestPolicyNote?: string | null;
  dressCodeDescription: string | null;
  dressCodePalette: DressSwatch[] | null;
  pinterestUrl: string | null;
  mapsUrl: string | null;
  /** First-party path to this event's optional image (or null). API-origin
   * relative — prepend `apiUrl()` before use. */
  imageUrl: string | null;
  /** Normalised crop rectangle the guest site applies (or null for the default
   * centre crop). */
  imageCrop: ImageCrop | null;
}

interface CacheEntry {
  events: Accessor<EventRow[] | null>;
  setEvents: Setter<EventRow[] | null>;
  failed: Accessor<boolean>;
  setFailed: Setter<boolean>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [events, setEvents] = createSharedSignal<EventRow[] | null>(null);
    const [failed, setFailed] = createSharedSignal(false);
    entry = { events, setEvents, failed, setFailed };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** Reactive accessor for a wedding's cached events (`null` until first load). */
export function eventsAccessor(weddingId: string): Accessor<EventRow[] | null> {
  return entryFor(weddingId).events;
}

/** Whether the last try to read a wedding's events failed, whichever view made
 *  it: a read that failed, or {@link noteEventsUnread}. Rows clear it; a read
 *  dropped before it failed never sets it. */
export function eventsFailedAccessor(weddingId: string): Accessor<boolean> {
  return entryFor(weddingId).failed;
}

/** A view that reads something else before the events could not read that, so
 *  the events were never asked for: {@link eventsFailedAccessor} says so. A
 *  read of the events already out says for itself how it ends. */
export function noteEventsUnread(weddingId: string): void {
  if (isWeddingClosed(weddingId) || inflight.has(weddingId)) return;
  entryFor(weddingId).setFailed(true);
}

/** Has this wedding's events already been fetched in this session? When true a
 *  remounting view can skip the network round-trip entirely.
 *  Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedEvents(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.events() != null;
}

/** Replace the cached events for a wedding (used after a successful fetch). */
export function setCachedEvents(weddingId: string, events: EventRow[]): void {
  if (isWeddingClosed(weddingId)) return;
  const entry = entryFor(weddingId);
  entry.setEvents(events);
  entry.setFailed(false);
}

/** Patch a single row in place (image upload/remove/crop). A no-op if the
 *  wedding isn't cached yet. */
export function patchCachedEvent(
  weddingId: string,
  eventId: string,
  patch: Partial<EventRow>,
): void {
  const entry = cache.get(weddingId);
  if (!entry) return;
  entry.setEvents((rows) =>
    rows == null ? rows : rows.map((r) => (r.id === eventId ? { ...r, ...patch } : r)),
  );
}

/** Mark a wedding's cached events out of date so the next read refetches. For
 *  a view that wants a fresh list and has changed none of it; after a change,
 *  call {@link invalidateEvents}. */
export function markEventsStale(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Drop a wedding's cached events so the next read refetches, and its saved
 *  directory page, which answers for the days of those events. Call after a
 *  mutation that can change the event list — e.g. an import apply. */
export function invalidateEvents(weddingId: string): void {
  invalidateDirectoryPage(weddingId);
  markEventsStale(weddingId);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

const inflight = new Map<string, Promise<boolean>>();

/**
 * Load a wedding's events into the cache exactly once. A cache hit returns
 * immediately; concurrent callers await the same in-flight fetch. `fetcher`
 * is caller-supplied so each panel keeps its own auth/redirect handling — a
 * fetcher that throws rejects every waiter and caches nothing (the next mount
 * retries). `cached` is given the rows of this call's own fetch as they go in.
 */
export function ensureEventsLoaded(
  weddingId: string,
  fetcher: () => Promise<EventRow[]>,
  cached?: (rows: EventRow[]) => void,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedEvents(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (rows) => {
          if (generationOf(weddingId) !== startedAt) return false;
          cached?.(rows);
          setCachedEvents(weddingId, rows);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) {
            const entry = entryFor(weddingId);
            entry.setEvents(null);
            entry.setFailed(true);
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

/** The read of a wedding's events that is out now, if one is. */
export const eventsRead = (weddingId: string): Promise<boolean> | undefined =>
  inflight.get(weddingId);

/** {@link ensureEventsLoaded} with the fetcher the pages share. The answer names
 *  the change head its rows were read at (`Change-Revision`), which is recorded
 *  as their basis; an API older than that header names none. */
export function ensureEvents(weddingId: string, authFetch: AuthFetch): Promise<boolean> {
  let head: string | null = null;
  return ensureEventsLoaded(
    weddingId,
    async () => {
      const res = await readWedding(authFetch, weddingId, "/events");
      head = res.headers.get("Change-Revision");
      return (await res.json()) as EventRow[];
    },
    (rows) => {
      if (head) recordBasis(weddingId, head, { events: rows });
    },
  );
}

/**
 * Forget a wedding: release its rows, drop its in-flight slot, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache what it fetched.
 */
export function dropEvents(weddingId: string): void {
  cache.get(weddingId)?.setEvents(null);
  cache.get(weddingId)?.setFailed(false);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetEventsCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
}
