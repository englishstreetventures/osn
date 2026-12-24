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
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  type BudgetItemRow,
  type BudgetSnapshot,
  budgetAccessor,
  ensureBudgetLoaded,
  fetchBudget,
  hideLine,
  invalidateBudget,
  itemSpend,
  landBudget,
  lineEstimate,
  type PaymentRow,
  peekCachedBudget,
  revalidateBudget,
  setCachedBudget,
  showLine,
} from "../lib/budget-store";
import { budgetKey, type BudgetWriter, linkLine, patchLine } from "../lib/budget-writes";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { isVendorDeleted } from "../lib/deleted-vendors";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { createLinePanel } from "../lib/line-panel";
import { belowSmallestUnitError, formatMinor, minorToInput, parseMinor } from "../lib/money";
import { optionalLabel } from "../lib/optional-label";
import { categoryLabel, SERVICE_CATEGORIES, type ServiceCategory } from "../lib/service-categories";
import { patchBudgetTotal } from "../lib/settings-store";
import { sameButOrder } from "../lib/sortable-rows";
import { haptic } from "../lib/touch-feedback";
import { deleteWithUndo, isReturning, returned } from "../lib/undo-delete";
import { linesByVendor, quotesApart } from "../lib/vendor-budget";
import {
  ensureVendors,
  invalidateVendors,
  peekCachedVendors,
  type VendorRow,
  vendorsAccessor,
} from "../lib/vendors-store";
import { needsSignIn } from "../lib/wedding-read";
import { type PerHeadChange, PerHeadPanel, PerHeadSummary } from "./BudgetPerHead";
import BudgetVendor from "./BudgetVendor";
import ReorderControls from "./ReorderControls";
import { QuoteDifference } from "./VendorBudget";

const SUMMARY_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-center justify-between gap-4`;

interface BudgetViewProps {
  weddingId: string;
  /** Owner/editor may add/edit items + payments and reorder. */
  canEdit?: boolean;
  /** Owner-only: edit the overall budget cap. */
  canManage?: boolean;
  /** The wedding's plan has Vendors, so a line can name the one it is with. */
  vendorsOpen?: boolean;
}

const fmtMinor = (minor: number, currency: string): string => formatMinor(minor, currency);

const MONEY_STEP = "any";

const NO_ITEMS: BudgetItemRow[] = [];

const sameRows = <T,>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((row, k) => row === b[k]);

const READ_LIVE = ["vendorId", "updatedAt"] as const;

export default function BudgetView(props: BudgetViewProps) {
  const { authFetch } = useAuth();
  const snapshot = budgetAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const [newCategory, setNewCategory] = createSignal<ServiceCategory>(SERVICE_CATEGORIES[0]!.key);
  const [newName, setNewName] = createSignal("");
  const [newEstimate, setNewEstimate] = createSignal("");
  const [newPerHead, setNewPerHead] = createSignal(false);
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const [perHeadOpen, setPerHeadOpen] = createSignal<string | null>(null);
  let root!: HTMLDivElement;

  const currency = () => snapshot()?.currency ?? "AUD";
  const rsvpsClosed = () => snapshot()?.rsvpsClosed ?? false;
  const weddingEvents = () => snapshot()?.events ?? [];
  const perHeadSupported = () => snapshot()?.events !== undefined;

  const load = () => fetchBudget(props.weddingId, authFetch);

  onSettled(() => {
    revalidateBudget(props.weddingId, load).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't load your budget. Refresh to try again.");
    });
  });

  const reload = async () => {
    invalidateBudget(props.weddingId);
    try {
      await ensureBudgetLoaded(props.weddingId, load);
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't refresh your budget.");
    }
  };

  const writer: BudgetWriter = {
    weddingId: untrack(() => props.weddingId),
    authFetch,
    reread: () => void reload(),
  };

  const vendors = createMemo(vendorsAccessor(props.weddingId));
  const vendorOf = (itemId: string) => {
    const vendorId = snapshot()?.items.find((it) => it.id === itemId)?.vendorId;
    return props.vendorsOpen && vendorId ? vendors()?.find((v) => v.id === vendorId) : undefined;
  };
  const [vendorsFailed, setVendorsFailed] = createSignal(false);
  const readVendors = () => {
    ensureVendors(props.weddingId, authFetch).catch((err: unknown) => {
      if (needsSignIn(err)) return redirectToLogin();
      setVendorsFailed(true);
    });
  };
  onSettled(() => {
    if (props.vendorsOpen) readVendors();
  });
  const unknownVendor = createMemo(() => {
    const known = peekCachedVendors(props.weddingId);
    if (!props.vendorsOpen || vendors() === null || known === null) return false;
    return (snapshot()?.items ?? []).some(
      (it) =>
        it.vendorId && !isVendorDeleted(it.vendorId) && !known.some((v) => v.id === it.vendorId),
    );
  });
  let readAgain = false;
  createEffect(unknownVendor, (unknown) => {
    if (!unknown || readAgain) return;
    readAgain = true;
    invalidateVendors(props.weddingId);
    readVendors();
  });

  const vendorPanel = createLinePanel((itemId) =>
    root.querySelector<HTMLElement>(`[data-line-vendor-toggle="${CSS.escape(itemId)}"]`),
  );
  const linksVendors = () =>
    props.canEdit === true && props.vendorsOpen === true && snapshot()?.vendorLinks === true;
  const [pickedVendor, setPickedVendor] = createSignal<string | null>(null);
  const toggleVendor = (itemId: string) => {
    if (vendorPanel.isOpen(itemId)) return vendorPanel.close();
    setPickedVendor(null);
    vendorPanel.show(itemId);
  };
  const saveVendor = (itemId: string, vendorId: string | null) =>
    vendorPanel.run({
      row: itemId,
      as: "choose",
      closes: true,
      send: () => linkLine(writer, itemId, vendorId),
    });
  const linesOf = createMemo(() => linesByVendor(snapshot()));
  const quotesApartAt = (itemId: string, vendor: VendorRow) => {
    const lines = linesOf()(vendor.id);
    return lines[0]?.id === itemId ? quotesApart(vendor.quotedMinor, lines) : null;
  };
  const takeQuote = (itemId: string, quotedMinor: number) => {
    setError(null);
    void saveMoney(itemId, "quotedMinor", quotedMinor);
    flush();
    if (document.activeElement === document.body)
      root
        .querySelector<HTMLElement>(`[data-line-vendor-toggle="${CSS.escape(itemId)}"]`)
        ?.focus({ preventScroll: true });
  };

  const patchSnap = (fn: (s: BudgetSnapshot) => BudgetSnapshot) => {
    const cur = peekCachedBudget(props.weddingId);
    if (cur) setCachedBudget(props.weddingId, fn(cur));
  };
  const land = (fold: (s: BudgetSnapshot) => BudgetSnapshot) =>
    landBudget(props.weddingId, fold, writer.reread);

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

  const addItem = async (e: Event) => {
    e.preventDefault();
    const name = newName().trim();
    if (!name) return;
    setError(null);
    const perHead = newPerHead() && perHeadSupported();
    const raw = newEstimate().trim();
    const minor = raw === "" ? null : parseMinor(raw, currency());
    if (perHead && minor === null) {
      haptic("reject");
      setError("A per-head line needs a price per head.");
      return;
    }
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
      land((s) => ({ ...s, items: [...s.items.filter((it) => it.id !== item.id), item] }));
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
    const minor = raw.trim() === "" ? null : parseMinor(raw, currency());
    if (raw.trim() !== "" && minor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(raw, currency()) ?? "Amounts must be positive.");
      return;
    }
    await saveMoney(item.id, field, minor);
  };

  const saveMoney = async (
    itemId: string,
    field: "estimateMinor" | "quotedMinor" | "actualMinor",
    minor: number | null,
  ) => {
    patchSnap((s) => ({
      ...s,
      items: s.items.map((it) => (it.id === itemId ? { ...it, [field]: minor } : it)),
    }));
    haptic("commit");
    const result = await patchLine(
      writer,
      itemId,
      { [field]: minor },
      "Couldn't save that amount.",
    );
    if (result.ok || result.refused === null) return;
    haptic("reject");
    setError(result.refused);
  };

  const patchPerHead = async (
    item: BudgetItemRow,
    patch: { perHead: PerHeadChange | null; estimateMinor?: number | null },
    failure: string,
  ) => {
    const result = await patchLine(writer, item.id, patch, failure);
    if (result.ok) {
      closePerHead(item.id);
      haptic("commit");
      return;
    }
    if (result.refused === null) return;
    haptic("reject");
    setError(result.refused);
  };

  const closePerHead = (itemId: string) => {
    setPerHeadOpen(null);
    flush();
    if (document.activeElement !== document.body) return;
    root.querySelector<HTMLElement>(`[data-per-head-toggle="${CSS.escape(itemId)}"]`)?.focus();
  };

  const savePerHead = (item: BudgetItemRow, perHead: PerHeadChange) =>
    patchPerHead(item, { perHead }, "Couldn't save the price per head.");

  const useFixedAmount = (item: BudgetItemRow) =>
    patchPerHead(
      item,
      { perHead: null, estimateMinor: lineEstimate(item, rsvpsClosed()) },
      "Couldn't switch that line to a fixed amount.",
    );

  const deleteItem = (item: BudgetItemRow, click: MouseEvent) => {
    deleteWithUndo(
      {
        key: budgetKey(item.id),
        message: `Deleted “${item.name}”`,
        undoName: `Undo deleting “${item.name}”`,
        restored: `Restored “${item.name}”`,
        hide: () => {
          vendorPanel.drop(item.id);
          hideLine(item.id);
        },
        restore: () => {
          showLine(item.id);
          if (peekCachedBudget(props.weddingId) === null) void reload();
        },
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(
              apiUrl(weddingPath(props.weddingId, `/budget/items/${encodeURIComponent(item.id)}`)),
              { method: "DELETE", keepalive },
            );
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            showLine(item.id);
            refuseDelete(
              "Couldn't delete that item.",
              `Couldn't delete “${item.name}”. It is back in the budget.`,
            );
            void reload();
          }
        },
      },
      click,
    );
  };

  const lastMove = new Map<ServiceCategory, string[]>();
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
    const inOrder = (s: BudgetSnapshot) => ({
      ...s,
      items: s.items.map((it) => {
        const next = it.category === category ? bySort.get(it.id) : undefined;
        return next === undefined || next === it.sortOrder ? it : { ...it, sortOrder: next };
      }),
    });
    patchSnap(inOrder);
    lastMove.set(category, orderedIds);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/items/reorder")), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, orderedIds }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`reorder ${res.status}`);
      land((s) => (lastMove.get(category) === orderedIds ? inOrder(s) : s));
    } catch {
      haptic("reject");
      setError("Couldn't save the new order.");
      onFailure();
      void reload();
    }
  };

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
      land((s) => ({
        ...s,
        payments: [...s.payments.filter((p) => p.id !== payment.id), payment],
      }));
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
      land((s) => ({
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
    const without = (s: BudgetSnapshot) => ({
      ...s,
      payments: s.payments.filter((p) => p.id !== payment.id),
    });
    patchSnap(without);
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
      land(without);
    } catch {
      haptic("reject");
      setError("Couldn't delete that payment.");
      void reload();
    }
  };

  const [capDraft, setCapDraft] = createSignal<string | null>(null);
  let lastCap: ((s: BudgetSnapshot) => BudgetSnapshot) | undefined;
  const saveCap = async () => {
    const draft = capDraft();
    if (draft == null) return;
    const minor = draft.trim() === "" ? null : parseMinor(draft, currency());
    if (draft.trim() !== "" && minor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(draft, currency()) ?? "Budget must be a positive amount.");
      return;
    }
    const withCap = (s: BudgetSnapshot) => ({ ...s, budgetTotalMinor: minor });
    patchSnap(withCap);
    lastCap = withCap;
    setCapDraft(null);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/total")), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetTotalMinor: minor }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`cap ${res.status}`);
      land((s) => (lastCap === withCap ? withCap(s) : s));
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
                              const row = createMemo(() => itemById().get(id), {
                                equals: (a, b) => sameButOrder(a, b, READ_LIVE),
                              });
                              return (
                                <Show when={row()} keyed>
                                  {(item) => {
                                    const sortable = createSortable(item.id);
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
                                        <div class="flex flex-wrap items-center gap-3 py-1 pr-1">
                                          <Show when={props.canEdit}>
                                            <ReorderControls
                                              sortable={sortable}
                                              item={sortableItem}
                                            />
                                          </Show>
                                          <span class="text-text text-ui-base min-w-32 flex-1 wrap-anywhere">
                                            {item.name}
                                          </span>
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
                                          <div class="flex flex-wrap items-center gap-3">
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
                                            <Show when={linksVendors()}>
                                              <Button
                                                data-line-vendor-toggle={item.id}
                                                variant="bare"
                                                type="button"
                                                aria-label={`Vendor for ${item.name}`}
                                                aria-expanded={
                                                  vendorPanel.isOpen(item.id) ? "true" : "false"
                                                }
                                                onClick={() => toggleVendor(item.id)}
                                              >
                                                vendor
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
                                        <Show when={vendorOf(item.id)}>
                                          {(vendor) => (
                                            <div class="flex flex-col gap-1 py-1 pr-1">
                                              <p
                                                class="text-text-muted text-ui-sm wrap-anywhere"
                                                data-testid="line-vendor"
                                              >
                                                With {vendor().name}
                                              </p>
                                              <Show when={quotesApartAt(item.id, vendor())}>
                                                {(apart) => (
                                                  <QuoteDifference
                                                    apart={apart()}
                                                    currency={currency()}
                                                    onUse={
                                                      props.canEdit
                                                        ? (line, quoted) =>
                                                            takeQuote(line.id, quoted)
                                                        : undefined
                                                    }
                                                  />
                                                )}
                                              </Show>
                                            </div>
                                          )}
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
                                        <Show when={linksVendors()}>
                                          <Reveal when={vendorPanel.isOpen(item.id)}>
                                            <div class="py-1 pr-1">
                                              <BudgetVendor
                                                item={item}
                                                vendors={vendors()}
                                                vendorsFailed={vendorsFailed()}
                                                linkedTo={vendorOf(item.id)?.id ?? null}
                                                picked={pickedVendor()}
                                                onPick={setPickedVendor}
                                                busy={vendorPanel.busy()}
                                                saving={vendorPanel.out(item.id) !== null}
                                                refusal={vendorPanel.refusal()}
                                                onSave={(vendorId) =>
                                                  void saveVendor(item.id, vendorId)
                                                }
                                                onCancel={vendorPanel.close}
                                              />
                                            </div>
                                          </Reveal>
                                        </Show>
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

function PaymentPanel(props: {
  item: BudgetItemRow;
  payments: PaymentRow[];
  currency: string;
  canEdit?: boolean;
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
