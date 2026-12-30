import Button from "@cire/ui/button";
import { cardBoxClass, cardClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { Portal } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { budgetFigures, dueGroups, type LineFigures } from "../lib/budget-figures";
import {
  type BudgetExtra,
  type BudgetItemRow,
  type BudgetSnapshot,
  budgetAccessor,
  ensureBudgetLoaded,
  extraKeyOf,
  fetchBudget,
  hideExtra,
  hideLine,
  invalidateBudget,
  landBudget,
  type PaymentRow,
  paymentsByLine,
  peekCachedBudget,
  revalidateBudget,
  setCachedBudget,
  showExtra,
  showLine,
  shownExtras,
} from "../lib/budget-store";
import {
  addExtra,
  budgetKey,
  type BudgetWriter,
  dismissExtra,
  type LinePatch,
  linkLine,
  markPayment,
  patchLine,
} from "../lib/budget-writes";
import { createDayClock } from "../lib/day-clock";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { isVendorDeleted } from "../lib/deleted-vendors";
import { dueWords } from "../lib/due-dates";
import { formatMinor } from "../lib/money";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { patchBudgetTotal } from "../lib/settings-store";
import { showNewRow } from "../lib/show-new-row";
import { haptic } from "../lib/touch-feedback";
import { arrive, deleteWithUndo } from "../lib/undo-delete";
import { linesByVendor, quotesApart } from "../lib/vendor-budget";
import {
  ensureVendors,
  invalidateVendors,
  peekCachedVendors,
  type VendorRow,
  vendorsAccessor,
} from "../lib/vendors-store";
import { needsSignIn } from "../lib/wedding-read";
import {
  Bench,
  createPick,
  PickedHere,
  PickRow,
  type PickState,
  ServiceGroup,
  SidePanel,
} from "./Bench";
import BudgetDue from "./BudgetDue";
import BudgetExtras, { EXTRAS_SUB, EXTRAS_TITLE } from "./BudgetExtras";
import BudgetFigures from "./BudgetFigures";
import BudgetLine, { AddBudgetLine, type NewLine, type NewPayment } from "./BudgetLine";
import BudgetVendor from "./BudgetVendor";
import PanelLoading from "./PanelLoading";
import { QuoteDifference } from "./VendorBudget";
import { createAtLeast } from "./ViewBar";

interface BudgetViewProps {
  weddingId: string;
  /** Owner/editor may add and edit items and payments. */
  canEdit?: boolean;
  /** Owner-only: edit the overall budget cap. */
  canManage?: boolean;
  /** The wedding's plan has Vendors, so a line can name the one it is with. */
  vendorsOpen?: boolean;
}

const NEW_LINE = "new";
const EXTRAS = "extras";

interface Service {
  key: string;
  label: string;
  items: BudgetItemRow[];
}

const serviceKey = (category: string) => `service:${category}`;

function inHalves(services: Service[]): Service[][] {
  const rows = services.reduce((sum, service) => sum + service.items.length, 0);
  let seen = 0;
  const cut = services.findIndex((service) => (seen += service.items.length) >= rows / 2) + 1;
  return [services.slice(0, cut), services.slice(cut)].filter((half) => half.length > 0);
}

/**
 * The wedding's budget: what it comes to, the payments due, and every item by
 * service. An item opens to its details, beside the list or under its row.
 */
export default function BudgetView(props: BudgetViewProps) {
  const { authFetch } = useAuth();
  const snapshot = budgetAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const today = createDayClock();
  const bench = createPick();
  const pick: PickState = {
    ...bench,
    close: () => {
      bench.close();
      if (document.activeElement === document.body) addButton?.focus({ preventScroll: true });
    },
  };
  const splits = createAtLeast(92);
  let listHeading: HTMLHeadingElement | undefined;
  let addButton: HTMLButtonElement | undefined;

  const currency = () => snapshot()?.currency ?? "AUD";
  const rsvpsClosed = () => snapshot()?.rsvpsClosed ?? false;
  const money = (minor: number) => formatMinor(minor, currency(), { wholeUnits: "exact" });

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

  const patchSnap = (fold: (s: BudgetSnapshot) => BudgetSnapshot) => {
    const cached = peekCachedBudget(props.weddingId);
    if (cached) setCachedBudget(props.weddingId, fold(cached));
  };
  const land = (fold: (s: BudgetSnapshot) => BudgetSnapshot) =>
    landBudget(props.weddingId, fold, writer.reread);

  const vendors = createMemo(vendorsAccessor(props.weddingId));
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

  const vendorsById = createMemo(
    () => new Map(props.vendorsOpen ? (vendors() ?? []).map((v) => [v.id, v]) : []),
  );
  const vendorOf = (item: BudgetItemRow): VendorRow | undefined =>
    item.vendorId ? vendorsById().get(item.vendorId) : undefined;
  const linksVendors = () =>
    props.canEdit === true && props.vendorsOpen === true && snapshot()?.vendorLinks === true;
  const hangsOnVendors = createMemo(
    () =>
      props.vendorsOpen === true &&
      (snapshot()?.items ?? []).some(
        (it) => it.vendorId && it.actualMinor === null && it.quotedMinor !== null,
      ),
  );
  const vendorsUnread = () => hangsOnVendors() && vendors() === null && vendorsFailed();
  const waiting = createMemo<boolean>(
    (was = true) =>
      was && (snapshot() === null || (hangsOnVendors() && vendors() === null && !vendorsFailed())),
  );

  const linesOf = createMemo(() => linesByVendor(snapshot()));
  const quotesApartAt = (itemId: string, vendor: VendorRow) => {
    const lines = linesOf()(vendor.id);
    return lines[0]?.id === itemId ? quotesApart(vendor.quotedMinor, lines) : null;
  };

  const figures = createMemo(() => {
    const now = snapshot();
    return now && budgetFigures(now, (id) => vendorsById().get(id)?.status === "booked");
  });
  const scheduled = createMemo(() => snapshot()?.payments ?? []);
  const payments = createMemo(() => paymentsByLine(scheduled()));
  const paymentsOf = (itemId: string): PaymentRow[] => payments().get(itemId) ?? [];
  const itemById = createMemo(() => new Map((snapshot()?.items ?? []).map((it) => [it.id, it])));
  const services = createMemo(() =>
    SERVICE_CATEGORIES.map(({ key, label }): Service => ({
      key,
      label,
      items: (snapshot()?.items ?? [])
        .filter((it) => it.category === key)
        .toSorted((a, b) => a.sortOrder - b.sortOrder),
    })).filter((service) => service.items.length > 0),
  );
  const halves = createMemo(() => (splits() ? inHalves(services()) : [services()]));

  const refused = (message: string): string => {
    haptic("reject");
    return message;
  };

  const saveLine = async (itemId: string, patch: LinePatch, failed: string) => {
    haptic("commit");
    const result = await patchLine(writer, itemId, patch, failed);
    return result.ok || result.refused === null ? null : refused(result.refused);
  };

  const saveVendor = async (itemId: string, vendorId: string | null) => {
    const result = await linkLine(writer, itemId, vendorId);
    if (!result.ok) return result.refused === null ? null : refused(result.refused);
    haptic("commit");
    return null;
  };

  const saveStored = (
    itemId: string,
    patch: Partial<Pick<BudgetItemRow, "estimateMinor" | "quotedMinor" | "actualMinor" | "notes">>,
    failed: string,
  ) => {
    patchSnap((s) => ({
      ...s,
      items: s.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
    return saveLine(itemId, patch, failed);
  };

  const saveQuote = async (itemId: string, quotedMinor: number) => {
    const message = await saveStored(itemId, { quotedMinor }, "Couldn't save that amount.");
    if (message !== null) toast.error(message);
  };
  const takeQuote = (itemId: string, quotedMinor: number) => {
    void saveQuote(itemId, quotedMinor);
    flush();
    if (document.activeElement === document.body)
      pick.details
        .querySelector<HTMLElement>('[data-amount="quotedMinor"]')
        ?.focus({ preventScroll: true });
  };

  const post = (path: string, body: unknown) =>
    authFetch(apiUrl(weddingPath(props.weddingId, path)), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const openAGap = (added: BudgetItemRow) => {
    const listed = peekCachedBudget(props.weddingId)?.items ?? [];
    if (listed.length === 0 || !listHeading?.isConnected) return;
    if (listed.some((it) => it.id === added.id)) return;
    const joins = listed.some((it) => it.category === added.category);
    arrive(joins ? budgetKey(added.id) : serviceKey(added.category), "open");
  };

  const addItem = async (line: NewLine): Promise<string | null> => {
    try {
      const res = await post("/budget/items", line);
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { item } = (await res.json()) as { item: BudgetItemRow };
      openAGap(item);
      land((s) => ({ ...s, items: [...s.items.filter((it) => it.id !== item.id), item] }));
      haptic("commit");
      if (untrack(pick.id) === NEW_LINE) pick.show(item.id);
      flush();
      showNewRow(item.id);
      return null;
    } catch {
      void reload();
      return refused("Couldn't add that item.");
    }
  };

  const addPayment = async (itemId: string, payment: NewPayment): Promise<string | null> => {
    try {
      const res = await post(`/budget/items/${encodeURIComponent(itemId)}/payments`, payment);
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) throw new Error(`payment ${res.status}`);
      const { payment: added } = (await res.json()) as { payment: PaymentRow };
      land((s) => ({ ...s, payments: [...s.payments.filter((p) => p.id !== added.id), added] }));
      haptic("commit");
      return null;
    } catch {
      void reload();
      return refused("Couldn't add that payment.");
    }
  };

  const setPaid = async (payment: PaymentRow, paid: boolean) => {
    const paidAt = paid ? epochMilliseconds() : null;
    patchSnap((s) => ({
      ...s,
      payments: s.payments.map((p) => (p.id === payment.id ? { ...p, paidAt } : p)),
    }));
    flush();
    haptic("commit");
    const result = await markPayment(writer, payment, paid);
    if (result.ok || result.refused === null) return;
    toast.error(refused(result.refused));
  };

  const markPaid = (payment: PaymentRow) => {
    void setPaid(payment, true);
    toast.success(`${money(payment.amountMinor)} marked paid`, {
      action: {
        label: "Undo",
        ariaLabel: `Undo marking “${payment.label}” paid`,
        onClick: () => void setPaid(payment, false),
      },
    });
  };

  const deletePayment = async (payment: PaymentRow): Promise<string | null> => {
    const without = (s: BudgetSnapshot) => ({
      ...s,
      payments: s.payments.filter((p) => p.id !== payment.id),
    });
    patchSnap(without);
    haptic("commit");
    try {
      const path = `/budget/items/${encodeURIComponent(payment.budgetItemId)}/payments/${encodeURIComponent(payment.id)}`;
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, path)), { method: "DELETE" });
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) throw new Error(`delete payment ${res.status}`);
      land(without);
      return null;
    } catch {
      void reload();
      return refused("Couldn't delete that payment.");
    }
  };

  const deleteItem = (item: BudgetItemRow, click: MouseEvent) => {
    deleteWithUndo(
      {
        key: budgetKey(item.id),
        message: `Deleted “${item.name}”`,
        undoName: `Undo deleting “${item.name}”`,
        restored: `Restored “${item.name}”`,
        hide: () => hideLine(item.id),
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

  const extras = createMemo(() => shownExtras(props.weddingId, snapshot()));
  const offersExtras = createMemo(() => props.canEdit === true && extras().length > 0);
  const asksOf = (item: BudgetItemRow): string[] =>
    item.quotedMinor === null || item.extraKey != null
      ? []
      : extras()
          .filter((extra) => extra.category === item.category && extra.state !== "dismissed")
          .map((extra) => extra.ask);
  const openExtras = () => (untrack(pick.id) === EXTRAS ? pick.close() : pick.show(EXTRAS));

  const addCost = async (extra: BudgetExtra) => {
    const result = await addExtra(writer, extra, openAGap);
    if (result.ok) haptic("commit");
    else if (result.refused !== null) toast.error(refused(result.refused));
  };

  const dismissCost = (extra: BudgetExtra, click: MouseEvent) => {
    const { weddingId } = writer;
    deleteWithUndo(
      {
        key: extraKeyOf(weddingId, extra.key),
        message: `Dismissed “${extra.name}”`,
        undoName: `Undo dismissing “${extra.name}”`,
        restored: `Restored “${extra.name}”`,
        hide: () => hideExtra(weddingId, extra.key),
        restore: () => showExtra(weddingId, extra.key),
        commit: async ({ keepalive }) => {
          const result = await dismissExtra(writer, extra, keepalive);
          showExtra(weddingId, extra.key);
          if (!result.ok && result.refused !== null) toast.error(refused(result.refused));
        },
      },
      click,
    );
  };

  let lastTotal: ((s: BudgetSnapshot) => BudgetSnapshot) | undefined;
  const saveTotal = async (minor: number | null): Promise<string | null> => {
    const withTotal = (s: BudgetSnapshot) => ({ ...s, budgetTotalMinor: minor });
    patchSnap(withTotal);
    lastTotal = withTotal;
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/budget/total")), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetTotalMinor: minor }),
      });
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) throw new Error(`total ${res.status}`);
      land((s) => (lastTotal === withTotal ? withTotal(s) : s));
      patchBudgetTotal(props.weddingId, minor);
      haptic("commit");
      return null;
    } catch {
      void reload();
      return refused("Couldn't save the budget total.");
    }
  };

  const openGone = createMemo(() => {
    const id = pick.id();
    if (id === EXTRAS) return !offersExtras();
    return id !== null && id !== NEW_LINE && !itemById().has(id);
  });
  createEffect(openGone, (gone) => {
    if (gone)
      queueMicrotask(() => {
        if (untrack(openGone) && pick.drop()) listHeading?.focus({ preventScroll: true });
      });
  });
  const openItem = createMemo<BudgetItemRow | undefined>((was) => {
    const id = pick.id();
    return id === null || id === NEW_LINE || id === EXTRAS
      ? undefined
      : (itemById().get(id) ?? was);
  });

  const openNew = (click: MouseEvent & { pointerType?: string }) => {
    pick.toggle(NEW_LINE, click);
    if (click.detail === 0 || click.pointerType === "mouse")
      pick.details.querySelector<HTMLElement>("[data-new-line]")?.focus();
  };

  const nextOf = (item: BudgetItemRow, line: LineFigures | undefined) => {
    const next = dueGroups(paymentsOf(item.id), today())[0]?.payments[0];
    const when = dueWords(next?.dueAt ?? null, today());
    const words =
      when.text === null ? "with no date" : when.late ? `is ${when.text}` : `due ${when.text}`;
    const paidUp = line?.agreed === true && line.cost > 0 && line.paid >= line.cost;
    return paidUp ? "Paid in full" : next && `${money(next.amountMinor)} ${words}`;
  };

  const details = (item: () => BudgetItemRow) => (
    <BudgetLine
      item={item()}
      figures={figures()?.lines.get(item().id)}
      payments={paymentsOf(item().id)}
      events={snapshot()?.events}
      rsvpsClosed={rsvpsClosed()}
      currency={currency()}
      nowMs={today()}
      canEdit={props.canEdit}
      asks={asksOf(item())}
      vendor={
        <>
          <Show
            when={linksVendors()}
            fallback={
              <Show when={vendorOf(item())}>
                {(vendor) => (
                  <p class="text-text text-ui-base wrap-anywhere" data-testid="line-vendor">
                    With <bdi>{vendor().name}</bdi>
                  </p>
                )}
              </Show>
            }
          >
            <BudgetVendor
              item={item()}
              vendors={vendors()}
              vendorsFailed={vendorsFailed()}
              linkedTo={vendorOf(item())?.id ?? null}
              onSave={(vendorId) => saveVendor(item().id, vendorId)}
            />
          </Show>
          <Show when={vendorOf(item())}>
            {(vendor) => (
              <Show when={quotesApartAt(item().id, vendor())}>
                {(apart) => (
                  <QuoteDifference
                    apart={apart()}
                    currency={currency()}
                    onUse={props.canEdit ? (line, quoted) => takeQuote(line.id, quoted) : undefined}
                  />
                )}
              </Show>
            )}
          </Show>
        </>
      }
      onSave={(patch, failed) =>
        "perHead" in patch
          ? saveLine(item().id, patch, failed)
          : saveStored(item().id, patch, failed)
      }
      onAddPayment={(payment) => addPayment(item().id, payment)}
      onPaid={(payment, paid) => void setPaid(payment, paid)}
      onDeletePayment={deletePayment}
      onDelete={(click) => deleteItem(item(), click)}
    />
  );

  const row = (item: () => BudgetItemRow) => {
    const line = () => figures()?.lines.get(item().id);
    const vendor = createMemo(() => vendorOf(item())?.name);
    const next = createMemo(() => nextOf(item(), line()));
    const meta = createMemo(() =>
      vendor() || next() ? (
        <>
          <bdi>{vendor()}</bdi>
          {vendor() && next() ? " · " : ""}
          {next()}
        </>
      ) : undefined,
    );
    return (
      <PickRow
        id={item().id}
        pick={pick}
        name={item().name}
        undoKey={budgetKey(item().id)}
        meta={meta()}
        end={
          <span class="shrink-0 text-right">
            <Show when={line()?.word !== "no price yet"}>
              <span
                class={["text-ui-base block", line()?.agreed ? "text-text" : "text-text-muted"]}
              >
                {money(line()?.cost ?? 0)}
              </span>
            </Show>
            <span class="text-text-muted text-ui-sm block">{line()?.word}</span>
          </span>
        }
      />
    );
  };

  const sideTitle = () => {
    if (pick.id() === NEW_LINE) return "Add an item";
    return pick.id() === EXTRAS ? EXTRAS_TITLE : openItem()?.name;
  };
  const sideSub = () => {
    if (pick.id() === EXTRAS) return EXTRAS_SUB;
    const item = openItem();
    return item && categoryLabel(item.category);
  };

  const hasPrice = (service: Service) =>
    service.items.some((it) => figures()?.lines.get(it.id)?.word !== "no price yet");
  const serviceCost = (service: Service) =>
    service.items.reduce((sum, it) => sum + (figures()?.lines.get(it.id)?.cost ?? 0), 0);

  return (
    <div class="flex flex-col gap-6 @3xl/panel:gap-8">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>
      <Show when={snapshot() !== null} fallback={error() === null ? <PanelLoading /> : undefined}>
        <Show when={figures()}>
          {(now) => (
            <BudgetFigures
              figures={now()}
              total={snapshot()?.budgetTotalMinor ?? null}
              currency={currency()}
              waiting={waiting()}
              vendorsUnread={vendorsUnread()}
              canManage={props.canManage}
              onSaveTotal={saveTotal}
            />
          )}
        </Show>

        <Portal mount={pick.resting}>
          <BudgetDue
            payments={scheduled()}
            nameOf={(id) => itemById().get(id)?.name ?? ""}
            currency={currency()}
            nowMs={today()}
            roomy={pick.pane()}
            canEdit={props.canEdit}
            hasItems={services().length > 0}
            onPaid={markPaid}
          />
        </Portal>
        <Show when={pick.id()} keyed>
          {(id) => (
            <Portal mount={pick.details}>
              <Switch fallback={<Show when={openItem()}>{(item) => details(item)}</Show>}>
                <Match when={id === NEW_LINE}>
                  <AddBudgetLine
                    currency={currency()}
                    onAdd={addItem}
                    onExtras={offersExtras() ? openExtras : undefined}
                  />
                </Match>
                <Match when={id === EXTRAS}>
                  <BudgetExtras
                    weddingId={props.weddingId}
                    extras={extras()}
                    onAdd={addCost}
                    onDismiss={dismissCost}
                    onNoneLeft={() => pick.show(EXTRAS)}
                    onDone={pick.pane() ? undefined : pick.close}
                  />
                </Match>
              </Switch>
            </Portal>
          )}
        </Show>

        <Bench pick={pick} label="Payments and details" title={sideTitle()} sub={sideSub()}>
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <h3
              ref={(el) => (listHeading = el)}
              tabindex="-1"
              class="text-text text-ui-md rounded-ui-sm font-medium"
            >
              Where it goes
            </h3>
            <Show when={props.canEdit}>
              <Button
                variant="primary"
                size="form"
                type="button"
                data-pick={NEW_LINE}
                ref={(el) => (addButton = el)}
                aria-expanded={pick.id() === NEW_LINE ? "true" : "false"}
                onClick={openNew}
              >
                Add item
              </Button>
            </Show>
          </div>
          <div class="overflow-x-clip">
            <Reveal when={!pick.pane() && (pick.id() === NEW_LINE || pick.id() === EXTRAS)}>
              <div class="mt-3">
                <Show
                  when={pick.id() === EXTRAS}
                  fallback={
                    <div class={cardClass({ padding: "md" })}>
                      <PickedHere pick={pick} />
                    </div>
                  }
                >
                  <SidePanel
                    title={EXTRAS_TITLE}
                    sub={EXTRAS_SUB}
                    heading={(el) => (el.dataset["pick"] = EXTRAS)}
                    onClose={pick.close}
                  >
                    <PickedHere pick={pick} />
                  </SidePanel>
                </Show>
              </div>
            </Reveal>
          </div>
          <Show
            when={services().length > 0}
            fallback={
              <div class="mt-3">
                <EmptyState
                  title="No budget items yet"
                  description={
                    props.canEdit
                      ? "Add the first: the venue, the caterer, the band. Each takes an estimate now, and quotes and payments as they come."
                      : "The wedding's owners and editors add its costs here."
                  }
                  action={
                    offersExtras() ? (
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        data-pick={EXTRAS}
                        aria-expanded={pick.id() === EXTRAS ? "true" : "false"}
                        onClick={openExtras}
                      >
                        {EXTRAS_TITLE}
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            }
          >
            <div
              class={`${cardBoxClass()} bench-halves mt-3 overflow-clip`}
              data-halves={halves().length > 1 ? "" : undefined}
            >
              <For each={halves()} keyed={false}>
                {(half) => (
                  <div class="border-border/60 @container/list min-w-0 not-first:border-l">
                    <For each={half()} keyed={(service) => service.key}>
                      {(service) => (
                        <ServiceGroup
                          name={service().label}
                          rowKey={serviceKey(service().key)}
                          note={
                            <Show when={service().items.length > 1 && hasPrice(service())}>
                              <span data-testid={`budget-sum-${service().key}`}>
                                {money(serviceCost(service()))}
                              </span>
                            </Show>
                          }
                        >
                          <ul data-testid={`budget-${service().key}`}>
                            <For each={service().items} keyed={(item) => item.id}>
                              {(item) => row(item)}
                            </For>
                          </ul>
                        </ServiceGroup>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Bench>
      </Show>
    </div>
  );
}
