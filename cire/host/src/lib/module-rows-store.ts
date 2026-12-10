import { type Accessor, type Setter } from "solid-js";

import type { ModuleRows } from "./locked-exports";
import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

interface CacheEntry {
  rows: Accessor<ModuleRows | null>;
  setRows: Setter<ModuleRows | null>;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<boolean>>();
const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [rows, setRows] = createSharedSignal<ModuleRows | null>(null);
    entry = { rows, setRows };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** The subscribing read: `null` until the counts have loaded. */
export function moduleRowsAccessor(weddingId: string): Accessor<ModuleRows | null> {
  return entryFor(weddingId).rows;
}

/**
 * Load the counts once. Resolves `true` when they are cached, `false` when the
 * wedding is closed or a drop overtook the load. A failed fetch rejects with
 * its error and caches nothing, so the next caller asks again. Concurrent
 * callers share one request.
 */
export function ensureModuleRowsLoaded(
  weddingId: string,
  fetcher: () => Promise<ModuleRows>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (entryFor(weddingId).rows() != null) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then((rows) => {
        if (generationOf(weddingId) !== startedAt || isWeddingClosed(weddingId)) return false;
        entryFor(weddingId).setRows(rows);
        return true;
      })
      .finally(() => {
        if (inflight.get(weddingId) === load) inflight.delete(weddingId);
      });
    pending = load;
    inflight.set(weddingId, pending);
  }
  return pending;
}

/** Forget a wedding's counts. A view still holding the old accessor reads
 *  `null` from then on. */
export function dropModuleRows(weddingId: string): void {
  cache.get(weddingId)?.setRows(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: the module cache outlives a test file otherwise. */
export function __resetModuleRowsStore(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
}
