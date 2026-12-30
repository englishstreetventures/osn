import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import type { WriteTracker } from "./task-writes";
import { isWeddingClosed } from "./wedding-scope";

interface RereadCacheOptions {
  /** The portal's writes whose answers a read must not undo. */
  writes: WriteTracker;
  /**
   * Mark the wedding stale each time one of those writes ends. For a cache the
   * writes change but do not answer — the run sheet, after a checklist write —
   * so the next view to open reads again even when no push arrives.
   */
  staleOnWriteEnd: boolean;
}

interface RereadCache<T> {
  /** The wedding's value, `null` until loaded. Mints the entry, so a view
   *  subscribes even from a cold cache. */
  accessor(weddingId: string): Accessor<T | null>;
  /** A fresh value is cached. For a load to ask, never a view: see
   *  `createSharedSignal`. */
  has(weddingId: string): boolean;
  /** Write a value, unless the wedding has been left. */
  setCached(weddingId: string, value: T): void;
  /** Write the whole value a write just answered with: the newest read there
   *  is, so the wedding is fresh again, and a load already in flight drops
   *  what it fetches. */
  setFresh(weddingId: string, value: T): void;
  /** The value, without minting the entry. Subscribes only when it exists. */
  peek(weddingId: string): T | null;
  /** A load is in flight. Not reactive. */
  isLoading(weddingId: string): boolean;
  /** The value is known out of date: keep showing it, read again on the next
   *  load, and drop any load in flight. */
  invalidate(weddingId: string): void;
  /** The value may be out of date: read again on the next load, but let a
   *  load in flight land (and still leave the wedding stale). */
  markStale(weddingId: string): void;
  /** Read again because a signal said the value changed, coalescing with any
   *  read in flight and waiting for the portal's own writes. */
  reread(weddingId: string, fetcher: () => Promise<T>): Promise<boolean>;
  /** Load the value unless a fresh one is cached; one load in flight per
   *  wedding. Resolves `true` once it is cached, `false` when the load was
   *  dropped, and rejects (blanking the value) when it fails. */
  ensureLoaded(weddingId: string, fetcher: () => Promise<T>): Promise<boolean>;
  /** Forget the wedding: release its value and any read owed it. */
  drop(weddingId: string): void;
  /** Test-only: forget every wedding. */
  reset(): void;
}

export function createRereadCache<T>(options: RereadCacheOptions): RereadCache<T> {
  const { writes } = options;

  interface CacheEntry {
    value: Accessor<T | null>;
    setValue: Setter<T | null>;
    held: () => T | null;
  }

  const cache = new Map<string, CacheEntry>();

  function entryFor(weddingId: string): CacheEntry {
    let entry = cache.get(weddingId);
    if (!entry) {
      const [value, setValue, held] = createSharedSignal<T | null>(null);
      entry = { value, setValue, held };
      cache.set(weddingId, entry);
    }
    return entry;
  }

  const stale = new Set<string>();

  const generation = new Map<string, number>();
  const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

  const staleMarks = new Map<string, number>();
  const staleMarksOf = (weddingId: string) => staleMarks.get(weddingId) ?? 0;

  const inflight = new Map<string, Promise<boolean>>();

  interface Reread {
    fetcher: () => Promise<T>;
    readonly settled: Promise<boolean>;
    readonly start: (load: Promise<boolean>) => void;
  }

  const rereads = new Map<string, Reread>();

  function has(weddingId: string): boolean {
    return !stale.has(weddingId) && cache.get(weddingId)?.held() != null;
  }

  function setCached(weddingId: string, value: T): void {
    if (isWeddingClosed(weddingId)) return;
    entryFor(weddingId).setValue(() => value);
  }

  function markStale(weddingId: string): void {
    stale.add(weddingId);
    staleMarks.set(weddingId, staleMarksOf(weddingId) + 1);
  }

  function queueReread(weddingId: string, fetcher: () => Promise<T>): Promise<boolean> {
    const queued = rereads.get(weddingId);
    if (queued) {
      queued.fetcher = fetcher;
      return queued.settled;
    }
    let start!: (load: Promise<boolean>) => void;
    const settled = new Promise<boolean>((resolve) => {
      start = resolve;
    });
    settled.catch(() => undefined);
    rereads.set(weddingId, { fetcher, settled, start });
    return settled;
  }

  function sendReread(weddingId: string): void {
    const queued = rereads.get(weddingId);
    if (!queued || writes.isOut(weddingId) || inflight.has(weddingId)) return;
    rereads.delete(weddingId);
    queued.start(ensureLoaded(weddingId, queued.fetcher));
  }

  function forgetReread(weddingId: string): void {
    rereads.get(weddingId)?.start(Promise.resolve(false));
    rereads.delete(weddingId);
  }

  function ensureLoaded(weddingId: string, fetcher: () => Promise<T>): Promise<boolean> {
    if (isWeddingClosed(weddingId)) return Promise.resolve(false);
    if (has(weddingId)) return Promise.resolve(true);
    let pending = inflight.get(weddingId);
    if (!pending) {
      const startedAt = generationOf(weddingId);
      const startedEpoch = writes.epoch(weddingId);
      const startedMarks = staleMarksOf(weddingId);
      const load = fetcher()
        .then(
          (value) => {
            if (generationOf(weddingId) !== startedAt) return false;
            if (writes.epoch(weddingId) !== startedEpoch || writes.isOut(weddingId)) {
              void queueReread(weddingId, fetcher);
              return false;
            }
            setCached(weddingId, value);
            if (staleMarksOf(weddingId) === startedMarks) stale.delete(weddingId);
            return true;
          },
          (err: unknown) => {
            if (generationOf(weddingId) === startedAt) {
              entryFor(weddingId).setValue(null);
              stale.delete(weddingId);
            }
            throw err;
          },
        )
        .finally(() => {
          if (inflight.get(weddingId) === load) inflight.delete(weddingId);
          sendReread(weddingId);
        });
      pending = load;
      inflight.set(weddingId, pending);
    }
    return pending;
  }

  writes.onEnd((weddingId) => {
    if (options.staleOnWriteEnd && cache.has(weddingId)) markStale(weddingId);
    sendReread(weddingId);
  });

  return {
    accessor: (weddingId) => entryFor(weddingId).value,
    has,
    setCached,
    setFresh(weddingId, value) {
      if (isWeddingClosed(weddingId)) return;
      generation.set(weddingId, generationOf(weddingId) + 1);
      entryFor(weddingId).setValue(() => value);
      stale.delete(weddingId);
    },
    peek: (weddingId) => cache.get(weddingId)?.value() ?? null,
    isLoading: (weddingId) => inflight.has(weddingId),
    invalidate(weddingId) {
      stale.add(weddingId);
      inflight.delete(weddingId);
      generation.set(weddingId, generationOf(weddingId) + 1);
    },
    markStale,
    reread(weddingId, fetcher) {
      if (isWeddingClosed(weddingId)) return Promise.resolve(false);
      markStale(weddingId);
      const settled = queueReread(weddingId, fetcher);
      sendReread(weddingId);
      return settled;
    },
    ensureLoaded,
    drop(weddingId) {
      cache.get(weddingId)?.setValue(null);
      cache.delete(weddingId);
      inflight.delete(weddingId);
      stale.delete(weddingId);
      forgetReread(weddingId);
      generation.set(weddingId, generationOf(weddingId) + 1);
    },
    reset() {
      for (const weddingId of rereads.keys()) forgetReread(weddingId);
      cache.clear();
      inflight.clear();
      generation.clear();
      staleMarks.clear();
      stale.clear();
    },
  };
}
