import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, flush, For, onSettled, Show, untrack } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  type BudgetItemRow,
  type BudgetSnapshot,
  budgetAccessor,
  ensureBudgetLoaded,
  invalidateBudget,
  itemSpend,
  lineEstimate,
  type PaymentRow,
  peekCachedBudget,
  revalidateBudget,
  setCachedBudget,
} from "../lib/budget-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { belowSmallestUnitError, formatMinor, minorToInput, parseMinor } from "../lib/money";
import { optionalLabel } from "../lib/optional-label";
import { categoryLabel, SERVICE_CATEGORIES, type ServiceCategory } from "../lib/service-categories";
import { patchBudgetTotal } from "../lib/settings-store";
import { sameButOrder } from "../lib/sortable-rows";
import { haptic } from "../lib/touch-feedback";
import { deleteWithUndo, isPendingDelete, isReturning, returned } from "../lib/undo-delete";
import { type PerHeadChange, PerHeadPanel, PerHeadSummary } from "./BudgetPerHead";
import ReorderControls from "./ReorderControls";

const SUMMARY_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-center justify-between gap-4`;

interface BudgetViewProps {
  weddingId: string;
  /** Owner/editor may add/edit items + payments and reorder. */
  canEdit?: boolean;
  /** Owner-only: edit the overall budget cap. */
  canManage?: boolean;
}

/** Format minor units as major with the wedding currency, e.g. 1250000 → "$12,500.00".
 *  Delegates to the shared `lib/money` formatter: it memoises the `Intl` instance
 *  (this one built a fresh formatter per cell, inside a `<For>`) and it knows the
 *  currency's real minor-unit exponent, which a fixed `/ 100` gets wrong for JPY
 *  and the three-decimal currencies. */
const fmtMinor = (minor: number, currency: string): string => formatMinor(minor, currency);

/** The `step` of every money input. `any`, not `0.01`: how many decimals an
 *  amount may carry depends on the wedding's currency (KWD has three, JPY none),
 *  and a hundredths step makes a valid KWD amount invalid, which stops the add
 *  forms submitting. `parseMinor` rounds to the currency's own minor unit. */
const MONEY_STEP = "any";

/** A category with nothing in it. One shared array, so `sameRows` sees an empty
 *  category as unchanged from one write to the next. */
const NO_ITEMS: BudgetItemRow[] = [];

/** Same rows, same order, same objects: a write elsewhere in the budget left this
 *  category alone, so nothing that reads it needs to run again. */
const sameRows = <T,>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((row, k) => row === b[k]);

/** A budget line's name in `undo-delete`. */
const budgetKey = (itemId: string) => `budget:${itemId}`;

export default function BudgetView(props: BudgetViewProps) {
  const { authFetch } = useAuth();
  const snapshot = budgetAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const [newCategory, setNewCategory] = createSignal<ServiceCategory>(SERVICE_CATEGORIES[0]!.key);
  const [newName, setNewName] = createSignal("");
  const [newEstimate, setNewEstimate] = createSignal("");
  const [newPerHead, setNewPerHead] = createSignal(false);
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const [perHeadOpen, setPerHeadOpen] = createSignal<string | null>(null);
  /** The view's own element: where `closePerHead` finds a line's toggle. */
  let root!: HTMLDivElement;

  const budgetUrl = () => apiUrl(weddingPath(props.weddingId, "/budget"));
  const currency = () => snapshot()?.currency ?? "AUD";
  const rsvpsClosed = () => snapshot()?.rsvpsClosed ?? false;
  const weddingEvents = () => snapshot()?.events ?? [];
  // Only an API that sends the event list stores per-head settings; an older
  // one would drop them from a write and still answer 200.
  const perHeadSupported = () => snapshot()?.events !== undefined;

  const load = async (): Promise<BudgetSnapshot> => {
    const res = await authFetch(budgetUrl());
    if (res.status === 401) {
      redirectToLogin();
      return { items: [], payments: [], budgetTotalMinor: null, currency: "AUD" };
    }
    if (!res.ok) throw new Error(`Failed to load budget (${res.status})`);
    const snap = (await res.json()) as BudgetSnapshot;
    // A line waiting on its undo toast is still on the server; it stays off screen.
    return {
      ...snap,
      items: snap.items.filter((it) => !isPendingDelete(budgetKey(it.id))),
      payments: snap.payments.filter((p) => !isPendingDelete(budgetKey(p.budgetItemId))),
    };
  };

  onSettled(() => {
    revalidateBudget(props.weddingId, load).catch((err) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Couldn't load your budget. Refresh to try again.");
    });
  });

  const reload = async () => {
    invalidateBudget(props.weddingId);
    try {
      await ensureBudgetLoaded(props.weddingId, load);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Couldn't refresh your budget.");
    }
  };

  // Convenience: mutate the cached snapshot with a producer.
  const patchSnap = (fn: (s: BudgetSnapshot) => BudgetSnapshot) => {
    const cur = peekCachedBudget(props.weddingId);
    if (cur) setCachedBudget(props.weddingId, fn(cur));
  };

  // Each category's items in order. A map of fresh arrays holding the SAME item
  // objects, so a category untouched by a write compares equal (`sameRows`).
  const itemsByCategory = createMemo(() => {
    const byCategory = new Map<string, BudgetItemRow[]>();
    for (const item of snapshot()?.items ?? []) {
      const category = byCategory.get(item.category);
      if (category) category.push(item);
      else byCategory.set(item.category, [item]);
    }
    for (const category of byCategory.values()) category.sort((a, b) => a.sortOrder - b.sortOrder);
    return byCategory;
  });
  /** Whether any item sits in a category this view shows. */
  const hasItems = createMemo(() =>
    SERVICE_CATEGORIES.some((c) => (itemsByCategory().get(c.key)?.length ?? 0) > 0),
  );

  const paymentsFor = (itemId: string): PaymentRow[] =>
    (snapshot()?.payments ?? []).filter((p) => p.budgetItemId === itemId);

  const spent = createMemo(() => {
    const items = snapshot()?.items ?? [];
    const closed = rsvpsClosed();
    return items.reduce((sum, it) => sum + itemSpend(it, closed), 0);
  });

  // ── Item writes ──────────────────────────────────────────────────────────
  const addItem = async (e: Event) => {
    e.preventDefault();
    const name = newName().trim();
    if (!name) return;
    setError(null);
    // A per-head line sends its price instead of an estimate.
    const perHead = newPerHead() && perHeadSupported();
    const raw = newEstimate().trim();
    const minor = raw === "" ? null : parseMinor(raw, currency());
    if (perHead && minor === null) {
      haptic("reject");
      setError("A per-head line needs a price per head.");
      return;
    }
    // Empty means no estimate; anything else `parseMinor` refused is an error.
    if (raw !== "" && minor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(raw, currency()) ?? "Estimate must be a positive amount.");
      return;
    }
    const body =
      perHead && minor !== null
        ? { category: newCategory(), name, perHead: { unitPriceMinor: minor } }
        : { category: newCategory(), name, estimateMinor: minor };
    setNewName("");
    setNewEstimate("");
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/items")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { item } = (await res.json()) as { item: BudgetItemRow };
      patchSnap((s) => ({ ...s, items: [...s.items, item] }));
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't add that item.");
      void reload();
    }
  };

  const patchItemMoney = async (
    item: BudgetItemRow,
    field: "estimateMinor" | "quotedMinor" | "actualMinor",
    raw: string,
  ) => {
    // A cleared cell saves as no amount; anything else `parseMinor` refused is an error.
    const minor = raw.trim() === "" ? null : parseMinor(raw, currency());
    if (raw.trim() !== "" && minor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(raw, currency()) ?? "Amounts must be positive.");
      return;
    }
    // Optimistic.
    patchSnap((s) => ({
      ...s,
      items: s.items.map((it) => (it.id === item.id ? { ...it, [field]: minor } : it)),
    }));
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/budget/items/${encodeURIComponent(item.id)}`)),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: minor }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const { item: updated } = (await res.json()) as { item: BudgetItemRow };
      patchSnap((s) => ({
        ...s,
        items: s.items.map((it) => (it.id === updated.id ? updated : it)),
      }));
    } catch {
      haptic("reject");
      setError("Couldn't save that amount.");
      void reload();
    }
  };

  /** Send a per-head patch and fold the row the server returns: it carries the
   *  headcount, which only the server can count. */
  const patchPerHead = async (
    item: BudgetItemRow,
    body: { perHead: PerHeadChange | null; estimateMinor?: number | null },
    failure: string,
  ) => {
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/budget/items/${encodeURIComponent(item.id)}`)),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const { item: updated } = (await res.json()) as { item: BudgetItemRow };
      patchSnap((s) => ({
        ...s,
        items: s.items.map((it) => (it.id === updated.id ? updated : it)),
      }));
      closePerHead(item.id);
      haptic("commit");
    } catch {
      haptic("reject");
      setError(failure);
      void reload();
    }
  };

  /** Closes a line's per-head panel. When that takes the focused control out of
   *  the document (Cancel, Save, "Use a fixed amount", or a save rebuilding the
   *  line), the browser drops focus to the page; it goes back to the line's
   *  toggle instead. A save rebuilds the line, toggle and all, so the toggle is
   *  found by item id. Focus the organiser moved elsewhere while a save was out
   *  stays put. */
  const closePerHead = (itemId: string) => {
    setPerHeadOpen(null);
    // Drawn now, so the panel and its focused control are gone when focus is
    // read.
    flush();
    if (document.activeElement !== document.body) return;
    root.querySelector<HTMLElement>(`[data-per-head-toggle="${CSS.escape(itemId)}"]`)?.focus();
  };

  const savePerHead = (item: BudgetItemRow, perHead: PerHeadChange) =>
    patchPerHead(item, { perHead }, "Couldn't save the price per head.");

  /** Back to a fixed line, keeping the figure it came to as its estimate. */
  const useFixedAmount = (item: BudgetItemRow) =>
    patchPerHead(
      item,
      { perHead: null, estimateMinor: lineEstimate(item, rsvpsClosed()) },
      "Couldn't switch that line to a fixed amount.",
    );

  /**
   * Undo puts back the line and its payments as the budget holds them now,
   * since the row's own object can lag a move; the `DELETE` goes only once the
   * toast has gone (`deleteWithUndo`). Until then `load` leaves the line out of
   * any read, so a reload meanwhile does not bring it back. A session that has
   * expired by then sends the organiser to sign in, the line still on the
   * server.
   */
  const deleteItem = (item: BudgetItemRow, click: MouseEvent) => {
    const cur = peekCachedBudget(props.weddingId);
    const kept = cur?.items.find((it) => it.id === item.id) ?? item;
    const keptPayments = cur?.payments.filter((p) => p.budgetItemId === item.id) ?? [];
    const drop = () =>
      patchSnap((s) => ({
        ...s,
        items: s.items.filter((it) => it.id !== item.id),
        payments: s.payments.filter((p) => p.budgetItemId !== item.id),
      }));
    deleteWithUndo(
      {
        key: budgetKey(item.id),
        message: `Deleted “${item.name}”`,
        undoName: `Undo deleting “${item.name}”`,
        restored: `Restored “${item.name}”`,
        hide: drop,
        restore: () =>
          patchSnap((s) =>
            s.items.some((it) => it.id === item.id)
              ? s
              : {
                  ...s,
                  items: [...s.items, kept],
                  payments: [
                    ...s.payments,
                    ...keptPayments.filter((p) => !s.payments.some((q) => q.id === p.id)),
                  ],
                },
          ),
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(
              apiUrl(weddingPath(props.weddingId, `/budget/items/${encodeURIComponent(item.id)}`)),
              { method: "DELETE", keepalive },
            );
            if (!res.ok) throw new Error(`delete ${res.status}`);
            // A read that does not filter (the Overview's) may have carried it back.
            drop();
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            haptic("reject");
            setError("Couldn't delete that item.");
            void reload();
          }
        },
      },
      click,
    );
  };

  /**
   * Move an item within its category, then save the category's new order. A drag
   * can move it several places at once. Only items whose stored `sortOrder`
   * changes get a new object, and the rows are keyed by id and ignore an
   * order-only change, so every row — an open payments panel included — keeps
   * its DOM. `onFailure` withdraws the move's announcement, since the reload
   * that follows puts the old order back.
   */
  const move = async (
    category: ServiceCategory,
    from: number,
    to: number,
    onFailure: () => void,
  ) => {
    const items = itemsByCategory().get(category) ?? [];
    if (from === to || to < 0 || to >= items.length) return;
    const reordered = [...items];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    const orderedIds = reordered.map((it) => it.id);
    const bySort = new Map(orderedIds.map((id, i) => [id, i]));
    patchSnap((s) => ({
      ...s,
      items: s.items.map((it) => {
        const next = it.category === category ? bySort.get(it.id) : undefined;
        return next === undefined || next === it.sortOrder ? it : { ...it, sortOrder: next };
      }),
    }));
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/items/reorder")), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, orderedIds }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`reorder ${res.status}`);
    } catch {
      haptic("reject");
      setError("Couldn't save the new order.");
      onFailure();
      void reload();
    }
  };

  // ── Payment writes ───────────────────────────────────────────────────────
  /** Checks the payment before sending it, and says whether it was accepted, so
   *  the form keeps what was typed when it was not. */
  const addPayment = (
    item: BudgetItemRow,
    label: string,
    amountText: string,
    dueAt: string,
  ): boolean => {
    const amount = parseMinor(amountText, currency());
    if (!label.trim() || amount === null) {
      haptic("reject");
      setError(
        (label.trim() ? belowSmallestUnitError(amountText, currency()) : null) ??
          "A payment needs a label and a positive amount.",
      );
      return false;
    }
    void postPayment(item, label.trim(), amount, dueAt);
    return true;
  };

  const postPayment = async (
    item: BudgetItemRow,
    label: string,
    amountMinor: number,
    dueAt: string,
  ) => {
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(props.weddingId, `/budget/items/${encodeURIComponent(item.id)}/payments`),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label, amountMinor, dueAt: dueAt || null }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`payment ${res.status}`);
      const { payment } = (await res.json()) as { payment: PaymentRow };
      patchSnap((s) => ({ ...s, payments: [...s.payments, payment] }));
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't add that payment.");
      void reload();
    }
  };

  const togglePaid = async (item: BudgetItemRow, payment: PaymentRow) => {
    const paid = payment.paidAt == null;
    patchSnap((s) => ({
      ...s,
      payments: s.payments.map((p) =>
        p.id === payment.id ? { ...p, paidAt: paid ? Date.now() : null } : p,
      ),
    }));
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/budget/items/${encodeURIComponent(item.id)}/payments/${encodeURIComponent(payment.id)}`,
          ),
        ),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paid }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`patch payment ${res.status}`);
      const { payment: updated } = (await res.json()) as { payment: PaymentRow };
      patchSnap((s) => ({
        ...s,
        payments: s.payments.map((p) => (p.id === updated.id ? updated : p)),
      }));
    } catch {
      haptic("reject");
      setError("Couldn't update that payment.");
      void reload();
    }
  };

  const deletePayment = async (item: BudgetItemRow, payment: PaymentRow) => {
    patchSnap((s) => ({ ...s, payments: s.payments.filter((p) => p.id !== payment.id) }));
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/budget/items/${encodeURIComponent(item.id)}/payments/${encodeURIComponent(payment.id)}`,
          ),
        ),
        { method: "DELETE" },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`delete payment ${res.status}`);
    } catch {
      haptic("reject");
      setError("Couldn't delete that payment.");
      void reload();
    }
  };

  // ── Cap (owner only) ─────────────────────────────────────────────────────
  const [capDraft, setCapDraft] = createSignal<string | null>(null);
  const saveCap = async () => {
    const draft = capDraft();
    if (draft == null) return;
    // Cleared means no budget total; anything else `parseMinor` refused is an error.
    const minor = draft.trim() === "" ? null : parseMinor(draft, currency());
    if (draft.trim() !== "" && minor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(draft, currency()) ?? "Budget must be a positive amount.");
      return;
    }
    patchSnap((s) => ({ ...s, budgetTotalMinor: minor }));
    setCapDraft(null);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/total")), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetTotalMinor: minor }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`cap ${res.status}`);
      // The wedding's profile holds the same total.
      patchBudgetTotal(props.weddingId, minor);
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't save the budget total.");
      void reload();
    }
  };

  return (
    <div ref={root} class="flex flex-col gap-6">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      {/* Summary — spent vs cap, owner cap editor. */}
      <div class={SUMMARY_CLASS}>
        <div class="flex flex-col gap-1">
          <Eyebrow as="span" tone="muted">
            Spent so far
          </Eyebrow>
          <span class="text-text text-ui-lg font-semibold">
            {fmtMinor(spent(), currency())}
            <Show when={snapshot()?.budgetTotalMinor != null}>
              <span class="text-text-muted text-ui-base font-normal">
                {" "}
                of {fmtMinor(snapshot()!.budgetTotalMinor!, currency())}
              </span>
            </Show>
          </span>
          <Show
            when={
              snapshot()?.budgetTotalMinor != null && spent() > (snapshot()?.budgetTotalMinor ?? 0)
            }
          >
            <span class="text-error text-ui-sm">Over budget</span>
          </Show>
        </div>
        <Show when={props.canManage}>
          <Show
            when={capDraft() !== null}
            fallback={
              <Button
                variant="link"
                type="button"
                onClick={() =>
                  setCapDraft(
                    snapshot()?.budgetTotalMinor == null
                      ? ""
                      : minorToInput(snapshot()!.budgetTotalMinor!, currency()),
                  )
                }
              >
                {snapshot()?.budgetTotalMinor == null ? "Set a budget →" : "Edit budget"}
              </Button>
            }
          >
            <div class="flex items-end gap-2">
              <Field label={`Total budget (${currency()})`} class="w-32">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    type="number"
                    min="0"
                    step={MONEY_STEP}
                    value={capDraft() ?? ""}
                    onInput={(e) => setCapDraft(e.currentTarget.value)}
                  />
                )}
              </Field>
              <Button variant="primary" size="form" onClick={saveCap}>
                Save
              </Button>
              <Button variant="quiet" size="form" onClick={() => setCapDraft(null)}>
                Cancel
              </Button>
            </div>
          </Show>
        </Show>
      </div>

      {/* Add item (editor). */}
      <Show when={props.canEdit}>
        <form onSubmit={addItem} class={FIELD_BAR_CLASS}>
          <Field label="Category">
            {(field) => (
              <Select
                size="form"
                {...field}
                value={newCategory()}
                onChange={(e) => setNewCategory(e.currentTarget.value as ServiceCategory)}
              >
                <For each={SERVICE_CATEGORIES}>
                  {(c) => <option value={c.key}>{c.label}</option>}
                </For>
              </Select>
            )}
          </Field>
          <Field label="Item" class="min-w-48 flex-1">
            {(field) => (
              <Input
                size="form"
                {...field}
                value={newName()}
                onInput={(e) => setNewName(e.currentTarget.value)}
                placeholder="Caterer, venue, band…"
              />
            )}
          </Field>
          <Show when={perHeadSupported()}>
            <Checkbox
              box="native"
              size="sm"
              class="self-center"
              checked={newPerHead()}
              onChange={setNewPerHead}
              label="Priced per head"
            />
          </Show>
          <Field
            label={
              newPerHead() && perHeadSupported() ? "Price per head" : optionalLabel("Estimate")
            }
            class="w-32"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                type="number"
                min="0"
                step={MONEY_STEP}
                value={newEstimate()}
                onInput={(e) => setNewEstimate(e.currentTarget.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="form">
            Add item
          </Button>
        </form>
      </Show>

      <Show
        when={hasItems()}
        fallback={
          <EmptyState
            title="No budget items yet"
            description={
              props.canEdit
                ? "Add the first above: the venue, the caterer, the band. Each takes an estimate now and quotes and payments as they come."
                : "The wedding's owners and editors add its costs here."
            }
          />
        }
      >
        {/* Categories pair up on a wide panel. The minimum is generous (32rem)
            because a budget row carries a name plus three money cells and the
            payments toggle — below that it wraps and stops being a table-like
            row, so the grid keeps one column until two really fit.

            Over the fixed category list, not over a memo of groups: each
            category's sortable list holds its grips (focus goes back to one
            after a move) and its live region, so it has to outlive every write
            to the budget. An empty category renders nothing. */}
        <div class="auto-grid items-start [--auto-grid-gap:1.5rem] [--auto-grid-min:32rem]">
          <For each={SERVICE_CATEGORIES}>
            {(category) => {
              const categoryItems = createMemo(
                () => itemsByCategory().get(category.key) ?? NO_ITEMS,
                { equals: sameRows },
              );
              const count = createMemo(() => categoryItems().length);
              const ids = createMemo(() => categoryItems().map((it) => it.id));
              const itemById = createMemo(() => new Map(categoryItems().map((it) => [it.id, it])));
              // One list per category: an item only moves within its own
              // category, because moving it to another changes what it is.
              const reorder = createSortableList({
                ids,
                labelFor: (id) => untrack(() => itemById().get(String(id))?.name) ?? "item",
                noun: "item",
                onMove: (from, to) => void move(category.key, from, to, reorder.clearAnnouncement),
                onPhase: (phase) => haptic(phase),
              });
              const subtotalEst = () =>
                categoryItems().reduce((s, it) => s + (lineEstimate(it, rsvpsClosed()) ?? 0), 0);
              const subtotalActual = () =>
                categoryItems().reduce((s, it) => s + itemSpend(it, rsvpsClosed()), 0);
              return (
                <Show when={categoryItems().length > 0}>
                  <section class="flex flex-col gap-2">
                    <div class="flex items-baseline justify-between">
                      <Eyebrow as="h3" tone="muted">
                        {categoryLabel(category.key)}
                      </Eyebrow>
                      <span class="text-text-muted text-ui-sm">
                        est {fmtMinor(subtotalEst(), currency())} · spent{" "}
                        {fmtMinor(subtotalActual(), currency())}
                      </span>
                    </div>
                    <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
                      <DragDropSensors />
                      <ul class="flex flex-col gap-1" data-testid={`budget-${category.key}`}>
                        <SortableProvider ids={ids()}>
                          <For each={ids()}>
                            {(id, i) => {
                              // By id, so a move moves this row's node rather than rebuilding
                              // it; `sameButOrder` keeps the old object when only the stored
                              // order changed, and the keyed `Show` rebuilds the row when
                              // anything else did, as an edit always has.
                              const row = createMemo(() => itemById().get(id), {
                                equals: sameButOrder,
                              });
                              return (
                                <Show when={row()} keyed>
                                  {(item) => {
                                    const sortable = createSortable(item.id);
                                    // Non-null: rendered inside the DragDropProvider above.
                                    const [dndState] = useDragDropContext()!;
                                    const sortableItem = reorder.item(item.id, i, count);
                                    return (
                                      <li
                                        ref={sortable.ref}
                                        style={maybeTransformStyle(sortable.transform())}
                                        class={[
                                          "border-border bg-surface/10 relative flex flex-col rounded-sm border py-1 pr-2 pl-3",
                                          {
                                            "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)":
                                              sortable.isActiveDraggable(),
                                            "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
                                              dndState.dragging() && !sortable.isActiveDraggable(),
                                            "row-return": isReturning(budgetKey(item.id)),
                                          },
                                        ]}
                                        onAnimationEnd={(e) => {
                                          if (e.target === e.currentTarget)
                                            returned(budgetKey(item.id));
                                        }}
                                      >
                                        {/* Each part of the line carries 4px above,
                                            below and to its right, and the line's own
                                            padding is 4px less, so a line reads 8px in
                                            from its top and bottom and 12px from its
                                            sides, with 8px between its parts, as the
                                            `px-3 py-2` row it replaced did, and a
                                            payment's ✕ stays under the line's ✕.
                                            The room sits inside each part because a
                                            `Reveal` clips: there it holds the focus
                                            ring (2px wide, 2px out) of a control at the
                                            panel's edge. A closed `Reveal` stays in
                                            the line at no height and adds nothing,
                                            since the line has no gap; an opening
                                            panel's own room grows with it. */}
                                        <div class="flex flex-wrap items-center gap-3 py-1 pr-1">
                                          <Show when={props.canEdit}>
                                            <ReorderControls
                                              sortable={sortable}
                                              item={sortableItem}
                                            />
                                          </Show>
                                          <span class="text-text text-ui-base min-w-32 flex-1">
                                            {item.name}
                                          </span>
                                          {/* A per-head line's estimate is computed, so its cell is read-only. */}
                                          <MoneyCell
                                            label="Est"
                                            minor={lineEstimate(item, rsvpsClosed())}
                                            currency={currency()}
                                            canEdit={props.canEdit && item.unitPriceMinor == null}
                                            onCommit={(raw) =>
                                              patchItemMoney(item, "estimateMinor", raw)
                                            }
                                          />
                                          <MoneyCell
                                            label="Quote"
                                            minor={item.quotedMinor}
                                            currency={currency()}
                                            canEdit={props.canEdit}
                                            onCommit={(raw) =>
                                              patchItemMoney(item, "quotedMinor", raw)
                                            }
                                          />
                                          <MoneyCell
                                            label="Actual"
                                            minor={item.actualMinor}
                                            currency={currency()}
                                            canEdit={props.canEdit}
                                            onCommit={(raw) =>
                                              patchItemMoney(item, "actualMinor", raw)
                                            }
                                          />
                                          <Button
                                            variant="bare"
                                            type="button"
                                            aria-expanded={
                                              expanded() === item.id ? "true" : "false"
                                            }
                                            onClick={() =>
                                              setExpanded(expanded() === item.id ? null : item.id)
                                            }
                                          >
                                            payments ({paymentsFor(item.id).length})
                                          </Button>
                                          <Show when={props.canEdit && perHeadSupported()}>
                                            <Button
                                              data-per-head-toggle={item.id}
                                              variant="bare"
                                              type="button"
                                              aria-expanded={
                                                perHeadOpen() === item.id ? "true" : "false"
                                              }
                                              onClick={() =>
                                                setPerHeadOpen(
                                                  perHeadOpen() === item.id ? null : item.id,
                                                )
                                              }
                                            >
                                              per head
                                            </Button>
                                          </Show>
                                          <Show when={props.canEdit}>
                                            <Button
                                              variant="bareDanger"
                                              type="button"
                                              aria-label="Delete item"
                                              data-undo-key={budgetKey(item.id)}
                                              onClick={(e) => deleteItem(item, e)}
                                            >
                                              ✕
                                            </Button>
                                          </Show>
                                        </div>
                                        <Show when={item.unitPriceMinor != null}>
                                          <div class="py-1 pr-1">
                                            <PerHeadSummary
                                              item={item}
                                              events={weddingEvents()}
                                              currency={currency()}
                                              rsvpsClosed={rsvpsClosed()}
                                            />
                                          </div>
                                        </Show>
                                        <Reveal when={perHeadOpen() === item.id}>
                                          <div class="py-1 pr-1">
                                            <PerHeadPanel
                                              item={item}
                                              events={weddingEvents()}
                                              currency={currency()}
                                              onSave={(change) => void savePerHead(item, change)}
                                              onUseFixed={() => void useFixedAmount(item)}
                                              onCancel={() => closePerHead(item.id)}
                                            />
                                          </div>
                                        </Reveal>
                                        <Reveal when={expanded() === item.id}>
                                          <div class="py-1 pr-1">
                                            <PaymentPanel
                                              item={item}
                                              payments={paymentsFor(item.id)}
                                              currency={currency()}
                                              canEdit={props.canEdit}
                                              onAdd={addPayment}
                                              onTogglePaid={togglePaid}
                                              onDelete={deletePayment}
                                            />
                                          </div>
                                        </Reveal>
                                      </li>
                                    );
                                  }}
                                </Show>
                              );
                            }}
                          </For>
                        </SortableProvider>
                      </ul>
                    </DragDropProvider>
                    <Show when={props.canEdit}>
                      <p {...reorder.hintProps()}>{reorder.hintText}</p>
                      <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
                    </Show>
                  </section>
                </Show>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}

/** One editable money figure. Read-only shows the formatted value or "—";
 *  editable renders a number input committing on change. */
function MoneyCell(props: {
  label: string;
  minor: number | null;
  currency: string;
  canEdit?: boolean;
  onCommit: (raw: string) => void;
}) {
  return (
    <label class="flex w-24 flex-col gap-0.5">
      <Eyebrow as="span" tone="muted">
        {props.label}
      </Eyebrow>
      <Show
        when={props.canEdit}
        fallback={
          <span class="text-text text-ui-sm">
            {props.minor == null ? "—" : fmtMinor(props.minor, props.currency)}
          </span>
        }
      >
        <Input
          size="form-compact"
          type="number"
          min="0"
          step={MONEY_STEP}
          value={props.minor == null ? "" : minorToInput(props.minor, props.currency)}
          onChange={(e) => props.onCommit(e.currentTarget.value)}
        />
      </Show>
    </label>
  );
}

/** The expandable payment schedule for one item. */
function PaymentPanel(props: {
  item: BudgetItemRow;
  payments: PaymentRow[];
  currency: string;
  canEdit?: boolean;
  /** Whether the payment was accepted; the form clears only then. */
  onAdd: (item: BudgetItemRow, label: string, amount: string, dueAt: string) => boolean;
  onTogglePaid: (item: BudgetItemRow, payment: PaymentRow) => void;
  onDelete: (item: BudgetItemRow, payment: PaymentRow) => void;
}) {
  const [label, setLabel] = createSignal("");
  const [amount, setAmount] = createSignal("");
  const [due, setDue] = createSignal("");
  let labelField: HTMLInputElement | undefined;
  const submit = (e: Event) => {
    e.preventDefault();
    if (!props.onAdd(props.item, label(), amount(), due())) return;
    setLabel("");
    setAmount("");
    setDue("");
  };
  /** Deleting a payment removes the row its ✕ sits in. If focus is in that
   *  row, it moves first to what follows: the next payment's box, or the label
   *  field once no payment follows. */
  const remove = (p: PaymentRow, cross: HTMLElement) => {
    const row = cross.closest("[data-payment]");
    if (row?.contains(document.activeElement)) {
      const next = row.nextElementSibling;
      const box = next?.hasAttribute("data-payment")
        ? next.querySelector<HTMLInputElement>('input[type="checkbox"]')
        : null;
      (box ?? labelField)?.focus();
    }
    props.onDelete(props.item, p);
  };
  return (
    <div class="border-border/60 ml-2 flex flex-col gap-2 border-l pl-3">
      <For each={props.payments}>
        {(p) => (
          <div data-payment class="text-ui-sm flex flex-wrap items-center gap-2">
            <Checkbox
              box="native"
              size="sm"
              aria-label={`${p.label} paid`}
              checked={p.paidAt != null}
              disabled={!props.canEdit}
              onChange={() => props.canEdit && props.onTogglePaid(props.item, p)}
            />
            {/* `wrap-anywhere`: a label may be one 80-character word, such as a
                pasted link, and the panel clips what runs past its edge. */}
            <span class="text-text min-w-0 flex-1 wrap-anywhere">
              {p.label} · {fmtMinor(p.amountMinor, props.currency)}
              <Show when={p.dueAt}>
                <span class="text-text-muted"> · due {p.dueAt}</span>
              </Show>
              <Show when={p.paidAt != null}>
                <span class="text-gold-ink"> · paid</span>
              </Show>
            </span>
            <Show when={props.canEdit}>
              <Button
                variant="bareDanger"
                type="button"
                aria-label="Delete payment"
                onClick={(e) => remove(p, e.currentTarget)}
              >
                ✕
              </Button>
            </Show>
          </div>
        )}
      </For>
      <Show when={props.canEdit}>
        <form onSubmit={submit} class="flex flex-wrap items-end gap-2">
          <Field label="Payment label" labelHidden class="w-28">
            {(field) => (
              <Input
                {...field}
                ref={labelField}
                size="form-compact"
                value={label()}
                onInput={(e) => setLabel(e.currentTarget.value)}
                placeholder="Deposit"
              />
            )}
          </Field>
          <Field label="Amount" labelHidden class="w-24">
            {(field) => (
              <Input
                {...field}
                size="form-compact"
                type="number"
                min="0"
                step={MONEY_STEP}
                value={amount()}
                onInput={(e) => setAmount(e.currentTarget.value)}
                placeholder="Amount"
              />
            )}
          </Field>
          <Field label="Due date" labelHidden>
            {(field) => (
              <Input
                {...field}
                size="form-compact"
                type="date"
                value={due()}
                onInput={(e) => setDue(e.currentTarget.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="outline" size="form">
            Add payment
          </Button>
        </form>
      </Show>
    </div>
  );
}
