import Button, { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  type Id,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Textarea } from "@shared/ui/ui/textarea";
import {
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import {
  belowSmallestUnitError,
  formatMinor,
  formatMinorPair,
  minorToInput,
  parseMinor,
} from "../lib/money";
import { optionalLabel } from "../lib/optional-label";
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
import { deleteWithUndo, isPendingDelete, isReturning, returned } from "../lib/undo-delete";
import { CsvExportButton } from "./CsvExportButton";
import { LinkPill } from "./LinkPill";
import RegistryImageField from "./RegistryImageField";
import ReorderControls from "./ReorderControls";

/** A gift's name in `undo-delete`. */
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

/**
 * What an item edit sends (`UpdateRegistryItemBody` in cire-api). A cash fund
 * sends its goal and none of a gift's fields; a gift sends its own and no goal.
 */
type ItemPatch = Partial<
  Pick<
    RegistryItem,
    | "title"
    | "description"
    | "imageKey"
    | "priceMinor"
    | "quantityWanted"
    | "category"
    | "externalUrl"
    | "targetMinor"
  >
>;

/**
 * What the add form makes. A group gift is a cash fund the API marks with
 * `allowPartial`, so it has no `kind` of its own on the wire.
 */
type NewItemKind = "product" | "cash_fund" | "group_gift";

/** Which add-form kind an item is, for the words a refusal uses. */
const kindOf = (item: RegistryItem): NewItemKind => (isGroupGift(item) ? "group_gift" : item.kind);

/** Quantity range the API's schema allows (`Quantity` in `schemas/registry.ts`). */
const MIN_QUANTITY = 1;
const MAX_QUANTITY = 99;

/**
 * Is this a link this view will put in an `href`?
 *
 * `https:` only, matching the API schema that accepts the field and the message
 * the form shows on a 400 — the shared `isHttpUrl` also passes `http:` and
 * treats blank as valid, which is right for the guest-detail forms it was
 * written for and wrong at a render site. A stored row can predate the schema
 * or come from a fixture, so the check belongs here as well as at write time.
 */
function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * What a gift's status means, in the words the couple would use for it.
 *
 * The two tables behind the log share this column and do not share its values: a
 * CLAIM is `reserved` / `purchased` / `released`, a CONTRIBUTION is `pending` /
 * `succeeded` / `refunded`. Rendering the raw column made the couple read
 * "succeeded" about a wedding present.
 *
 * `failed` is handled for completeness only — the API's gift log leaves those
 * rows out, because money that never moved is not a gift.
 *
 * Module scope, not the component: it reads nothing but its argument, so keeping
 * it inside meant rebuilding the closure on every render of a view that renders
 * on every keystroke in the list's forms.
 */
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
      // Held, not ended: the guest's bank has the money while it decides. `gone`
      // keeps it out of the received total, which is the honest side to be on —
      // the couple does not have this money today.
      case "disputed":
        return { label: "Payment disputed", gone: true };
      case "failed":
        return { label: "Didn't go through", gone: true };
    }
  }
  // A value this build has no word for is a newer API than this build. Show it
  // as it came rather than swallowing the row's only state.
  return { label: gift.status, gone: false };
}

/**
 * Whether a refetched row is the row already on screen but for its order.
 * `raised` is a fresh object on every read, so it is compared by value: a
 * group gift whose figures did not change keeps its row, and an inline editor
 * open on it keeps its caret.
 */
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

/**
 * A group gift's standing, beside its name: the "Group gift" tag (left out
 * where a heading already says it), what has come in against the target, what
 * is left, and a tag once the target is reached or passed.
 */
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

/**
 * One formatter for every date in the record band: up to 200 listed gifts each
 * print a day. Pinned to UTC on both ends — see `summaryDate`.
 */
const SUMMARY_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * Why the couple's cash funds are hidden from guests, in their words, from the
 * reason the server sent. A reason this build has no words for — or none, from
 * an API that predates the field — still says the funds are hidden, and names
 * nothing it cannot vouch for. `what` names what is hidden: "cash funds",
 * "group gifts", or both; a group gift reaches guests only when a fund does.
 */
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

/**
 * Where a group gift stands, in the couple's words: what has come in against
 * the target, and whether it is reached. Derived here from the server's
 * `raised` and the target, never stored. The target is soft: money past it is
 * the couple's, so past it is a state of its own rather than an error.
 *
 * `swept` is the retention sweep having taken the gifts with the households:
 * a live figure then would say nothing came in, so only the target is shown.
 * An API that sends no `raised` is read the same way.
 */
function groupGiftStatus(item: RegistryItem, currency: string, swept: boolean) {
  const target = item.targetMinor;
  const raised = item.raised;
  // Storage refuses a group gift with no target; only the type allows one.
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
  const [loadingMore, setLoadingMore] = createSignal(false);

  // Add-item form state. `newKind` picks a gift to reserve, a group gift or a
  // cash fund; each shows only its own fields, and the body carries only those.
  const [newKind, setNewKind] = createSignal<NewItemKind>("product");
  const kindLegendId = createUniqueId();
  const [newTarget, setNewTarget] = createSignal("");
  const [newDescription, setNewDescription] = createSignal("");
  const [newTitle, setNewTitle] = createSignal("");
  const [newPrice, setNewPrice] = createSignal("");
  const [newQuantity, setNewQuantity] = createSignal("1");
  const [newUrl, setNewUrl] = createSignal("");
  // The picture, if the organiser gave one. Bytes are already in R2 by the time
  // this holds a key — `RegistryImageField` saves them the moment one is picked,
  // because the add form has no item id to hang an upload off. An abandoned form
  // therefore leaves an unreferenced object, which the R2 reconciler sweeps once
  // it is past the grace window (`services/asset-reconcile.ts`).
  const [newImageKey, setNewImageKey] = createSignal<string | null>(null);

  // Inline edit state — the item being edited, plus its draft fields.
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editTitle, setEditTitle] = createSignal("");
  const [editDescription, setEditDescription] = createSignal("");
  const [editPrice, setEditPrice] = createSignal("");
  const [editQuantity, setEditQuantity] = createSignal("1");
  const [editCategory, setEditCategory] = createSignal("");
  const [editUrl, setEditUrl] = createSignal("");
  const [editTarget, setEditTarget] = createSignal("");
  const [editImageKey, setEditImageKey] = createSignal<string | null>(null);

  // Every id in a path is percent-encoded: the wedding's by `weddingPath`,
  // item and gift ids here, so an id can never start a new segment or a query.
  const registryUrl = () => apiUrl(weddingPath(props.weddingId, "/registry"));
  /** A further page of the gift log, and nothing else — see `loadMoreGifts`. */
  const giftsUrl = (offset: number) =>
    apiUrl(weddingPath(props.weddingId, `/registry/gifts?offset=${offset}`));
  const itemsUrl = () => apiUrl(weddingPath(props.weddingId, "/registry/items"));
  const itemUrl = (itemId: string) => `${itemsUrl()}/${encodeURIComponent(itemId)}`;

  const load = async (): Promise<RegistrySnapshot> => {
    const res = await authFetch(registryUrl());
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthorised");
    }
    if (!res.ok) throw new Error(`Failed to load registry (${res.status})`);
    const snap = (await res.json()) as RegistrySnapshot;
    // A gift waiting on its undo toast is still on the server; it stays off screen.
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

  // The wedding's primary currency — what every AUTHORED figure is in. A gift
  // may have arrived in something else; those rows carry their own code.
  // A memo, so a write that leaves the currency alone does not re-run what
  // reads it: each group gift's status, on every gift-log page or thank-you.
  const currency = createMemo(() => snapshot()?.currency ?? "AUD");

  // Declared below the accessors it reads: `createMemo` computes eagerly, so a
  // memo above its dependencies throws at component-init rather than on read.
  // Two memos, so a write that leaves the item array alone — a page of the gift
  // log, a thank-you — stops at the first one: the snapshot object is new, the
  // array inside it is not, and nothing re-sorts up to 500 rows for it.
  const unsortedItems = createMemo(() => snapshot()?.items ?? []);
  const items = createMemo(() => unsortedItems().toSorted((a, b) => a.sortOrder - b.sortOrder));

  // The gift log, already ordered by the server. A memo rather than two
  // `snapshot()?.gifts ?? []` reads, so the empty-state `<Show>` and the `<For>`
  // resolve one array and `<For>` keeps its identity when the snapshot object is
  // replaced by an unrelated write.
  const gifts = createMemo(() => snapshot()?.gifts ?? []);

  /** The list's ids in display order — what the sortable list and a drop resolve against. */
  const itemIds = createMemo(() => items().map((it) => it.id));
  /** Row by id, for the id-keyed `<For>` below and the grip labels. A map rather
   *  than a `find` per row: the list runs to 500 rows. */
  const itemById = createMemo(() => new Map(items().map((it) => [it.id, it])));
  /** Its own memo so a row's move controls re-run when the length changes, not
   *  on every write to the list. */
  const itemCount = createMemo(() => items().length);
  /** Why guests cannot give money, as the server says; `null` when they can. */
  const moneyBlock = () => snapshot()?.settings.moneyGiftsBlockedBy;
  /** Its own memo, so a write that leaves the items alone does not walk them. */
  const hasFund = createMemo(() => items().some((it) => it.kind === "cash_fund"));
  /** What the funds-hidden notice names: plain funds, group gifts, or both. */
  const hiddenWhat = createMemo(() => {
    const groups = items().some(isGroupGift);
    const plain = items().some((it) => it.kind === "cash_fund" && !isGroupGift(it));
    if (groups && plain) return "cash funds and group gifts";
    return groups ? "group gifts" : "cash funds";
  });
  /**
   * The couple have cash funds or group gifts, and guests cannot see them.
   * Anything but an explicit `null` is hidden — a reason this build has no
   * words for, or an API that sends none — so the list never claims guests see
   * a fund the guest list leaves out.
   */
  const fundsHidden = () => moneyBlock() !== null && hasFund();
  /** The sweep has taken the gifts; a group gift's live figure would be false. */
  const swept = createMemo(() => (snapshot()?.giftSummary ?? null) !== null);
  /** The group gifts, in list order, for the gifts tab's card. */
  const groupGifts = createMemo(() => items().filter(isGroupGift));

  /**
   * What a refused item write means, from the code the API sent. Read by its
   * code: the schema's own 400 and the kind check's share a status.
   */
  const itemWriteRefusal = async (res: Response, kind: NewItemKind): Promise<string> => {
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

  /**
   * A group gift's target, which it cannot do without: `undefined` (with the
   * error on screen) for an empty or refused box, the minor units otherwise.
   */
  const typedTarget = (raw: string): number | undefined => {
    if (raw.trim() === "") {
      haptic("reject");
      setError("A group gift needs a target: what it costs.");
      return undefined;
    }
    return typedGoal(raw) ?? undefined;
  };

  /**
   * A fund's goal, typed in major units, as minor units of the wedding's
   * currency; `null` for an empty box. `undefined` means it was refused, and
   * the error is already on screen.
   */
  const typedGoal = (raw: string): number | null | undefined => {
    const typed = raw.trim();
    if (typed === "") return null;
    const minor = parseMinor(typed, currency());
    // A goal of nothing is no goal: the box is left empty for that.
    if (minor === null || minor === 0) {
      haptic("reject");
      setError(belowSmallestUnitError(typed, currency()) ?? "A goal must be a positive amount.");
      return undefined;
    }
    return minor;
  };

  // ── Add a cash fund, or a group gift ──────────────────────────────────────
  // A fund carries its name, its goal, the couple's words and a picture, and
  // none of a gift's fields; a group gift is a fund with `allowPartial` and a
  // target it cannot do without. An API older than funds drops `kind` and
  // would save a gift guests can reserve, and one older than group gifts drops
  // `allowPartial` and saves a plain fund, so an answer of any other kind is
  // deleted at once and the couple told.
  const addFund = async (title: string, groupGift: boolean) => {
    const targetMinor = groupGift ? typedTarget(newTarget()) : typedGoal(newTarget());
    if (targetMinor === undefined) return;
    const kind: NewItemKind = groupGift ? "group_gift" : "cash_fund";
    const body = {
      kind: "cash_fund" as const,
      allowPartial: groupGift,
      title,
      description: newDescription().trim() || null,
      targetMinor,
      imageKey: newImageKey(),
    };
    setNewTitle("");
    setNewTarget("");
    setNewDescription("");
    setNewImageKey(null);
    try {
      const res = await authFetch(itemsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return redirectToLogin();
      if (res.status === 409) {
        haptic("reject");
        setError("Your gift list is full — remove something before adding more.");
        return;
      }
      if (res.status === 400) {
        haptic("reject");
        setError(await itemWriteRefusal(res, kind));
        return;
      }
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { item } = (await res.json()) as { item: RegistryItem };
      if (kindOf(item) !== kind) {
        haptic("reject");
        const removed = await authFetch(itemUrl(item.id), { method: "DELETE" }).catch(() => null);
        const what = groupGift ? "Group gifts" : "Cash funds";
        if (removed?.ok) {
          setError(`${what} aren’t available yet. Try again in a few minutes.`);
          return;
        }
        // The item is still on the list, as something the couple did not
        // choose. Show it to them so they can remove it themselves.
        const savedAs = item.kind === "cash_fund" ? "a cash fund" : "a gift guests can reserve";
        setError(
          `${what} aren’t available yet, and “${item.title}” was saved as ${savedAs}. Remove it from your list.`,
        );
        void reload();
        return;
      }
      patchSnap((s) => ({ ...s, items: [...s.items, item] }));
      haptic("commit");
    } catch {
      haptic("reject");
      setError(groupGift ? "Couldn't add that group gift." : "Couldn't add that fund.");
      void reload();
    }
  };

  // ── Add item ──────────────────────────────────────────────────────────────
  const addItem = async (e: Event) => {
    e.preventDefault();
    const title = newTitle().trim();
    if (!title) return;
    setError(null);
    if (newKind() !== "product") return addFund(title, newKind() === "group_gift");

    const priceRaw = newPrice().trim();
    const priceMinor = priceRaw === "" ? null : parseMinor(priceRaw, currency());
    if (priceRaw !== "" && priceMinor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(priceRaw, currency()) ?? "Price must be a positive amount.");
      return;
    }
    const quantityWanted = Number(newQuantity());
    if (
      !Number.isInteger(quantityWanted) ||
      quantityWanted < MIN_QUANTITY ||
      quantityWanted > MAX_QUANTITY
    ) {
      haptic("reject");
      setError(`How many must be a whole number between ${MIN_QUANTITY} and ${MAX_QUANTITY}.`);
      return;
    }
    const externalUrl = newUrl().trim() || null;
    const imageKey = newImageKey();

    setNewTitle("");
    setNewPrice("");
    setNewQuantity("1");
    setNewUrl("");
    setNewImageKey(null);
    try {
      const res = await authFetch(itemsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, priceMinor, quantityWanted, externalUrl, imageKey }),
      });
      if (res.status === 401) return redirectToLogin();
      if (res.status === 409) {
        haptic("reject");
        setError("Your gift list is full — remove something before adding more.");
        return;
      }
      if (res.status === 400) {
        haptic("reject");
        setError(await itemWriteRefusal(res, "product"));
        return;
      }
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { item } = (await res.json()) as { item: RegistryItem };
      patchSnap((s) => ({ ...s, items: [...s.items, item] }));
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't add that gift.");
      void reload();
    }
  };

  // ── Edit item ─────────────────────────────────────────────────────────────
  const openEdit = (item: RegistryItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditDescription(item.description ?? "");
    setEditPrice(item.priceMinor == null ? "" : minorToInput(item.priceMinor, currency()));
    setEditQuantity(String(item.quantityWanted));
    setEditCategory(item.category ?? "");
    setEditUrl(item.externalUrl ?? "");
    setEditTarget(item.targetMinor == null ? "" : minorToInput(item.targetMinor, currency()));
    setEditImageKey(item.imageKey);
  };

  const closeEdit = () => setEditingId(null);

  /** The fields an edit sends: a fund's own, or a gift's, never the other's. */
  const editPatch = (item: RegistryItem, title: string): ItemPatch | undefined => {
    const description = editDescription().trim() || null;
    if (item.kind === "cash_fund") {
      const targetMinor = isGroupGift(item) ? typedTarget(editTarget()) : typedGoal(editTarget());
      if (targetMinor === undefined) return undefined;
      return { title, description, targetMinor, imageKey: editImageKey() };
    }
    const priceRaw = editPrice().trim();
    const priceMinor = priceRaw === "" ? null : parseMinor(priceRaw, currency());
    if (priceRaw !== "" && priceMinor === null) {
      haptic("reject");
      setError(belowSmallestUnitError(priceRaw, currency()) ?? "Price must be a positive amount.");
      return;
    }
    const quantityWanted = Number(editQuantity());
    if (
      !Number.isInteger(quantityWanted) ||
      quantityWanted < MIN_QUANTITY ||
      quantityWanted > MAX_QUANTITY
    ) {
      haptic("reject");
      setError(`How many must be a whole number between ${MIN_QUANTITY} and ${MAX_QUANTITY}.`);
      return;
    }

    return {
      title,
      description,
      priceMinor,
      quantityWanted,
      category: editCategory().trim() || null,
      externalUrl: editUrl().trim() || null,
      imageKey: editImageKey(),
    };
  };

  const saveEdit = async (e: Event, item: RegistryItem) => {
    e.preventDefault();
    const title = editTitle().trim();
    if (!title) return;
    setError(null);
    const patch = editPatch(item, title);
    if (!patch) return;
    closeEdit();
    try {
      const res = await authFetch(itemUrl(item.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) return redirectToLogin();
      if (res.status === 400) {
        haptic("reject");
        setError(await itemWriteRefusal(res, kindOf(item)));
        void reload();
        return;
      }
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const { item: updated } = (await res.json()) as { item: RegistryItem };
      patchSnap((s) => ({
        ...s,
        items: s.items.map((x) => (x.id === updated.id ? updated : x)),
      }));
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't save that gift.");
      void reload();
    }
  };

  // ── Delete item ───────────────────────────────────────────────────────────
  /**
   * Undo puts back the gift as the list holds it now, since the row's own
   * object can lag a move; the `DELETE`, which also reaps an orphaned picture,
   * goes only once the toast has gone (`deleteWithUndo`). Until then `load`
   * leaves the gift out of any read, so a reload meanwhile does not bring it
   * back. A session that has expired by then sends the organiser to sign in,
   * the gift still on the server.
   */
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
            if (!res.ok) throw new Error(`delete ${res.status}`);
            // A read that does not filter (the settings tab's) may have carried it back.
            drop();
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            haptic("reject");
            setError("Couldn't remove that gift.");
            void reload();
          }
        },
      },
      click,
    );
  };

  // ── Reorder ───────────────────────────────────────────────────────────────
  // Drag the grip, or use the keyboard: `createSortableList` owns the arrow
  // keys, the screen-reader move buttons, putting focus back on the moved row
  // and announcing where it landed. `from`/`to` can be several rows apart after
  // a drag.
  const move = async (from: number, to: number) => {
    const ordered = items();
    if (from === to || to < 0 || to >= ordered.length) return;

    const reordered = [...ordered];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    const orderedIds = reordered.map((it) => it.id);
    const bySort = new Map(orderedIds.map((id, i) => [id, i]));
    // Rewrite ONLY the rows whose stored `sortOrder` changes, and hand every
    // other row back by reference. The rows are keyed by id and ignore an
    // order-only change (`sameButOrder`), so none is rebuilt and an inline
    // editor keeps its inputs and caret; a blanket `{ ...it }` would defeat
    // that. `items()` re-sorts regardless.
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
      // The reload puts the old order back, so the announcement of the move
      // would now be false.
      reorder.clearAnnouncement();
      void reload();
    }
  };

  const reorder = createSortableList({
    ids: itemIds,
    // Untracked: an edit replaces the item object, which rebuilds its row, so a
    // row's title never changes under it and its label need not follow the map.
    labelFor: (id: Id) => untrack(() => itemById().get(String(id))?.title) ?? "gift",
    noun: "gift",
    onMove: (from, to) => void move(from, to),
    onPhase: (phase) => haptic(phase),
  });

  // ── Gift log ──────────────────────────────────────────────────────────────
  /** Who a gift is from. The guest's own `displayName` when they gave one, the
   *  household name otherwise — both guest-authored, both text nodes. */
  const giftFrom = (gift: GiftLogEntry): string => gift.displayName ?? gift.familyName;

  /**
   * The parting summary, or null while the gifts themselves are still here.
   *
   * Non-null is the signal that the retention sweep has run and the per-guest
   * detail is gone — which is also why the empty gift log below must not then
   * say "No gifts yet": after a sweep the log is empty because we deleted it,
   * not because nobody gave anything.
   */
  const giftSummary = createMemo(() => snapshot()?.giftSummary ?? null);

  /** "1 gift" / "3 gifts". */
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  /**
   * A stored ISO day as a readable date.
   *
   * Parsed as UTC and printed as UTC, both ends pinned. The sweep writes a
   * calendar day, not an instant: a bare `2026-06-17` handed to `new Date` is
   * READ as UTC midnight but PRINTED in the reader's zone, which lands a day
   * earlier for everyone west of Greenwich — so the date on the record would
   * differ from the date in the record.
   */
  const summaryDate = (iso: string): string =>
    SUMMARY_DATE_FORMAT.format(new Date(`${iso}T00:00:00Z`));

  /** The couple's currency. Its own memo, so a write elsewhere in the snapshot
   *  — a thank-you, a hidden note, another page of the log — does not re-derive
   *  every listed gift below: a string memo notifies only when it changes. */
  const coupleCurrency = createMemo(() => (snapshot()?.currency ?? "").toUpperCase());

  /**
   * Everything the summary band derives, worked out once per summary. Below
   * `giftSummary` and `summaryDate` because `createMemo` runs at once, and a
   * memo above a `const` it reads would throw at start-up.
   */
  const summaryBand = createMemo(() => {
    const summary = giftSummary();
    if (!summary) return null;
    // cire converts nothing: every gift is recorded in the wedding's currency,
    // whatever currency the guest paid it in on Stripe's page, so one in
    // another currency was given before the couple changed it. The
    // couple's own currency gets the headline total; each other currency is
    // named as outside it, with the gifts it adds where the record knows.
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

  /** "3 cash gifts in AUD", or "in AUD" where the record kept no count. */
  const giftsIn = (total: { currency: string; count?: number }): string =>
    total.count === undefined
      ? `in ${total.currency}`
      : `${plural(total.count, "cash gift", "cash gifts")} in ${total.currency}`;

  /** The two money lines a gift renders as. Foreign-currency gifts show the
   *  as-given amount as the headline with the primary equivalent underneath;
   *  a primary-currency gift shows one line. */
  const giftMoney = (gift: GiftLogEntry) =>
    formatMinorPair(
      { minor: gift.amountMinor ?? 0, currency: gift.currency ?? currency() },
      gift.primaryAmountMinor != null && gift.primaryCurrency != null
        ? { minor: gift.primaryAmountMinor, currency: gift.primaryCurrency }
        : null,
    );

  // ── Gift-log controls ─────────────────────────────────────────────────────
  // `<For>` tracks rows by object, and every write below replaces the gift
  // object, so the row the user acted on is rebuilt and the button they pressed
  // is gone — focus would fall to the page. `refocus` puts it on the rebuilt
  // row's control of the same kind: after a hide, that is Unhide, whose name
  // also tells a screen-reader user what changed.
  let giftList: HTMLUListElement | undefined;
  const refocus = (gift: GiftLogEntry, control: "note" | "thanked") => {
    // The write is drawn first, so the rebuilt row is there to focus.
    flush();
    const key = `${gift.kind}:${gift.id}`;
    const buttons = giftList?.querySelectorAll<HTMLElement>(`[data-gift-control="${control}"]`);
    for (const el of buttons ?? []) {
      if (el.dataset.gift === key) return el.focus();
    }
  };

  const toggleThanked = async (gift: GiftLogEntry) => {
    const thanked = gift.thankedAt == null;
    const at = thanked ? Date.now() : null;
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

  /** Hide a guest's note from the couple's log, or show it again. A hide takes
   *  the words off screen before the server answers; the answer then settles
   *  both directions, because only the server holds a hidden note's words and
   *  knows whether the guest has changed them since this page loaded. */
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
      // A hide already patched the row; patch again only when the server says
      // otherwise (the guest cleared the note since this page loaded), since
      // each patch maps the whole log and rebuilds the row.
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

  /** Fetch the next page of the gift log and append it. The offset is the number
   *  of rows already held, so a page that arrives while a gift is being added
   *  can repeat a row rather than skip one — the lesser of the two errors. The
   *  page comes from the gifts-only route: the snapshot's settings, items and
   *  totals are already here, and re-reading them for every page is five D1
   *  reads and the whole item list thrown away. */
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
    <div class="flex flex-col gap-6">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      {/* ── The gift list ─────────────────────────────────────────────────── */}
      <Show when={props.view === "list"}>
        <Show when={props.canEdit}>
          <form onSubmit={addItem} class={FIELD_BAR_CLASS}>
            {/* A gift is a thing a household reserves; a group gift is one
                thing several households give money towards; a cash fund is a
                named purpose guests give money to. Each kind shows only its own
                fields, so nothing typed here can belong to another. */}
            <div class="flex w-full flex-col gap-1">
              <Eyebrow id={kindLegendId} tone="muted" class="mb-1">
                Add
              </Eyebrow>
              <RadioGroup
                box="native"
                size="sm"
                name="registry-new-kind"
                value={newKind()}
                onChange={(value) =>
                  setNewKind(value === "cash_fund" || value === "group_gift" ? value : "product")
                }
                aria-labelledby={kindLegendId}
              >
                <RadioGroupItem value="product" label="A gift to reserve" />
                <RadioGroupItem value="group_gift" label="A group gift" />
                <RadioGroupItem value="cash_fund" label="A cash fund" />
              </RadioGroup>
            </div>
            <Show when={newKind() === "group_gift"}>
              <Field label="Group gift" class="min-w-48 flex-1">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    value={newTitle()}
                    onInput={(e) => setNewTitle(e.currentTarget.value)}
                    placeholder="An espresso machine, a good sofa…"
                  />
                )}
              </Field>
              {/* What it costs. Guests never see it, nor how much has come in;
                  they may give past it, and the couple keep what they give. */}
              <Field label="Target" class="w-32">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    type="number"
                    min="0"
                    // `any`, for the same reason as the price: the currency
                    // decides how many decimals a target may carry.
                    step="any"
                    value={newTarget()}
                    onInput={(e) => setNewTarget(e.currentTarget.value)}
                  />
                )}
              </Field>
              <Field label={optionalLabel("Description")} class="w-full">
                {(field) => (
                  <Textarea
                    {...field}
                    rows={2}
                    value={newDescription()}
                    onInput={(e) => setNewDescription(e.currentTarget.value)}
                  />
                )}
              </Field>
            </Show>
            <Show
              when={newKind() === "cash_fund"}
              fallback={
                <Show when={newKind() === "product"}>
                  <Field label="Gift" class="min-w-48 flex-1">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        value={newTitle()}
                        onInput={(e) => setNewTitle(e.currentTarget.value)}
                        placeholder="Copper pan, a good bottle of something…"
                      />
                    )}
                  </Field>
                  <Field label={optionalLabel("Price")} class="w-28">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        type="number"
                        min="0"
                        // `any`, not `0.01`: how many decimals a price may carry is a
                        // property of the wedding's currency (KWD has three, JPY none),
                        // and a fixed hundredths step would reject a valid Kuwaiti
                        // price outright. `parseMinor` rounds to the right exponent.
                        step="any"
                        value={newPrice()}
                        onInput={(e) => setNewPrice(e.currentTarget.value)}
                        placeholder="0.00"
                      />
                    )}
                  </Field>
                  <Field label="How many" class="w-20">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        type="number"
                        min={MIN_QUANTITY}
                        max={MAX_QUANTITY}
                        step="1"
                        value={newQuantity()}
                        onInput={(e) => setNewQuantity(e.currentTarget.value)}
                      />
                    )}
                  </Field>
                  <Field label={optionalLabel("Link")} class="w-56">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        type="url"
                        value={newUrl()}
                        onInput={(e) => setNewUrl(e.currentTarget.value)}
                        placeholder="https://…"
                      />
                    )}
                  </Field>
                </Show>
              }
            >
              <Field label="Fund" class="min-w-48 flex-1">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    value={newTitle()}
                    onInput={(e) => setNewTitle(e.currentTarget.value)}
                    placeholder="Honeymoon, a house deposit…"
                  />
                )}
              </Field>
              {/* The couple's own planning number. Guests never see it, nor
                  how much has come in. */}
              <Field label={optionalLabel("Goal")} class="w-32">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    type="number"
                    min="0"
                    // `any`, for the same reason as the price: the currency
                    // decides how many decimals a goal may carry.
                    step="any"
                    value={newTarget()}
                    onInput={(e) => setNewTarget(e.currentTarget.value)}
                  />
                )}
              </Field>
              <Field label={optionalLabel("What it’s for")} class="w-full">
                {(field) => (
                  <Textarea
                    {...field}
                    rows={2}
                    value={newDescription()}
                    onInput={(e) => setNewDescription(e.currentTarget.value)}
                  />
                )}
              </Field>
            </Show>
            <div class="w-full">
              <RegistryImageField
                weddingId={props.weddingId}
                imageKey={newImageKey()}
                onChange={setNewImageKey}
                idPrefix="registry-new"
              />
            </div>
            <Button type="submit" variant="primary">
              {newKind() === "cash_fund"
                ? "Add fund"
                : newKind() === "group_gift"
                  ? "Add group gift"
                  : "Add gift"}
            </Button>
          </form>
        </Show>

        {/* Guests see a fund only while they can give money. Whether they can,
            and the first reason they cannot, is the server's answer: the guest
            list's own rule, the currency included. */}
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
                  ? "Add the first above: a gift to reserve, a group gift, or a cash fund."
                  : "The wedding's owners and editors add gifts here."
              }
            />
          }
        >
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
            <DragDropSensors />
            <ul class="flex flex-col gap-1" data-testid="registry-items">
              <SortableProvider ids={itemIds()}>
                <For each={itemIds()}>
                  {(id, i) => {
                    // By id, so a move moves this row's node rather than
                    // rebuilding it; `sameButOrder` keeps the old object when
                    // only the stored order changed, and the keyed `Show`
                    // rebuilds the row when anything else did, as an edit
                    // always has.
                    const row = createMemo(() => itemById().get(id), {
                      equals: sameRow,
                    });
                    return (
                      <Show when={row()} keyed>
                        {(item) => {
                          const sortable = createSortable(item.id);
                          // Non-null: the row only renders inside the DragDropProvider above.
                          const [dndState] = useDragDropContext()!;
                          const sortableItem = reorder.item(item.id, i, itemCount);
                          return (
                            <li
                              ref={sortable.ref}
                              // `ref` registers the row without moving it, so the row paints
                              // its own drag offset. `transform` is an accessor — call it.
                              style={maybeTransformStyle(sortable.transform())}
                              class={[
                                "border-border bg-surface/10 relative flex flex-col gap-2 rounded-sm border px-3 py-2",
                                {
                                  "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)":
                                    sortable.isActiveDraggable(),
                                  "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
                                    dndState.dragging() && !sortable.isActiveDraggable(),
                                  "row-return": isReturning(giftKey(item.id)),
                                },
                              ]}
                              onAnimationEnd={(e) => {
                                if (e.target === e.currentTarget) returned(giftKey(item.id));
                              }}
                            >
                              <div class="flex flex-wrap items-center gap-3">
                                <Show when={props.canEdit}>
                                  <ReorderControls sortable={sortable} item={sortableItem} />
                                </Show>
                                <span class="text-text text-ui-base min-w-40 flex-1 font-medium">
                                  {item.title}
                                </span>
                                <Show when={item.category}>
                                  <Chip treatment="tag">{item.category}</Chip>
                                </Show>
                                <Show when={item.priceMinor != null}>
                                  <span class="text-text text-ui-sm">
                                    {formatMinor(item.priceMinor!, currency())}
                                  </span>
                                </Show>
                                {/* A fund is given to, never reserved, so it has no
                        claimed count. Its goal is the couple's own planning
                        number, shown here and never to a guest; so is a group
                        gift's target and what has come in towards it. */}
                                <Show
                                  when={item.kind === "cash_fund"}
                                  fallback={
                                    /* Claimed-vs-wanted, so the couple can see what is
                            still open without reading the gift log. */
                                    <span class="text-text-muted text-ui-sm">
                                      {item.quantityClaimed} of {item.quantityWanted} claimed
                                      {stillWanted(item) === 0 ? " · all taken" : ""}
                                    </span>
                                  }
                                >
                                  <Show
                                    when={isGroupGift(item)}
                                    fallback={
                                      <>
                                        <Chip treatment="tag">Cash fund</Chip>
                                        <Show when={item.targetMinor != null}>
                                          <span class="text-text-muted text-ui-sm">
                                            Goal {formatMinor(item.targetMinor!, currency())}
                                          </span>
                                        </Show>
                                      </>
                                    }
                                  >
                                    <GroupGiftStatus
                                      item={item}
                                      currency={currency()}
                                      swept={swept()}
                                    />
                                  </Show>
                                </Show>
                                {/* Scheme-checked at the render site, not merely at write
                        time. The API schema already refuses
                        anything but `https:`, but a row can also arrive from a
                        migration or a fixture, and a `javascript:` href here
                        runs in the organiser's own origin.

                        Hidden words after "Link" name the item, because a
                        screen-reader user listing the page's links otherwise
                        hears "Link, link, link" with nothing to tell them
                        apart; the visible word still starts the name, so
                        "click Link" works by voice. */}
                                <Show when={item.externalUrl && isHttpsUrl(item.externalUrl)}>
                                  <LinkPill
                                    href={item.externalUrl!}
                                    hint={`to the shop page for ${item.title}`}
                                    label="Link"
                                  />
                                </Show>

                                <Show when={props.canEdit}>
                                  <div class="flex items-center gap-2">
                                    <Button
                                      variant="link"
                                      type="button"
                                      aria-label={`Edit ${item.title}`}
                                      onClick={() =>
                                        editingId() === item.id ? closeEdit() : openEdit(item)
                                      }
                                    >
                                      Edit
                                    </Button>
                                    <Button
                                      variant="bareDanger"
                                      type="button"
                                      aria-label={`Remove ${item.title}`}
                                      data-undo-key={giftKey(item.id)}
                                      onClick={(e) => deleteItem(item, e)}
                                    >
                                      ✕
                                    </Button>
                                  </div>
                                </Show>
                              </div>

                              <Show when={item.description}>
                                <p class="text-text-muted text-ui-sm">{item.description}</p>
                              </Show>

                              {/* Inline editor */}
                              <Show when={editingId() === item.id}>
                                <form
                                  onSubmit={(e) => saveEdit(e, item)}
                                  class="border-border/60 ml-2 flex flex-wrap items-end gap-3 border-l pl-3"
                                >
                                  <Field
                                    label={
                                      isGroupGift(item)
                                        ? "Group gift"
                                        : item.kind === "cash_fund"
                                          ? "Fund"
                                          : "Gift"
                                    }
                                    class="min-w-48 flex-1"
                                  >
                                    {(field) => (
                                      <Input
                                        {...field}
                                        size="form-compact"
                                        value={editTitle()}
                                        onInput={(e) => setEditTitle(e.currentTarget.value)}
                                      />
                                    )}
                                  </Field>
                                  {/* A fund's own field; a gift's are below. */}
                                  <Show when={item.kind === "cash_fund"}>
                                    <Field
                                      label={isGroupGift(item) ? "Target" : "Goal"}
                                      class="w-32"
                                    >
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          type="number"
                                          min="0"
                                          step="any"
                                          value={editTarget()}
                                          onInput={(e) => setEditTarget(e.currentTarget.value)}
                                        />
                                      )}
                                    </Field>
                                  </Show>
                                  <Show when={item.kind !== "cash_fund"}>
                                    <Field label="Price" class="w-28">
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          type="number"
                                          min="0"
                                          step="any"
                                          value={editPrice()}
                                          onInput={(e) => setEditPrice(e.currentTarget.value)}
                                        />
                                      )}
                                    </Field>
                                    <Field label="How many" class="w-20">
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          type="number"
                                          min={MIN_QUANTITY}
                                          max={MAX_QUANTITY}
                                          step="1"
                                          value={editQuantity()}
                                          onInput={(e) => setEditQuantity(e.currentTarget.value)}
                                        />
                                      )}
                                    </Field>
                                    <Field label="Category" class="w-32">
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          value={editCategory()}
                                          onInput={(e) => setEditCategory(e.currentTarget.value)}
                                          placeholder="Kitchen"
                                        />
                                      )}
                                    </Field>
                                    <Field label="Link" class="w-56">
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          type="url"
                                          value={editUrl()}
                                          onInput={(e) => setEditUrl(e.currentTarget.value)}
                                          placeholder="https://…"
                                        />
                                      )}
                                    </Field>
                                  </Show>
                                  <Field label="Description" class="min-w-56 flex-1">
                                    {(field) => (
                                      <Textarea
                                        {...field}
                                        size="sm"
                                        rows={2}
                                        value={editDescription()}
                                        onInput={(e) => setEditDescription(e.currentTarget.value)}
                                      />
                                    )}
                                  </Field>
                                  <div class="w-full">
                                    <RegistryImageField
                                      weddingId={props.weddingId}
                                      imageKey={editImageKey()}
                                      onChange={setEditImageKey}
                                      idPrefix={`registry-edit-${item.id}`}
                                    />
                                  </div>
                                  <div class="flex items-end gap-2">
                                    <Button type="submit" variant="primary" size="sm">
                                      Save
                                    </Button>
                                    <Button variant="quiet" size="sm" onClick={closeEdit}>
                                      Cancel
                                    </Button>
                                  </div>
                                </form>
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
            {/* The instructions every grip points at, and where a move is
                announced. Ids are generated per list. */}
            <p {...reorder.hintProps()}>{reorder.hintText}</p>
            <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
          </Show>
        </Show>
      </Show>

      {/* ── Gifts received ────────────────────────────────────────────────── */}
      <Show when={props.view === "gifts"}>
        {/* The record that outlives the detail. Written by the retention sweep a
            year after the last event (three years after the wedding was
            created, when the sweep cannot read the event dates or it has no
            events), in the same
            pass that deletes the households every gift hangs off — so this is
            not a summary OF the log below, it is what stands INSTEAD of it. The
            copy has to say that outright, or a couple reads an empty log as an
            empty guest list. It names no period: the record does not say which
            rule applied. Rendered ONLY when a summary exists, i.e. only after
            the sweep. */}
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
                {/* Per currency, never added together: two currencies summed is
                    not an amount of anything. Each total names the gifts it
                    adds, so a count never sits beside a total of fewer. */}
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
                {/* Each gift as given, oldest first — the gift-log rule, with
                    no converted line because cire records no conversion. */}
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
                      {/* "More" only under a list; a record kept before gifts
                          were listed has nothing for them to be more than. */}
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
                {/* Exact: every gift is recorded in the wedding's currency,
                    whatever currency the guest paid it in on Stripe's page, and
                    cire converts nothing. Adding two currencies together gives a
                    number that is not an amount of anything, so a gift given
                    before the couple changed currency is counted here instead
                    of being folded into the figure above. */}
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

        {/* Each group gift's gifts taken together, against its target: the
            couple's status for it, which no guest sees. Not drawn once the
            sweep has taken the gifts — the record band above holds what came
            in, and a live figure would say nothing did. */}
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

        {/* The couple's own copy of the gift log: the view pages 50 at a time
            and the retention sweep deletes the whole log, so a
            download is the only way they keep who gave what. Shown only to an
            owner, and only when there is a log to download — after the sweep
            the list is empty and an export would hand back a header row. */}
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
            // After a sweep the log is empty because we deleted it — the band
            // above has just said so, and "No gifts yet." underneath it would
            // flatly contradict it.
            <Show when={!giftSummary()}>
              <p class="text-text-muted text-ui-sm italic">No gifts yet.</p>
            </Show>
          }
        >
          <ul ref={(el) => (giftList = el)} class="flex flex-col gap-1">
            <For each={gifts()}>
              {(gift) => {
                // One formatting pass per row: `formatMinorPair` was called
                // three times in the markup below, and it is the only
                // non-trivial work a gift row does.
                const money = giftMoney(gift);
                const status = giftStatus(gift);
                return (
                  <li class="border-border bg-surface/10 flex flex-col gap-1 rounded-sm border px-3 py-2">
                    <div class="flex flex-wrap items-center gap-3">
                      {/* Guest-authored — a text node, never markup. */}
                      <span class="text-text text-ui-base min-w-40 flex-1 font-medium">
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
                      {/* Danger is outlined: the red tint reads under 4.5:1 on the
                          pale theme. */}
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
                    {/* A refunded gift stays in the log and stays out of the
                        total, which is two facts a one-word pill cannot carry. */}
                    <Show when={gift.kind === "contribution" && gift.status === "refunded"}>
                      <p class="text-text-muted text-ui-sm">
                        This one went back to the guest, so it is not counted in the total above.
                      </p>
                    </Show>
                    {/* The wedding uses another Stripe account now: a refund on
                        this gift can only come from the one it was paid into. */}
                    <Show when={gift.paidIntoEarlierAccount === true}>
                      <p class="text-text-muted text-ui-sm">
                        Paid into an earlier Stripe account. Any refund comes from that account.
                      </p>
                    </Show>
                    {/* A hidden note arrives without its words, so there is
                        nothing of the guest's to render — only the fact. An
                        owner or editor can hide a shown note or show a hidden
                        one; a viewer sees which, and changes neither. */}
                    <Show
                      when={gift.noteHidden}
                      fallback={
                        <Show when={gift.note}>
                          <div class="flex flex-wrap items-baseline gap-x-3">
                            {/* Guest-authored — a text node, never markup. */}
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
