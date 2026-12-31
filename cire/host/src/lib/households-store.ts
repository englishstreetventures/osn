import { type Accessor, type Setter } from "solid-js";

import type { AuthFetch } from "./api";
import { createSharedSignal } from "./shared-signal";
import { readWeddingJson } from "./wedding-read";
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

/** Whether a household can be sent an invite: it has a guest, and its code opens one. */
export const canReceive = (row: OrganiserHouseholdRow): boolean =>
  row.guestCount > 0 && row.deactivatedAt === null;

interface CacheEntry {
  households: Accessor<OrganiserHouseholdRow[] | null>;
  setHouseholds: Setter<OrganiserHouseholdRow[] | null>;
  peek: () => OrganiserHouseholdRow[] | null;
  held: Accessor<boolean>;
  setHeld: Setter<boolean>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [households, setHouseholds, peek] = createSharedSignal<OrganiserHouseholdRow[] | null>(
      null,
    );
    const [held, setHeld] = createSharedSignal(false);
    entry = { households, setHouseholds, peek, held, setHeld };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** Reactive accessor for a wedding's cached households (`null` until loaded). */
export function householdsAccessor(weddingId: string): Accessor<OrganiserHouseholdRow[] | null> {
  return entryFor(weddingId).households;
}

/** Has this wedding's household list already been fetched in this session?
 *  For a load to ask, never a view: see `createSharedSignal`. */
export function hasCachedHouseholds(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.peek() != null;
}

type SentMark = Pick<OrganiserHouseholdRow, "familyId" | "publicId"> & { sharedAt: number };

const withMark = (rows: OrganiserHouseholdRow[], { familyId, publicId, sharedAt }: SentMark) =>
  rows.map((row) =>
    row.familyId === familyId && row.publicId === publicId && row.codeSharedAt === null
      ? Object.assign({}, row, { codeSharedAt: sharedAt })
      : row,
  );

const marks = new Map<string, SentMark[]>();

/** Write the time a household's code was sent into a wedding's cached
 *  households, unless the household has another code or a time already. A mark
 *  made while a read is out is written into the rows that read brings, since
 *  the server may have answered it first. A list that is stale or not loaded,
 *  with no read out, is left to its next read. */
export function markCachedHouseholdSent(weddingId: string, mark: SentMark): void {
  if (hasCachedHouseholds(weddingId)) {
    entryFor(weddingId).setHouseholds((rows) => rows && withMark(rows, mark));
  } else if (inflight.has(weddingId)) {
    marks.set(weddingId, [...(marks.get(weddingId) ?? []), mark]);
  }
}

/** Mark a wedding's households stale while the server may still be replacing
 *  their codes: a read already out is not made again, and a view offers no code
 *  from the list, until {@link releaseHouseholds}. */
export function holdHouseholds(weddingId: string): void {
  invalidateHouseholds(weddingId);
  entryFor(weddingId).setHeld(true);
}

/** End {@link holdHouseholds}. The list stays stale until it is read. */
export function releaseHouseholds(weddingId: string): void {
  cache.get(weddingId)?.setHeld(false);
}

/** Whether a wedding's households are held ({@link holdHouseholds}). Reactive. */
export const areHouseholdsHeld = (weddingId: string): boolean => entryFor(weddingId).held();

/** Drop a wedding's cached households so the next read refetches. Call after a
 *  mutation that can change the roster — e.g. a change apply. */
export function invalidateHouseholds(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  marks.delete(weddingId);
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
          entryFor(weddingId).setHouseholds((marks.get(weddingId) ?? []).reduce(withMark, rows));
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
        if (inflight.get(weddingId) !== load) return;
        inflight.delete(weddingId);
        marks.delete(weddingId);
      });
    pending = load;
    inflight.set(weddingId, pending);
  }
  return pending;
}

/**
 * {@link ensureHouseholdsLoaded}, reading `GET /households` itself. A read
 * whose rows went stale while it was out is made once more, unless the
 * households are held ({@link holdHouseholds}). A 401 sends the
 * organiser to sign in, and any answer that is not OK rejects
 * ({@link readWeddingJson}).
 */
export async function ensureHouseholds(authFetch: AuthFetch, weddingId: string): Promise<boolean> {
  const load = () =>
    ensureHouseholdsLoaded(weddingId, () =>
      readWeddingJson<OrganiserHouseholdRow[]>(authFetch, weddingId, "/households"),
    );
  return (await load()) || (!areHouseholdsHeld(weddingId) && (await load()));
}

/** Read a wedding's households again whatever is cached, or join a read already out. */
export function rereadHouseholds(authFetch: AuthFetch, weddingId: string): Promise<boolean> {
  if (!inflight.has(weddingId)) invalidateHouseholds(weddingId);
  return ensureHouseholds(authFetch, weddingId);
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
  releaseHouseholds(weddingId);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  marks.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetHouseholdsCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  marks.clear();
  stale.clear();
}
