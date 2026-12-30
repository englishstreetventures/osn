import { type Accessor, type Setter } from "solid-js";

import type { AuthFetch } from "./api";
import { __resetDeletedVendors, withoutDeleted } from "./deleted-vendors";
import { createSharedSignal } from "./shared-signal";
import { __resetVendorTurns } from "./vendor-turns";
import { needsSignIn, readWeddingJson } from "./wedding-read";
import { isWeddingClosed } from "./wedding-scope";

/** One vendor row as the organiser API returns it (timestamps are ms-epoch numbers). */
export interface VendorRow {
  id: string;
  weddingId: string;
  directoryVendorId: string | null;
  name: string;
  category: string;
  /** researching | contacted | quoted | booked | declined */
  status: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** The listing's address, while its claim invite can be sent again; null when it cannot.
   *  In the list alone: no write answers it, so a write's answer goes over the row it changed. */
  inviteEmail?: string | null;
  /** Whether the listing `directoryVendorId` names has been deleted. In the list alone, as
   *  `inviteEmail` is, and absent from an API that does not say, which reads as no. */
  listingGone?: boolean;
}

interface CacheEntry {
  vendors: Accessor<VendorRow[] | null>;
  setVendors: Setter<VendorRow[] | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [vendors, setVendors] = createSharedSignal<VendorRow[] | null>(null);
    entry = { vendors, setVendors };
    cache.set(weddingId, entry);
  }
  return entry;
}

const idOf = (vendor: VendorRow) => vendor.id;

/** The wedding's vendors, without one that is being deleted. */
export function vendorsAccessor(weddingId: string): Accessor<VendorRow[] | null> {
  const { vendors } = entryFor(weddingId);
  return () => withoutDeleted(vendors(), idOf);
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedVendors(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.vendors() != null;
}

/** Ignored for a closed wedding (see `wedding-scope.ts`). */
export function setCachedVendors(weddingId: string, vendors: VendorRow[]): void {
  if (isWeddingClosed(weddingId)) return;
  entryFor(weddingId).setVendors(vendors);
}

/**
 * Fold one row the server just returned into a fresh list: replaced by id, or
 * appended. When the list is not a fresh one — never loaded, marked stale, or
 * with a load in flight — the wedding is invalidated instead: a load issued
 * before the write would otherwise land afterwards at the same generation and
 * cache a list without this row.
 */
export function upsertCachedVendor(weddingId: string, row: VendorRow): void {
  if (isWeddingClosed(weddingId)) return;
  const cur = peekCachedVendors(weddingId);
  if (cur == null || stale.has(weddingId) || inflight.has(weddingId)) {
    invalidateVendors(weddingId);
    return;
  }
  const replaced = cur.some((v) => v.id === row.id);
  setCachedVendors(
    weddingId,
    replaced ? cur.map((v) => (v.id === row.id ? row : v)) : [...cur, row],
  );
}

/** The rows as cached, one being deleted included. Subscribes only when the
 *  entry already exists — a read from a cold cache registers no dependency.
 *  Never use it for a value a view must track; use the accessor for that. */
export function peekCachedVendors(weddingId: string): VendorRow[] | null {
  return cache.get(weddingId)?.vendors() ?? null;
}

export function invalidateVendors(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** A vendor has deleted the listing `directoryVendorId` names: its row says so
 *  at once, and the list is read again when it next opens. */
export function markListingGone(weddingId: string, directoryVendorId: string): void {
  const cur = peekCachedVendors(weddingId);
  if (cur?.some((v) => v.directoryVendorId === directoryVendorId)) {
    setCachedVendors(
      weddingId,
      cur.map((v) =>
        v.directoryVendorId === directoryVendorId ? Object.assign({}, v, { listingGone: true }) : v,
      ),
    );
  }
  invalidateVendors(weddingId);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

/** Reactive vendor count for the Overview widget: `null` before first load.
 *  Mints the wedding's cache entry so the read subscribes even from a cold
 *  cache — the entry is per-wedding and bounded by the same key space
 *  `cache`, `generation` and `stale` already occupy. */
export function vendorCount(weddingId: string): number | null {
  return withoutDeleted(entryFor(weddingId).vendors(), idOf)?.length ?? null;
}

const inflight = new Map<string, Promise<boolean>>();

/**
 * A read of the list is out. It went before whatever is written now, so its
 * answer must not replace it: write the row, then read the list again.
 */
export const isReadingVendors = (weddingId: string): boolean => inflight.has(weddingId);

export function ensureVendorsLoaded(
  weddingId: string,
  fetcher: () => Promise<VendorRow[]>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedVendors(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (rows) => {
          if (generationOf(weddingId) !== startedAt) return false;
          setCachedVendors(weddingId, rows);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) !== startedAt) {
            if (needsSignIn(err)) throw err;
            return false;
          }
          entryFor(weddingId).setVendors(null);
          stale.delete(weddingId);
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

/** `GET …/vendors`. Throws as {@link readWeddingJson} does. */
export async function fetchVendors(weddingId: string, authFetch: AuthFetch): Promise<VendorRow[]> {
  return (await readWeddingJson<{ vendors: VendorRow[] }>(authFetch, weddingId, "/vendors"))
    .vendors;
}

/** The wedding's vendors, read once and shared, as {@link ensureVendorsLoaded}
 *  with the one fetcher every view uses. */
export function ensureVendors(weddingId: string, authFetch: AuthFetch): Promise<boolean> {
  return ensureVendorsLoaded(weddingId, () => fetchVendors(weddingId, authFetch));
}

/**
 * Forget a wedding: release its rows, drop its in-flight slot, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache its rows.
 */
export function dropVendors(weddingId: string): void {
  cache.get(weddingId)?.setVendors(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetVendorsCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
  __resetDeletedVendors();
  __resetVendorTurns();
}
