import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/** One household row as the organiser API returns it (one per family, guest-less
 *  families included). */
export interface OrganiserHouseholdRow {
  familyId: string;
  publicId: string;
  familyName: string;
  /** Guests currently in the household — `0` for a code-only household. */
  guestCount: number;
  codeSharedAt: number | null;
  firstOpenedAt: number | null;
  deactivatedAt: number | null;
}

interface CacheEntry {
  households: Accessor<OrganiserHouseholdRow[] | null>;
  setHouseholds: Setter<OrganiserHouseholdRow[] | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [households, setHouseholds] = createSharedSignal<OrganiserHouseholdRow[] | null>(null);
    entry = { households, setHouseholds };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** Reactive accessor for a wedding's cached households (`null` until loaded). */
export function householdsAccessor(weddingId: string): Accessor<OrganiserHouseholdRow[] | null> {
  return entryFor(weddingId).households;
}

/** Has this wedding's household list already been fetched in this session?
 *  Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedHouseholds(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.households() != null;
}

/** Write the time a household's code was shared into the cached list, when that
 *  list is loaded and fresh. A stale one is left for its next read. */
export function markCachedHouseholdShared(
  weddingId: string,
  familyId: string,
  codeSharedAt: number,
): void {
  if (!hasCachedHouseholds(weddingId)) return;
  entryFor(weddingId).setHouseholds(
    (rows) =>
      rows?.map((row) =>
        row.familyId === familyId ? Object.assign({}, row, { codeSharedAt }) : row,
      ) ?? null,
  );
}

/** Drop a wedding's cached households so the next read refetches. Call after a
 *  mutation that can change the roster — e.g. a change apply. */
export function invalidateHouseholds(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

const inflight = new Map<string, Promise<boolean>>();

/**
 * Load a wedding's households into the cache exactly once. A cache hit returns
 * immediately; concurrent callers await the same in-flight fetch. `fetcher` is
 * caller-supplied so each panel keeps its own auth/redirect handling — a fetcher
 * that throws rejects every waiter and caches nothing (the next mount retries).
 */
export function ensureHouseholdsLoaded(
  weddingId: string,
  fetcher: () => Promise<OrganiserHouseholdRow[]>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedHouseholds(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (rows) => {
          if (generationOf(weddingId) !== startedAt) return false;
          entryFor(weddingId).setHouseholds(rows);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) {
            entryFor(weddingId).setHouseholds(null);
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
export function dropHouseholds(weddingId: string): void {
  cache.get(weddingId)?.setHouseholds(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetHouseholdsCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
}
