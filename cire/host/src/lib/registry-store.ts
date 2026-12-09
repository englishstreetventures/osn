// A `weddingId`-keyed cache for the organiser's gift registry — sibling of
// `vendors-store.ts`/`budget-store.ts`. Fetch-lift so switching modules doesn't
// refetch, and so the two registry sub-views (the gift list and the gift log)
// share ONE fetch. Effect is deliberately NOT imported (frontend code).
// Timestamps are ms-epoch numbers; money is minor units.
//
// This caches the WHOLE snapshot rather than the item list, because one GET
// answers with the settings, the items, the first page of the gift log and the
// wedding's primary currency together. Splitting them into separate caches here
// would mean three entries fed by one response, and a partial invalidation would
// then be able to leave the item list and the gift log disagreeing about which
// response they came from.
import { type Accessor, type Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { isWeddingClosed } from "./wedding-scope";

/** Why guests are offered no money gift and no cash fund, as the API names it.
 *  The first that applies; the API owns the order. */
export type MoneyGiftsBlock =
  | "payments_unavailable"
  /** The account's holder is no owner of the wedding now, or nobody is
   *  recorded: to owners only, since an editor reads `stripe_not_ready`. */
  | "payout_holder_absent"
  | "stripe_not_ready"
  | "stripe_currency_unknown"
  | "currency_mismatch"
  | "cash_gifts_off"
  /** Guests are offered no money, and the reason is for those who can edit
   *  the settings: a viewer is never told about the payout currency. */
  | "not_offered";

/** Registry-level settings. The portal reads these; the Stripe fields are
 *  reported by the server and never written from here. */
export interface RegistrySettings {
  weddingId: string;
  published: boolean;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
  /** Whether the wedding has a Stripe account. The account id itself never
   *  reaches the portal. */
  stripeConnected: boolean;
  /** The OSN profile of the owner who connected the account, the only one the
   *  API hands its onboarding link. `null` with no account, with nobody on
   *  record (then no owner may), and for anyone who is not an owner. */
  stripeConnectedByOsnProfileId: string | null;
  /** How the account came, to owners only: `standard` is the couple's own
   *  Stripe account, connected through Stripe and run in their own Stripe
   *  Dashboard, with no onboarding link of cire's. `null` with no account, for
   *  anyone who is not an owner, and from an API that predates it. */
  stripeAccountType?: "express" | "standard" | null;
  stripeChargesEnabled: boolean;
  /** `null` exactly when the guest list offers money and cash funds — the
   *  server's answer, by the guest list's own rule. Anything else, a value this
   *  build has no words for or the field missing included, means it does not. */
  moneyGiftsBlockedBy: MoneyGiftsBlock | null;
  /**
   * To owners only: the account money gifts are paid into is held by someone
   * who holds no owner seat here, or by nobody on record, so money gifts are
   * closed until an owner connects an account of their own. Apart from
   * `moneyGiftsBlockedBy`, which can name an earlier reason. `null` for anyone
   * who is not an owner; missing from an API that predates it. Only `true`
   * means absent, so the panel never reads a missing connector as absent.
   */
  payoutHolderAbsent?: boolean | null;
  /**
   * To owners only: the account generation these settings were read at. A
   * retire sends it back, so it acts only on the account the page showed.
   * `null` for anyone who is not an owner.
   */
  stripeAccountGeneration: number | null;
  updatedAt: number | null;
}

/** One gift-list row. `priceMinor` is denominated in the WEDDING's primary
 *  currency by definition — an item carries no currency of its own. */
export interface RegistryItem {
  id: string;
  weddingId: string;
  kind: "product" | "cash_fund";
  title: string;
  description: string | null;
  imageKey: string | null;
  imageCrop: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  /** Sum of non-released claim quantities. Derived server-side, never stored. */
  quantityClaimed: number;
  /** On a cash fund: a group gift (`isGroupGift`). Always false on a gift. */
  allowPartial: boolean;
  /** A fund's goal, or a group gift's target, in the wedding's minor units. */
  targetMinor: number | null;
  /**
   * What a group gift has raised; null or absent on everything else. Absent
   * also from an API that predates group gifts.
   */
  raised?: GroupGiftRaised | null;
  category: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * What has come in towards a group gift (`GroupGiftRaised` in cire-api): the
 * received gifts in the wedding's currency, how many, and how many more came
 * in another currency and are added to nothing.
 */
export interface GroupGiftRaised {
  raisedMinor: number;
  giftCount: number;
  otherCurrencyCount: number;
}

/** A cash fund that guests give towards one named item. */
export function isGroupGift(item: Pick<RegistryItem, "kind" | "allowPartial">): boolean {
  return item.kind === "cash_fund" && item.allowPartial === true;
}

/**
 * One row of the gift log — a claim or a contribution, flattened.
 *
 * `amountMinor`/`currency` are AS GIVEN. `primaryAmountMinor`/`primaryCurrency`
 * are non-null ONLY when the gift arrived in some other currency, so the view
 * shows the as-given figure as the headline with the primary line underneath.
 *
 * `note`, `displayName` and `familyName` are GUEST-AUTHORED. Every renderer must
 * put them in a text node — never `innerHTML`.
 */
export interface GiftLogEntry {
  kind: "claim" | "contribution";
  id: string;
  itemId: string | null;
  itemTitle: string | null;
  familyId: string;
  familyName: string;
  displayName: string | null;
  /** Claims only. */
  quantity: number | null;
  status: string;
  /** Null when the guest wrote none or a host hid it. */
  note: string | null;
  /**
   * A host hid this gift's note; `note` is then null and the words stay on the
   * server. Optional because the portal can deploy before the API that sends
   * it (no release job waits for the other); a missing flag reads as not
   * hidden.
   */
  noteHidden?: boolean;
  amountMinor: number | null;
  currency: string | null;
  primaryAmountMinor: number | null;
  primaryCurrency: string | null;
  fxRate: string | null;
  thankedAt: number | null;
  createdAt: number;
  /**
   * A money gift paid into a Stripe account the wedding does not name now, so
   * any refund on it comes from that earlier account. Optional because the
   * portal can deploy before the API that sends it; missing reads as no.
   */
  paidIntoEarlierAccount?: boolean;
}

/** What `POST …/gifts/:kind/:giftId/note-hidden` answers: the note as the gift
 *  log now shows it. After an unhide `note` carries the words, which the
 *  portal does not hold for a hidden row. */
export interface GiftNoteView {
  note: string | null;
  noteHidden: boolean;
}

/** One currency's cash gifts in the kept record. */
export interface GiftSummaryTotal {
  currency: string;
  amountMinor: number;
  /** How many gifts it adds; absent on a record kept before counts were. */
  count?: number;
}

/** One cash gift in the kept record: what arrived, in what, and on which day. */
export interface GiftSummaryGift {
  /** ISO day the gift was given. */
  on: string;
  amountMinor: number;
  currency: string;
}

/**
 * What cire kept when it deleted a wedding's gift detail.
 *
 * Present ONLY after the retention sweep: a year after the last event (three
 * years after the wedding was created, when the sweep cannot read its event
 * dates or it has no events) the guest households are deleted, and every
 * claim and contribution
 * goes with them. No
 * name, no household, no note — a record carrying those would be the deletion
 * undone in the field next door. It keeps the counts, a total per currency and
 * each cash gift's amount, currency and day, never converted. Mirrors
 * `GiftSummary` in `cire/api/src/services/retention.ts`.
 */
export interface GiftSummary {
  /** The day the detail was deleted, ISO. */
  sweptOn: string;
  /** The span the counted gifts arrived over, ISO days, both ends inclusive. */
  firstGiftOn: string;
  lastGiftOn: string;
  claims: { reserved: number; purchased: number };
  contributions: {
    count: number;
    totals: GiftSummaryTotal[];
    /**
     * Each cash gift, oldest first. Optional so an API that predates the list
     * still renders; `count - gifts.length` gifts are not listed one by one.
     */
    gifts?: GiftSummaryGift[];
  };
}

/** The whole registry as the organiser API returns it in one GET. */
export interface RegistrySnapshot {
  settings: RegistrySettings;
  items: RegistryItem[];
  gifts: GiftLogEntry[];
  /** Whether another page of gift-log rows sits past `gifts`. */
  giftsHasMore: boolean;
  /** The parting summary, or null while the gifts themselves are still here.
   *  Non-null means `gifts` is empty because we deleted it. */
  giftSummary: GiftSummary | null;
  /** The wedding's primary currency — what every authored figure is in. */
  currency: string;
  /** Succeeded contributions that are IN the primary currency, summed. A gift
   *  in some other currency that carries no conversion is left out and counted
   *  by `contributionsOtherCurrencyCount` instead, because a sum across
   *  currencies is not an amount of money. APPROXIMATE even so: a row that does
   *  carry a conversion was converted at its own snapshotted rate, so the view
   *  must label it as such. */
  contributionsPrimaryMinor: number;
  /** How many succeeded gifts the total above leaves out. Non-zero means it is
   *  not the whole of the money and the view has to say so. */
  contributionsOtherCurrencyCount: number;
  /** Whether this site can take a money gift at all: the API holds a Stripe
   *  key AND the webhook secret that records each gift. False means guests are
   *  offered no money and no cash fund, whatever the settings say. The same for
   *  every wedding, and never changed by a save. */
  takesPayments: boolean;
  /** Whether an owner may connect a Stripe account they already have: the API
   *  is set up for Stripe Connect OAuth. Missing reads as no. */
  connectsExistingStripe?: boolean;
}

/** A further page of the gift log, as `GET /registry/gifts?offset=` returns it —
 *  the snapshot's own two gift-log fields and nothing else, so a page appends
 *  onto the cached snapshot without renaming. */
export type GiftLogPage = Pick<RegistrySnapshot, "gifts" | "giftsHasMore">;

interface CacheEntry {
  snapshot: Accessor<RegistrySnapshot | null>;
  setSnapshot: Setter<RegistrySnapshot | null>;
}

const cache = new Map<string, CacheEntry>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [snapshot, setSnapshot] = createSharedSignal<RegistrySnapshot | null>(null);
    entry = { snapshot, setSnapshot };
    cache.set(weddingId, entry);
  }
  return entry;
}

export function registryAccessor(weddingId: string): Accessor<RegistrySnapshot | null> {
  return entryFor(weddingId).snapshot;
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function hasCachedRegistry(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.snapshot() != null;
}

export function setCachedRegistry(weddingId: string, snapshot: RegistrySnapshot): void {
  if (isWeddingClosed(weddingId)) return;
  entryFor(weddingId).setSnapshot(snapshot);
}

/** Subscribes only when the entry already exists — a read from a cold cache
 *  registers no dependency. Never use it for a value a view must track; use
 *  the accessor for that. */
export function peekCachedRegistry(weddingId: string): RegistrySnapshot | null {
  return cache.get(weddingId)?.snapshot() ?? null;
}

/**
 * Mark the cached snapshot stale, keeping both the SIGNAL and its VALUE.
 *
 * Deleting the map entry would mint a fresh signal on the next `entryFor`, and
 * every view that captured the old accessor at mount would then read a signal
 * nothing writes to again — a dead view with stale content. Every sibling
 * cache (`vendors-store`, `budget-store`, `tasks-store`, `enquiries-store`,
 * `events-store`, `guests-store`, `households-store`) notifies the same way.
 * The VALUE is kept as well: nulling it would flash the gift list and log
 * through a loading state on every organiser edit, so the snapshot stays and
 * the wedding is marked `stale` instead. `hasCachedRegistry`
 * treats a stale id as a miss, which is what makes the next
 * `ensureRegistryLoaded` actually refetch rather than short-circuiting on the
 * (still-present) cached value.
 *
 * A load already in flight was issued against PRE-invalidation state, so its
 * snapshot describes state that has since been mutated: the wedding's
 * GENERATION is bumped too, and a resolving fetch from an older generation
 * discards its result instead of caching it. Dropping the in-flight slot here
 * (not just bumping the generation) means the next `ensureRegistryLoaded`
 * does not join that doomed fetch — it starts a new one, at the cost of one
 * extra request. That is the right trade: joining would await a promise
 * whose result the generation guard is about to discard, leaving the caller
 * with `false` and the view unrefreshed until whatever call comes next.
 */
export function invalidateRegistry(weddingId: string): void {
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Monotonic per-wedding load generation, bumped by every invalidation. */
const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;

/** Wedding ids whose cached snapshot is known out of date but still worth
 *  showing while the refetch is in flight. */
const stale = new Set<string>();

/** How many of an item's wanted quantity are still unspoken for. Never negative
 *  — a race can land one claim past the wanted count, and a negative "still
 *  wanted" reads as a fault rather than as "fully claimed". */
export function stillWanted(item: RegistryItem): number {
  return Math.max(0, item.quantityWanted - item.quantityClaimed);
}

const inflight = new Map<string, Promise<boolean>>();

/**
 * Weddings whose Stripe capability has already been re-read this page load.
 *
 * It lives here rather than in the settings panel because the panel is behind a
 * `<Show>` and remounts on every sub-tab switch, and module state in the panel
 * would then outlive the cache it guards — including across tests. The state it
 * re-reads for (an account mid-onboarding) can sit unchanged for days; a page
 * reload is the one moment the answer is likely to have moved, and a reload
 * clears this.
 */
const stripeChecked = new Set<string>();

/** Claim the one live Stripe read this page load allows. False if already taken. */
export function claimStripeCheck(weddingId: string): boolean {
  if (stripeChecked.has(weddingId)) return false;
  stripeChecked.add(weddingId);
  return true;
}

export function ensureRegistryLoaded(
  weddingId: string,
  fetcher: () => Promise<RegistrySnapshot>,
): Promise<boolean> {
  // A closed wedding loads nothing: the caller is a view that has already
  // been torn down.
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedRegistry(weddingId)) return Promise.resolve(true);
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
          setCachedRegistry(weddingId, snap);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          // The refetch was refused or failed. The snapshot still on screen was
          // fetched under an authorisation this request could not confirm, so
          // it stops being shown: a demoted organiser must not keep reading
          // registry detail behind an error banner. Same generation guard — if
          // a newer invalidation has landed, a newer load owns the entry and
          // this one touches nothing.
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
 * Forget a wedding: release its snapshot, drop its in-flight slot, and bump its
 * generation so a load still in flight discards what it fetches. A view still
 * holding the old accessor reads `null` from then on. The generation is bumped
 * rather than deleted, because a deleted one reads as 0 — the same value an
 * old load captured — and that load would then cache what it fetched.
 */
export function dropRegistry(weddingId: string): void {
  cache.get(weddingId)?.setSnapshot(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetRegistryCache(): void {
  cache.clear();
  inflight.clear();
  stripeChecked.clear();
  generation.clear();
  stale.clear();
}
