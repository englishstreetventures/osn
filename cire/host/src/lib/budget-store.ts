// A `weddingId`-keyed cache for the organiser's budget — sibling of
// `tasks-store.ts`/`guests-store.ts`. Fetch-lift so switching modules doesn't
// refetch, and so the Overview budget widget + the Budget view share one fetch.
// The exception is a budget holding a per-head line: its figures follow the
// RSVPs, so the Budget view refetches it each time it opens
// (`revalidateBudget`). Effect is deliberately NOT imported (frontend code).
// Money is minor units.
import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/** Guests at a per-head line's events. */
export interface Headcount {
  /** Invited and not declined: attending, maybe, or no reply yet. */
  expected: number;
  /** Replied "attending". */
  confirmed: number;
}

// The per-head fields below are optional because the portal can deploy before
// the API that serves them; an older API leaves them out.
export interface BudgetItemRow {
  id: string;
  weddingId: string;
  category: string;
  name: string;
  estimateMinor: number | null;
  quotedMinor: number | null;
  actualMinor: number | null;
  notes: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Price per guest. Set on a per-head line. */
  unitPriceMinor?: number | null;
  /** The events a per-head line counts: `null` = every event; a list = the
   *  picked events that still exist, empty once all of them are deleted. */
  eventIds?: string[] | null;
  /** Guests at the line's events; `null` on a fixed line. */
  headcount?: Headcount | null;
}

/** One of the wedding's events, as the per-head event picker lists it. */
export interface BudgetEvent {
  id: string;
  name: string;
}

export interface PaymentRow {
  id: string;
  budgetItemId: string;
  label: string;
  amountMinor: number;
  dueAt: string | null;
  paidAt: number | null;
  createdAt: number;
}

/** The whole budget as the organiser API returns it in one GET. */
export interface BudgetSnapshot {
  items: BudgetItemRow[];
  payments: PaymentRow[];
  budgetTotalMinor: number | null;
  currency: string;
  /** The wedding's events. Absent from an API older than per-head lines, which
   *  is how the Budget view knows not to offer them: that API would drop the
   *  settings and still answer 200. */
  events?: BudgetEvent[];
  /** The RSVP deadline has passed, so a per-head line prices confirmed guests. */
  rsvpsClosed?: boolean;
}

interface CacheEntry {
  snapshot: Accessor<BudgetSnapshot | null>;
  setSnapshot: Setter<BudgetSnapshot | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [snapshot, setSnapshot] = createSharedSignal<BudgetSnapshot | null>(null);
    entry = { snapshot, setSnapshot };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** A per-head line's amount: the expected guests while RSVPs are open, the
 *  confirmed ones after. Mirror of the server's `perHeadMinor`. */
function perHeadMinor(unitPriceMinor: number, headcount: Headcount, rsvpsClosed: boolean): number {
  return unitPriceMinor * (rsvpsClosed ? headcount.confirmed : headcount.expected);
}

/** What stands in a line's estimate column: the computed amount on a per-head
 *  line, the stored figure on a fixed one. Mirror of the server's `lineEstimate`. */
export function lineEstimate(item: BudgetItemRow, rsvpsClosed: boolean): number | null {
  if (item.unitPriceMinor == null || item.headcount == null) return item.estimateMinor;
  return perHeadMinor(item.unitPriceMinor, item.headcount, rsvpsClosed);
}

/** The `actual ?? quoted ?? estimate ?? 0` spend rule — mirror of the server's
 *  computeRollup so an optimistic edit reflects instantly. A per-head line's
 *  computed amount is its estimate. */
export function itemSpend(item: BudgetItemRow, rsvpsClosed: boolean): number {
  return item.actualMinor ?? item.quotedMinor ?? lineEstimate(item, rsvpsClosed) ?? 0;
}

export function budgetAccessor(weddingId: string): Accessor<BudgetSnapshot | null> {
  return entryFor(weddingId).snapshot;
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedBudget(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.snapshot() != null;
}

export function setCachedBudget(weddingId: string, snapshot: BudgetSnapshot): void {
  if (isWeddingClosed(weddingId)) return;
  entryFor(weddingId).setSnapshot(snapshot);
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function peekCachedBudget(weddingId: string): BudgetSnapshot | null {
  return cache.get(weddingId)?.snapshot() ?? null;
}

export function invalidateBudget(weddingId: string): void {
  // A mounted Budget view is still rendering the last-known snapshot, and
  // pulling it out from under that view for one round trip is the flicker
  // this cache exists to avoid — so the signal is left alone and the wedding
  // is marked `stale` instead. `hasCachedBudget` treats a stale id as a miss,
  // which is what makes the next `ensureBudgetLoaded` actually refetch rather
  // than short-circuiting on the (still-present) cached value.
  stale.add(weddingId);
  // A load already in flight was issued against PRE-mutation state, so its
  // snapshot describes state that has since been mutated: the wedding's
  // GENERATION is bumped too, and a resolving fetch from an older generation
  // discards its result instead of caching it. Dropping the in-flight slot
  // here (not just bumping the generation) means the next
  // `ensureBudgetLoaded` does not join that doomed fetch — it starts a new
  // one, at the cost of one extra request. That is the right trade: joining
  // would await a promise whose result the generation guard is about to
  // discard, leaving the caller with `false` and the view unrefreshed until
  // whatever call comes next.
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Monotonic per-wedding load generation, bumped by every invalidation. */
const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

/** Wedding ids whose cached rows are known out of date but still worth showing
 *  while the refetch is in flight. */
const stale = new Set<string>();

/** Reactive spend-so-far for the Overview widget: `null` until first load. */
export function spentSoFar(weddingId: string): number | null {
  const snap = entryFor(weddingId).snapshot();
  if (snap == null) return null;
  const closed = snap.rsvpsClosed ?? false;
  return snap.items.reduce((sum, it) => sum + itemSpend(it, closed), 0);
}

/** Unpaid payments, earliest `due_at` first (nulls last). Reactive; `[]` until
 *  load. The Overview flags overdue rows against today. */
export function upcomingPayments(weddingId: string): PaymentRow[] {
  const snap = entryFor(weddingId).snapshot();
  if (snap == null) return [];
  return snap.payments
    .filter((p) => p.paidAt == null)
    .toSorted((a, b) => {
      if (a.dueAt == null) return b.dueAt == null ? 0 : 1;
      if (b.dueAt == null) return -1;
      return a.dueAt < b.dueAt ? -1 : a.dueAt > b.dueAt ? 1 : 0;
    });
}

const inflight = new Map<string, Promise<boolean>>();

export function ensureBudgetLoaded(
  weddingId: string,
  fetcher: () => Promise<BudgetSnapshot>,
): Promise<boolean> {
  // A closed wedding loads nothing: the caller is a view that has already
  // been torn down.
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedBudget(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (snap) => {
          // A newer invalidation landed while this was in flight — its snapshot
          // describes state that has since been mutated, so drop it rather than
          // cache it.
          if (generationOf(weddingId) !== startedAt) return false;
          setCachedBudget(weddingId, snap);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          // The refetch was refused or failed. The rows still on screen were
          // fetched under an authorisation this request could not confirm, so
          // they stop being shown: a demoted organiser must not keep reading
          // budget figures behind an error banner. Same generation guard — if a
          // newer invalidation has landed, a newer load owns the entry and this
          // one touches nothing.
          if (generationOf(weddingId) === startedAt) {
            entryFor(weddingId).setSnapshot(null);
            stale.delete(weddingId);
          }
          throw err;
        },
      )
      .finally(() => {
        // Only clear the slot if it is still OURS: an invalidation may already
        // have replaced it with a newer load.
        if (inflight.get(weddingId) === load) inflight.delete(weddingId);
      });
    pending = load;
    inflight.set(weddingId, pending);
  }
  return pending;
}

/**
 * Load the budget for the Budget view. A per-head line's figures follow the
 * RSVPs, which change without anyone touching the budget, so a cached snapshot
 * holding one is marked stale and refetched; its rows stay on screen meanwhile,
 * and a refused refetch blanks them as any other does. A budget with no
 * per-head line keeps the load-once contract.
 */
export function revalidateBudget(
  weddingId: string,
  fetcher: () => Promise<BudgetSnapshot>,
): Promise<boolean> {
  // A load already in flight is as fresh as a new one would be, so a second
  // open joins it rather than throwing it away.
  const pending = inflight.get(weddingId);
  if (pending) return pending;
  const cached = peekCachedBudget(weddingId);
  if (cached?.items.some((it) => it.unitPriceMinor != null)) invalidateBudget(weddingId);
  return ensureBudgetLoaded(weddingId, fetcher);
}

/**
 * Forget a wedding: release its snapshot, drop its in-flight slot, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache what it fetched.
 */
export function dropBudget(weddingId: string): void {
  cache.get(weddingId)?.setSnapshot(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetBudgetCache(): void {
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
}
