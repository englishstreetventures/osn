import { Temporal } from "@shared/temporal";

import { duration, now } from "./clock";
import type { CeremonyStoreName } from "./coordination/names";

export type CeremonyStoreBackend = "memory" | "durable_object";

/** What the ceremony-store metric counts. `consume` counts as a `delete`. */
export type CeremonyStoreOp = "set" | "get" | "delete" | "guess" | "take" | "swap";

/** Hooks an in-memory store calls as it works. */
interface CeremonyStoreObserver {
  /** Every operation; `stores.ts` counts these on the ceremony-store metric. */
  onOp?: (op: CeremonyStoreOp, namespace: CeremonyStoreName) => void;
  /**
   * +1 when a new key is stored, -1 when one leaves — by delete, by expiry or
   * by the size cap. Nothing in the service listens; it is how a caller can
   * watch the sweep and the cap keep the map bounded.
   */
  onEntryDelta?: (delta: number, namespace: CeremonyStoreName) => void;
}

export interface CeremonyStore<V> {
  readonly backend: CeremonyStoreBackend;
  readonly namespace: CeremonyStoreName;
  /** Store `value` under `key`, live for `ttl`. Overwrites any prior value. */
  set(key: string, value: V, ttl: Temporal.Duration): Promise<void>;
  /** Fetch the live value for `key`, or `null` if absent/expired. */
  get(key: string): Promise<V | null>;
  /**
   * Remove `key`. Idempotent. With `expected` — a value an earlier
   * {@link guess} or {@link get} answered, compared as JSON — only while that
   * value is still the live one: an entry `set` since, by a new `begin` at the
   * same key, stays with its count.
   */
  delete(key: string, expected?: V): Promise<void>;
  /**
   * Claim `key` for single use: remove it and report whether THIS call is the
   * one that removed a live entry. First consumer wins; every other caller
   * gets `false`, including one racing in another isolate. With `expected` —
   * a value an earlier {@link guess} or {@link get} answered, compared as JSON
   * — it wins only while that value is still the live one: an entry `set`
   * since, by a new `begin` at the same key, stays with its count, and the
   * answer is `false`.
   *
   * The same guarantee `StepUpJtiStore.consume` gives a step-up jti, for the
   * same reason: a `get` followed by a `delete` leaves a window in which two
   * concurrent presentations of one single-use secret both pass the check.
   * Unlike {@link delete} it answers, so the caller can act on having won
   * rather than assuming it.
   */
  consume(key: string, expected?: V): Promise<boolean>;
  /**
   * Count one guess against the live entry at `key` and return the entry with
   * the count after this guess, in one atomic call: guesses sent at once each
   * get their own number, and none can read the entry and then count from a
   * number the entry no longer has. With no live entry nothing is counted and
   * the answer is `{ value: null, n: 0 }`.
   *
   * The count lives on the entry: {@link set} restarts it, and {@link delete},
   * {@link consume} and {@link take} clear it with the entry.
   */
  guess(key: string): Promise<{ value: V | null; n: number }>;
  /**
   * The live value at `key`, removed in the same call, or `null`. Of two
   * takes at once exactly one gets the value — the single-use read for an
   * entry that is spent the moment it is read.
   */
  take(key: string): Promise<V | null>;
  /**
   * Replace the live value at `key` with `value` for `ttl` only if it is
   * `expected` — a value an earlier {@link get} answered, compared as JSON —
   * or, for `expected` `null`, only if nothing live is there. Answers whether
   * THIS call replaced it: of several swaps from one value at once, exactly
   * one wins. The guess count restarts, as on {@link set}. A swap that does
   * not match leaves a live entry as it was, value, count and expiry.
   */
  swap(key: string, expected: V | null, value: V, ttl: Temporal.Duration): Promise<boolean>;
}

/** Hard ceiling on in-memory entries per store — belt to the TTL-sweep braces. */
export const CEREMONY_STORE_MAX = 10_000;

const SWEEP_DEBOUNCE = duration({ seconds: 30 });

interface MemoryEntry<V> {
  value: V;
  expiresAt: Temporal.Instant;
  guesses: number;
}

/**
 * In-memory ceremony store — single-process dev/test. A `Map` with
 * amortised eviction: `get` lazily drops an expired
 * entry it touches, `set` triggers a debounced full TTL sweep (at most once
 * per {@link SWEEP_DEBOUNCE}), and a FIFO drop enforced on every `set`
 * keeps the map hard-bounded under abuse even if every entry is still live.
 */
export function createInMemoryCeremonyStore<V>(
  namespace: CeremonyStoreName,
  observer: CeremonyStoreObserver = {},
): CeremonyStore<V> {
  const entries = new Map<string, MemoryEntry<V>>();
  let lastSweep = Temporal.Instant.fromEpochMilliseconds(0);

  function sweepExpired(): void {
    const at = now();
    for (const [k, entry] of entries) {
      if (Temporal.Instant.compare(entry.expiresAt, at) <= 0) {
        entries.delete(k);
        observer.onEntryDelta?.(-1, namespace);
      }
    }
  }

  function maybeSweep(): void {
    const at = now();
    if (Temporal.Instant.compare(at, lastSweep.add(SWEEP_DEBOUNCE)) >= 0) {
      lastSweep = at;
      sweepExpired();
    }
    if (entries.size > CEREMONY_STORE_MAX) {
      sweepExpired();
      while (entries.size > CEREMONY_STORE_MAX) {
        const oldest = entries.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        entries.delete(oldest);
        observer.onEntryDelta?.(-1, namespace);
      }
    }
  }

  function live(key: string): MemoryEntry<V> | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (Temporal.Instant.compare(entry.expiresAt, now()) <= 0) {
      entries.delete(key);
      observer.onEntryDelta?.(-1, namespace);
      return undefined;
    }
    return entry;
  }

  function holds(key: string, expected: V): boolean {
    const entry = live(key);
    return entry !== undefined && JSON.stringify(entry.value) === JSON.stringify(expected);
  }

  function remove(key: string): MemoryEntry<V> | undefined {
    const found = live(key);
    if (entries.delete(key)) observer.onEntryDelta?.(-1, namespace);
    return found;
  }

  return {
    backend: "memory",
    namespace,
    async set(key, value, ttl) {
      maybeSweep();
      const existed = entries.has(key);
      entries.set(key, { value, expiresAt: now().add(ttl), guesses: 0 });
      observer.onOp?.("set", namespace);
      if (!existed) observer.onEntryDelta?.(1, namespace);
    },
    async get(key) {
      observer.onOp?.("get", namespace);
      return live(key)?.value ?? null;
    },
    async delete(key, expected) {
      observer.onOp?.("delete", namespace);
      if (expected !== undefined && !holds(key, expected)) return;
      remove(key);
    },
    async consume(key, expected) {
      observer.onOp?.("delete", namespace);
      if (expected !== undefined && !holds(key, expected)) return false;
      return remove(key) !== undefined;
    },
    async guess(key) {
      observer.onOp?.("guess", namespace);
      const entry = live(key);
      if (!entry) return { value: null, n: 0 };
      entry.guesses += 1;
      return { value: entry.value, n: entry.guesses };
    },
    async take(key) {
      observer.onOp?.("take", namespace);
      return remove(key)?.value ?? null;
    },
    async swap(key, expected, value, ttl) {
      observer.onOp?.("swap", namespace);
      const entry = live(key);
      const current = entry === undefined ? null : JSON.stringify(entry.value);
      if (current !== (expected === null ? null : JSON.stringify(expected))) return false;
      maybeSweep();
      const existed = entries.has(key);
      entries.set(key, { value, expiresAt: now().add(ttl), guesses: 0 });
      if (!existed) observer.onEntryDelta?.(1, namespace);
      return true;
    },
  };
}
