import { epochMilliseconds } from "@shared/temporal/now";
import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/**
 * How long a value read for one of these caches counts as fresh. Long enough
 * that moving between views answers from memory, short enough that a reply or
 * a co-host's edit shows within a minute of the next visit.
 */
export const CACHE_MAX_AGE_MS = 60_000;

/** What a tab coming back to the front reads again once it is older than this,
 *  so switching tabs and straight back sends nothing. */
export const RETURN_FRESH_MS = 10_000;

/** How {@link WeddingCache.refresh} treats an answer over a value it holds. */
export interface RefreshOptions<T> {
  /** The answer equals the held value: keep the held one. */
  same?: (held: T, next: T) => boolean;
  /** The failed read must blank the value (lost access); others keep it. */
  clearsOnError?: (err: unknown) => boolean;
}

export interface WeddingCache<T> {
  /** The wedding's value, `null` until loaded. Mints the entry, so a view
   *  subscribes even from a cold cache. */
  accessor(weddingId: string): Accessor<T | null>;
  /** Whether the last read of the wedding's value failed, whichever view made
   *  it. A value clears it; a read dropped before it failed never sets it.
   *  Mints the entry, as {@link WeddingCache.accessor} does. */
  failed(weddingId: string): Accessor<boolean>;
  /** A value is cached, not marked stale and younger than the max age.
   *  For a load to ask, never a view: see `createSharedSignal`. */
  has(weddingId: string): boolean;
  /** The value, without minting the entry. Subscribes only when it exists. */
  peek(weddingId: string): T | null;
  /** Write a patched value. Keeps a stale mark and the value's age. With a
   *  load in flight, drops that load and marks the value stale: the read went
   *  out before the write, so its answer cannot replace the patch, and the
   *  next load reads again. */
  setCached(weddingId: string, value: T): void;
  /** Write the whole value a server answer just gave: fresh again, its age
   *  restarted, and a load already in flight drops what it fetches. */
  setFresh(weddingId: string, value: T): void;
  /** The value is known out of date: keep showing it, read again on the next
   *  load, and drop any load in flight. */
  invalidate(weddingId: string): void;
  /** A read the caller made on its own was refused or failed: the value it
   *  had shown stops being shown and {@link WeddingCache.failed} says so, as
   *  after a refused `ensureLoaded`, and a load in flight drops what it
   *  fetches. Mints the entry, unless the wedding is closed. */
  refuse(weddingId: string): void;
  /** Load the value unless a fresh one is cached; one load in flight per
   *  wedding. Resolves `true` once it is cached, `false` when the load was
   *  dropped or the wedding is closed, and rejects (blanking the value) when
   *  it fails. */
  ensureLoaded(weddingId: string, fetcher: () => Promise<T>): Promise<boolean>;
  /**
   * Read again unless a read is already out (then join it) or the value is
   * younger than `olderThanMs`. With no value yet it is {@link ensureLoaded}.
   * Over a value, an answer `same` finds equal to it restarts its age and
   * writes nothing, and a failed read keeps the value and its age unless
   * `clearsOnError` says the failure must blank it. Resolves `true` once
   * answered, `false` when dropped; rejects with the read's error.
   */
  refresh(
    weddingId: string,
    fetcher: () => Promise<T>,
    olderThanMs: number,
    options?: RefreshOptions<T>,
  ): Promise<boolean>;
  /** Forget the wedding: release its value and any load in flight. */
  drop(weddingId: string): void;
  /** Test-only: forget every wedding. */
  reset(): void;
}

export function createWeddingCache<T>(options: { maxAgeMs: number }): WeddingCache<T> {
  interface CacheEntry {
    value: Accessor<T | null>;
    setValue: Setter<T | null>;
    held: () => T | null;
    failed: Accessor<boolean>;
    setFailed: Setter<boolean>;
  }

  const cache = new Map<string, CacheEntry>();
  const readAt = new Map<string, number>();
  const stale = new Set<string>();
  const generation = new Map<string, number>();
  const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;
  const bump = (weddingId: string) => generation.set(weddingId, generationOf(weddingId) + 1);
  const inflight = new Map<string, Promise<boolean>>();

  function entryFor(weddingId: string): CacheEntry {
    let entry = cache.get(weddingId);
    if (!entry) {
      const [value, setValue, held] = createSharedSignal<T | null>(null);
      const [failed, setFailed] = createSharedSignal(false);
      entry = { value, setValue, held, failed, setFailed };
      cache.set(weddingId, entry);
    }
    return entry;
  }

  function write(weddingId: string, value: T): void {
    const entry = entryFor(weddingId);
    entry.setValue(() => value);
    entry.setFailed(false);
  }

  function has(weddingId: string): boolean {
    if (stale.has(weddingId) || cache.get(weddingId)?.held() == null) return false;
    return epochMilliseconds() - (readAt.get(weddingId) ?? 0) < options.maxAgeMs;
  }

  function ensureLoaded(weddingId: string, fetcher: () => Promise<T>): Promise<boolean> {
    if (isWeddingClosed(weddingId)) return Promise.resolve(false);
    if (has(weddingId)) return Promise.resolve(true);
    let pending = inflight.get(weddingId);
    if (!pending) {
      const startedAt = generationOf(weddingId);
      const load = fetcher()
        .then(
          (value) => {
            if (generationOf(weddingId) !== startedAt || isWeddingClosed(weddingId)) return false;
            write(weddingId, value);
            readAt.set(weddingId, epochMilliseconds());
            stale.delete(weddingId);
            return true;
          },
          (err: unknown) => {
            if (generationOf(weddingId) === startedAt) {
              const entry = entryFor(weddingId);
              entry.setValue(null);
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

  return {
    accessor: (weddingId) => entryFor(weddingId).value,
    failed: (weddingId) => entryFor(weddingId).failed,
    has,
    peek: (weddingId) => cache.get(weddingId)?.value() ?? null,
    setCached(weddingId, value) {
      if (isWeddingClosed(weddingId)) return;
      if (inflight.has(weddingId)) {
        bump(weddingId);
        inflight.delete(weddingId);
        stale.add(weddingId);
      }
      write(weddingId, value);
    },
    setFresh(weddingId, value) {
      if (isWeddingClosed(weddingId)) return;
      bump(weddingId);
      inflight.delete(weddingId);
      write(weddingId, value);
      readAt.set(weddingId, epochMilliseconds());
      stale.delete(weddingId);
    },
    invalidate(weddingId) {
      stale.add(weddingId);
      inflight.delete(weddingId);
      bump(weddingId);
    },
    refuse(weddingId) {
      if (isWeddingClosed(weddingId)) return;
      const entry = entryFor(weddingId);
      entry.setValue(null);
      entry.setFailed(true);
      readAt.delete(weddingId);
      stale.delete(weddingId);
      inflight.delete(weddingId);
      bump(weddingId);
    },
    ensureLoaded,
    refresh(weddingId, fetcher, olderThanMs, rules = {}) {
      const pending = inflight.get(weddingId);
      if (pending) return pending;
      const age = epochMilliseconds() - (readAt.get(weddingId) ?? 0);
      if (has(weddingId) && age < olderThanMs) return Promise.resolve(true);
      if (isWeddingClosed(weddingId) || cache.get(weddingId)?.held() == null) {
        stale.add(weddingId);
        return ensureLoaded(weddingId, fetcher);
      }
      const startedAt = generationOf(weddingId);
      const load = fetcher()
        .then(
          (next) => {
            if (generationOf(weddingId) !== startedAt || isWeddingClosed(weddingId)) return false;
            const before = cache.get(weddingId)?.value();
            write(weddingId, before != null && rules.same?.(before, next) ? before : next);
            readAt.set(weddingId, epochMilliseconds());
            stale.delete(weddingId);
            return true;
          },
          (err: unknown) => {
            if (generationOf(weddingId) === startedAt) {
              const entry = entryFor(weddingId);
              entry.setFailed(true);
              if (rules.clearsOnError?.(err)) {
                entry.setValue(null);
                stale.delete(weddingId);
              }
            }
            throw err;
          },
        )
        .finally(() => {
          if (inflight.get(weddingId) === load) inflight.delete(weddingId);
        });
      inflight.set(weddingId, load);
      return load;
    },
    drop(weddingId) {
      cache.get(weddingId)?.setValue(null);
      cache.get(weddingId)?.setFailed(false);
      cache.delete(weddingId);
      readAt.delete(weddingId);
      inflight.delete(weddingId);
      stale.delete(weddingId);
      bump(weddingId);
    },
    reset() {
      cache.clear();
      readAt.clear();
      inflight.clear();
      generation.clear();
      stale.clear();
    },
  };
}
