import { Temporal } from "@shared/temporal";

import { duration, now as clockNow } from "./clock";
import type { PublishedArcKey } from "./outbound-arc";

/** The most keys one isolate holds: above the 1,000 keys the published list serves. */
export const KEY_MEMORY_MAX = 1_024;

/** The most absences one isolate holds. */
export const ABSENT_MEMORY_MAX = 128;

/** How long a key found is answered without reading again, from when its read started. */
export const FOUND_KEY_HELD = duration({ seconds: 60 });

/** How long a key not found is answered as absent without reading again. */
export const ABSENT_KEY_HELD = duration({ seconds: 30 });

/** How long asks wait on a read another ask started before starting their own. */
export const READ_SHARED = duration({ seconds: 5 });

/** A key, or null when none is published, and whether answering it read the database. */
export interface KeyMemoryAnswer {
  readonly key: PublishedArcKey | null;
  readonly read: boolean;
  /** True when a key was found with the memory full of keys, so it was not held. */
  readonly full: boolean;
}

interface Reading {
  readonly promise: Promise<{ key: PublishedArcKey | null; full: boolean }>;
  readonly startedAt: Temporal.Instant;
}

/** One isolate's memory of its published keys. */
export function createOutboundKeyMemory(
  max: number = KEY_MEMORY_MAX,
  absentMax: number = ABSENT_MEMORY_MAX,
) {
  const found = new Map<
    string,
    { readonly key: PublishedArcKey; readonly until: Temporal.Instant }
  >();
  const absent = new Map<string, Temporal.Instant>();
  const reading = new Map<string, Reading>();

  const heldFor = (
    id: string,
    now: Temporal.Instant,
  ): { key: PublishedArcKey | null } | undefined => {
    const key = found.get(id);
    if (key) {
      if (Temporal.Instant.compare(key.until, now) > 0) return { key: key.key };
      found.delete(id);
    }
    const until = absent.get(id);
    if (until !== undefined) {
      if (Temporal.Instant.compare(until, now) > 0) return { key: null };
      absent.delete(id);
    }
    return undefined;
  };

  const prune = <V>(
    entries: Map<string, V>,
    until: (value: V) => Temporal.Instant,
    now: Temporal.Instant,
  ): void => {
    for (const [id, value] of entries) {
      if (Temporal.Instant.compare(until(value), now) <= 0) entries.delete(id);
    }
  };

  const hold = (
    id: string,
    key: PublishedArcKey | null,
    startedAt: Temporal.Instant,
    holdAbsence: boolean,
  ): boolean => {
    const now = clockNow();
    if (key) {
      absent.delete(id);
      if (found.size >= max && !found.has(id)) prune(found, (entry) => entry.until, now);
      if (found.size >= max && !found.has(id)) return true;
      found.set(id, { key, until: startedAt.add(FOUND_KEY_HELD) });
      return false;
    }
    if (!holdAbsence) return false;
    if (absent.size >= absentMax && !absent.has(id)) prune(absent, (until) => until, now);
    if (absent.size >= absentMax && !absent.has(id)) return false;
    absent.set(id, startedAt.add(ABSENT_KEY_HELD));
    return false;
  };

  return {
    held(id: string): { key: PublishedArcKey | null } | undefined {
      return heldFor(id, clockNow());
    },

    async answer(
      id: string,
      read: () => Promise<PublishedArcKey | null>,
      holdAbsence: boolean,
    ): Promise<KeyMemoryAnswer> {
      const now = clockNow();
      const held = heldFor(id, now);
      if (held) return { key: held.key, read: false, full: false };
      const running = reading.get(id);
      if (running && Temporal.Instant.compare(now, running.startedAt.add(READ_SHARED)) < 0) {
        const shared = await running.promise;
        return { key: shared.key, read: false, full: false };
      }
      const startedAt = now;
      const promise = read().then((key) => ({ key, full: hold(id, key, startedAt, holdAbsence) }));
      const entry: Reading = { promise, startedAt };
      reading.set(id, entry);
      const settle = (): void => {
        if (reading.get(id) === entry) reading.delete(id);
      };
      promise.then(settle, settle);
      const answered = await promise;
      return { key: answered.key, read: true, full: answered.full };
    },
  };
}

export type OutboundKeyMemory = ReturnType<typeof createOutboundKeyMemory>;
