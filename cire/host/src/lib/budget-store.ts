import { type Accessor, type Setter } from "solid-js";

import type { AuthFetch } from "./api";
import { createHiddenRows } from "./hidden-rows";
import { createSharedSignal } from "./shared-signal";
import { lostAccess, needsSignIn, readWeddingJson } from "./wedding-read";
import { isWeddingClosed } from "./wedding-scope";

/** Guests at a per-head line's events. */
export interface Headcount {
  /** Invited and not declined: attending, maybe, or no reply yet. */
  expected: number;
  /** Replied "attending". */
  confirmed: number;
}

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
  /** The vendor the line is with. Theirs to name only while `vendorLinks` is there. */
  vendorId?: string | null;
  /** The {@link BudgetExtra} the line was added from; `null` on any other. */
  extraKey?: string | null;
}

/** A cost couples often miss, which the Budget offers to add as an item. */
export interface BudgetExtra {
  key: string;
  category: string;
  name: string;
  /** A question for the vendor who would charge it. */
  ask: string;
  state: "new" | "added" | "dismissed";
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
  /** The API links lines to vendors. Absent from an older one, which a release
   *  can put behind this portal: no link is offered then. */
  vendorLinks?: true;
  /** Costs couples often miss. Absent from an older API: none are offered then. */
  extras?: BudgetExtra[];
}

interface CacheEntry {
  snapshot: Accessor<BudgetSnapshot | null>;
  setSnapshot: Setter<BudgetSnapshot | null>;
  shown?: { of: BudgetSnapshot; without: ReadonlySet<string>; snapshot: BudgetSnapshot };
}

const hidden = createHiddenRows();

/** Take a line, and its payments, off every screen while its undo toast is up. */
export const hideLine = hidden.hide;

/** Put a line back as the cache holds it now: Undo, or a refused delete. */
export const showLine = hidden.show;

/** The line is being deleted, or is gone. */
export const isLineHidden = (itemId: string): boolean => hidden.ids().has(itemId);

const hiddenExtras = createHiddenRows();

/** A cost's name while its dismissal can be undone: the undo helper's, and the page's. */
export const extraKeyOf = (weddingId: string, key: string): string => `extra:${weddingId}:${key}`;

/** Take a cost off the list while its undo toast is up. */
export const hideExtra = (weddingId: string, key: string): void =>
  hiddenExtras.hide(extraKeyOf(weddingId, key));

/** Put a cost back on the list as the cache holds it by then. */
export const showExtra = (weddingId: string, key: string): void =>
  hiddenExtras.show(extraKeyOf(weddingId, key));

/**
 * The costs couples often miss, as the page shows them: without one being
 * dismissed, and read against the lines on screen. One whose line is there is
 * added, whoever added it; one whose line was deleted is dismissed, as the
 * server makes it.
 */
export function shownExtras(weddingId: string, snapshot: BudgetSnapshot | null): BudgetExtra[] {
  const added = new Set(snapshot?.items.map((it) => it.extraKey));
  return (snapshot?.extras ?? [])
    .filter((extra) => !hiddenExtras.ids().has(extraKeyOf(weddingId, extra.key)))
    .map((extra) => {
      if (added.has(extra.key)) return { ...extra, state: "added" };
      return extra.state === "added" ? { ...extra, state: "dismissed" } : extra;
    });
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
 *  computed amount is its estimate. The line's price alone: {@link lineCost}
 *  also counts its payments. */
export function itemSpend(item: BudgetItemRow, rsvpsClosed: boolean): number {
  return item.actualMinor ?? item.quotedMinor ?? lineEstimate(item, rsvpsClosed) ?? 0;
}

/** What a line comes to: its price, or its payments where they add up to more.
 *  A payment nobody has priced is still money to find. */
export function lineCost(
  item: BudgetItemRow,
  rsvpsClosed: boolean,
  payments: readonly PaymentRow[],
): number {
  return Math.max(itemSpend(item, rsvpsClosed), paymentTotals(payments).total);
}

/** Each line's payments, by the line's id. A line with none has no entry. */
export function paymentsByLine(payments: readonly PaymentRow[]): ReadonlyMap<string, PaymentRow[]> {
  const byLine = new Map<string, PaymentRow[]>();
  for (const payment of payments) {
    const line = byLine.get(payment.budgetItemId);
    if (line) line.push(payment);
    else byLine.set(payment.budgetItemId, [payment]);
  }
  return byLine;
}

function visible(entry: CacheEntry): BudgetSnapshot | null {
  const snapshot = entry.snapshot();
  const without = hidden.ids();
  if (!snapshot) return null;
  if (entry.shown?.of !== snapshot || entry.shown.without !== without) {
    entry.shown = {
      of: snapshot,
      without,
      snapshot: snapshot.items.some((it) => without.has(it.id))
        ? {
            ...snapshot,
            items: snapshot.items.filter((it) => !without.has(it.id)),
            payments: snapshot.payments.filter((p) => !without.has(p.budgetItemId)),
          }
        : snapshot,
    };
  }
  return entry.shown.snapshot;
}

/** The wedding's budget, without a line that is being deleted. */
export function budgetAccessor(weddingId: string): Accessor<BudgetSnapshot | null> {
  const entry = entryFor(weddingId);
  return () => visible(entry);
}

export interface PaymentTotals {
  paid: number;
  total: number;
}

/** What a line's payments come to, and how much of that is paid. */
export function paymentTotals(payments: readonly PaymentRow[]): PaymentTotals {
  let paid = 0;
  let total = 0;
  for (const p of payments) {
    total += p.amountMinor;
    if (p.paidAt != null) paid += p.amountMinor;
  }
  return { paid, total };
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

/** The budget as cached, a line being deleted included. Subscribes only when
 *  the entry already exists — a read from a cold cache registers no dependency.
 *  Never use it for a value a view must track; use the accessor for that. */
export function peekCachedBudget(weddingId: string): BudgetSnapshot | null {
  return cache.get(weddingId)?.snapshot() ?? null;
}

export function invalidateBudget(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

const stale = new Set<string>();

/** What the whole budget comes to, by {@link lineCost}: `null` until first load. Reactive. */
export function spentSoFar(weddingId: string): number | null {
  const snap = visible(entryFor(weddingId));
  if (snap == null) return null;
  const closed = snap.rsvpsClosed ?? false;
  const payments = paymentsByLine(snap.payments);
  return snap.items.reduce((sum, it) => sum + lineCost(it, closed, payments.get(it.id) ?? []), 0);
}

/** Unpaid payments, earliest `due_at` first (nulls last). Reactive; `[]` until
 *  load. The Overview flags overdue rows against today. */
export function upcomingPayments(weddingId: string): PaymentRow[] {
  const snap = visible(entryFor(weddingId));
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
  onFailure: "blank" | "keep" = "blank",
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedBudget(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (snap) => {
          if (generationOf(weddingId) !== startedAt) return false;
          setCachedBudget(weddingId, snap);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) !== startedAt) {
            if (needsSignIn(err)) throw err;
            return false;
          }
          const kept = onFailure === "keep" && !lostAccess(err) && !needsSignIn(err);
          if (!kept) {
            entryFor(weddingId).setSnapshot(null);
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

/** `GET …/budget`. Throws as {@link readWeddingJson} does. */
export function fetchBudget(weddingId: string, authFetch: AuthFetch): Promise<BudgetSnapshot> {
  return readWeddingJson<BudgetSnapshot>(authFetch, weddingId, "/budget");
}

/** The wedding's budget, read once and shared, as {@link ensureBudgetLoaded}
 *  with the one fetcher every view uses. */
export function ensureBudget(weddingId: string, authFetch: AuthFetch): Promise<boolean> {
  return ensureBudgetLoaded(weddingId, () => fetchBudget(weddingId, authFetch));
}

/**
 * Read the budget again from a view that shows part of it. A failed read keeps
 * the rows there are, still marked stale, unless this seat has lost the wedding.
 */
export function rereadBudget(weddingId: string, authFetch: AuthFetch): Promise<boolean> {
  invalidateBudget(weddingId);
  return ensureBudgetLoaded(weddingId, () => fetchBudget(weddingId, authFetch), "keep");
}

/**
 * Fold what a write just answered into the cached budget. A read that is out
 * went before the write, so its answer must not replace this: `reread` runs,
 * and has to send a new one.
 */
export function landBudget(
  weddingId: string,
  fold: (snapshot: BudgetSnapshot) => BudgetSnapshot,
  reread: () => void = () => {},
): void {
  const cached = peekCachedBudget(weddingId);
  if (cached) setCachedBudget(weddingId, fold(cached));
  if (!inflight.has(weddingId)) return;
  invalidateBudget(weddingId);
  reread();
}

/** The vendor is gone, and the server has taken them off their lines. */
export function clearVendorLinks(weddingId: string, vendorId: string, reread?: () => void): void {
  landBudget(
    weddingId,
    (s) =>
      s.items.some((it) => it.vendorId === vendorId)
        ? {
            ...s,
            items: s.items.map((it) => (it.vendorId === vendorId ? { ...it, vendorId: null } : it)),
          }
        : s,
    reread,
  );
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
  hidden.reset();
  hiddenExtras.reset();
}
