import Button, { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestSlot,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  type Id,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { Portal } from "@solidjs/web";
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
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { ROW_FORM_CLASS } from "../lib/form-field";
import {
  type GiftKind,
  giftKindOf,
  type GiftPatch,
  type GiftRefusal,
  type NewGift,
} from "../lib/gift-fields";
import { createLinkPreviews, isHttpsUrl } from "../lib/link-preview";
import { formatMinor, formatMinorPair } from "../lib/money";
import { CIRE_MARKETING_URL } from "../lib/osn";
import {
  ensureRegistryLoaded,
  type GiftLogEntry,
  type GiftLogPage,
  type GiftNoteView,
  invalidateRegistry,
  isGroupGift,
  type MoneyGiftsBlock,
  peekCachedRegistry,
  registryAccessor,
  type RegistryItem,
  type RegistrySnapshot,
  setCachedRegistry,
  stillWanted,
} from "../lib/registry-store";
import { sameButOrder } from "../lib/sortable-rows";
import { haptic } from "../lib/touch-feedback";
import {
  deleteWithUndo,
  isDeleting,
  isPendingDelete,
  isReturning,
  returned,
} from "../lib/undo-delete";
import { Bench, createPick, PickedHere, SidePanel } from "./Bench";
import { CsvExportButton } from "./CsvExportButton";
import { LinkPill } from "./LinkPill";
import RegistryAddForm, { type AddRefusal } from "./RegistryAddForm";
import RegistryEditForm from "./RegistryEditForm";
import ReorderControls from "./ReorderControls";
import { createPane, useViewBar, ViewBar } from "./ViewBar";

const giftKey = (itemId: string) => `gift:${itemId}`;

const RECORD_CLASS = `${cardClass({ padding: "sm" })} gap-2`;
const CASH_CLASS = `${cardClass({ padding: "sm" })} gap-1`;

interface RegistryViewProps {
  weddingId: string;
  /** Which sub-view this instance is: the gift list the couple authors, or the
   *  log of what guests have actually claimed and sent. Both read ONE snapshot,
   *  so switching between them costs no fetch. */
  view: "list" | "gifts";
  /** Owner/editor may add, edit, reorder and delete items, and mark a gift
   *  thanked. A viewer reads both sub-views and writes nothing. */
  canEdit?: boolean;
  /** True for an owner. The gift-log CSV is owner-only (`weddingOwner()`), so
   *  the download is offered to owners alone. Absent reads as not an owner. */
  canManage?: boolean;
  /** The wedding's slug, used to name the downloaded gift-log CSV. Passed in
   *  rather than read from the snapshot so the filename is right on the first
   *  click, before the registry has loaded. */
  weddingSlug: string;
}

function giftStatus(gift: GiftLogEntry) {
  if (gift.kind === "claim") {
    switch (gift.status) {
      case "reserved":
        return { label: "Promised", gone: false };
      case "purchased":
        return { label: "Bought", gone: false };
      case "released":
        return { label: "No longer coming", gone: true };
    }
  } else {
    switch (gift.status) {
      case "pending":
        return { label: "Not cleared yet", gone: false };
      case "succeeded":
        return { label: "Received", gone: false };
      case "refunded":
        return { label: "Refunded", gone: true };
      case "disputed":
        return { label: "Payment disputed", gone: true };
      case "failed":
        return { label: "Didn't go through", gone: true };
    }
  }
  return { label: gift.status, gone: false };
}

function sameRow(a: RegistryItem | undefined, b: RegistryItem | undefined): boolean {
  if (!sameButOrder(a, b, ["raised"])) return false;
  const x = a?.raised;
  const y = b?.raised;
  if (x === y) return true;
  if (!x || !y) return false;
  return (
    x.raisedMinor === y.raisedMinor &&
    x.giftCount === y.giftCount &&
    x.otherCurrencyCount === y.otherCurrencyCount
  );
}

function GroupGiftStatus(props: {
  item: RegistryItem;
  currency: string;
  swept: boolean;
  tag?: boolean;
}) {
  const status = createMemo(() => groupGiftStatus(props.item, props.currency, props.swept));
  return (
    <>
      <Show when={props.tag !== false}>
        <Chip treatment="tag">Group gift</Chip>
      </Show>
      <Show when={status().figure}>
        {(figure) => <span class="text-text-muted text-ui-sm">{figure()}</span>}
      </Show>
      <Show when={status().toGo}>
        {(toGo) => <span class="text-text-muted text-ui-sm">{toGo()}</span>}
      </Show>
      <Show when={status().state}>
        {(state) => (
          <Chip treatment="tag" tone="success">
            {state()}
          </Chip>
        )}
      </Show>
    </>
  );
}

const SUMMARY_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

function fundsHiddenWords(
  reason: MoneyGiftsBlock | null | undefined,
  currency: string,
  what: string,
): string {
  switch (reason) {
    case "payments_unavailable":
      return `Guests can’t see your ${what}: money gifts aren’t available on this site yet.`;
    case "stripe_not_ready":
      return `Guests see your ${what} only once Stripe can take payments for you and money gifts are on. Both are in the Settings tab.`;
    case "stripe_currency_unknown":
      return `Guests can’t see your ${what} until Stripe says which currency your account pays out in.`;
    case "currency_mismatch":
      return `Guests can’t see your ${what}: your Stripe account pays out in a currency other than ${currency}, the one every gift is charged in.`;
    case "cash_gifts_off":
      return `Guests see your ${what} only while money gifts are on. Turn them on in the Settings tab.`;
    case "not_offered":
      return `Guests can’t see your ${what} right now. Anyone who can edit the gift list can see why in the Settings tab.`;
    default:
      return `Guests can’t see your ${what} right now.`;
  }
}

function groupGiftStatus(item: RegistryItem, currency: string, swept: boolean) {
  const target = item.targetMinor;
  const raised = item.raised;
  if (target == null) return { figure: null, toGo: null, state: null };
  if (swept || !raised) {
    return { figure: `Target ${formatMinor(target, currency)}`, toGo: null, state: null };
  }
  const given = formatMinor(raised.raisedMinor, currency);
  const count =
    raised.giftCount === 0
      ? ""
      : ` · ${raised.giftCount} ${raised.giftCount === 1 ? "gift" : "gifts"}`;
  const other =
    raised.otherCurrencyCount === 0
      ? ""
      : ` · ${raised.otherCurrencyCount} more in another currency, not added in`;
  const figure = `${given} of ${formatMinor(target, currency)}${count}${other}`;
  if (raised.raisedMinor < target) {
    return {
      figure,
      toGo: `${formatMinor(target - raised.raisedMinor, currency)} to go`,
      state: null,
    };
  }
  return {
    figure,
    toGo: null,
    state: raised.raisedMinor === target ? "Target reached" : "Past target",
  };
}

/**
 * The gift registry — the couple's list, and the log of gifts against it.
 *
 * Guest-authored text (`note`, `displayName`, and the household's `familyName`)
 * is rendered through Solid's `{expr}` interpolation ONLY, which builds a text
 * node. No `innerHTML`, no markdown pass: a guest writes the note and the
 * couple reads it in an authenticated portal, so any HTML path here is stored
 * XSS against the account that owns the wedding.
 */

export default function RegistryView(props: RegistryViewProps) {
  const { authFetch } = useAuth();
  const snapshot = registryAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const [loadingMore, setLoadingMore] = createSignal(false);

  const registryUrl = () => apiUrl(weddingPath(props.weddingId, "/registry"));
  const giftsUrl = (offset: number) =>
    apiUrl(weddingPath(props.weddingId, `/registry/gifts?offset=${offset}`));
  const itemsUrl = () => apiUrl(weddingPath(props.weddingId, "/registry/items"));
  const itemUrl = (itemId: string) => `${itemsUrl()}/${encodeURIComponent(itemId)}`;

  const previews = createLinkPreviews((link) =>
    authFetch(apiUrl(weddingPath(props.weddingId, "/registry/link-preview")), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: link }),
    }),
  );
  const load = async (): Promise<RegistrySnapshot> => {
    const res = await authFetch(registryUrl());
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthorised");
    }
    if (!res.ok) throw new Error(`Failed to load registry (${res.status})`);
    const snap = (await res.json()) as RegistrySnapshot;
    return { ...snap, items: snap.items.filter((it) => !isPendingDelete(giftKey(it.id))) };
  };

  onSettled(() => {
    ensureRegistryLoaded(props.weddingId, load).catch((err) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Couldn't load your registry. Refresh to try again.");
    });
  });

  const reload = async () => {
    invalidateRegistry(props.weddingId);
    try {
      await ensureRegistryLoaded(props.weddingId, load);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Couldn't refresh your registry.");
    }
  };

  const patchSnap = (fn: (s: RegistrySnapshot) => RegistrySnapshot) => {
    const cur = peekCachedRegistry(props.weddingId);
    if (cur) setCachedRegistry(props.weddingId, fn(cur));
  };

  const currency = createMemo(() => snapshot()?.currency ?? "AUD");

  const unsortedItems = createMemo(() => snapshot()?.items ?? []);
  const items = createMemo(() => unsortedItems().toSorted((a, b) => a.sortOrder - b.sortOrder));

  const gifts = createMemo(() => snapshot()?.gifts ?? []);

  const itemIds = createMemo(() => items().map((it) => it.id));
  const itemById = createMemo(() => new Map(items().map((it) => [it.id, it])));
  const itemCount = createMemo(() => items().length);
  const moneyBlock = () => snapshot()?.settings.moneyGiftsBlockedBy;
  const hasFund = createMemo(() => items().some((it) => it.kind === "cash_fund"));
  const hiddenWhat = createMemo(() => {
    const groups = items().some(isGroupGift);
    const plain = items().some((it) => it.kind === "cash_fund" && !isGroupGift(it));
    if (groups && plain) return "cash funds and group gifts";
    return groups ? "group gifts" : "cash funds";
  });
  const fundsHidden = () => moneyBlock() !== null && hasFund();
  const swept = createMemo(() => (snapshot()?.giftSummary ?? null) !== null);
  const groupGifts = createMemo(() => items().filter(isGroupGift));

  const itemWriteRefusal = async (res: Response, kind: GiftKind): Promise<string> => {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    if (body?.error === "invalid_item_fields") {
      if (kind === "group_gift") {
        return "A group gift takes a name, a target, a description and a picture, and nothing else.";
      }
      return kind === "cash_fund"
        ? "A cash fund takes a name, a goal, a description and a picture, and nothing else."
        : "A gift to reserve has no goal. Refresh and try again.";
    }
    if (kind === "group_gift") return "Check the group gift’s name and target.";
    return kind === "cash_fund"
      ? "Check the fund’s name and goal."
      : "A link must be a full https:// address.";
  };

  const addGift = async (gift: NewGift, kind: GiftKind): Promise<AddRefusal | null> => {
    setError(null);
    try {
      const res = await authFetch(itemsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(gift),
      });
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (res.status === 409) {
        return { why: "Your gift list is full — remove something before adding more." };
      }
      if (res.status === 400) return { why: await itemWriteRefusal(res, kind) };
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { item } = (await res.json()) as { item: RegistryItem };
      if (kind !== "product" && giftKindOf(item) !== kind) {
        const removed = await authFetch(itemUrl(item.id), { method: "DELETE" }).catch(() => null);
        const what = kind === "group_gift" ? "Group gifts" : "Cash funds";
        if (removed?.ok) {
          return { why: `${what} aren’t available yet. Try again in a few minutes.` };
        }
        const savedAs = item.kind === "cash_fund" ? "a cash fund" : "a gift guests can reserve";
        void reload();
        return {
          why: `${what} aren’t available yet, and “${item.title}” was saved as ${savedAs}. Remove it from your list.`,
          landed: true,
        };
      }
      patchSnap((snap) => ({ ...snap, items: [...snap.items, item] }));
      haptic("commit");
      return null;
    } catch {
      void reload();
      return { why: null };
    }
  };

  const saveGift = async (item: RegistryItem, patch: GiftPatch): Promise<GiftRefusal | null> => {
    setError(null);
    try {
      const res = await authFetch(itemUrl(item.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (res.status === 400) {
        void reload();
        return { why: await itemWriteRefusal(res, giftKindOf(item)) };
      }
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const { item: updated } = (await res.json()) as { item: RegistryItem };
      patchSnap((snap) => ({
        ...snap,
        items: snap.items.map((x) => (x.id === updated.id ? updated : x)),
      }));
      haptic("commit");
      return null;
    } catch {
      void reload();
      return { why: null };
    }
  };

  const bar = useViewBar();
  const hasRoom = createPane();
  const [adding, setAdding] = createSignal(false);
  let addHeading!: HTMLHeadingElement;
  let addButton: HTMLButtonElement | undefined;
  let list: HTMLUListElement | undefined;
  let hasNewWords = false;
  let hasEditWords = false;

  const pick = createPick({
    roomy: () => hasRoom() && props.canEdit === true,
    landing: (held) => {
      setAdding(held === pick.resting || hasNewWords);
      flush();
    },
  });
  const openAdd = () => {
    setAdding(true);
    flush();
    addHeading.focus();
  };
  const closeAdd = () => {
    setAdding(false);
    flush();
    addButton?.focus({ preventScroll: true });
  };
  const wasEditor = createMemo<boolean>((was = false) => was || props.canEdit === true);

  const openGone = createMemo(() => {
    const id = pick.id();
    return id !== null && !itemById().has(id);
  });
  const openItem = createMemo<RegistryItem | undefined>((was) => {
    const id = pick.id();
    return id === null ? undefined : (itemById().get(id) ?? was);
  });
  const dropGone = () => {
    if (!openGone()) return;
    const gone = openItem();
    if (gone && hasEditWords && !isDeleting(giftKey(gone.id))) {
      toast.error(
        `“${gone.title}” is no longer on the gift list, so your changes to it were not saved.`,
      );
    }
    pick.drop();
  };
  createEffect(openGone, (gone) => {
    if (gone) queueMicrotask(() => untrack(dropGone));
  });

  const closeSaved = (id: string) => {
    pick.drop();
    if (document.activeElement !== document.body) return;
    list
      ?.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true });
  };

  createEffect(
    () => props.canEdit === true,
    (may) => {
      if (may) return;
      const open = untrack(openItem);
      const lost = [
        open && hasEditWords ? `Your changes to “${open.title}” were not saved.` : null,
        hasNewWords ? "The gift you were adding was not saved." : null,
      ].filter((words) => words !== null);
      if (lost.length > 0) {
        toast.error(`${lost.join(" ")} You don't have permission to change the gift list.`);
      }
      pick.drop();
    },
    { defer: true },
  );

  const deleteItem = (item: RegistryItem, click: MouseEvent) => {
    const kept = peekCachedRegistry(props.weddingId)?.items.find((x) => x.id === item.id) ?? item;
    const drop = () => patchSnap((s) => ({ ...s, items: s.items.filter((x) => x.id !== item.id) }));
    deleteWithUndo(
      {
        key: giftKey(item.id),
        message: `Removed “${item.title}”`,
        undoName: `Undo removing “${item.title}”`,
        restored: `Restored “${item.title}”`,
        hide: drop,
        restore: () =>
          patchSnap((s) =>
            s.items.some((x) => x.id === item.id) ? s : { ...s, items: [...s.items, kept] },
          ),
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(itemUrl(item.id), { method: "DELETE", keepalive });
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
            drop();
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            refuseDelete(
              "Couldn't remove that gift.",
              `Couldn't remove “${item.title}”. It is back on the gift list.`,
            );
            void reload();
          }
        },
      },
      click,
    );
  };

  const move = async (from: number, to: number) => {
    const ordered = items();
    if (from === to || to < 0 || to >= ordered.length) return;

    const reordered = [...ordered];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    const orderedIds = reordered.map((it) => it.id);
    const bySort = new Map(orderedIds.map((id, i) => [id, i]));
    patchSnap((s) => ({
      ...s,
      items: s.items.map((it) => {
        const next = bySort.get(it.id) ?? it.sortOrder;
        return next === it.sortOrder ? it : { ...it, sortOrder: next };
      }),
    }));
    try {
      const res = await authFetch(`${itemsUrl()}/reorder`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`reorder ${res.status}`);
    } catch {
      haptic("reject");
      setError("Couldn't save the new order.");
      reorder.clearAnnouncement();
      void reload();
    }
  };

  const reorder = createSortableList({
    ids: itemIds,
    labelFor: (id: Id) => untrack(() => itemById().get(String(id))?.title) ?? "gift",
    noun: "gift",
    across: true,
    onMove: (from, to) => void move(from, to),
    onPhase: (phase) => haptic(phase),
  });

  const giftFrom = (gift: GiftLogEntry): string => gift.displayName ?? gift.familyName;

  const giftSummary = createMemo(() => snapshot()?.giftSummary ?? null);

  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  const summaryDate = (iso: string): string =>
    SUMMARY_DATE_FORMAT.format(isoToEpochMilliseconds(`${iso}T00:00:00Z`));

  const coupleCurrency = createMemo(() => (snapshot()?.currency ?? "").toUpperCase());

  const summaryBand = createMemo(() => {
    const summary = giftSummary();
    if (!summary) return null;
    const couple = coupleCurrency();
    const ours = (code: string) => code.toUpperCase() === couple;
    const { count, totals } = summary.contributions;
    const listed = summary.contributions.gifts ?? [];
    return {
      summary,
      couple,
      sweptOn: summaryDate(summary.sweptOn),
      firstGiftOn: summaryDate(summary.firstGiftOn),
      lastGiftOn: summaryDate(summary.lastGiftOn),
      claimsTotal: summary.claims.reserved + summary.claims.purchased,
      oursTotal: totals.find((t) => ours(t.currency)) ?? null,
      otherTotals: totals.filter((t) => !ours(t.currency)),
      gifts: listed.map((g) => ({
        on: summaryDate(g.on),
        amount: formatMinor(g.amountMinor, g.currency),
        otherCurrency: ours(g.currency) ? null : g.currency,
      })),
      unlisted: Math.max(0, count - listed.length),
    };
  });

  const giftsIn = (total: { currency: string; count?: number }): string =>
    total.count === undefined
      ? `in ${total.currency}`
      : `${plural(total.count, "cash gift", "cash gifts")} in ${total.currency}`;

  const giftMoney = (gift: GiftLogEntry) =>
    formatMinorPair(
      { minor: gift.amountMinor ?? 0, currency: gift.currency ?? currency() },
      gift.primaryAmountMinor != null && gift.primaryCurrency != null
        ? { minor: gift.primaryAmountMinor, currency: gift.primaryCurrency }
        : null,
    );

  let giftList: HTMLUListElement | undefined;
  const refocus = (gift: GiftLogEntry, control: "note" | "thanked") => {
    flush();
    const key = `${gift.kind}:${gift.id}`;
    const buttons = giftList?.querySelectorAll<HTMLElement>(`[data-gift-control="${control}"]`);
    for (const el of buttons ?? []) {
      if (el.dataset.gift === key) return el.focus();
    }
  };

  const toggleThanked = async (gift: GiftLogEntry) => {
    const thanked = gift.thankedAt == null;
    const at = thanked ? epochMilliseconds() : null;
    patchSnap((s) => ({
      ...s,
      gifts: s.gifts.map((g) =>
        g.kind === gift.kind && g.id === gift.id ? { ...g, thankedAt: at } : g,
      ),
    }));
    refocus(gift, "thanked");
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/registry/gifts/${encodeURIComponent(gift.kind)}/${encodeURIComponent(gift.id)}/thanked`,
          ),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ thanked }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`thanked ${res.status}`);
    } catch {
      haptic("reject");
      setError("Couldn't save that thank-you.");
      void reload();
    }
  };

  const setNoteHidden = async (gift: GiftLogEntry, hidden: boolean) => {
    const patchNote = (view: GiftNoteView) =>
      patchSnap((s) => ({
        ...s,
        gifts: s.gifts.map((g) =>
          g.kind === gift.kind && g.id === gift.id ? { ...g, ...view } : g,
        ),
      }));
    if (hidden) {
      patchNote({ note: null, noteHidden: true });
      refocus(gift, "note");
    }
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/registry/gifts/${encodeURIComponent(
              gift.kind,
            )}/${encodeURIComponent(gift.id)}/note-hidden`,
          ),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hidden }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`note-hidden ${res.status}`);
      const view = (await res.json()) as GiftNoteView;
      if (!hidden || view.note !== null || !view.noteHidden) {
        patchNote({ note: view.note, noteHidden: view.noteHidden });
        refocus(gift, "note");
      }
    } catch {
      haptic("reject");
      setError(hidden ? "Couldn't hide that note." : "Couldn't show that note again.");
      void reload();
    }
  };

  const loadMoreGifts = async () => {
    const cur = peekCachedRegistry(props.weddingId);
    if (!cur || loadingMore()) return;
    setLoadingMore(true);
    try {
      const res = await authFetch(giftsUrl(cur.gifts.length));
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`gifts ${res.status}`);
      const next = (await res.json()) as GiftLogPage;
      patchSnap((s) => ({
        ...s,
        gifts: [...s.gifts, ...next.gifts],
        giftsHasMore: next.giftsHasMore,
      }));
    } catch {
      haptic("reject");
      setError("Couldn't load more gifts.");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div class="flex flex-col gap-6 print:[&_[data-bench-side]]:hidden">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <Show when={props.view === "list"}>
        <Show when={wasEditor()}>
          <Portal mount={pick.resting}>
            <div class="print:hidden">
              <SidePanel
                title="Add a gift"
                heading={(el) => (addHeading = el)}
                onClose={bar && !pick.pane() ? closeAdd : undefined}
              >
                <RegistryAddForm
                  weddingId={props.weddingId}
                  currency={currency()}
                  previews={previews}
                  onAdd={addGift}
                  onMissed={setError}
                  onBegun={(begun) => {
                    hasNewWords = begun;
                  }}
                />
              </SidePanel>
            </div>
          </Portal>
        </Show>
        <Show when={pick.id()} keyed>
          {(id) => (
            <Portal mount={pick.details}>
              <Show when={openItem()}>
                {(item) => (
                  <RegistryEditForm
                    weddingId={props.weddingId}
                    item={item()}
                    currency={currency()}
                    previews={previews}
                    class={
                      pick.pane()
                        ? "flex flex-wrap items-start gap-3"
                        : `${ROW_FORM_CLASS} print:hidden`
                    }
                    onSave={(patch) => saveGift(item(), patch)}
                    onSaved={() => closeSaved(id)}
                    onCancel={pick.close}
                    onMissed={setError}
                    onBegun={(begun) => {
                      hasEditWords = begun;
                    }}
                  />
                )}
              </Show>
            </Portal>
          )}
        </Show>
        <Show when={bar && props.canEdit && !pick.pane()}>
          <ViewBar slot="end">
            <Button
              ref={(el) => (addButton = el)}
              variant="outline"
              size="sm"
              type="button"
              onClick={openAdd}
            >
              Add a gift
            </Button>
          </ViewBar>
        </Show>

        <Bench
          pick={pick}
          label="Add and edit gifts"
          title={openItem()?.title}
          rests={props.canEdit === true && (adding() || !bar)}
        >
          <div class="flex flex-col gap-4">
            <Show when={fundsHidden()}>
              <Notice tone="info" data-testid="funds-hidden">
                {fundsHiddenWords(moneyBlock(), currency(), hiddenWhat())}
              </Notice>
            </Show>

            <Show
              when={items().length > 0}
              fallback={
                <EmptyState
                  title="No gifts on the list yet"
                  description={
                    props.canEdit
                      ? "Add the first: a gift to reserve, a group gift, or a cash fund."
                      : "The wedding's owners and editors add gifts here."
                  }
                />
              }
            >
              <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestSlot}>
                <DragDropSensors />
                <ul
                  ref={(el) => (list = el)}
                  class="auto-grid items-stretch [--auto-grid-gap:0.75rem] [--auto-grid-min:22rem]"
                  data-testid="registry-items"
                >
                  <SortableProvider ids={itemIds()}>
                    <For each={itemIds()}>
                      {(id, i) => {
                        const row = createMemo(() => itemById().get(id), {
                          equals: sameRow,
                        });
                        return (
                          <Show when={row()}>
                            {(item) => {
                              const sortable = createSortable(id);
                              const [dndState] = useDragDropContext()!;
                              const sortableItem = reorder.item(id, i, itemCount);
                              return (
                                <li
                                  ref={sortable.ref}
                                  style={maybeTransformStyle(sortable.transform())}
                                  class={[
                                    "relative flex flex-col gap-2 rounded-sm border px-3 py-2",
                                    sortable.isActiveDraggable()
                                      ? "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)"
                                      : pick.pane() && pick.id() === id
                                        ? "border-border bg-brand-wash open-mark"
                                        : "border-border bg-surface/10",
                                    {
                                      "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
                                        dndState.dragging() && !sortable.isActiveDraggable(),
                                      "row-return": isReturning(giftKey(item().id)),
                                    },
                                  ]}
                                  onAnimationEnd={(e) => {
                                    if (e.target === e.currentTarget) returned(giftKey(item().id));
                                  }}
                                >
                                  <div class="flex flex-wrap items-center gap-3">
                                    <Show when={props.canEdit}>
                                      <ReorderControls sortable={sortable} item={sortableItem} />
                                    </Show>
                                    <div class="flex min-w-0 flex-1 basis-36 flex-wrap items-center gap-x-3 gap-y-1">
                                      <span
                                        dir="auto"
                                        class="text-text text-ui-base min-w-[min(100%,10rem)] flex-1 text-left font-medium wrap-anywhere"
                                      >
                                        {item().title}
                                      </span>
                                      <Show when={item().category}>
                                        <Chip treatment="tag" class="min-w-0 wrap-anywhere">
                                          {item().category}
                                        </Chip>
                                      </Show>
                                      <Show when={item().priceMinor != null}>
                                        <span class="text-text text-ui-sm">
                                          {formatMinor(item().priceMinor!, currency())}
                                        </span>
                                      </Show>
                                      <Show
                                        when={item().kind === "cash_fund"}
                                        fallback={
                                          <span class="text-text-muted text-ui-sm">
                                            {item().quantityClaimed} of {item().quantityWanted}{" "}
                                            claimed
                                            {stillWanted(item()) === 0 ? " · all taken" : ""}
                                          </span>
                                        }
                                      >
                                        <Show
                                          when={isGroupGift(item())}
                                          fallback={
                                            <>
                                              <Chip treatment="tag">Cash fund</Chip>
                                              <Show when={item().targetMinor != null}>
                                                <span class="text-text-muted text-ui-sm">
                                                  Goal{" "}
                                                  {formatMinor(item().targetMinor!, currency())}
                                                </span>
                                              </Show>
                                            </>
                                          }
                                        >
                                          <GroupGiftStatus
                                            item={item()}
                                            currency={currency()}
                                            swept={swept()}
                                          />
                                        </Show>
                                      </Show>
                                      <Show when={isHttpsUrl(item().externalUrl ?? "")}>
                                        <LinkPill
                                          href={item().externalUrl!}
                                          hint={`to the shop page for ${item().title}`}
                                          label="Link"
                                        />
                                      </Show>
                                    </div>

                                    <Show when={props.canEdit}>
                                      <div class="ml-auto flex shrink-0 items-center gap-2 max-[20rem]:flex-wrap">
                                        <Button
                                          variant="link"
                                          type="button"
                                          data-pick={id}
                                          aria-expanded={pick.id() === id ? "true" : "false"}
                                          aria-label={`Edit ${item().title}`}
                                          onClick={(click) => pick.toggle(id, click)}
                                        >
                                          Edit
                                        </Button>
                                        <Button
                                          variant="bareDanger"
                                          type="button"
                                          aria-label={`Remove ${item().title}`}
                                          data-undo-key={giftKey(item().id)}
                                          onClick={(e) => deleteItem(item(), e)}
                                        >
                                          ✕
                                        </Button>
                                      </div>
                                    </Show>
                                  </div>

                                  <Show when={item().description}>
                                    <p
                                      dir="auto"
                                      class="text-text-muted text-ui-sm text-left wrap-anywhere"
                                    >
                                      {item().description}
                                    </p>
                                  </Show>

                                  <Show when={!pick.pane() && pick.id() === id}>
                                    <PickedHere pick={pick} />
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
            </Show>
          </div>
        </Bench>
      </Show>

      <Show when={props.view === "gifts"}>
        <Show when={summaryBand()}>
          {(band) => (
            <div class={RECORD_CLASS}>
              <Eyebrow as="span" tone="muted">
                Your record of gifts
              </Eyebrow>
              <p class="text-text-muted text-ui-sm">
                On {band().sweptOn}, as{" "}
                <a
                  href={`${CIRE_MARKETING_URL}/privacy/hosts/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  class={proseLinkClass()}
                >
                  our privacy notice<span class="sr-only"> (opens in a new tab)</span>
                </a>{" "}
                says, we deleted your guests' details — who gave each gift, and the notes they
                wrote. We kept the amount and the day of each cash gift, and these totals.
              </p>
              <Show when={band().claimsTotal > 0}>
                <span class="text-text text-ui-md">
                  {plural(band().claimsTotal, "gift", "gifts")} from your list
                  <span class="text-text-muted text-ui-sm">
                    {" "}
                    · {band().summary.claims.purchased} marked bought
                  </span>
                </span>
              </Show>
              <Show when={band().summary.contributions.count > 0}>
                <Show when={band().oursTotal}>
                  {(ours) => (
                    <span class="text-text text-ui-md">
                      {formatMinor(ours().amountMinor, ours().currency)}
                      <span class="text-text-muted text-ui-sm">
                        {" "}
                        ·{" "}
                        {band().otherTotals.length === 0
                          ? plural(band().summary.contributions.count, "cash gift", "cash gifts")
                          : giftsIn(ours())}
                      </span>
                    </span>
                  )}
                </Show>
                <For each={band().otherTotals}>
                  {(total) => (
                    <span class="text-text-muted text-ui-sm">
                      {band().oursTotal ? "Plus " : ""}
                      {formatMinor(total.amountMinor, total.currency)} · {giftsIn(total)}
                      {band().oursTotal ? `, not in the ${band().couple} total` : ""}
                    </span>
                  )}
                </For>
                <Show when={band().gifts.length > 0 || band().unlisted > 0}>
                  <ul class="m-0 flex list-none flex-col gap-1 p-0" aria-label="Each cash gift">
                    <For each={band().gifts}>
                      {(gift) => (
                        <li class="flex flex-col">
                          <span class="text-text text-ui-sm">
                            {gift.on} · {gift.amount}
                          </span>
                          <Show when={gift.otherCurrency}>
                            {(other) => (
                              <span class="text-text-muted text-ui-xs">
                                Given in {other()}
                                {band().oursTotal ? ` — not in the ${band().couple} total` : ""}
                              </span>
                            )}
                          </Show>
                        </li>
                      )}
                    </For>
                    <Show when={band().unlisted > 0}>
                      <li class="text-text-muted text-ui-sm">
                        {`${band().unlisted} ${band().gifts.length > 0 ? "more " : ""}${
                          band().unlisted === 1 ? "cash gift is" : "cash gifts are"
                        } counted above but not listed one by one.`}
                      </li>
                    </Show>
                  </ul>
                </Show>
              </Show>
              <span class="text-text-muted text-ui-sm">
                Gifts arrived between {band().firstGiftOn} and {band().lastGiftOn}. Each currency is
                totalled as it was given.
              </span>
            </div>
          )}
        </Show>
        <Show when={snapshot()}>
          {(snap) => (
            <Show
              when={
                snap().contributionsPrimaryMinor > 0 || snap().contributionsOtherCurrencyCount > 0
              }
            >
              <div class={CASH_CLASS}>
                <Eyebrow as="span" tone="muted">
                  Cash gifts
                </Eyebrow>
                <span class="text-text text-ui-md">
                  {formatMinor(snap().contributionsPrimaryMinor, snap().currency)}
                </span>
                <Show when={snap().contributionsOtherCurrencyCount > 0}>
                  <span class="text-text-muted text-ui-sm">
                    {snap().contributionsOtherCurrencyCount === 1
                      ? "One more gift was given in another currency and is not in this total."
                      : `${snap().contributionsOtherCurrencyCount} more gifts were given in other currencies and are not in this total.`}{" "}
                    The gift log below shows each one as it was given.
                  </span>
                </Show>
              </div>
            </Show>
          )}
        </Show>

        <Show when={!swept() && groupGifts().length > 0}>
          <div class={CASH_CLASS} data-testid="group-gifts">
            <Eyebrow as="span" tone="muted">
              Group gifts
            </Eyebrow>
            <ul class="m-0 flex list-none flex-col gap-1 p-0">
              <For each={groupGifts()}>
                {(gift) => (
                  <li class="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span class="text-text text-ui-sm font-medium">{gift.title}</span>
                    <GroupGiftStatus item={gift} currency={currency()} swept={false} tag={false} />
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <Show when={props.canManage && gifts().length > 0}>
          <CsvExportButton
            weddingId={props.weddingId}
            weddingSlug={props.weddingSlug}
            kind="gifts"
            class="self-start"
          />
        </Show>

        <Show
          when={gifts().length > 0}
          fallback={
            <Show when={!giftSummary()}>
              <EmptyState
                title="No gifts yet"
                description="What guests reserve or give shows here."
              />
            </Show>
          }
        >
          <ul ref={(el) => (giftList = el)} class="flex flex-col gap-1">
            <For each={gifts()}>
              {(gift) => {
                const money = giftMoney(gift);
                const status = giftStatus(gift);
                return (
                  <li class="border-border bg-surface/10 flex flex-col gap-1 rounded-sm border px-3 py-2">
                    <div class="flex flex-wrap items-center gap-3">
                      <span class="text-text text-ui-base min-w-40 flex-1 font-medium max-[20rem]:min-w-[min(100%,10rem)]">
                        {giftFrom(gift)}
                      </span>
                      <span class="text-text-muted text-ui-sm">
                        {gift.itemTitle ?? "Cash gift"}
                      </span>
                      <Show when={(gift.quantity ?? 1) > 1}>
                        <span class="text-text-muted text-ui-sm">×{gift.quantity}</span>
                      </Show>
                      <Show when={gift.amountMinor != null}>
                        <span class="flex flex-col items-end">
                          <span class="text-text text-ui-sm">{money.given}</span>
                          <Show when={money.primary}>
                            <span class="text-text-muted text-ui-xs">≈ {money.primary}</span>
                          </Show>
                        </span>
                      </Show>
                      <Chip treatment="tag" tone={status.gone ? "danger" : "neutral"}>
                        {status.label}
                      </Chip>
                      <Show
                        when={props.canEdit}
                        fallback={
                          <Show when={gift.thankedAt != null}>
                            <span class="text-text-muted text-ui-sm">Thanked</span>
                          </Show>
                        }
                      >
                        <Button
                          variant="link"
                          type="button"
                          aria-pressed={gift.thankedAt != null ? "true" : "false"}
                          aria-label={`Mark thanked: ${giftFrom(gift)}`}
                          data-gift={`${gift.kind}:${gift.id}`}
                          data-gift-control="thanked"
                          onClick={() => toggleThanked(gift)}
                        >
                          {gift.thankedAt != null ? "Thanked" : "Mark thanked"}
                        </Button>
                      </Show>
                    </div>
                    <Show when={gift.kind === "contribution" && gift.status === "refunded"}>
                      <p class="text-text-muted text-ui-sm">
                        This one went back to the guest, so it is not counted in the total above.
                      </p>
                    </Show>
                    <Show when={gift.paidIntoEarlierAccount === true}>
                      <p class="text-text-muted text-ui-sm">
                        Paid into an earlier Stripe account. Any refund comes from that account.
                      </p>
                    </Show>
                    <Show
                      when={gift.noteHidden}
                      fallback={
                        <Show when={gift.note}>
                          <div class="flex flex-wrap items-baseline gap-x-3">
                            <p class="text-text-muted text-ui-sm min-w-0 flex-1 italic">
                              {gift.note}
                            </p>
                            <Show when={props.canEdit}>
                              <Button
                                variant="link"
                                type="button"
                                aria-label={`Hide note from ${giftFrom(gift)}`}
                                data-gift={`${gift.kind}:${gift.id}`}
                                data-gift-control="note"
                                onClick={() => void setNoteHidden(gift, true)}
                              >
                                Hide note
                              </Button>
                            </Show>
                          </div>
                        </Show>
                      }
                    >
                      <div class="flex flex-wrap items-baseline gap-x-3">
                        <p class="text-text-muted text-ui-sm">Note hidden</p>
                        <Show when={props.canEdit}>
                          <Button
                            variant="link"
                            type="button"
                            aria-label={`Unhide note from ${giftFrom(gift)}`}
                            data-gift={`${gift.kind}:${gift.id}`}
                            data-gift-control="note"
                            onClick={() => void setNoteHidden(gift, false)}
                          >
                            Unhide
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>

        <Show when={snapshot()?.giftsHasMore}>
          <Button
            variant="quiet"
            size="sm"
            class="self-start"
            disabled={loadingMore()}
            onClick={() => void loadMoreGifts()}
          >
            {loadingMore() ? "Loading…" : "Load more gifts"}
          </Button>
        </Show>
      </Show>
    </div>
  );
}
