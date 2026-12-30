import {
  families,
  registryClaims,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  registryStripeOAuthStates,
  weddingHosts,
  weddingInviteCustomisations,
  weddings,
} from "@cire/db";
import { epochSecondsToInstant, toEpochSeconds } from "@cire/db/instant";
import { fromStripeAmount, toStripeAmount } from "@cire/places/gift-amount";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import {
  commitBatchResults,
  commitGroupedBatches,
  type Db,
  DbService,
  dbQuery,
  outerColumn,
  unionColumn,
} from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { utcDay } from "../lib/calendar-day";
import { REGISTRY_IMAGE_NAME } from "./invite-assets";
import { payoutHolderAbsentSql } from "./payout-holder";
import type { GiftSummary, GiftSummaryGift, GiftSummaryTotal } from "./retention";
import { normaliseTier, tierAtLeast } from "./tiers";

/** No item with this id under this wedding (missing or another wedding's). 404-class. */
export class RegistryItemNotInWedding extends Data.TaggedError("RegistryItemNotInWedding") {}
/** The claim would take the item past `quantity_wanted`. 409-class. */
export class ItemFullyClaimed extends Data.TaggedError("ItemFullyClaimed") {}
/** No claim/contribution with this id under this wedding. 404-class. */
export class GiftNotInWedding extends Data.TaggedError("GiftNotInWedding") {}
/** The claiming household is not on this wedding's guest list. 404-class. */
export class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding") {}
class RegistryPreviewSession extends Data.TaggedError("RegistryPreviewSession") {}
/** The image key names another wedding's object. 400-class. */
export class ImageKeyNotInWedding extends Data.TaggedError("ImageKeyNotInWedding") {}
class StripeNotReady extends Data.TaggedError("StripeNotReady")<{
  readonly current: RegistrySettingsDto;
}> {}
/**
 * Cash gifts asked for in a currency the connected account cannot settle.
 * 409-class.
 */
export class CurrencyMismatch extends Data.TaggedError("CurrencyMismatch")<{
  readonly current: RegistrySettingsDto;
}> {}
class SettlementCurrencyUnknown extends Data.TaggedError("SettlementCurrencyUnknown")<{
  readonly current: RegistrySettingsDto;
}> {}
class PayoutHolderAbsent extends Data.TaggedError("PayoutHolderAbsent")<{
  readonly current: RegistrySettingsDto;
}> {}
/**
 * A settings write whose `expected` values no longer match the row: someone
 * else saved one of the same fields since this caller read it. 409-class.
 * Carries the row as it stands, so the caller can show what changed.
 */
export class SettingsChanged extends Data.TaggedError("SettingsChanged")<{
  readonly current: RegistrySettingsDto;
}> {}
class CashGiftsUnavailable extends Data.TaggedError("CashGiftsUnavailable") {}
class FundUnavailable extends Data.TaggedError("FundUnavailable") {}
/**
 * An owner named a wedding to take a Stripe account from, and it is not one
 * whose account they may give this wedding: nobody, someone else or an
 * operator's record connected it there, the caller no longer owns it, it is
 * deleted, or it has no account. One answer for all of them, so the route says
 * nothing about a wedding the caller cannot see. 404-class.
 */
export class StripeAccountNotFound extends Data.TaggedError("StripeAccountNotFound") {}
/** The wedding already has a Stripe account, which is never replaced. 409-class. */
export class StripeAlreadyConnected extends Data.TaggedError("StripeAlreadyConnected")<{
  readonly current: RegistrySettingsDto;
}> {}
/**
 * The account would sit beside an owner of this wedding who is not an owner of
 * the wedding it came from: once it were here, they could remove its connector
 * and keep it. 409-class.
 */
export class StripeOwnersDiffer extends Data.TaggedError("StripeOwnersDiffer")<{
  readonly current: RegistrySettingsDto;
}> {}
/**
 * A retire found the wedding's account, or its generation, not the one the
 * caller read: no account now, another one, or the same one cleared and
 * connected again. Carries the settings as they stand. 409-class.
 */
export class StripeAccountChanged extends Data.TaggedError("StripeAccountChanged")<{
  readonly current: RegistrySettingsDto;
}> {}
/**
 * A retire named an owner to hand money gifts to who is not one: not an
 * owner seat here, the caller themself, or named by someone other than the
 * account's holder. 409-class.
 */
export class HandoverNotOwner extends Data.TaggedError("HandoverNotOwner") {}
/** A retire by a caller who no longer owns the live wedding. 403-class. */
export class StripeRetireForbidden extends Data.TaggedError("StripeRetireForbidden") {}

/**
 * By whose standing an account was retired, as `registry_retired_accounts`
 * stores it: its holder named an owner (`handed_over`) or no one
 * (`disconnected`); another owner retired it while the holder held an owner
 * seat (`replaced`), or while no current owner held it (`holder_absent`).
 */
export type RetireReason = "handed_over" | "disconnected" | "replaced" | "holder_absent";
class RegistryItemFieldsInvalid extends Data.TaggedError("RegistryItemFieldsInvalid") {}
/** The wedding is at its item ceiling. 409-class. */
export class RegistryItemLimitReached extends Data.TaggedError("RegistryItemLimitReached") {}
/**
 * A quantity outside the range the CHECK constraints allow. The service
 * refuses it so the caller gets a tagged error rather than a raw D1 constraint
 * throw, which surfaces as a 500 and says nothing useful.
 */
export class InvalidQuantity extends Data.TaggedError("InvalidQuantity") {}
class RegistryNotVisible extends Data.TaggedError("RegistryNotVisible") {}

const GIFT_LOG_PAGE = 50;
const MAX_GIFT_LOG_OFFSET = 500;
const MAX_ITEMS_PER_WEDDING = 500;
const SUMMARY_PICTURES = 4;
const MIN_CLAIM_QUANTITY = 1;
const MAX_CLAIM_QUANTITY = 99;

export type RegistryItemKind = "product" | "cash_fund";
type RegistryClaimStatus = "reserved" | "purchased" | "released";
type RegistryContributionStatus = "pending" | "succeeded" | "failed" | "refunded" | "disputed";
/** Which table a gift-log row came from — the discriminator the portal reads. */
export type GiftKind = "claim" | "contribution";

/**
 * The settings row as the server reads it, Stripe account id and payouts flag
 * included. Server-side only: the Stripe routes and the guest gates read it.
 * Never a response body — the organiser surfaces send `RegistrySettingsDto`.
 */
interface RegistrySettingsRecord {
  weddingId: string;
  published: boolean;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
  stripeAccountId: string | null;
  /**
   * The owner who connected `stripeAccountId`, and so the only one who may open
   * its onboarding links. Null beside an account: nobody is recorded, and no
   * owner may.
   */
  stripeConnectedByOsnProfileId: string | null;
  /**
   * How the account came to cire, as stored: NULL beside an account reads as
   * `express` ({@link accountTypeOf}).
   */
  stripeAccountType: StripeAccountType | null;
  stripeChargesEnabled: boolean;
  stripePayoutsEnabled: boolean;
  /** The currency Stripe settles the account in, upper case, or null while unknown. */
  stripeDefaultCurrency: string | null;
  /**
   * There is an account and its holder holds no owner seat on this wedding,
   * or none is recorded (`payoutHolderAbsentSql`). False with no account.
   */
  payoutHolderAbsent: boolean;
  /**
   * Counts the accounts this row has held: every attach and every retire moves
   * it on. 0 for a wedding with no row.
   */
  stripeAccountGeneration: number;
  updatedAt: number | null;
}

/**
 * How a wedding's Stripe account came to cire. `express`: one cire created and
 * runs onboarding for. `standard`: the couple's own, connected through Stripe
 * Connect OAuth and managed in their own Dashboard, which carries Stripe's fees
 * and its disputes itself on the direct charges cire makes.
 */
export type StripeAccountType = "express" | "standard";

/**
 * The type of the account a row names, or null with none. A NULL column beside
 * an account is `express`: every account a Worker without the column attached
 * was one cire created, and so is one an older Worker gives another wedding
 * during a deploy or a rollback.
 */
export const accountTypeOf = (settings: {
  stripeAccountId: string | null;
  stripeAccountType: StripeAccountType | null;
}): StripeAccountType | null =>
  settings.stripeAccountId === null ? null : (settings.stripeAccountType ?? "express");

/**
 * Why guests are offered no money gift and no cash fund today. The first that
 * applies, in this order: what the couple cannot fix with the switch comes
 * before the switch, so a couple with money off and an account in another
 * currency are told the currency, which turning money on would be refused for.
 * The four middle values are the settings PUT's own 409 codes.
 */
export type MoneyGiftsBlock =
  | "payments_unavailable"
  | "payout_holder_absent"
  | "stripe_not_ready"
  | "stripe_currency_unknown"
  | "currency_mismatch"
  | "cash_gifts_off"
  | "not_offered";

/**
 * The settings as the organiser API sends them — the registry snapshot and the
 * settings PUT. Every co-host with read access receives this, so it carries only
 * what the settings view shows: whether an account is connected, not its id;
 * whether it can charge, not whether it pays out; and why guests cannot give
 * money. For an editor or an owner that reason can say whether the account
 * settles in the wedding's currency — and so which currency, when it does. A
 * route sends it through {@link settingsForReader}, which names the owner who
 * connected the account to owners only, and tells a member who cannot edit
 * nothing about the payout currency.
 */
export interface RegistrySettingsDto {
  weddingId: string;
  published: boolean;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
  stripeConnected: boolean;
  /**
   * The OSN profile of the owner who connected the account: the one owner the
   * portal offers its onboarding link. Null with no account, with nobody
   * recorded, and for anyone who is not an owner.
   */
  stripeConnectedByOsnProfileId: string | null;
  /**
   * The connected account's type, to owners only (`settingsForReader`): a
   * `standard` account is managed in its holder's own Stripe Dashboard and has
   * no onboarding link. Null with no account, and for anyone not an owner.
   */
  stripeAccountType: StripeAccountType | null;
  stripeChargesEnabled: boolean;
  /**
   * `null` exactly when the guest list offers money and cash funds: the same
   * answer the guest gate gives (`moneyGiftsBlock`), so the portal applies no
   * rule of its own.
   */
  moneyGiftsBlockedBy: MoneyGiftsBlock | null;
  /**
   * To owners only (`settingsForReader`): the account money gifts are paid
   * into is held by someone who holds no owner seat here, or by nobody on
   * record, so money gifts are closed. Apart from `moneyGiftsBlockedBy`, which
   * can name an earlier reason. Null for anyone who is not an owner.
   */
  payoutHolderAbsent: boolean | null;
  /**
   * To owners only (`settingsForReader`): the account generation these
   * settings were read at, which the retire sends back so it acts only on the
   * account the page showed. Null for anyone who is not an owner.
   */
  stripeAccountGeneration: number | null;
  updatedAt: number | null;
}

/** Why an account an owner connected on another wedding cannot take this one's gifts. */
export type ReusableAccountBlock = "currency_mismatch" | "stripe_owners_differ";

/**
 * One Stripe account the caller connected on another wedding they own, as
 * `GET …/registry/stripe/accounts` offers it: by the weddings it takes gifts
 * for, never by its id, and never with the currency it settles in — only
 * whether that is known and, through `blockedBy`, whether it matches.
 */
export interface ReusableStripeAccountDto {
  /** The wedding to name when giving this one the account. */
  fromWeddingId: string;
  /** Every wedding of the caller's the account takes gifts for, by name. */
  weddingNames: string[];
  chargesEnabled: boolean;
  /** Whether Stripe has said which currency the account settles in. */
  currencyKnown: boolean;
  /** Why it cannot take this wedding's gifts, or null when it can. */
  blockedBy: ReusableAccountBlock | null;
}

/** What `POST …/registry/stripe/refresh` answers, all from the row as stored. */
export interface StripeStatusDto {
  connected: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  moneyGiftsBlockedBy: MoneyGiftsBlock | null;
  /** As on the settings; the refresh is owner-only, so always told. */
  payoutHolderAbsent: boolean;
}

/** Whether this deployment can take a money gift at all — see `createApp`. */
interface MoneyDeployment {
  /**
   * True exactly when the contribute route is mounted: a Stripe key and the
   * Connect webhook secret. Required, with no default, so no caller can say
   * guests can give money by leaving it out.
   */
  readonly takesPayments: boolean;
}

/**
 * What has come in towards a group gift, as the couple see it.
 *
 * Only `succeeded` gifts: a gift still pending, one that failed, one held in a
 * dispute and one refunded in full are not money the couple have. A partial
 * refund leaves the gift in at the amount given, as the gift log and the
 * wedding's total show it. Keyed by currency the way the wedding's total is
 * (`contributionsByCurrency`): a gift in the wedding's currency adds to
 * `raisedMinor`, and one in any other is counted in `otherCurrencyCount` and
 * added to nothing.
 */
export interface GroupGiftRaised {
  /** Minor units of the wedding's currency. */
  raisedMinor: number;
  /** How many gifts `raisedMinor` adds. */
  giftCount: number;
  /** Gifts towards it in another currency, left out of `raisedMinor`. */
  otherCurrencyCount: number;
}

export interface RegistryItemDto {
  id: string;
  weddingId: string;
  kind: RegistryItemKind;
  title: string;
  description: string | null;
  imageKey: string | null;
  imageCrop: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  /** Sum of non-released claim quantities. Derived, never stored. */
  quantityClaimed: number;
  /**
   * On a cash fund, the fund is a GROUP GIFT: money several households give
   * towards one named item, which the couple buy themselves. Set at create and
   * never changed. Always false on a gift to reserve.
   */
  allowPartial: boolean;
  /** A cash fund's goal, or a group gift's target, in the wedding's minor units. */
  targetMinor: number | null;
  /**
   * What a group gift has raised; null on everything else. Derived, never
   * stored, and the couple's alone: no guest route sends it. Whether the
   * target is reached is this against `targetMinor`, and nothing caps it.
   */
  raised: GroupGiftRaised | null;
  category: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * One row of the couple's gift log — a claim or a contribution, flattened into a
 * shape the portal renders uniformly.
 *
 * `amountMinor`/`currency` are AS GIVEN. `primaryAmountMinor`/`primaryCurrency`
 * are the primary-currency equivalent and are non-null ONLY when the gift arrived
 * in some other currency; the portal shows the as-given figure as the primary
 * visual with the primary line underneath, and a single figure otherwise.
 */
export interface GiftLogEntryDto {
  kind: GiftKind;
  id: string;
  itemId: string | null;
  itemTitle: string | null;
  familyId: string;
  familyName: string;
  displayName: string | null;
  /** Claims only. */
  quantity: number | null;
  status: string;
  /** The guest's note, or null when there is none or a host has hidden it. */
  note: string | null;
  /** A host hid this gift's note. The text is withheld, not deleted. */
  noteHidden: boolean;
  amountMinor: number | null;
  currency: string | null;
  primaryAmountMinor: number | null;
  primaryCurrency: string | null;
  fxRate: string | null;
  thankedAt: number | null;
  createdAt: number;
  /**
   * A money gift paid into an account the wedding does not name now: its
   * recorded account is set and is not the current one, or the wedding names
   * none. Any refund on it comes from that earlier account. False on a claim
   * and on a gift with no recorded account.
   */
  paidIntoEarlierAccount: boolean;
}

/** A gift's note as an organiser surface may show it. */
interface GiftNoteView {
  note: string | null;
  noteHidden: boolean;
}

/**
 * A gift note as the couple's gift log and its CSV show it.
 *
 * A hidden note is sent as `null` with `noteHidden: true`, so its text never
 * leaves the API for an organiser surface. The row keeps the text, which is
 * what lets the guest's own view and a data-subject request still read it.
 *
 * `noteHidden` is true only when there are words to hide, judged the way the
 * portal judges whether to show a note (a truthy string): a hidden row whose
 * note is null or empty says nothing was hidden, because nothing was.
 */
export function giftNoteView(note: string | null, hiddenAt: Temporal.Instant | null): GiftNoteView {
  if (hiddenAt === null) return { note, noteHidden: false };
  return { note: null, noteHidden: Boolean(note) };
}

export interface RegistrySnapshot {
  settings: RegistrySettingsDto;
  items: RegistryItemDto[];
  gifts: GiftLogEntryDto[];
  /** Whether another page of gift-log rows sits past `gifts`. */
  giftsHasMore: boolean;
  /**
   * The record the retention sweep left behind — counts, totals and each money
   * gift's amount and day, no names — or null.
   *
   * Non-null means the sweep has run and the per-guest detail is DELETED — so
   * `gifts` above is empty not because nothing arrived but because we erased
   * it, and the portal has to say which. Null is the ordinary case: the gift
   * log is still the record.
   */
  giftSummary: GiftSummary | null;
  /** The wedding's primary currency — what every authored figure is in. */
  currency: string;
  /**
   * Sum of the succeeded contributions that are IN the primary currency, and
   * only those. A row that arrived in some other currency and carries no
   * conversion is counted by `contributionsOtherCurrencyCount` instead of being
   * added in, because a sum across currencies is not an amount of money.
   *
   * Still APPROXIMATE where a row does carry a conversion: that row was
   * converted at its own snapshotted rate, so this is a sum of historical
   * conversions, not a live valuation. The portal must label it as such.
   */
  contributionsPrimaryMinor: number;
  /**
   * How many succeeded contributions this total leaves out — rows whose
   * currency, after the primary-currency snapshot is taken into account, is not
   * the wedding's. Non-zero means the figure above is not the whole of the
   * money, and the portal has to say so rather than showing one total.
   */
  contributionsOtherCurrencyCount: number;
}

/** The six fields the settings view edits. */
interface RegistrySettingsFields {
  published: boolean;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
}

const SETTINGS_FIELDS = [
  "published",
  "headline",
  "message",
  "cashGiftsEnabled",
  "shippingAddress",
  "shippingVisibleFrom",
] as const satisfies readonly (keyof RegistrySettingsFields)[];

interface UpdateRegistrySettingsPatch extends Partial<RegistrySettingsFields> {
  /**
   * What the caller last saw for a field it is changing. A field named here is
   * written only if the row still holds that value, or already holds the new
   * one; otherwise the write fails `SettingsChanged` and changes nothing.
   * Optional: a caller that leaves it out gets last-writer-wins.
   */
  expected?: Partial<RegistrySettingsFields>;
}

interface CreateRegistryItemInput {
  weddingId: string;
  kind?: RegistryItemKind;
  title: string;
  description: string | null;
  imageKey: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  category: string | null;
  /** A cash fund's goal; must be null (or absent) on a gift to reserve. */
  targetMinor?: number | null;
  /**
   * Make the cash fund a group gift. Only on a `cash_fund`, and only with a
   * target: a group gift without one is a plain fund.
   */
  allowPartial?: boolean;
}

interface UpdateRegistryItemPatch {
  title?: string;
  description?: string | null;
  imageKey?: string | null;
  imageCrop?: string | null;
  externalUrl?: string | null;
  priceMinor?: number | null;
  quantityWanted?: number;
  category?: string | null;
  targetMinor?: number | null;
}

function kindTheFieldsNeed(fields: {
  externalUrl?: string | null;
  priceMinor?: number | null;
  quantityWanted?: number;
  category?: string | null;
  targetMinor?: number | null;
}): RegistryItemKind | "both" | null {
  const product =
    (fields.priceMinor ?? null) !== null ||
    (fields.externalUrl ?? null) !== null ||
    (fields.category ?? null) !== null ||
    (fields.quantityWanted !== undefined && fields.quantityWanted !== 1);
  const fund = (fields.targetMinor ?? null) !== null;
  if (product && fund) return "both";
  if (product) return "product";
  if (fund) return "cash_fund";
  return null;
}

interface SettingsRow {
  weddingId: string;
  published: boolean;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
  stripeAccountId: string | null;
  stripeConnectedByOsnProfileId: string | null;
  stripeAccountType: StripeAccountType | null;
  stripeChargesEnabled: boolean;
  stripePayoutsEnabled: boolean;
  stripeDefaultCurrency: string | null;
  stripeAccountUpdatedAt: Temporal.Instant | null;
  stripeAccountGeneration: number;
  giftSummaryJson: string | null;
  giftSummaryAt: Temporal.Instant | null;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

interface ItemRow {
  id: string;
  weddingId: string;
  kind: RegistryItemKind;
  title: string;
  description: string | null;
  imageKey: string | null;
  imageCrop: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  allowPartial: boolean;
  targetMinor: number | null;
  category: string | null;
  sortOrder: number;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

/**
 * Is this item a group gift? A cash fund with `allowPartial` — the one test
 * every reader uses, the target aside: a group gift whose target is missing
 * (written by a rollback or by hand) is still a group gift.
 */
export const isGroupGift = (item: { kind: RegistryItemKind; allowPartial: boolean }): boolean =>
  item.kind === "cash_fund" && item.allowPartial;

const NOTHING_RAISED: GroupGiftRaised = { raisedMinor: 0, giftCount: 0, otherCurrencyCount: 0 };

const defaultSettings = (weddingId: string): RegistrySettingsRecord => ({
  weddingId,
  published: false,
  headline: null,
  message: null,
  cashGiftsEnabled: false,
  shippingAddress: null,
  shippingVisibleFrom: null,
  stripeAccountId: null,
  stripeConnectedByOsnProfileId: null,
  stripeAccountType: null,
  stripeChargesEnabled: false,
  stripePayoutsEnabled: false,
  stripeDefaultCurrency: null,
  payoutHolderAbsent: false,
  stripeAccountGeneration: 0,
  updatedAt: null,
});

type SettingsRowRead = SettingsRow & { payoutHolderAbsent: number | null };

const toSettingsRecord = (r: SettingsRowRead): RegistrySettingsRecord => ({
  weddingId: r.weddingId,
  published: r.published,
  headline: r.headline,
  message: r.message,
  cashGiftsEnabled: r.cashGiftsEnabled,
  shippingAddress: r.shippingAddress,
  shippingVisibleFrom: r.shippingVisibleFrom,
  stripeAccountId: r.stripeAccountId,
  stripeConnectedByOsnProfileId: r.stripeConnectedByOsnProfileId,
  stripeAccountType: r.stripeAccountType,
  stripeChargesEnabled: r.stripeChargesEnabled,
  stripePayoutsEnabled: r.stripePayoutsEnabled,
  stripeDefaultCurrency: r.stripeDefaultCurrency,
  payoutHolderAbsent: r.payoutHolderAbsent === 1,
  stripeAccountGeneration: r.stripeAccountGeneration,
  updatedAt: r.updatedAt.epochMilliseconds,
});

const accountMoneyBlock = (
  settings: RegistrySettingsRecord,
  currency: string,
): Exclude<MoneyGiftsBlock, "payments_unavailable"> | null => {
  if (settings.payoutHolderAbsent) return "payout_holder_absent";
  if (settings.stripeAccountId === null || !settings.stripeChargesEnabled) {
    return "stripe_not_ready";
  }
  if (!settings.stripeDefaultCurrency) return "stripe_currency_unknown";
  if (settings.stripeDefaultCurrency.toUpperCase() !== currency.toUpperCase()) {
    return "currency_mismatch";
  }
  return settings.cashGiftsEnabled ? null : "cash_gifts_off";
};

const takesMoney = (settings: RegistrySettingsRecord, currency: string): boolean =>
  accountMoneyBlock(settings, currency) === null;

const moneyGiftsBlock = (
  deployment: MoneyDeployment,
  settings: RegistrySettingsRecord,
  currency: string,
): MoneyGiftsBlock | null =>
  deployment.takesPayments ? accountMoneyBlock(settings, currency) : "payments_unavailable";

const moneyIsOpen = (
  takesPayments: boolean,
  settings: RegistrySettingsRecord,
  currency: string,
): boolean => moneyGiftsBlock({ takesPayments }, settings, currency) === null;

/** What the reader of a settings body may do: edit the list, and manage the wedding. */
export interface SettingsReader {
  readonly canEdit: boolean;
  readonly canManage: boolean;
}

/**
 * The settings as one reader receives them; every organiser response that
 * carries settings goes through here.
 *
 * Only an owner is told which owner connected the account, how it came to
 * cire, and whether its holder still holds an owner seat: the portal needs the
 * first two to offer that owner, and no one else, the onboarding link or the
 * way to their own Stripe Dashboard, and an editor or a viewer need not know
 * whose bank the gifts reach. So to anyone else an account whose holder is
 * absent reads as one Stripe has not finished with, a state they already see:
 * it cannot charge, and `payout_holder_absent` reads `stripe_not_ready`. A
 * reason that comes first, `payments_unavailable`, passes through.
 *
 * A member who cannot edit is also told less about why guests cannot give
 * money. The two currency reasons are an editor's to act on, and they say
 * whether the payout account settles in the wedding's currency, so this reader
 * is told only what follows from what they already see: money gifts are off
 * (`cash_gifts_off`) or, with them on, guests are not offered money
 * (`not_offered`). The other reasons follow from `takesPayments` and the Stripe
 * flags, which every member receives, and pass through.
 */
export function settingsForReader(
  settings: RegistrySettingsDto,
  reader: SettingsReader,
): RegistrySettingsDto {
  const told = reader.canManage
    ? settings
    : {
        ...settings,
        stripeConnectedByOsnProfileId: null,
        stripeAccountType: null,
        stripeChargesEnabled: settings.stripeChargesEnabled && !settings.payoutHolderAbsent,
        moneyGiftsBlockedBy:
          settings.moneyGiftsBlockedBy === "payout_holder_absent"
            ? "stripe_not_ready"
            : settings.moneyGiftsBlockedBy,
        payoutHolderAbsent: null,
        stripeAccountGeneration: null,
      };
  if (reader.canEdit) return told;
  switch (told.moneyGiftsBlockedBy) {
    case "stripe_currency_unknown":
    case "currency_mismatch":
      return {
        ...told,
        moneyGiftsBlockedBy: settings.cashGiftsEnabled ? "not_offered" : "cash_gifts_off",
      };
    default:
      return told;
  }
}

const toSettingsDto = (
  s: RegistrySettingsRecord,
  deployment: MoneyDeployment,
  currency: string,
): RegistrySettingsDto => ({
  weddingId: s.weddingId,
  published: s.published,
  headline: s.headline,
  message: s.message,
  cashGiftsEnabled: s.cashGiftsEnabled,
  shippingAddress: s.shippingAddress,
  shippingVisibleFrom: s.shippingVisibleFrom,
  stripeConnected: s.stripeAccountId !== null,
  stripeConnectedByOsnProfileId: s.stripeConnectedByOsnProfileId,
  stripeAccountType: accountTypeOf(s),
  stripeChargesEnabled: s.stripeChargesEnabled,
  moneyGiftsBlockedBy: moneyGiftsBlock(deployment, s, currency),
  payoutHolderAbsent: s.payoutHolderAbsent,
  stripeAccountGeneration: s.stripeAccountGeneration,
  updatedAt: s.updatedAt,
});

const isCurrencyTotal = (value: unknown): value is GiftSummaryTotal =>
  typeof value === "object" &&
  value !== null &&
  "currency" in value &&
  typeof value.currency === "string" &&
  "amountMinor" in value &&
  typeof value.amountMinor === "number" &&
  Number.isFinite(value.amountMinor) &&
  (!("count" in value) || (typeof value.count === "number" && Number.isFinite(value.count)));

const isListedGift = (value: unknown): value is GiftSummaryGift =>
  typeof value === "object" &&
  value !== null &&
  "on" in value &&
  typeof value.on === "string" &&
  "amountMinor" in value &&
  typeof value.amountMinor === "number" &&
  Number.isFinite(value.amountMinor) &&
  "currency" in value &&
  typeof value.currency === "string";

const isClaimCounts = (value: unknown): value is { reserved: number; purchased: number } =>
  typeof value === "object" &&
  value !== null &&
  "reserved" in value &&
  typeof value.reserved === "number" &&
  Number.isFinite(value.reserved) &&
  "purchased" in value &&
  typeof value.purchased === "number" &&
  Number.isFinite(value.purchased);

const isContributionTotals = (
  value: unknown,
): value is { count: number; totals: GiftSummaryTotal[]; gifts?: unknown } =>
  typeof value === "object" &&
  value !== null &&
  "count" in value &&
  typeof value.count === "number" &&
  Number.isFinite(value.count) &&
  "totals" in value &&
  Array.isArray(value.totals) &&
  value.totals.every(isCurrencyTotal);

const isGiftSummary = (value: unknown): value is GiftSummary =>
  typeof value === "object" &&
  value !== null &&
  "sweptOn" in value &&
  typeof value.sweptOn === "string" &&
  "firstGiftOn" in value &&
  typeof value.firstGiftOn === "string" &&
  "lastGiftOn" in value &&
  typeof value.lastGiftOn === "string" &&
  "claims" in value &&
  isClaimCounts(value.claims) &&
  "contributions" in value &&
  isContributionTotals(value.contributions);

/**
 * Decode `registry_settings.gift_summary_json` — the record the retention sweep
 * leaves behind when it deletes the guest data (`./retention` says when), in the
 * same pass that deletes the
 * households every claim and contribution hangs off (`GiftSummary` in
 * `./retention`).
 *
 * Both columns or neither. `gift_summary_at` is set by the same UPDATE, so JSON
 * without it is a half-written row rather than a record, and a timestamp without
 * JSON has nothing to say.
 *
 * Copied field by field, never the parsed object whole — the rule `decodePalette`
 * follows in `./claim`. This blob is the one part of the organiser snapshot not
 * built out of typed columns, and spreading it would let anything a later writer
 * (or a hand-edited row) puts in there ride out to the portal. Malformed reads as
 * ABSENT rather than throwing: a bad blob then costs the couple one band on a
 * page, where a throw costs them the whole registry screen. The retention sweep
 * reads a stored summary through this too, before adding a returning wedding's
 * new gifts to it.
 *
 * The list of money gifts is read entry by entry: a summary kept before gifts
 * were listed has none, and reads as an empty list (its `count` then says how
 * many were not listed); a malformed entry is dropped and the rest kept.
 */
export function decodeGiftSummary(
  raw: string | null,
  at: Temporal.Instant | null,
): GiftSummary | null {
  if (raw === null || at === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isGiftSummary(parsed)) return null;
  return {
    sweptOn: parsed.sweptOn,
    firstGiftOn: parsed.firstGiftOn,
    lastGiftOn: parsed.lastGiftOn,
    claims: { reserved: parsed.claims.reserved, purchased: parsed.claims.purchased },
    contributions: {
      count: parsed.contributions.count,
      totals: parsed.contributions.totals.map((total) =>
        total.count === undefined
          ? { currency: total.currency, amountMinor: total.amountMinor }
          : { currency: total.currency, amountMinor: total.amountMinor, count: total.count },
      ),
      gifts: (Array.isArray(parsed.contributions.gifts) ? parsed.contributions.gifts : [])
        .filter(isListedGift)
        .map((gift) => ({ on: gift.on, amountMinor: gift.amountMinor, currency: gift.currency })),
    },
  };
}

const toItemDto = (
  r: ItemRow,
  quantityClaimed: number,
  raised?: GroupGiftRaised,
): RegistryItemDto => ({
  id: r.id,
  weddingId: r.weddingId,
  kind: r.kind,
  title: r.title,
  description: r.description,
  imageKey: r.imageKey,
  imageCrop: r.imageCrop,
  externalUrl: r.externalUrl,
  priceMinor: r.priceMinor,
  quantityWanted: r.quantityWanted,
  quantityClaimed,
  allowPartial: r.allowPartial,
  targetMinor: r.targetMinor,
  raised: isGroupGift(r) ? (raised ?? NOTHING_RAISED) : null,
  category: r.category,
  sortOrder: r.sortOrder,
  createdAt: r.createdAt.epochMilliseconds,
  updatedAt: r.updatedAt.epochMilliseconds,
});

function settingsWithCurrency(weddingId: string): Effect.Effect<
  {
    row: SettingsRow | null;
    record: RegistrySettingsRecord;
    currency: string;
  },
  never,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [joined] = yield* dbQuery(() =>
      db
        .select({
          settings: registrySettings,
          currency: weddings.currency,
          payoutHolderAbsent: payoutHolderAbsentSql(),
        })
        .from(weddings)
        .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
        .where(eq(weddings.id, weddingId))
        .all(),
    );
    const found = joined as
      | { settings: SettingsRow | null; currency: string; payoutHolderAbsent: number }
      | undefined;
    const row = found?.settings ?? null;
    return {
      row,
      record: row
        ? toSettingsRecord({ ...row, payoutHolderAbsent: found?.payoutHolderAbsent ?? 0 })
        : defaultSettings(weddingId),
      currency: found?.currency ?? "AUD",
    };
  });
}

function claimedByItem(weddingId: string): Effect.Effect<Map<string, number>, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          itemId: registryClaims.itemId,
          claimed: sql<number>`coalesce(sum(${registryClaims.quantity}), 0)`.mapWith(Number),
        })
        .from(registryClaims)
        .where(
          and(eq(registryClaims.weddingId, weddingId), sql`${registryClaims.status} <> 'released'`),
        )
        .groupBy(registryClaims.itemId)
        .all(),
    );
    const map = new Map<string, number>();
    for (const r of rows as { itemId: string; claimed: number }[]) {
      map.set(r.itemId, r.claimed);
    }
    return map;
  });
}

function moneyOnRefusal(
  record: RegistrySettingsRecord,
  currency: string,
  deployment: MoneyDeployment,
): PayoutHolderAbsent | StripeNotReady | SettlementCurrencyUnknown | CurrencyMismatch | null {
  const current = () => toSettingsDto(record, deployment, currency);
  switch (accountMoneyBlock(record, currency)) {
    case "payout_holder_absent":
      return new PayoutHolderAbsent({ current: current() });
    case "stripe_not_ready":
      return new StripeNotReady({ current: current() });
    case "stripe_currency_unknown":
      return new SettlementCurrencyUnknown({ current: current() });
    case "currency_mismatch":
      return new CurrencyMismatch({ current: current() });
    default:
      return null;
  }
}

/** What Stripe said about a connected account, as the two writers pass it. */
interface StripeAccountState {
  id: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /**
   * The currency Stripe settles this account in, upper-case ISO, or null when
   * Stripe has not decided one yet. `undefined` means the caller read a
   * payload that did not mention it at all, and the stored value is left
   * exactly as it is.
   */
  defaultCurrency?: string | null;
  /**
   * When STRIPE said it, in seconds — the event's own `created`, never our
   * clock. Absent only for the live `…/stripe/refresh` read, which is by
   * definition current.
   */
  observedAt?: number;
}

function writeStripeAccountState(
  account: StripeAccountState,
): Effect.Effect<Array<{ record: RegistrySettingsRecord; currency: string }>, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const observed =
      account.observedAt === undefined ? now : epochSecondsToInstant(account.observedAt);
    const patch: StripeAccountStatePatch = {
      stripeChargesEnabled: account.chargesEnabled,
      stripePayoutsEnabled: account.payoutsEnabled,
      stripeAccountUpdatedAt: observed,
      updatedAt: now,
    };
    if (account.defaultCurrency !== undefined) {
      patch.stripeDefaultCurrency = account.defaultCurrency;
    }
    const rows = yield* dbQuery(() =>
      db
        .update(registrySettings)
        .set(patch)
        .where(
          and(
            eq(registrySettings.stripeAccountId, account.id),
            or(
              isNull(registrySettings.stripeAccountUpdatedAt),
              lte(registrySettings.stripeAccountUpdatedAt, observed),
            ),
          ),
        )
        .returning({
          ...getTableColumns(registrySettings),
          weddingCurrency: sql<
            string | null
          >`(select ${weddings.currency} from ${weddings} where ${weddings.id} = ${registrySettings.weddingId})`,
          payoutHolderAbsent: payoutHolderAbsentSql(),
        })
        .all(),
    );
    return (rows as Array<SettingsRowRead & { weddingCurrency: string | null }>).map(
      ({ weddingCurrency, ...row }) => ({
        record: toSettingsRecord(row),
        currency: weddingCurrency ?? "AUD",
      }),
    );
  });
}

const toStripeStatus = (
  record: RegistrySettingsRecord,
  deployment: MoneyDeployment,
  currency: string,
): StripeStatusDto => ({
  connected: record.stripeAccountId !== null,
  chargesEnabled: record.stripeChargesEnabled,
  payoutsEnabled: record.stripePayoutsEnabled,
  moneyGiftsBlockedBy: moneyGiftsBlock(deployment, record, currency),
  payoutHolderAbsent: record.payoutHolderAbsent,
});

interface CurrencyTotal {
  itemId: string | null;
  currency: string;
  totalMinor: number;
  count: number;
}

function contributionsByCurrency(
  weddingId: string,
): Effect.Effect<CurrencyTotal[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const key = sql<string>`upper(coalesce(${registryContributions.primaryCurrency}, ${registryContributions.currency}))`;
    const rows = yield* dbQuery(() =>
      db
        .select({
          itemId: registryContributions.itemId,
          currency: key,
          totalMinor:
            sql<number>`coalesce(sum(coalesce(${registryContributions.primaryAmountMinor}, ${registryContributions.amountMinor})), 0)`.mapWith(
              Number,
            ),
          count: count(),
        })
        .from(registryContributions)
        .where(
          and(
            eq(registryContributions.weddingId, weddingId),
            eq(registryContributions.status, "succeeded"),
          ),
        )
        .groupBy(registryContributions.itemId, key)
        .all(),
    );
    return (rows as CurrencyTotal[]).map((row) => ({
      itemId: row.itemId ?? null,
      currency: String(row.currency ?? "").toUpperCase(),
      totalMinor: row.totalMinor,
      count: row.count,
    }));
  });
}

function foldRaised(totals: readonly CurrencyTotal[], primary: string): GroupGiftRaised {
  let raisedMinor = 0;
  let giftCount = 0;
  let otherCurrencyCount = 0;
  for (const total of totals) {
    if (total.currency === primary) {
      raisedMinor += total.totalMinor;
      giftCount += total.count;
    } else {
      otherCurrencyCount += total.count;
    }
  }
  return { raisedMinor, giftCount, otherCurrencyCount };
}

interface RaisedColumns {
  raisedJson: string | null;
}

function raisedColumns() {
  const rc = registryContributions;
  const ours = sql`upper(coalesce(${rc.primaryCurrency}, ${rc.currency})) = wc.cur`;
  return {
    raisedJson: sql<
      string | null
    >`CASE WHEN ${registryItems.kind} = 'cash_fund' AND ${registryItems.allowPartial} = 1 THEN (
      SELECT json_object(
        'minor', coalesce(sum(CASE WHEN ${ours} THEN coalesce(${rc.primaryAmountMinor}, ${rc.amountMinor}) END), 0),
        'count', coalesce(sum(CASE WHEN ${ours} THEN 1 END), 0),
        'other', coalesce(sum(CASE WHEN ${ours} THEN NULL ELSE 1 END), 0)
      )
      FROM (SELECT upper(coalesce(${weddings.currency}, 'AUD')) AS cur FROM ${weddings} WHERE ${weddings.id} = ${registryItems.weddingId}) AS wc
      JOIN ${rc} ON ${rc.itemId} = ${registryItems.id} AND ${rc.weddingId} = ${registryItems.weddingId} AND ${rc.status} = 'succeeded'
    ) END`,
  };
}

function raisedOf(row: RaisedColumns): GroupGiftRaised {
  if (!row.raisedJson) return NOTHING_RAISED;
  const parsed = JSON.parse(row.raisedJson) as {
    minor?: unknown;
    count?: unknown;
    other?: unknown;
  };
  return {
    raisedMinor: Number(parsed.minor ?? 0) || 0,
    giftCount: Number(parsed.count ?? 0) || 0,
    otherCurrencyCount: Number(parsed.other ?? 0) || 0,
  };
}

function householdKind(
  weddingId: string,
  familyId: string,
): Effect.Effect<FamilyKind | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* dbQuery(() =>
      db
        .select({ kind: families.kind })
        .from(families)
        .where(and(eq(families.id, familyId), eq(families.weddingId, weddingId)))
        .all(),
    );
    return (row as { kind: FamilyKind } | undefined)?.kind ?? null;
  });
}

interface WebhookContributionRow {
  id: string;
  status: RegistryContributionStatus;
  sessionId: string | null;
  amountMinor: number;
  currency: string;
  refundedAmountMinor: number | null;
  ownedAccountId: string | null;
  ownedAccountType: StripeAccountType | null;
}

function disputeMove(
  resolution: "opened" | "won" | "lost",
  from: RegistryContributionStatus,
): "disputed" | "succeeded" | "refunded" | null {
  if (resolution === "opened") return from === "succeeded" ? "disputed" : null;
  if (resolution === "won") return from === "disputed" || from === "succeeded" ? "succeeded" : null;
  return from === "disputed" || from === "succeeded" ? "refunded" : null;
}

function contributionsOnAccount(
  where: SQL,
  stripeAccountId: string,
  limit: number,
): Effect.Effect<WebhookContributionRow[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const paidInto = sql`${registryContributions.stripeAccountId} = ${stripeAccountId}`;
    const namedStandard = sql`EXISTS (SELECT 1 FROM ${registrySettings} named
                                      WHERE named.stripe_account_id = ${stripeAccountId}
                                        AND named.stripe_account_type = 'standard')`;
    const rows = yield* dbQuery(() =>
      db
        .select({
          id: registryContributions.id,
          status: registryContributions.status,
          sessionId: registryContributions.stripeCheckoutSessionId,
          amountMinor: registryContributions.amountMinor,
          currency: registryContributions.currency,
          refundedAmountMinor: registryContributions.refundedAmountMinor,
          ownedAccountId: sql<
            string | null
          >`CASE WHEN ${paidInto} THEN ${registryContributions.stripeAccountId} ELSE ${registrySettings.stripeAccountId} END`,
          ownedAccountType: sql<StripeAccountType | null>`CASE WHEN ${namedStandard} THEN 'standard' WHEN ${paidInto} THEN ${registryContributions.stripeAccountType} ELSE ${registrySettings.stripeAccountType} END`,
        })
        .from(registryContributions)
        .leftJoin(
          registrySettings,
          and(
            eq(registrySettings.weddingId, registryContributions.weddingId),
            isNull(registryContributions.stripeAccountId),
            eq(registrySettings.stripeAccountId, stripeAccountId),
          ),
        )
        .where(where)
        .limit(limit)
        .all(),
    );
    return rows as WebhookContributionRow[];
  });
}

interface StripeAccountStatePatch {
  stripeChargesEnabled: boolean;
  stripePayoutsEnabled: boolean;
  stripeDefaultCurrency?: string | null;
  stripeAccountUpdatedAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

interface ContributionPatch {
  status: RegistryContributionStatus;
  updatedAt: Temporal.Instant;
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string | null;
  primaryAmountMinor?: number;
  primaryCurrency?: string;
  fxRate?: string;
  fxRateAt?: Temporal.Instant;
}

interface RefundPatch {
  updatedAt: Temporal.Instant;
  status?: RegistryContributionStatus;
  refundedAmountMinor?: SQL;
}

function refundedAmountOf(value: number | null): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function sessionAdoptionGuard(contributionId: string, checkoutSessionId: string): SQL {
  return and(
    eq(registryContributions.id, contributionId),
    isNull(registryContributions.stripeCheckoutSessionId),
    sql`not exists (select 1 from ${registryContributions} other where other.stripe_checkout_session_id = ${checkoutSessionId})`,
  ) as SQL;
}

function logAdoptionMiss(
  writer: "settle" | "expiry",
  contributionId: string,
  input: { checkoutSessionId: string; stripeAccountId: string },
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const now = yield* contributionOnAccount(
      eq(registryContributions.id, contributionId),
      input.stripeAccountId,
    );
    const fields = { contributionId, checkoutSessionId: input.checkoutSessionId };
    if (now && now.status !== "pending") {
      yield* Effect.logWarning(
        writer === "settle"
          ? "settle found the gift already off pending while adopting its checkout session"
          : "expiry found the gift already off pending while adopting its checkout session",
        fields,
      );
      return;
    }
    yield* Effect.logError(
      writer === "settle"
        ? "settle lost the race to adopt a checkout session"
        : "expiry lost the race to adopt a checkout session",
      fields,
    );
  });
}

function contributionOnAccount(
  where: SQL,
  stripeAccountId: string,
): Effect.Effect<WebhookContributionRow | undefined, never, DbService> {
  return contributionsOnAccount(where, stripeAccountId, 1).pipe(Effect.map((rows) => rows[0]));
}

function imageKeyBelongsTo(weddingId: string, key: string): boolean {
  const parts = key.split("/");
  return (
    parts.length === 3 &&
    parts[0] === "assets" &&
    parts[1] === weddingId &&
    REGISTRY_IMAGE_NAME.test(parts[2] ?? "")
  );
}

const inQuantityRange = (n: number, min: number, max: number): boolean =>
  Number.isInteger(n) && n >= min && n <= max;

const clamp = (n: number, min: number, max: number): number =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : min;

const REUSABLE_ACCOUNT_SOURCES = 50;

const controlsSourceAccount = (weddingId: string, osnProfileId: string): SQL =>
  sql`src.wedding_id <> ${weddingId}
    AND src.stripe_account_id IS NOT NULL
    AND src.stripe_connected_by_osn_profile_id = ${osnProfileId}
    AND EXISTS (SELECT 1 FROM ${weddingHosts} seat
                WHERE seat.wedding_id = src.wedding_id
                  AND seat.osn_profile_id = ${osnProfileId}
                  AND seat.role = 'owner')
    AND EXISTS (SELECT 1 FROM ${weddings} sw WHERE sw.id = src.wedding_id AND sw.deleted_at IS NULL)`;

const ownersSitBesideSource = (weddingId: string): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} mine
                  WHERE mine.wedding_id = ${weddingId}
                    AND mine.role = 'owner'
                    AND NOT EXISTS (SELECT 1 FROM ${weddingHosts} theirs
                                    WHERE theirs.wedding_id = src.wedding_id
                                      AND theirs.role = 'owner'
                                      AND theirs.osn_profile_id = mine.osn_profile_id))`;

const sourceCurrencyFits = (weddingId: string): SQL =>
  sql`(src.stripe_default_currency IS NULL
       OR upper(src.stripe_default_currency) =
          (SELECT upper(tw.currency) FROM ${weddings} tw WHERE tw.id = ${weddingId}))`;

const ownsLiveWedding = (weddingId: string, osnProfileId: string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} ts
              WHERE ts.wedding_id = ${weddingId}
                AND ts.osn_profile_id = ${osnProfileId}
                AND ts.role = 'owner'
                AND EXISTS (SELECT 1 FROM ${weddings} tw
                            WHERE tw.id = ${weddingId} AND tw.deleted_at IS NULL))`;

const accountCurrencyFits = (weddingId: string, currency: string | null): SQL =>
  sql`(${currency} IS NULL
       OR upper(${currency}) = (SELECT upper(cw.currency) FROM ${weddings} cw WHERE cw.id = ${weddingId}))`;

// DEFER: no account is shared across weddings of different owners until englishstreetventures/osn#2018 lands.
const accountMayJoin = (weddingId: string, osnProfileId: string, accountId: string): SQL =>
  sql`(NOT EXISTS (SELECT 1 FROM ${registrySettings} other
                   WHERE other.stripe_account_id = ${accountId}
                     AND other.wedding_id <> ${weddingId})
       OR EXISTS (SELECT 1 FROM ${registrySettings} src
                  WHERE src.stripe_account_id = ${accountId}
                    AND ${controlsSourceAccount(weddingId, osnProfileId)}
                    AND ${ownersSitBesideSource(weddingId)}))`;

const inColumnOrder = (values: Record<keyof typeof registrySettings.$inferSelect, SQL>): SQL[] =>
  (Object.keys(getTableColumns(registrySettings)) as Array<keyof typeof values>).map(
    (key) => values[key],
  );

interface ReusableSourceRow {
  weddingId: string;
  displayName: string;
  accountId: string;
  chargesEnabled: number;
  currencyKnown: number;
  currencyFits: number;
  ownersFit: number;
}

export const registryService = {
  /**
   * The organiser-facing snapshot: settings, items with claim counts, and page
   * one of the gift log. Further pages come from {@link registryService.giftLog}
   * alone — the portal already holds everything else this reads.
   *
   * `deployment` decides `settings.moneyGiftsBlockedBy` with the row and the
   * wedding's currency, as the guest list decides what it offers.
   */
  get(
    weddingId: string,
    deployment: MoneyDeployment,
  ): Effect.Effect<RegistrySnapshot, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { claimed, contributionTotals, gifts, itemRows, settingsAndCurrency } =
        yield* Effect.all(
          {
            settingsAndCurrency: settingsWithCurrency(weddingId),
            itemRows: dbQuery(() =>
              db
                .select()
                .from(registryItems)
                .where(eq(registryItems.weddingId, weddingId))
                .orderBy(asc(registryItems.sortOrder), asc(registryItems.id))
                .all(),
            ),
            claimed: claimedByItem(weddingId),
            gifts: registryService.giftLog(weddingId),
            contributionTotals: contributionsByCurrency(weddingId),
          },
          { concurrency: "unbounded" },
        );
      const { row: settingsRow, record, currency } = settingsAndCurrency;
      const primary = currency.toUpperCase();
      const wedding = foldRaised(contributionTotals, primary);
      const byItem = new Map<string, CurrencyTotal[]>();
      for (const total of contributionTotals) {
        if (total.itemId === null) continue;
        const held = byItem.get(total.itemId);
        if (held) held.push(total);
        else byItem.set(total.itemId, [total]);
      }

      return {
        settings: toSettingsDto(record, deployment, currency),
        items: (itemRows as ItemRow[]).map((r) =>
          toItemDto(
            r,
            claimed.get(r.id) ?? 0,
            isGroupGift(r) ? foldRaised(byItem.get(r.id) ?? [], primary) : undefined,
          ),
        ),
        gifts: gifts.entries,
        giftsHasMore: gifts.hasMore,
        giftSummary: settingsRow
          ? decodeGiftSummary(settingsRow.giftSummaryJson, settingsRow.giftSummaryAt)
          : null,
        currency,
        contributionsPrimaryMinor: wedding.raisedMinor,
        contributionsOtherCurrencyCount: wedding.otherCurrencyCount,
      };
    }).pipe(Effect.withSpan("cire.registry.get"));
  },

  /**
   * Claims and contributions, merged and newest-first — the view the couple works
   * from after the day.
   *
   * ONE statement: the two tables are one `UNION ALL`, ordered newest first and
   * cut to the page in SQLite, so the Worker receives the page plus one row and
   * nothing else. Each branch walks its own `(wedding_id, created_at)` index in
   * order and SQLite merges the two, so the deepest page walks `offset + limit +
   * 1` rows in total rather than that many from each table. The branches match
   * by POSITION, so both list the same columns in the same order, with an
   * aliased NULL where a column belongs to the other table; `created_at` is
   * aliased because a compound SELECT can only ORDER BY a name its first branch
   * declares with AS. The export (`giftExportService.giftsCsv`) reads the same
   * tables the same way, and a parity test holds the two to the same rows.
   *
   * Claims are the FIRST branch, and that is load-bearing: on a tie in
   * `created_at` the merge emits the left branch first, so a claim precedes a
   * cash gift from the same second on every read and no gift can move across a
   * page boundary between two requests.
   *
   * PAGINATED. A wedding's gift log is unbounded — every household may
   * claim every item and contribute on top — so an unpaged read is an unbounded
   * response and an unbounded D1 result set.
   *
   * OFFSET, not keyset, deliberately. `created_at` is epoch SECONDS, so several
   * gifts sharing a timestamp is ordinary rather than exotic (a couple opening
   * the registry to a mailing list produces exactly that). A keyset cursor of
   * `created_at < :last` silently DROPS every row tied with the page boundary,
   * and the usual fix — an id tie-break — has nothing to break on here, because
   * the two id spaces come from different tables and have no shared order. The
   * offset ceiling (`MAX_GIFT_LOG_OFFSET`) is what keeps the read bounded: an
   * offset past it gets an empty page, and the page whose successor would pass
   * it reports `hasMore: false`. Clamping instead would serve the last page
   * again, still marked `hasMore`, to a caller that pages by rows held.
   */
  giftLog(
    weddingId: string,
    options?: { limit?: number; offset?: number },
  ): Effect.Effect<{ entries: GiftLogEntryDto[]; hasMore: boolean }, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const requested = options?.offset ?? 0;
      if (requested > MAX_GIFT_LOG_OFFSET) return { entries: [], hasMore: false };
      const limit = clamp(options?.limit ?? GIFT_LOG_PAGE, 1, GIFT_LOG_PAGE);
      const offset = clamp(requested, 0, MAX_GIFT_LOG_OFFSET);

      const claims = db
        .select({
          kind: sql<GiftKind>`'claim'`.as("kind"),
          id: unionColumn(registryClaims.id),
          itemId: sql<string | null>`${registryClaims.itemId}`.as("item_id"),
          itemTitle: sql<string | null>`${registryItems.title}`.as("item_title"),
          familyId: unionColumn(registryClaims.familyId),
          familyName: unionColumn(families.familyName),
          displayName: unionColumn(registryClaims.displayName),
          quantity: sql<number | null>`${registryClaims.quantity}`.mapWith(Number).as("quantity"),
          status: sql<string>`${registryClaims.status}`.as("status"),
          note: unionColumn(registryClaims.note),
          noteHiddenAt: unionColumn(registryClaims.noteHiddenAt),
          amountMinor: sql<number | null>`NULL`.mapWith(Number).as("amount_minor"),
          currency: sql<string | null>`NULL`.as("currency"),
          primaryAmountMinor: sql<number | null>`NULL`.mapWith(Number).as("primary_amount_minor"),
          primaryCurrency: sql<string | null>`NULL`.as("primary_currency"),
          fxRate: sql<string | null>`NULL`.as("fx_rate"),
          paidIntoEarlierAccount: sql<number>`0`.mapWith(Number).as("paid_into_earlier_account"),
          thankedAt: unionColumn(registryClaims.thankedAt),
          createdAt: unionColumn(registryClaims.createdAt),
        })
        .from(registryClaims)
        .innerJoin(registryItems, eq(registryClaims.itemId, registryItems.id))
        .innerJoin(families, eq(registryClaims.familyId, families.id))
        .where(eq(registryClaims.weddingId, weddingId));

      const contributions = db
        .select({
          kind: sql<GiftKind>`'contribution'`.as("kind"),
          id: unionColumn(registryContributions.id),
          itemId: unionColumn(registryContributions.itemId),
          itemTitle: unionColumn(registryContributions.itemTitle),
          familyId: unionColumn(registryContributions.familyId),
          familyName: unionColumn(families.familyName),
          displayName: unionColumn(registryContributions.displayName),
          quantity: sql<number | null>`NULL`.mapWith(Number).as("quantity"),
          status: unionColumn(registryContributions.status),
          note: unionColumn(registryContributions.message),
          noteHiddenAt: unionColumn(registryContributions.noteHiddenAt),
          amountMinor: unionColumn(registryContributions.amountMinor),
          currency: unionColumn(registryContributions.currency),
          primaryAmountMinor: unionColumn(registryContributions.primaryAmountMinor),
          primaryCurrency: unionColumn(registryContributions.primaryCurrency),
          fxRate: unionColumn(registryContributions.fxRate),
          paidIntoEarlierAccount:
            sql<number>`(${registryContributions.stripeAccountId} IS NOT NULL AND ${registryContributions.stripeAccountId} IS NOT (SELECT current_row.stripe_account_id FROM ${registrySettings} current_row WHERE current_row.wedding_id = ${weddingId}))`
              .mapWith(Number)
              .as("paid_into_earlier_account"),
          thankedAt: unionColumn(registryContributions.thankedAt),
          createdAt: unionColumn(registryContributions.createdAt),
        })
        .from(registryContributions)
        .innerJoin(families, eq(registryContributions.familyId, families.id))
        .where(
          and(
            eq(registryContributions.weddingId, weddingId),
            ne(registryContributions.status, "failed"),
          ),
        );

      const lastReachable = offset + limit > MAX_GIFT_LOG_OFFSET;
      const rows = yield* dbQuery(() =>
        db
          .select()
          .from(
            unionAll(claims, contributions)
              .orderBy(desc(sql`created_at`))
              .limit(lastReachable ? limit : limit + 1)
              .offset(offset)
              .as("gift_page"),
          )
          .orderBy(desc(sql`created_at`))
          .all(),
      );

      const entries: GiftLogEntryDto[] = rows.slice(0, limit).map((r) => {
        const { note, noteHidden } = giftNoteView(r.note, r.noteHiddenAt);
        return {
          kind: r.kind,
          id: r.id,
          itemId: r.itemId,
          itemTitle: r.itemTitle,
          familyId: r.familyId,
          familyName: r.familyName,
          displayName: r.displayName,
          quantity: r.quantity,
          status: r.status,
          note,
          noteHidden,
          amountMinor: r.amountMinor,
          currency: r.currency,
          primaryAmountMinor: r.primaryAmountMinor,
          primaryCurrency: r.primaryCurrency,
          fxRate: r.fxRate,
          thankedAt: r.thankedAt ? r.thankedAt.epochMilliseconds : null,
          createdAt: r.createdAt.epochMilliseconds,
          paidIntoEarlierAccount: r.paidIntoEarlierAccount === 1,
        };
      });

      return {
        entries,
        hasMore: !lastReachable && rows.length > limit,
      };
    }).pipe(Effect.withSpan("cire.registry.giftLog"));
  },

  /**
   * Upsert the settings row. Creates it on first write (absent row = defaults).
   *
   * Owns the cash-gifts invariant: the switch that shows guests a
   * contribute button cannot be turned on unless the wedding names an account
   * Stripe can actually take a charge on. Enforcing it here rather than in the
   * route means every caller gets
   * it — a guest paying into an account that cannot receive money is a refund
   * and a support case, not a validation nit.
   *
   * The same switch also owns the currency invariant. Charges are taken on the
   * connected account, so Stripe settles them in THAT account's currency, and a
   * session priced in anything else is converted on Stripe's terms or refused
   * outright. Turning cash gifts on while the two disagree would look fine in
   * the portal and then fail at Checkout, in front of a guest — and so would
   * turning them on before Stripe has said which currency it settles in
   * (`SettlementCurrencyUnknown`). The wedding settings write refuses a
   * currency change from its side (`CurrencyLockedByCashGifts` in
   * `./wedding-settings`). The guest gate checks the same rule where the money
   * moves (`takesMoney`).
   *
   * Nor can it be turned on while the account's holder holds no owner seat
   * here, or nobody is recorded (`PayoutHolderAbsent`).
   *
   * The upsert's own `WHERE` repeats every check the read made — an account
   * named, its holder seated, Stripe taking charges, the settlement currency
   * the wedding's — so an erasure of the holder, a deauthorization, an
   * `account.updated` or a currency change landing between the read and the
   * write cannot leave the switch on. A write that refuses is answered from one
   * read after it, with the reason that row gives (`moneyOnRefusal`).
   *
   * Turning money gifts off is never refused and never checked: the switch is
   * the couple's intent, and nothing but this save writes it, so it survives a
   * change of account.
   *
   * Two organisers can have the settings open at once. `patch.expected` is how
   * a write says what it was looking at: each field named there must still hold
   * that value — or already hold the new one, so two people making the same
   * change, or a retried save whose first answer was lost, both go through —
   * or the whole write fails `SettingsChanged` and touches nothing. The check
   * sits in the upsert's own `WHERE`, so it is one statement and cannot race.
   * It keys on the fields' values rather than on `updated_at`, because the
   * Stripe writers and the retention sweep also bump `updated_at` and would
   * otherwise refuse a couple's save for a change they never made. A row that
   * does not exist yet takes the insert arm and is not checked: an absent row
   * reads as the defaults, and settings rows are never deleted short of the
   * wedding itself. A caller that sends no `expected` gets last-writer-wins.
   *
   * Every answer — the saved row, the unchanged one, and the row a
   * `SettingsChanged` carries — names why guests cannot give money
   * (`moneyGiftsBlockedBy`) for that row, on this `deployment`.
   */
  updateSettings(
    weddingId: string,
    patch: UpdateRegistrySettingsPatch,
    deployment: MoneyDeployment,
  ): Effect.Effect<
    RegistrySettingsDto,
    | PayoutHolderAbsent
    | StripeNotReady
    | CurrencyMismatch
    | SettlementCurrencyUnknown
    | SettingsChanged,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();

      if (patch.cashGiftsEnabled === true) {
        const { record, currency } = yield* settingsWithCurrency(weddingId);
        const refused = moneyOnRefusal(record, currency, deployment);
        if (refused) return yield* Effect.fail(refused);
      }

      const set: Partial<typeof registrySettings.$inferInsert> = { updatedAt: now };
      if (patch.published !== undefined) set.published = patch.published;
      if (patch.headline !== undefined) set.headline = patch.headline;
      if (patch.message !== undefined) set.message = patch.message;
      if (patch.cashGiftsEnabled !== undefined) set.cashGiftsEnabled = patch.cashGiftsEnabled;
      if (patch.shippingAddress !== undefined) set.shippingAddress = patch.shippingAddress;
      if (patch.shippingVisibleFrom !== undefined) {
        set.shippingVisibleFrom = patch.shippingVisibleFrom;
      }

      const expectsSomething = SETTINGS_FIELDS.some(
        (field) => patch.expected?.[field] !== undefined,
      );
      if (Object.keys(set).length === 1 && !expectsSomething) {
        const { record, currency } = yield* settingsWithCurrency(weddingId);
        return toSettingsDto(record, deployment, currency);
      }

      const unchanged: SQL[] = [];
      if (patch.cashGiftsEnabled === true) {
        unchanged.push(
          isNotNull(registrySettings.stripeAccountId),
          sql`not ${payoutHolderAbsentSql()}`,
          eq(registrySettings.stripeChargesEnabled, true),
          sql`exists (select 1 from ${weddings} where ${weddings.id} = ${outerColumn(registrySettings.weddingId)} and upper(${weddings.currency}) = upper(${outerColumn(registrySettings.stripeDefaultCurrency)}))`,
        );
      }
      for (const field of SETTINGS_FIELDS) {
        const seen = patch.expected?.[field];
        if (seen === undefined) continue;
        const column = registrySettings[field];
        const next = patch[field];
        unchanged.push(
          next === undefined
            ? sql`${column} is ${sql.param(seen, column)}`
            : sql`(${column} is ${sql.param(seen, column)} or ${column} is ${sql.param(next, column)})`,
        );
      }

      const [row] = yield* dbQuery(() =>
        db
          .insert(registrySettings)
          .values({
            weddingId,
            published: patch.published ?? false,
            headline: patch.headline ?? null,
            message: patch.message ?? null,
            cashGiftsEnabled: patch.cashGiftsEnabled ?? false,
            shippingAddress: patch.shippingAddress ?? null,
            shippingVisibleFrom: patch.shippingVisibleFrom ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: registrySettings.weddingId,
            set,
            setWhere: and(...unchanged),
          })
          .returning({
            ...getTableColumns(registrySettings),
            weddingCurrency: sql<
              string | null
            >`(select ${weddings.currency} from ${weddings} where ${weddings.id} = ${registrySettings.weddingId})`,
            payoutHolderAbsent: payoutHolderAbsentSql(),
          })
          .all(),
      );
      if (!row) {
        const { record, currency } = yield* settingsWithCurrency(weddingId);
        if (patch.cashGiftsEnabled === true) {
          const refused = moneyOnRefusal(record, currency, deployment);
          if (refused) return yield* Effect.fail(refused);
        }
        return yield* Effect.fail(
          new SettingsChanged({ current: toSettingsDto(record, deployment, currency) }),
        );
      }
      const { weddingCurrency, ...saved } = row as SettingsRowRead & {
        weddingCurrency: string | null;
      };
      return toSettingsDto(toSettingsRecord(saved), deployment, weddingCurrency ?? "AUD");
    }).pipe(Effect.withSpan("cire.registry.updateSettings"));
  },

  /**
   * The settings row alone — one PK-indexed read, and the defaults when there
   * is no row.
   *
   * `get` returns the whole snapshot: every item, a page of the gift log, the
   * currency. Reading all of that to look at two Stripe booleans is the waste
   * this avoids — a caller that only needs the settings asks for the settings.
   *
   * With the row's account generation, which the account-create key and the
   * attach's guard both need, read in the same statement; a wedding with no
   * row is at generation 0, which is what its first row starts at.
   */
  settingsOnly(weddingId: string): Effect.Effect<RegistrySettingsRecord, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            ...getTableColumns(registrySettings),
            payoutHolderAbsent: payoutHolderAbsentSql(),
          })
          .from(registrySettings)
          .where(eq(registrySettings.weddingId, weddingId))
          .all(),
      );
      const found = row as SettingsRowRead | undefined;
      return found ? toSettingsRecord(found) : defaultSettings(weddingId);
    }).pipe(Effect.withSpan("cire.registry.settingsOnly"));
  },

  /**
   * The settings as an organiser surface sends them, from the row and the
   * wedding's currency in one read — what a refusal carries so the page can
   * catch up.
   */
  settingsView(
    weddingId: string,
    deployment: MoneyDeployment,
  ): Effect.Effect<RegistrySettingsDto, never, DbService> {
    return Effect.gen(function* () {
      const { record, currency } = yield* settingsWithCurrency(weddingId);
      return toSettingsDto(record, deployment, currency);
    }).pipe(Effect.withSpan("cire.registry.settingsView"));
  },

  /**
   * What `POST …/registry/stripe/refresh` answers from the row as stored —
   * the capability flags and why guests cannot give money — before it asks
   * Stripe, and after when its write was refused. `accountId` is for the
   * route, which needs it to ask Stripe; it never goes in a body.
   */
  stripeStatus(
    weddingId: string,
    deployment: MoneyDeployment,
  ): Effect.Effect<{ accountId: string | null; status: StripeStatusDto }, never, DbService> {
    return Effect.gen(function* () {
      const { record, currency } = yield* settingsWithCurrency(weddingId);
      return {
        accountId: record.stripeAccountId,
        status: toStripeStatus(record, deployment, currency),
      };
    }).pipe(Effect.withSpan("cire.registry.stripeStatus"));
  },

  /**
   * Remember the connected account this wedding just got, and its capabilities
   * as Stripe reported them at creation.
   *
   * `stripe_account_id` is written ONLY when the column is null. A wedding's
   * connected account is the couple's bank account by another name: overwriting
   * it would silently point every future gift at a different one, and the row it
   * replaced is the only record of where the last ones went. A wedding that
   * already has an account never reaches Stripe again — the caller reads this
   * row first and mints a fresh onboarding link for the account it finds.
   *
   * `connectedByOsnProfileId` is the owner running onboarding, recorded as the
   * account's connector only when this write fills the id: an account someone
   * else attached first keeps its connector. The caller compares the returned
   * row's connector with its caller, which is what refuses the owner who lost a
   * race to connect.
   *
   * The write asks again that they own the wedding and that it is live
   * ({@link ownsLiveWedding}): the route's gate read that in its own query,
   * before a Stripe round trip an owner can be removed or the wedding deleted
   * during. `null` means nothing was written, because they no longer may, or,
   * given `options.generation`, because the row has left that generation
   * ({@link registryService.stripeAttachRefusal} tells the two apart).
   */
  attachStripeAccount(
    weddingId: string,
    account: {
      id: string;
      chargesEnabled: boolean;
      payoutsEnabled: boolean;
      /** Upper-case ISO, or null when Stripe has not settled on one yet. */
      defaultCurrency?: string | null;
    },
    connectedByOsnProfileId: string,
    options: {
      /** How the account came: `express` (created here) unless said. */
      accountType?: StripeAccountType;
      /**
       * Also require {@link accountMayJoin}: the OAuth connect, whose account
       * may already be on another wedding. A create makes a new account.
       */
      ownersMustFit?: boolean;
      /**
       * The account generation the caller read before asking Stripe for the
       * account: an existing row is written only while it still holds it.
       * The create passes it, since its idempotency key carries it: an
       * account another owner made and cleared under the same key meanwhile
       * comes back from Stripe, and must not be stored as this owner's. A new
       * row needs no guard, since only a wedding with no row (generation 0)
       * takes the insert.
       */
      generation?: number;
    } = {},
  ): Effect.Effect<RegistrySettingsRecord | null, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const accountType = options.accountType ?? "express";
      const joins = options.ownersMustFit
        ? sql` AND ${accountMayJoin(weddingId, connectedByOsnProfileId, account.id)}
               AND ${accountCurrencyFits(weddingId, account.defaultCurrency ?? null)}`
        : sql``;
      const now = Temporal.Now.instant();
      const stamp = toEpochSeconds(now);
      const values = {
        weddingId: sql`${weddingId}`,
        published: sql`0`,
        headline: sql`NULL`,
        message: sql`NULL`,
        cashGiftsEnabled: sql`0`,
        shippingAddress: sql`NULL`,
        shippingVisibleFrom: sql`NULL`,
        stripeAccountId: sql`${account.id}`,
        stripeConnectedByOsnProfileId: sql`${connectedByOsnProfileId}`,
        stripeAccountType: sql`${accountType}`,
        stripeConnectedAt: sql`${stamp}`,
        stripeAccountGeneration: sql`0`,
        stripeChargesEnabled: sql`${account.chargesEnabled ? 1 : 0}`,
        stripePayoutsEnabled: sql`${account.payoutsEnabled ? 1 : 0}`,
        stripeAccountUpdatedAt: sql`${stamp}`,
        stripeDefaultCurrency: sql`${account.defaultCurrency ?? null}`,
        stripeDeauthorizedAt: sql`NULL`,
        stripeDeauthorizedAccountId: sql`NULL`,
        giftSummaryJson: sql`NULL`,
        giftSummaryAt: sql`NULL`,
        createdAt: sql`${stamp}`,
        updatedAt: sql`${stamp}`,
      } satisfies Record<keyof typeof registrySettings.$inferSelect, SQL>;
      const written = yield* dbQuery(() =>
        db
          .insert(registrySettings)
          .select(
            sql`SELECT ${sql.join(inColumnOrder(values), sql`, `)}
                WHERE ${ownsLiveWedding(weddingId, connectedByOsnProfileId)}${joins}`,
          )
          .onConflictDoUpdate({
            target: registrySettings.weddingId,
            set: {
              stripeAccountId: sql`coalesce(${registrySettings.stripeAccountId}, ${account.id})`,
              stripeConnectedByOsnProfileId: sql`case when ${registrySettings.stripeAccountId} is null then ${connectedByOsnProfileId} else ${registrySettings.stripeConnectedByOsnProfileId} end`,
              stripeAccountType: sql`case when ${registrySettings.stripeAccountId} is null then ${accountType} else ${registrySettings.stripeAccountType} end`,
              stripeConnectedAt: sql`case when ${registrySettings.stripeAccountId} is null then ${stamp} else ${registrySettings.stripeConnectedAt} end`,
              stripeChargesEnabled: sql`case when ${registrySettings.stripeAccountId} is null then ${account.chargesEnabled} else ${registrySettings.stripeChargesEnabled} end`,
              stripePayoutsEnabled: sql`case when ${registrySettings.stripeAccountId} is null then ${account.payoutsEnabled} else ${registrySettings.stripePayoutsEnabled} end`,
              stripeDefaultCurrency: sql`case when ${registrySettings.stripeAccountId} is null then ${account.defaultCurrency ?? null} else ${registrySettings.stripeDefaultCurrency} end`,
              stripeAccountUpdatedAt: sql`case when ${registrySettings.stripeAccountId} is null then ${stamp} else ${registrySettings.stripeAccountUpdatedAt} end`,
              updatedAt: now,
            },
            setWhere:
              options.generation === undefined
                ? undefined
                : eq(registrySettings.stripeAccountGeneration, options.generation),
          })
          .returning({
            ...getTableColumns(registrySettings),
            payoutHolderAbsent: payoutHolderAbsentSql(),
          })
          .all(),
      );
      const [row] = written as SettingsRowRead[];
      return row ? toSettingsRecord(row) : null;
    }).pipe(Effect.withSpan("cire.registry.attachStripeAccount"));
  },

  /**
   * Why {@link registryService.attachStripeAccount} wrote nothing for a create
   * that passed its generation, in one read. The attach refuses for one of two
   * reasons: the caller no longer owns the live wedding, or the row has left
   * that generation. So `forbidden` when ownership fails now, whatever else
   * changed, and a removed owner learns nothing more; otherwise
   * `account_changed`, which tells the owner to look again — the generation
   * moved, or ownership came back between the write and this read, and either
   * way a second press settles it.
   */
  stripeAttachRefusal(
    weddingId: string,
    osnProfileId: string,
  ): Effect.Effect<"forbidden" | "account_changed", never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db.all<{ owns: number }>(sql`SELECT ${ownsLiveWedding(weddingId, osnProfileId)} AS owns`),
      );
      return rows.some((row) => row.owns === 1)
        ? ("account_changed" as const)
        : ("forbidden" as const);
    }).pipe(Effect.withSpan("cire.registry.stripeAttachRefusal"));
  },

  /**
   * The Stripe accounts `osnProfileId` connected on other weddings they own,
   * which `weddingId` might take its gifts through instead of a new account:
   * one entry per account, named by the weddings it serves, oldest name first.
   * An account that cannot take this wedding's gifts is listed with the reason,
   * so the portal can say it.
   *
   * Read from the caller's own owner seats outward, so it touches only weddings
   * they own, and through `wedding_hosts_profile_idx`.
   */
  reusableStripeAccounts(
    weddingId: string,
    osnProfileId: string,
  ): Effect.Effect<ReusableStripeAccountDto[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db.all<ReusableSourceRow>(sql`
          SELECT src.wedding_id AS weddingId,
                 w.display_name AS displayName,
                 src.stripe_account_id AS accountId,
                 src.stripe_charges_enabled AS chargesEnabled,
                 src.stripe_default_currency IS NOT NULL AS currencyKnown,
                 ${sourceCurrencyFits(weddingId)} AS currencyFits,
                 ${ownersSitBesideSource(weddingId)} AS ownersFit
          FROM ${weddingHosts} mine_seat
          JOIN ${weddings} w ON w.id = mine_seat.wedding_id
          JOIN ${registrySettings} src ON src.wedding_id = mine_seat.wedding_id
          WHERE mine_seat.osn_profile_id = ${osnProfileId}
            AND mine_seat.role = 'owner'
            AND ${controlsSourceAccount(weddingId, osnProfileId)}
          ORDER BY w.display_name, w.id
          LIMIT ${REUSABLE_ACCOUNT_SOURCES}
        `),
      );
      const byAccount = new Map<string, ReusableSourceRow[]>();
      for (const row of rows) {
        const group = byAccount.get(row.accountId);
        if (group) group.push(row);
        else byAccount.set(row.accountId, [row]);
      }
      return [...byAccount.values()].map((group): ReusableStripeAccountDto => {
        const usable = group.find((row) => row.currencyFits === 1 && row.ownersFit === 1);
        const chosen = usable ?? (group[0] as ReusableSourceRow);
        return {
          fromWeddingId: chosen.weddingId,
          weddingNames: group.map((row) => row.displayName),
          chargesEnabled: chosen.chargesEnabled === 1,
          currencyKnown: chosen.currencyKnown === 1,
          blockedBy: usable
            ? null
            : chosen.currencyFits !== 1
              ? "currency_mismatch"
              : "stripe_owners_differ",
        };
      });
    }).pipe(Effect.withSpan("cire.registry.reusableStripeAccounts"));
  },

  /**
   * Give `weddingId` the Stripe account `osnProfileId` connected on
   * `fromWeddingId`, and record them as its connector here too.
   *
   * ONE statement, with every rule in its WHERE: the caller connected the
   * account there and still owns that live wedding ({@link controlsSourceAccount}),
   * still owns this live one, every owner here owns it there too, and the
   * account settles in this wedding's currency or has not said which. The
   * account id comes off the source row and never from the caller. Like
   * {@link registryService.attachStripeAccount} it only fills a NULL id: the
   * `DO UPDATE` writes only a row with no account, and an existing row keeps
   * everything else it holds.
   *
   * The capability flags, the settlement currency and Stripe's timestamp are
   * copied from the source row, so both rows describe the same observation of
   * the account and every later `account.updated` is judged alike on each.
   *
   * Only a refusal pays for a second read, which names the first rule that
   * failed: the caller no longer owns this wedding (answered as not found);
   * the wedding already has an account; the source is not the caller's to
   * give (one answer for every way); its owners differ; its currency differs.
   */
  adoptStripeAccount(
    weddingId: string,
    fromWeddingId: string,
    osnProfileId: string,
    deployment: MoneyDeployment,
  ): Effect.Effect<
    RegistrySettingsDto,
    StripeAccountNotFound | StripeAlreadyConnected | StripeOwnersDiffer | CurrencyMismatch,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const nowS = toEpochSeconds(Temporal.Now.instant());
      const values = {
        weddingId: sql`${weddingId}`,
        published: sql`0`,
        headline: sql`NULL`,
        message: sql`NULL`,
        cashGiftsEnabled: sql`0`,
        shippingAddress: sql`NULL`,
        shippingVisibleFrom: sql`NULL`,
        stripeAccountId: sql`src.stripe_account_id`,
        stripeConnectedByOsnProfileId: sql`${osnProfileId}`,
        stripeAccountType: sql`src.stripe_account_type`,
        stripeConnectedAt: sql`src.stripe_connected_at`,
        stripeAccountGeneration: sql`0`,
        stripeChargesEnabled: sql`src.stripe_charges_enabled`,
        stripePayoutsEnabled: sql`src.stripe_payouts_enabled`,
        stripeAccountUpdatedAt: sql`src.stripe_account_updated_at`,
        stripeDefaultCurrency: sql`src.stripe_default_currency`,
        stripeDeauthorizedAt: sql`NULL`,
        stripeDeauthorizedAccountId: sql`NULL`,
        giftSummaryJson: sql`NULL`,
        giftSummaryAt: sql`NULL`,
        createdAt: sql`${nowS}`,
        updatedAt: sql`${nowS}`,
      } satisfies Record<keyof typeof registrySettings.$inferSelect, SQL>;
      const written = yield* dbQuery(() =>
        db
          .insert(registrySettings)
          .select(
            sql`SELECT ${sql.join(inColumnOrder(values), sql`, `)}
                FROM ${registrySettings} src
                WHERE src.wedding_id = ${fromWeddingId}
                  AND ${controlsSourceAccount(weddingId, osnProfileId)}
                  AND ${ownsLiveWedding(weddingId, osnProfileId)}
                  AND ${ownersSitBesideSource(weddingId)}
                  AND ${sourceCurrencyFits(weddingId)}`,
          )
          .onConflictDoUpdate({
            target: registrySettings.weddingId,
            set: {
              stripeAccountId: sql`excluded.stripe_account_id`,
              stripeConnectedByOsnProfileId: sql`excluded.stripe_connected_by_osn_profile_id`,
              stripeAccountType: sql`excluded.stripe_account_type`,
              stripeConnectedAt: sql`excluded.stripe_connected_at`,
              stripeChargesEnabled: sql`excluded.stripe_charges_enabled`,
              stripePayoutsEnabled: sql`excluded.stripe_payouts_enabled`,
              stripeAccountUpdatedAt: sql`excluded.stripe_account_updated_at`,
              stripeDefaultCurrency: sql`excluded.stripe_default_currency`,
              updatedAt: sql`excluded.updated_at`,
            },
            setWhere: isNull(registrySettings.stripeAccountId),
          })
          .returning({
            ...getTableColumns(registrySettings),
            weddingCurrency: sql<
              string | null
            >`(select ${weddings.currency} from ${weddings} where ${weddings.id} = ${registrySettings.weddingId})`,
            payoutHolderAbsent: payoutHolderAbsentSql(),
          })
          .all(),
      );
      const [saved] = written as Array<SettingsRowRead & { weddingCurrency: string | null }>;
      if (saved) {
        const { weddingCurrency, ...row } = saved;
        return toSettingsDto(toSettingsRecord(row), deployment, weddingCurrency ?? "AUD");
      }

      const source = alias(registrySettings, "src");
      const [verdict] = yield* dbQuery(() =>
        db
          .select({
            settings: registrySettings,
            currency: weddings.currency,
            payoutHolderAbsent: payoutHolderAbsentSql(),
            ownsTarget: sql<number>`${ownsLiveWedding(weddingId, osnProfileId)}`.mapWith(Number),
            controls:
              sql<number>`(${source.weddingId} IS NOT NULL AND ${controlsSourceAccount(weddingId, osnProfileId)})`.mapWith(
                Number,
              ),
            ownersFit:
              sql<number>`(${source.weddingId} IS NOT NULL AND ${ownersSitBesideSource(weddingId)})`.mapWith(
                Number,
              ),
            currencyFits:
              sql<number>`(${source.weddingId} IS NOT NULL AND ${sourceCurrencyFits(weddingId)})`.mapWith(
                Number,
              ),
          })
          .from(weddings)
          .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
          .leftJoin(source, eq(source.weddingId, fromWeddingId))
          .where(eq(weddings.id, weddingId))
          .all(),
      );
      if (verdict?.ownsTarget !== 1) return yield* Effect.fail(new StripeAccountNotFound());
      const row = verdict.settings as SettingsRow | null;
      const current = toSettingsDto(
        row
          ? toSettingsRecord({ ...row, payoutHolderAbsent: verdict.payoutHolderAbsent })
          : defaultSettings(weddingId),
        deployment,
        verdict.currency,
      );
      if (row?.stripeAccountId) {
        return yield* Effect.fail(new StripeAlreadyConnected({ current }));
      }
      if (verdict.controls !== 1) return yield* Effect.fail(new StripeAccountNotFound());
      if (verdict.ownersFit !== 1) return yield* Effect.fail(new StripeOwnersDiffer({ current }));
      if (verdict.currencyFits !== 1) return yield* Effect.fail(new CurrencyMismatch({ current }));
      return yield* Effect.fail(new StripeAccountNotFound());
    }).pipe(Effect.withSpan("cire.registry.adoptStripeAccount"));
  },

  /**
   * Cache what an `account.updated` webhook said about a connected account.
   *
   * Keyed on the ACCOUNT, not the wedding: the webhook names an account and
   * nothing else, and resolving it through metadata would trust a field the
   * couple's own onboarding can rewrite. Returns whether a row matched, so the
   * route can answer 200 either way (an event for an account we do not know is
   * not an error — it is a webhook endpoint shared with whatever else the
   * platform account does) while still saying so in a span.
   *
   * `cash_gifts_enabled` is deliberately NOT touched. That column is the
   * couple's INTENT; `stripe_charges_enabled` is Stripe's CAPABILITY. Clearing
   * intent because a capability lapsed would quietly turn the feature off for
   * good, and turning it back on when the capability returns would be us making
   * a decision they never made. The guest surface reads both.
   */
  applyStripeAccountState(account: StripeAccountState): Effect.Effect<boolean, never, DbService> {
    return writeStripeAccountState(account).pipe(
      Effect.map((written) => written.length > 0),
      Effect.withSpan("cire.registry.applyStripeAccountState"),
    );
  },

  /**
   * The live `…/stripe/refresh` read: store what Stripe just said about this
   * wedding's account, as {@link registryService.applyStripeAccountState}
   * does, and answer from the row as stored — the capability flags and why
   * guests cannot give money — so the portal shows what the guest gate reads.
   * The write returns the row it wrote; only when its time-order guard kept a
   * later state Stripe had already sent is the row read again.
   */
  refreshStripeStatus(
    weddingId: string,
    account: StripeAccountState,
    deployment: MoneyDeployment,
  ): Effect.Effect<StripeStatusDto, never, DbService> {
    return Effect.gen(function* () {
      const written = yield* writeStripeAccountState(account);
      const mine = written.find((w) => w.record.weddingId === weddingId);
      if (mine) return toStripeStatus(mine.record, deployment, mine.currency);
      return (yield* registryService.stripeStatus(weddingId, deployment)).status;
    }).pipe(Effect.withSpan("cire.registry.refreshStripeStatus"));
  },

  /**
   * Record a Stripe Connect OAuth sign-in this owner is starting for this
   * wedding: the hash of the `state` sent to Stripe, and when it lapses. One
   * per owner per wedding — starting again replaces the last, so an older state
   * stops working — and every start deletes the rows already past their time,
   * so the table holds little more than the sign-ins in flight.
   */
  issueStripeOAuthState(input: {
    weddingId: string;
    osnProfileId: string;
    stateHash: string;
    expiresAt: Temporal.Instant;
    now: Temporal.Instant;
  }): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* dbQuery(() =>
        db
          .insert(registryStripeOAuthStates)
          .values({
            weddingId: input.weddingId,
            osnProfileId: input.osnProfileId,
            stateHash: input.stateHash,
            expiresAt: input.expiresAt,
            createdAt: input.now,
          })
          .onConflictDoUpdate({
            target: [registryStripeOAuthStates.weddingId, registryStripeOAuthStates.osnProfileId],
            set: {
              stateHash: input.stateHash,
              expiresAt: input.expiresAt,
              createdAt: input.now,
            },
          })
          .run(),
      );
      yield* dbQuery(() =>
        db
          .delete(registryStripeOAuthStates)
          .where(lt(registryStripeOAuthStates.expiresAt, input.now))
          .run(),
      );
    }).pipe(Effect.withSpan("cire.registry.issueStripeOAuthState"));
  },

  /**
   * Use up the sign-in a callback names, if it is this owner's for this
   * wedding and still in time. ONE statement: the row is deleted whether or not
   * it has lapsed, so a state is good once — a replay finds nothing and never
   * reaches Stripe, where a code exchanged twice revokes the connection. A
   * forged state matches no row and deletes none.
   */
  consumeStripeOAuthState(input: {
    weddingId: string;
    osnProfileId: string;
    stateHash: string;
    now: Temporal.Instant;
  }): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .delete(registryStripeOAuthStates)
          .where(
            and(
              eq(registryStripeOAuthStates.weddingId, input.weddingId),
              eq(registryStripeOAuthStates.osnProfileId, input.osnProfileId),
              eq(registryStripeOAuthStates.stateHash, input.stateHash),
            ),
          )
          .returning({ expiresAt: registryStripeOAuthStates.expiresAt })
          .all(),
      );
      const [row] = rows;
      return row !== undefined && Temporal.Instant.compare(row.expiresAt, input.now) > 0;
    }).pipe(Effect.withSpan("cire.registry.consumeStripeOAuthState"));
  },

  /**
   * What the OAuth callback must know before it spends the code, in one read:
   * the caller still owns the wedding, it is live and on Gold or above, and
   * whether it already has an account. With the wedding's currency, which an
   * account Stripe connects must settle in.
   */
  stripeOAuthTarget(
    weddingId: string,
    osnProfileId: string,
  ): Effect.Effect<{ allowed: boolean; hasAccount: boolean; currency: string }, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            tier: weddings.tier,
            currency: weddings.currency,
            owns: sql<number>`${ownsLiveWedding(weddingId, osnProfileId)}`.mapWith(Number),
            accountId: registrySettings.stripeAccountId,
          })
          .from(weddings)
          .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
          .where(eq(weddings.id, weddingId))
          .all(),
      );
      const found = row as
        | { tier: unknown; currency: string; owns: number; accountId: string | null }
        | undefined;
      return {
        allowed:
          found !== undefined && found.owns === 1 && tierAtLeast(normaliseTier(found.tier), "gold"),
        hasAccount: found?.accountId != null,
        currency: found?.currency ?? "AUD",
      };
    }).pipe(Effect.withSpan("cire.registry.stripeOAuthTarget"));
  },

  /**
   * Why an OAuth attach wrote nothing, read only when it did: the caller no
   * longer owns the live wedding; it has an account now; or the account is on
   * another wedding the caller may not bring it from ({@link accountMayJoin}).
   */
  stripeOAuthRefusal(
    weddingId: string,
    osnProfileId: string,
    accountId: string,
    accountCurrency: string | null,
  ): Effect.Effect<
    | "forbidden"
    | "already_connected"
    | "currency_mismatch"
    | "owners_differ"
    | "account_on_deleted_wedding",
    never,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            owns: sql<number>`${ownsLiveWedding(weddingId, osnProfileId)}`.mapWith(Number),
            accountId: registrySettings.stripeAccountId,
            mayJoin: sql<number>`${accountMayJoin(weddingId, osnProfileId, accountId)}`.mapWith(
              Number,
            ),
            currencyFits: sql<number>`${accountCurrencyFits(weddingId, accountCurrency)}`.mapWith(
              Number,
            ),
            liveElsewhere: sql<number>`EXISTS (SELECT 1 FROM ${registrySettings} other
                                               JOIN ${weddings} ow ON ow.id = other.wedding_id
                                               WHERE other.stripe_account_id = ${accountId}
                                                 AND other.wedding_id <> ${weddingId}
                                                 AND ow.deleted_at IS NULL)`.mapWith(Number),
          })
          .from(weddings)
          .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
          .where(eq(weddings.id, weddingId))
          .all(),
      );
      const found = row as
        | {
            owns: number;
            accountId: string | null;
            mayJoin: number;
            currencyFits: number;
            liveElsewhere: number;
          }
        | undefined;
      if (found?.owns !== 1) return "forbidden" as const;
      if (found.accountId !== null) return "already_connected" as const;
      if (found.currencyFits !== 1) return "currency_mismatch" as const;
      if (found.mayJoin === 1) return "forbidden" as const;
      return found.liveElsewhere === 1
        ? ("owners_differ" as const)
        : ("account_on_deleted_wedding" as const);
    }).pipe(Effect.withSpan("cire.registry.stripeOAuthRefusal"));
  },

  /**
   * Stop naming the wedding's Stripe account, keeping a record of it. Nothing
   * at Stripe changes: the account stays connected, and refunds and disputes
   * on gifts paid into it keep reaching them (`contributionsOnAccount` matches
   * a gift by its own account).
   *
   * ONE batch of two statements, in this order, each carrying every rule in
   * its `WHERE`: the row still names `accountId` at `generation` (what the
   * route read, so two owners replacing at once, or a deauthorization and a
   * reconnect in between, retire nothing); the caller owns the live wedding;
   * and `handTo`, when given, holds an owner seat, is not the caller, and is
   * named by the account's holder. First an `INSERT … SELECT` writes the
   * `registry_retired_accounts` row, with the reason the row's standing gives
   * then (`RETURNING`); then the `UPDATE` clears the account. The insert runs
   * first because the row no longer names the account once the update has
   * run. A D1 batch is one transaction, so both land or neither. The
   * generation trigger moves the row on by one; the switch is left as it is.
   *
   * Only a refusal pays for one more read, which chooses the answer: the
   * caller no longer owns it (`StripeRetireForbidden`); the account or its
   * generation moved, or a hand-over comes from someone the row no longer
   * names as its holder (`StripeAccountChanged`, with the settings); `handTo`
   * breaks its rule (`HandoverNotOwner`); or everything holds now, so it
   * changed between the write and the read (`StripeAccountChanged`). A read
   * that found no account skips the batch.
   */
  retireStripeAccount(
    input: {
      weddingId: string;
      osnProfileId: string;
      /** The owner the holder hands money gifts to, or null. */
      handTo: string | null;
      /** The account the caller read on the row, and the row's generation then. */
      accountId: string | null;
      generation: number;
    },
    deployment: MoneyDeployment,
  ): Effect.Effect<
    { settings: RegistrySettingsDto; reason: RetireReason },
    StripeRetireForbidden | StripeAccountChanged | HandoverNotOwner,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, osnProfileId, handTo, accountId, generation } = input;
      const holder = outerColumn(registrySettings.stripeConnectedByOsnProfileId);
      const handToAllowed = sql`(${handTo} IS NULL
        OR (${holder} = ${osnProfileId}
            AND ${handTo} <> ${osnProfileId}
            AND EXISTS (SELECT 1 FROM ${weddingHosts} hand_seat
                        WHERE hand_seat.wedding_id = ${weddingId}
                          AND hand_seat.osn_profile_id = ${handTo}
                          AND hand_seat.role = 'owner')))`;

      if (accountId !== null) {
        const allowed = sql`${outerColumn(registrySettings.weddingId)} = ${weddingId}
          AND ${outerColumn(registrySettings.stripeAccountId)} = ${accountId}
          AND ${outerColumn(registrySettings.stripeAccountGeneration)} = ${generation}
          AND ${ownsLiveWedding(weddingId, osnProfileId)}
          AND ${handToAllowed}`;
        const now = Temporal.Now.instant();
        const stamp = toEpochSeconds(now);
        const reason = sql`CASE
          WHEN ${holder} = ${osnProfileId}
            THEN (CASE WHEN ${handTo} IS NULL THEN 'disconnected' ELSE 'handed_over' END)
          WHEN ${payoutHolderAbsentSql()} THEN 'holder_absent'
          ELSE 'replaced' END`;
        const values = {
          id: sql`${`rra_${crypto.randomUUID()}`}`,
          weddingId: outerColumn(registrySettings.weddingId),
          stripeAccountId: outerColumn(registrySettings.stripeAccountId),
          stripeAccountType: outerColumn(registrySettings.stripeAccountType),
          stripeConnectedAt: outerColumn(registrySettings.stripeConnectedAt),
          retiredAt: sql`${stamp}`,
          reason,
          releasedAt: sql`NULL`,
          lastHandBackAt: sql`NULL`,
        } satisfies Record<keyof typeof registryRetiredAccounts.$inferSelect, SQL>;
        const columns = Object.keys(getTableColumns(registryRetiredAccounts)) as Array<
          keyof typeof values
        >;
        const [recorded, cleared] = yield* dbQuery(() =>
          commitBatchResults(db, [
            db
              .insert(registryRetiredAccounts)
              .select(
                sql`SELECT ${sql.join(
                  columns.map((key) => values[key]),
                  sql`, `,
                )} FROM ${registrySettings} WHERE ${allowed}`,
              )
              .returning({ reason: registryRetiredAccounts.reason }),
            db
              .update(registrySettings)
              .set({
                stripeAccountId: null,
                stripeConnectedByOsnProfileId: null,
                stripeAccountType: null,
                stripeConnectedAt: null,
                stripeChargesEnabled: false,
                stripePayoutsEnabled: false,
                stripeDefaultCurrency: null,
                stripeAccountUpdatedAt: null,
                updatedAt: now,
              })
              .where(allowed)
              .returning({
                ...getTableColumns(registrySettings),
                weddingCurrency: sql<
                  string | null
                >`(select ${weddings.currency} from ${weddings} where ${weddings.id} = ${registrySettings.weddingId})`,
                payoutHolderAbsent: payoutHolderAbsentSql(),
              }),
          ]),
        );
        const [record] = recorded as Array<{ reason: RetireReason }>;
        const [row] = cleared as Array<SettingsRowRead & { weddingCurrency: string | null }>;
        if (row) {
          if (!record)
            return yield* Effect.die(new Error("retire cleared the row but recorded no account"));
          const { weddingCurrency, ...saved } = row;
          return {
            settings: toSettingsDto(toSettingsRecord(saved), deployment, weddingCurrency ?? "AUD"),
            reason: record.reason,
          };
        }
      }

      return yield* registryService.stripeRetireRefusal(input, handToAllowed, deployment);
    }).pipe(Effect.withSpan("cire.registry.retireStripeAccount"));
  },

  /**
   * Why {@link registryService.retireStripeAccount} wrote nothing, in one
   * read, in that method's order. `handToAllowed` is its rule over the row.
   */
  stripeRetireRefusal(
    input: {
      weddingId: string;
      osnProfileId: string;
      handTo: string | null;
      accountId: string | null;
      generation: number;
    },
    handToAllowed: SQL,
    deployment: MoneyDeployment,
  ): Effect.Effect<
    never,
    StripeRetireForbidden | StripeAccountChanged | HandoverNotOwner,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [verdict] = yield* dbQuery(() =>
        db
          .select({
            settings: registrySettings,
            currency: weddings.currency,
            payoutHolderAbsent: payoutHolderAbsentSql(),
            owns: sql<number>`${ownsLiveWedding(input.weddingId, input.osnProfileId)}`.mapWith(
              Number,
            ),
            handToAllowed: sql<number>`${handToAllowed}`.mapWith(Number),
          })
          .from(weddings)
          .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
          .where(eq(weddings.id, input.weddingId))
          .all(),
      );
      if (verdict?.owns !== 1) return yield* Effect.fail(new StripeRetireForbidden());
      const row = verdict.settings as SettingsRow | null;
      const current = toSettingsDto(
        row
          ? toSettingsRecord({ ...row, payoutHolderAbsent: verdict.payoutHolderAbsent })
          : defaultSettings(input.weddingId),
        deployment,
        verdict.currency,
      );
      const changed =
        input.accountId === null ||
        row?.stripeAccountId !== input.accountId ||
        row.stripeAccountGeneration !== input.generation;
      if (changed) return yield* Effect.fail(new StripeAccountChanged({ current }));
      if (input.handTo !== null && row?.stripeConnectedByOsnProfileId !== input.osnProfileId)
        return yield* Effect.fail(new StripeAccountChanged({ current }));
      if (verdict.handToAllowed !== 1) return yield* Effect.fail(new HandoverNotOwner());
      return yield* Effect.fail(new StripeAccountChanged({ current }));
    }).pipe(Effect.withSpan("cire.registry.stripeRetireRefusal"));
  },

  /**
   * Whether cire still holds this account for some wedding — what decides
   * handing it back: a wedding names it, or a wedding retired it and cire has
   * not let it go (`registry_retired_accounts.released_at` NULL), since
   * refunds and disputes on the gifts paid into it still need the connection.
   */
  stripeAccountNamed(accountId: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db.all<{ held: number }>(
          sql`SELECT (EXISTS (SELECT 1 FROM ${registrySettings} named
                              WHERE named.stripe_account_id = ${accountId})
                      OR EXISTS (SELECT 1 FROM ${registryRetiredAccounts} retired
                                 WHERE retired.stripe_account_id = ${accountId}
                                   AND retired.released_at IS NULL)) AS held`,
        ),
      );
      return rows.some((row) => row.held === 1);
    }).pipe(Effect.withSpan("cire.registry.stripeAccountNamed"));
  },

  /**
   * The stored type of an account some wedding names or has retired, or
   * `unknown` when none does. Read only for a refund or dispute that matched
   * no gift: on a Standard account that is the holder's own business, not a
   * gift cire lost. `standard` when any row naming it says so (a retired row
   * keeps the type the settings row had); otherwise `express`, which a NULL
   * type reads as.
   */
  stripeAccountTypeNamed(
    accountId: string,
  ): Effect.Effect<StripeAccountType | "unknown", never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db.all<{ named: number; standard: number }>(
          sql`SELECT (EXISTS (SELECT 1 FROM ${registrySettings} named
                              WHERE named.stripe_account_id = ${accountId})
                      OR EXISTS (SELECT 1 FROM ${registryRetiredAccounts} retired
                                 WHERE retired.stripe_account_id = ${accountId})) AS named,
                     (EXISTS (SELECT 1 FROM ${registrySettings} named
                              WHERE named.stripe_account_id = ${accountId}
                                AND named.stripe_account_type = 'standard')
                      OR EXISTS (SELECT 1 FROM ${registryRetiredAccounts} retired
                                 WHERE retired.stripe_account_id = ${accountId}
                                   AND retired.stripe_account_type = 'standard')) AS standard`,
        ),
      );
      if (row?.standard === 1) return "standard" as const;
      return row?.named === 1 ? ("express" as const) : ("unknown" as const);
    }).pipe(Effect.withSpan("cire.registry.stripeAccountTypeNamed"));
  },

  /**
   * The couple revoked cire's access to their connected account, from their own
   * Stripe dashboard. Stripe says so once, as `account.application.deauthorized`.
   *
   * Everything the platform could do with that account is gone with it: no
   * charge, no account link, not even a capability read. So the id is CLEARED
   * rather than flagged. Two things follow from that, and both are the point:
   *
   *  - the guest gate needs an account id, so the contribute button disarms in
   *    the same write. Left alone, a guest would reach a Checkout that refuses;
   *  - `attachStripeAccount` only ever fills a NULL id, so clearing it is also
   *    what lets the couple reconnect. A flag beside a stale id would wedge them
   *    on a dead account with no way back.
   *
   * `cash_gifts_enabled` is left alone, for the same reason `account.updated`
   * leaves it alone: it is the couple's intent, and revoking a key is not the
   * same as saying they never want gifts again. With no account the guest
   * surface is closed regardless, and reconnecting restores what they chose.
   *
   * ONE time guard, and only one, on `stripe_connected_at`. A late
   * deauthorization still closes every row connected before it: after it no
   * `account.updated` can match a row whose id is NULL, so a stale
   * `charges_enabled: true` cannot re-open the surface. What it leaves is a row
   * connected after Stripe's `created` — the couple reconnected, or cire handed
   * an unused account back (`StripeConnectOAuth.deauthorize`) and they
   * connected it again — a newer connection the old event knows nothing about.
   * An attach stamps its own time and a reuse copies the source's; nothing else
   * writes the column, so a refresh in flight cannot make a revocation miss.
   *
   * In the same batch it RELEASES every retired row naming the account that
   * was connected at or before Stripe's event, by the same guard: cire no
   * longer holds it, so no hand-back waits on it. A row already released
   * keeps its time, so a repeated event moves nothing.
   *
   * Returns whether a settings row matched, so the caller can 200 either way:
   * an event for an account this platform does not know is not an error.
   */
  detachStripeAccount(input: {
    accountId: string;
    /**
     * Stripe's own `created`, in seconds: recorded, and the time a row must
     * have known the account by to be cleared.
     */
    observedAt?: number;
  }): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const observed =
        input.observedAt === undefined ? now : epochSecondsToInstant(input.observedAt);
      const [cleared] = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .update(registrySettings)
            .set({
              stripeAccountId: null,
              stripeConnectedByOsnProfileId: null,
              stripeAccountType: null,
              stripeConnectedAt: null,
              stripeDeauthorizedAccountId: input.accountId,
              stripeDeauthorizedAt: observed,
              stripeChargesEnabled: false,
              stripePayoutsEnabled: false,
              stripeAccountUpdatedAt: observed,
              updatedAt: now,
            })
            .where(
              and(
                eq(registrySettings.stripeAccountId, input.accountId),
                input.observedAt === undefined
                  ? undefined
                  : or(
                      isNull(registrySettings.stripeConnectedAt),
                      lte(registrySettings.stripeConnectedAt, observed),
                    ),
              ),
            )
            .returning({ weddingId: registrySettings.weddingId }),
          db
            .update(registryRetiredAccounts)
            .set({ releasedAt: observed })
            .where(
              and(
                eq(registryRetiredAccounts.stripeAccountId, input.accountId),
                isNull(registryRetiredAccounts.releasedAt),
                input.observedAt === undefined
                  ? undefined
                  : or(
                      isNull(registryRetiredAccounts.stripeConnectedAt),
                      lte(registryRetiredAccounts.stripeConnectedAt, observed),
                    ),
              ),
            ),
        ]),
      );
      return (cleared as Array<{ weddingId: string }>).length > 0;
    }).pipe(Effect.withSpan("cire.registry.detachStripeAccount"));
  },

  /**
   * Everything a guest's "give money" request needs before it may reach Stripe:
   * the wedding, the account the charge belongs to, and the currency it is in.
   *
   * The gates are all here, in one read, because each of them is the difference
   * between a payment and a refund:
   *
   *  - the registry must be visible (published, Gold or above, real slug);
   *  - the family must belong to THIS wedding — a session names a household,
   *    not a wedding;
   *  - the family must not be the wedding's host preview household, which
   *    reads the list and never gives;
   *  - the couple must have said yes (`cash_gifts_enabled`) AND Stripe must be
   *    able to take the charge today (`stripe_charges_enabled`) AND there must
   *    be an account to take it into, AND the account's holder must hold an
   *    owner seat here (`takesMoney`, with the currency rule). All of them, or
   *    the guest is sent away before their card is;
   *  - a gift given to a fund must name a cash fund of THIS wedding.
   *
   * A missing registry and a foreign family both fail as `RegistryNotVisible`,
   * which the route answers as the same 404 everything else does. The preview
   * household fails as `RegistryPreviewSession`. The cash and fund refusals are
   * a guest's own, because they are the ones a guest looking at a contribute
   * button can act on. They come in that order: a page left open after the
   * couple stopped taking money is told that, not that its fund has gone.
   */
  contributionContext(input: {
    slug: string;
    familyId: string;
    /**
     * The cash fund the guest is giving to, if they chose one. Checked here
     * rather than by the caller so it rides in the gate's own statement instead
     * of costing a round trip of its own.
     */
    itemId?: string | null;
  }): Effect.Effect<
    {
      weddingId: string;
      stripeAccountId: string;
      /**
       * That account's type as the settings row stores it (NULL reads as
       * `express`), read in the same statement, to keep with the gift.
       */
      stripeAccountType: StripeAccountType | null;
      currency: string;
      itemId: string | null;
      /** The fund's name as it stands now, to keep with the gift. */
      itemTitle: string | null;
    },
    RegistryNotVisible | RegistryPreviewSession | CashGiftsUnavailable | FundUnavailable,
    DbService
  > {
    return Effect.gen(function* () {
      const itemId = input.itemId || null;
      const { settings, weddingId, currency, fundTitle, familyKind } =
        yield* resolveVisibleRegistry(input.slug, {
          familyId: input.familyId,
          itemId: itemId ?? undefined,
        });
      if (familyKind !== "guest") return yield* Effect.fail(new RegistryPreviewSession());
      if (!takesMoney(settings, currency)) {
        return yield* Effect.fail(new CashGiftsUnavailable());
      }
      const stripeAccountId = settings.stripeAccountId;
      if (!stripeAccountId) return yield* Effect.fail(new CashGiftsUnavailable());
      if (itemId !== null && fundTitle === null) return yield* Effect.fail(new FundUnavailable());
      return {
        weddingId,
        stripeAccountId,
        stripeAccountType: settings.stripeAccountType,
        currency,
        itemId,
        itemTitle: fundTitle,
      };
    }).pipe(Effect.withSpan("cire.registry.contributionContext"));
  },

  /**
   * The gift this guest already has a payment page open for, if there is one.
   *
   * WHY THIS EXISTS, and why a time bucket was not enough. The Stripe
   * idempotency key is derived from the request plus a coarse wall-clock
   * bucket, and a bucket has edges: two presses a second apart can land either
   * side of one, get different keys, and become two sessions and two charges
   * for one gift. This read has no edges. It asks D1 what we actually wrote,
   * scoped to the same household, the same wedding, the same item and the same
   * amount and words, and still `pending` — an attempt the guest has not
   * finished. The bucket stays as the second belt for the truly simultaneous
   * double-tap, where no row exists yet for either request to find.
   *
   * ONLY `pending` ROWS, and only recent ones: a settled gift must never hand
   * back a payment page, and an abandoned attempt from last week is a new gift
   * today, not a resumed one.
   *
   * ONLY ON THE ACCOUNT THE GATE APPROVED. A page lives on the account it was
   * made on; after the wedding's account changes, the route would ask the new
   * account for the old account's session, which Stripe refuses. A gift with
   * no recorded account is never handed back.
   */
  findReusableContribution(input: {
    weddingId: string;
    /**
     * The account the gate approved on this request: a page on any other is
     * never handed back, nor asked of this one.
     */
    stripeAccountId: string;
    familyId: string;
    itemId: string | null;
    amountMinor: number;
    /** The currency the gate approved on this request. */
    currency: string;
    message: string | null;
    displayName: string | null;
    since: Temporal.Instant;
  }): Effect.Effect<{ sessionId: string } | null, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ sessionId: registryContributions.stripeCheckoutSessionId })
          .from(registryContributions)
          .where(
            and(
              eq(registryContributions.weddingId, input.weddingId),
              eq(registryContributions.stripeAccountId, input.stripeAccountId),
              eq(registryContributions.familyId, input.familyId),
              eq(registryContributions.status, "pending"),
              eq(registryContributions.amountMinor, input.amountMinor),
              eq(registryContributions.currency, input.currency),
              input.itemId
                ? eq(registryContributions.itemId, input.itemId)
                : isNull(registryContributions.itemId),
              input.message === null
                ? isNull(registryContributions.message)
                : eq(registryContributions.message, input.message),
              input.displayName === null
                ? isNull(registryContributions.displayName)
                : eq(registryContributions.displayName, input.displayName),
              gte(registryContributions.createdAt, input.since),
              isNotNull(registryContributions.stripeCheckoutSessionId),
            ),
          )
          .orderBy(desc(registryContributions.createdAt))
          .limit(1)
          .all(),
      );
      const rowsTyped = rows as Array<{ sessionId: string }>;
      return rowsTyped.length > 0 ? { sessionId: rowsTyped[0].sessionId } : null;
    }).pipe(Effect.withSpan("cire.registry.findReusableContribution"));
  },

  /**
   * Write the gift a guest is ABOUT to pay for, as `pending`.
   *
   * WHY THE ROW COMES FIRST, before Stripe is ever told anything about it.
   * Three findings pointed at the same shape:
   *
   *  - **Nothing a connected account can forge.** The webhook endpoint
   *    also hears about sessions the couple's own account created for itself,
   *    where every metadata field is whatever its owner typed. Settling against
   *    a row WE wrote means a forged session settles nothing: there is no row
   *    with that id, and one cannot be conjured from the event.
   *  - **Nothing personal in Stripe's metadata.** The guest's note and
   *    the name they chose stay in D1 under a basis we have declared. Stripe is
   *    told an opaque id and the money; it needs nothing else to reconcile.
   *  - **Somewhere for a status to go.** A refund or a failed delayed
   *    debit has a row to move, instead of an insert that can only ever add.
   *
   * AND BEFORE STRIPE, not after it. The id is minted here, handed to Stripe
   * as `client_reference_id`, and the session attached afterwards by
   * `attachCheckoutSession`. Waiting for Stripe to hand back a session id would
   * leave a window in which a session exists at Stripe that we have never heard
   * of: evict the Worker between the two and the settle webhook names a row
   * that does not exist, so a gift that was actually paid is a gift we cannot
   * show anyone.
   *
   * `onConflictDoNothing` is on the PRIMARY KEY, which is not idempotency —
   * the id is fresh per request, so a conflict means a collision, and the
   * honest answer is `false` and no payment page. Retry safety comes from
   * Stripe's own idempotency key plus the reuse lookup above. Never a throw.
   */
  createPendingContribution(input: {
    id: string;
    weddingId: string;
    /** The account the gate approved, which the session is created on. */
    stripeAccountId: string;
    /** Its type as the settings row stores it, NULL kept as NULL. */
    stripeAccountType: StripeAccountType | null;
    familyId: string;
    /** The cash fund given to, or null for a gift to no fund. */
    itemId: string | null;
    /** That fund's name as the guest saw it; kept with the gift for good. */
    itemTitle: string | null;
    amountMinor: number;
    currency: string;
    message: string | null;
    displayName: string | null;
  }): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = Temporal.Now.instant();
      const inserted = yield* dbQuery(() =>
        db
          .insert(registryContributions)
          .values({
            id: input.id,
            weddingId: input.weddingId,
            itemId: input.itemId,
            itemTitle: input.itemTitle,
            familyId: input.familyId,
            status: "pending",
            amountMinor: input.amountMinor,
            currency: input.currency,
            stripeCheckoutSessionId: null,
            stripePaymentIntentId: null,
            stripeAccountId: input.stripeAccountId,
            stripeAccountType: input.stripeAccountType,
            message: input.message,
            displayName: input.displayName,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: registryContributions.id })
          .returning({ id: registryContributions.id })
          .all(),
      );
      return (inserted as Array<{ id: string }>).length > 0;
    }).pipe(Effect.withSpan("cire.registry.createPendingContribution"));
  },

  /**
   * Record which Checkout session the gift row above ended up as.
   *
   * The second half of the inverted order. Between the insert and this call the
   * row is a gift attempt with no session — visible to the couple, ignored by
   * the reuse lookup, and closed by the route if Stripe never answers.
   *
   * Three outcomes, and the interesting one is `duplicate`. The session id is
   * UNIQUE, so if some other row already holds it this row must not: that
   * happens when two requests raced, Stripe's idempotency handed both the SAME
   * session, and only one of them can be the gift. The loser closes ITSELF as
   * `failed` — it is an attempt whose money will move under the winner's row —
   * and the guest is still sent to the same payment page, because it is the
   * same session either way.
   *
   * Calling it twice with the same pair is `attached` both times: the second
   * call's guarded update matches nothing, and the re-read finds the session
   * already on the row.
   */
  attachCheckoutSession(input: {
    contributionId: string;
    checkoutSessionId: string;
  }): Effect.Effect<"attached" | "duplicate" | "missing", never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const attached = yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set({
            stripeCheckoutSessionId: input.checkoutSessionId,
            updatedAt: Temporal.Now.instant(),
          })
          .where(sessionAdoptionGuard(input.contributionId, input.checkoutSessionId))
          .returning({ id: registryContributions.id })
          .all(),
      );
      if ((attached as Array<{ id: string }>).length > 0) return "attached";

      const rows = yield* dbQuery(() =>
        db
          .select({
            id: registryContributions.id,
            sessionId: registryContributions.stripeCheckoutSessionId,
          })
          .from(registryContributions)
          .where(eq(registryContributions.id, input.contributionId))
          .limit(1)
          .all(),
      );
      const row = (rows as Array<{ id: string; sessionId: string | null }>)[0];
      if (!row) return "missing";
      if (row.sessionId === input.checkoutSessionId) return "attached";

      yield* Effect.logWarning("checkout session already belongs to another gift", {
        contributionId: input.contributionId,
        heldSessionId: row.sessionId,
      });
      yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set({ status: "failed", updatedAt: Temporal.Now.instant() })
          .where(
            and(
              eq(registryContributions.id, input.contributionId),
              eq(registryContributions.status, "pending"),
              isNull(registryContributions.stripeCheckoutSessionId),
            ),
          )
          .run(),
      );
      return "duplicate";
    }).pipe(Effect.withSpan("cire.registry.attachCheckoutSession"));
  },

  /**
   * Close a gift attempt that never reached Stripe.
   *
   * The other end of the window `createPendingContribution` opens: the row is
   * written, Stripe refuses, and the guest gets a 502. Without this the row
   * would sit `pending` — carrying the note and the name they typed — until the
   * retention sweep a year later, and would be counted as an open attempt by
   * anything that counts them.
   *
   * Guarded on `pending` AND on a NULL session, so it can only ever close a row
   * that is still in that window. Never a throw; nothing to report.
   */
  abandonPendingContribution(input: {
    contributionId: string;
  }): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set({ status: "failed", updatedAt: Temporal.Now.instant() })
          .where(
            and(
              eq(registryContributions.id, input.contributionId),
              eq(registryContributions.status, "pending"),
              isNull(registryContributions.stripeCheckoutSessionId),
            ),
          )
          .run(),
      );
    }).pipe(Effect.withSpan("cire.registry.abandonPendingContribution"));
  },

  /**
   * Settle the gift a completed Checkout Session paid for.
   *
   * Moves a `pending` row and only a `pending` row. Stripe delivers at least
   * once and retries until it gets a 2xx, so a second delivery finding the row
   * already settled is the ordinary case, not an error — it answers
   * `duplicate` and writes nothing.
   *
   * THREE THINGS ARE CHECKED, and none of them trusts the event's metadata
   * beyond the id it carries:
   *
   *  - a row with that id exists (so a session we never created settles
   *    nothing);
   *  - the session id on the row is the one that just completed (so one
   *    contribution cannot be settled by another session's event);
   *  - the event arrived on the account the gift was paid into: the one the
   *    row recorded, or its wedding's for a row with none (so an account
   *    cannot settle another couple's gift, nor a gift paid into another).
   *
   * FX IS LEFT NULL. Every gift is priced in the wedding's currency, and money
   * gifts are only taken while the account settles in that same currency
   * (`takesMoney`), so no rate reaches the couple's side. A guest who pays in
   * their own currency through Stripe's Adaptive Pricing is converted on
   * Stripe's page, and the session and charge still carry the wedding's
   * currency and amount, so there is no other-currency figure to record.
   */
  settleContribution(input: {
    contributionId: string;
    checkoutSessionId: string;
    stripeAccountId: string;
    paymentIntentId: string | null;
    paid: boolean;
    /** Stripe's own figure for what was charged, when the event carries it. */
    stripeAmountPaid: number | null;
    paidCurrency: string | null;
  }): Effect.Effect<"settled" | "duplicate" | "unknown" | "rejected", never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const pending = yield* contributionOnAccount(
        eq(registryContributions.id, input.contributionId),
        input.stripeAccountId,
      );
      if (!pending) return "unknown";
      if (pending.sessionId !== null && pending.sessionId !== input.checkoutSessionId) {
        return "rejected";
      }
      if (!pending.ownedAccountId) return "rejected";
      if (
        pending.sessionId === null &&
        accountTypeOf({
          stripeAccountId: pending.ownedAccountId,
          stripeAccountType: pending.ownedAccountType,
        }) === "standard"
      ) {
        return "rejected";
      }
      if (pending.status !== "pending") return "duplicate";

      const stripeAmountExpected = toStripeAmount(pending.amountMinor, pending.currency);
      const amountDiffers =
        input.stripeAmountPaid !== null && input.stripeAmountPaid !== stripeAmountExpected;
      const currencyDiffers =
        input.paidCurrency !== null &&
        input.paidCurrency.toUpperCase() !== pending.currency.toUpperCase();
      if (amountDiffers || currencyDiffers) {
        yield* Effect.logWarning("contribution settled at an amount it was not opened at", {
          contributionId: pending.id,
          expectedMinor: pending.amountMinor,
          expectedCurrency: pending.currency,
          stripeAmountExpected,
          stripeAmountPaid: input.stripeAmountPaid,
          paidCurrency: input.paidCurrency,
        });
      }

      const adopting = pending.sessionId === null;
      const patch: ContributionPatch = {
        status: input.paid ? "succeeded" : "pending",
        stripePaymentIntentId: input.paymentIntentId,
        updatedAt: Temporal.Now.instant(),
      };
      if (adopting) patch.stripeCheckoutSessionId = input.checkoutSessionId;
      const updated = yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set(patch)
          .where(
            and(
              adopting
                ? sessionAdoptionGuard(pending.id, input.checkoutSessionId)
                : eq(registryContributions.id, pending.id),
              eq(registryContributions.status, "pending"),
            ),
          )
          .returning({ id: registryContributions.id })
          .all(),
      );
      if ((updated as Array<{ id: string }>).length === 0) {
        if (!adopting) return "duplicate";
        yield* logAdoptionMiss("settle", pending.id, input);
        return "rejected";
      }
      return input.paid ? "settled" : "duplicate";
    }).pipe(Effect.withSpan("cire.registry.settleContribution"));
  },

  /**
   * Close a gift whose money is never going to move.
   *
   * Two Stripe events land here, and they are the same fact twice: a delayed
   * bank debit that bounced (`checkout.session.async_payment_failed`), and a
   * session the guest walked away from that Stripe eventually expired
   * (`checkout.session.expired`). Both leave a `pending` row that would
   * otherwise sit in the table forever, and — until the sweep a year later —
   * carry the guest's note and chosen name for a gift that never happened.
   *
   * ONLY A PENDING ROW MOVES. A settled gift cannot be un-settled by a late or
   * replayed expiry, which is the shape that matters: `expired` is a plausible
   * thing for a hostile connected account to send, and a webhook that could
   * turn `succeeded` into `failed` on receipt of it would be a way to make a
   * couple's gift vanish. The same three checks the settle path runs — row
   * exists, session matches, the event's account is the gift's — run here.
   *
   * The row is kept, not deleted. A delete would be the same forged-event
   * problem with no way back, and the row is also the idempotency anchor: the
   * `unique` session id is what makes the second delivery a no-op rather than a
   * second gift.
   */
  failContribution(input: {
    contributionId: string;
    checkoutSessionId: string;
    stripeAccountId: string;
  }): Effect.Effect<"failed" | "ignored" | "unknown" | "rejected", never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const row = yield* contributionOnAccount(
        eq(registryContributions.id, input.contributionId),
        input.stripeAccountId,
      );
      if (!row) return "unknown";
      if (row.sessionId !== null && row.sessionId !== input.checkoutSessionId) return "rejected";
      if (!row.ownedAccountId) return "rejected";
      if (
        row.sessionId === null &&
        accountTypeOf({
          stripeAccountId: row.ownedAccountId,
          stripeAccountType: row.ownedAccountType,
        }) === "standard"
      ) {
        return "rejected";
      }
      if (row.status !== "pending") return "ignored";

      const adopting = row.sessionId === null;
      const patch: ContributionPatch = { status: "failed", updatedAt: Temporal.Now.instant() };
      if (adopting) patch.stripeCheckoutSessionId = input.checkoutSessionId;
      const updated = yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set(patch)
          .where(
            and(
              adopting
                ? sessionAdoptionGuard(row.id, input.checkoutSessionId)
                : eq(registryContributions.id, row.id),
              eq(registryContributions.status, "pending"),
            ),
          )
          .returning({ id: registryContributions.id })
          .all(),
      );
      if ((updated as Array<{ id: string }>).length === 0) {
        if (!adopting) return "ignored";
        yield* logAdoptionMiss("expiry", row.id, input);
        return "rejected";
      }
      return "failed";
    }).pipe(Effect.withSpan("cire.registry.failContribution"));
  },

  /**
   * Record money that went back.
   *
   * FOUND BY PAYMENT INTENT, because that is all a refund event carries. Stripe
   * does not thread the checkout session through to `charge.refunded`, and the
   * connected account's own metadata is not evidence of anything — so the
   * payment intent the settle path wrote is the link, and migration 0058 is the
   * index that keeps this read off a full scan.
   *
   * ONLY A SUCCEEDED OR DISPUTED ROW MOVES: a refund of something never settled
   * is either a replay or an event about a charge that is not a wedding gift at
   * all, and neither should write. A `disputed` gift can be refunded while its
   * bank's inquiry is open, and the inquiry's close must not then call it
   * received. The write accepts either status, so a refund is still recorded
   * when a dispute opens, or closes in the couple's favour, between the read
   * and the write. A lost close has already ended the gift `refunded`, and the
   * refund then writes nothing.
   *
   * AND ONLY WHEN THERE IS EXACTLY ONE. The intent column is
   * indexed, not unique — 0058 argues why, and the argument holds: a UNIQUE
   * would turn a future basket or a retried intent into an insert that fails at
   * 2 a.m. inside a webhook, on a gift that was actually paid. What that leaves
   * is a read that can come back with two rows, and this one refuses them:
   * `ambiguous`, an error in the log naming both ids, and nothing written.
   *
   * PARTIAL AND FULL REFUNDS BOTH LAND HERE, and they part company only at the
   * status. A full refund moves the row to `refunded`, which is what takes it
   * out of the settled total. A partial one leaves the status as it was,
   * because the couple did receive the rest — but it still records
   * `refunded_amount_minor`, so the row stops claiming the whole gift survived.
   * Routing both through one lookup is also what gives a partial refund the
   * ownership and ambiguity checks.
   *
   * `amount_minor` is never rewritten, either way: it is what the guest gave,
   * and netting it off would rewrite history in the couple's own record.
   *
   * THE RECORDED AMOUNT ONLY EVER GROWS, AND NEVER PASSES THE GIFT. Stripe's
   * `amount_refunded` is the running total across every refund on the charge,
   * and two deliveries can arrive out of order, so a figure at or below what
   * the row already holds is an older event and is not written. One over the
   * gift is recorded as the gift, with a warning.
   *
   * Stripe's figure is not always in the row's minor units, so it is turned
   * back with the row's currency (`fromStripeAmount`). One that is no whole
   * number of them, or on a charge in another currency, counts as no usable
   * amount, with a warning.
   *
   * An event carrying no usable amount still moves the status on a full refund;
   * the column stays NULL, which reads as "not recorded" rather than as zero.
   */
  refundContribution(input: {
    paymentIntentId: string;
    stripeAccountId: string;
    /**
     * Stripe's `charge.amount_refunded` as it came: Stripe's figure, in the
     * charge's own currency. `null` where the event carried no number.
     */
    stripeAmountRefunded: number | null;
    /** The charge's currency, when the event carries it. */
    chargeCurrency: string | null;
    /** Stripe's `charge.refunded`: the whole charge went back, not part of it. */
    fullyRefunded: boolean;
  }): Effect.Effect<
    "refunded" | "partial" | "ignored" | "unknown" | "rejected" | "ambiguous",
    never,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* contributionsOnAccount(
        and(
          eq(registryContributions.stripePaymentIntentId, input.paymentIntentId),
          ne(registryContributions.status, "pending"),
        ) as SQL,
        input.stripeAccountId,
        2,
      );
      if (rows.length > 1) {
        yield* Effect.logError("refund names more than one contribution", {
          paymentIntentId: input.paymentIntentId,
          stripeAccountId: input.stripeAccountId,
          contributionIds: rows.map((candidate) => candidate.id),
        });
        return "ambiguous";
      }
      const row = rows[0];
      if (!row) return "unknown";
      if (!row.ownedAccountId) return "rejected";
      if (row.status !== "succeeded" && row.status !== "disputed") return "ignored";

      const currencyDiffers =
        input.chargeCurrency !== null &&
        input.chargeCurrency.toUpperCase() !== row.currency.toUpperCase();
      if (currencyDiffers) {
        yield* Effect.logWarning("refund is in another currency than the gift", {
          contributionId: row.id,
          currency: row.currency,
          chargeCurrency: input.chargeCurrency,
        });
      }
      const stated = currencyDiffers ? null : refundedAmountOf(input.stripeAmountRefunded);
      const refunded = stated === null ? null : fromStripeAmount(stated, row.currency);
      if (stated !== null && refunded === null) {
        yield* Effect.logWarning("refund is no whole amount of the gift's currency", {
          contributionId: row.id,
          currency: row.currency,
          stripeAmountRefunded: stated,
        });
      }
      if (refunded !== null && refunded > row.amountMinor) {
        yield* Effect.logWarning("refund larger than the gift it is on", {
          contributionId: row.id,
          amountMinor: row.amountMinor,
          refundedMinor: refunded,
        });
      }
      const advances =
        refunded !== null && Math.min(refunded, row.amountMinor) > (row.refundedAmountMinor ?? 0);
      if (!input.fullyRefunded && !advances) {
        yield* Effect.logWarning("partial refund carried no new amount", {
          paymentIntentId: input.paymentIntentId,
          stripeAccountId: input.stripeAccountId,
          contributionId: row.id,
          recordedAmountMinor: row.refundedAmountMinor,
        });
        return "partial";
      }

      const patch: RefundPatch = { updatedAt: Temporal.Now.instant() };
      if (advances) {
        patch.refundedAmountMinor = sql`min(${registryContributions.amountMinor}, max(coalesce(${registryContributions.refundedAmountMinor}, 0), ${refunded}))`;
      }
      if (input.fullyRefunded) patch.status = "refunded";

      const written = yield* dbQuery(() =>
        db
          .update(registryContributions)
          .set(patch)
          .where(
            and(
              eq(registryContributions.id, row.id),
              inArray(registryContributions.status, ["succeeded", "disputed"]),
            ),
          )
          .returning({ id: registryContributions.id })
          .all(),
      );
      if (written.length === 0) return "ignored";
      return input.fullyRefunded ? "refunded" : "partial";
    }).pipe(Effect.withSpan("cire.registry.refundContribution"));
  },

  /**
   * A guest's bank pulled a gift back while it decides whether to keep it.
   *
   * Found by payment intent, exactly as a refund is, and carrying the same
   * ambiguity check for the same reason: the column is indexed and not unique,
   * so two gifts on one intent means the event names a row nothing here can
   * pick, and picking one would move somebody else's gift.
   *
   * The three transitions, and why each is the one it is:
   *
   *  - `opened` moves a `succeeded` gift to `disputed`. The money is out of the
   *    couple's balance today, so a log still reading "Received" is telling them
   *    something untrue about their own bank account. A bank's inquiry opens the
   *    same way with no money moved; it holds the gift too, because cire may
   *    hear of its becoming a full dispute only when that closes.
   *  - `won` moves it back to `succeeded`. The bank sided with the couple and
   *    the money returns; a gift that survived a dispute is a gift. An inquiry
   *    that closed without becoming a dispute (`warning_closed`) is a `won`.
   *  - `lost` moves it to `refunded`, which is what it has become — the guest
   *    has their money and the couple does not.
   *
   * A `lost` may act on a `succeeded` row as well as a `disputed` one, because
   * the `created` delivery can be the one that failed while `closed` got
   * through, and a gift the couple no longer has must not stay in their total on
   * the strength of a missed webhook. Nothing else moves: a `refunded` or
   * `failed` row is already at an ending, and `pending` never held any money.
   *
   * Stripe promises no order, so a `won` also records when its dispute was
   * opened (`disputeCreatedAt`, Stripe's own `created`), on a `succeeded` gift
   * too, where it answers `ignored`. An `opened` or `won` for a dispute opened
   * at or before the newest one recorded changes nothing: it is late, or a
   * repeat. A dispute opened later still holds the gift. A null
   * `disputeCreatedAt` is a time that could not be read: the event acts on the
   * status alone and records nothing, so no real opening is lost.
   *
   * The write names the status it read, and the record. When it matches
   * nothing, it reads the gift once more and decides again from what it now
   * is, so a lost dispute still refunds a gift its opening had just reached.
   */
  disputeContribution(input: {
    paymentIntentId: string;
    stripeAccountId: string;
    resolution: "opened" | "won" | "lost";
    disputeCreatedAt: Temporal.Instant | null;
  }): Effect.Effect<
    "disputed" | "restored" | "refunded" | "ignored" | "unknown" | "rejected" | "ambiguous",
    never,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* contributionsOnAccount(
        and(
          eq(registryContributions.stripePaymentIntentId, input.paymentIntentId),
          ne(registryContributions.status, "pending"),
        ) as SQL,
        input.stripeAccountId,
        2,
      );
      if (rows.length > 1) {
        yield* Effect.logError("dispute names more than one contribution", {
          paymentIntentId: input.paymentIntentId,
          stripeAccountId: input.stripeAccountId,
          contributionIds: rows.map((candidate) => candidate.id),
        });
        return "ambiguous";
      }
      const row = rows[0];
      if (!row) return "unknown";
      if (!row.ownedAccountId) return "rejected";

      const openedAt = input.resolution === "lost" ? null : input.disputeCreatedAt;
      const afterNewestWin = openedAt
        ? or(
            isNull(registryContributions.wonDisputeCreatedAt),
            lt(registryContributions.wonDisputeCreatedAt, openedAt),
          )
        : undefined;
      const record =
        openedAt && input.resolution === "won" ? { wonDisputeCreatedAt: openedAt } : null;

      const move = (from: RegistryContributionStatus) =>
        Effect.gen(function* () {
          const next = disputeMove(input.resolution, from);
          if (!next || (next === from && !record)) return "ignored" as const;
          const [written] = yield* dbQuery(() =>
            db
              .update(registryContributions)
              .set({ status: next, ...record, updatedAt: Temporal.Now.instant() })
              .where(
                and(
                  eq(registryContributions.id, row.id),
                  eq(registryContributions.status, from),
                  afterNewestWin,
                ),
              )
              .returning({ id: registryContributions.id })
              .all(),
          );
          if (!written) return null;
          if (next === from) return "ignored" as const;
          return next === "succeeded" ? ("restored" as const) : next;
        });

      const outcome = yield* move(row.status);
      if (outcome) return outcome;
      const [fresh] = yield* dbQuery(() =>
        db
          .select({ status: registryContributions.status })
          .from(registryContributions)
          .where(eq(registryContributions.id, row.id))
          .all(),
      );
      return (fresh && (yield* move(fresh.status))) ?? "ignored";
    }).pipe(Effect.withSpan("cire.registry.disputeContribution"));
  },

  createItem(
    input: CreateRegistryItemInput,
  ): Effect.Effect<
    RegistryItemDto,
    ImageKeyNotInWedding | InvalidQuantity | RegistryItemLimitReached | RegistryItemFieldsInvalid,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const kind = input.kind ?? "product";
      const needs = kindTheFieldsNeed(input);
      if (needs !== null && needs !== kind) {
        return yield* Effect.fail(new RegistryItemFieldsInvalid());
      }
      const allowPartial = input.allowPartial === true;
      if (allowPartial && (kind !== "cash_fund" || (input.targetMinor ?? null) === null)) {
        return yield* Effect.fail(new RegistryItemFieldsInvalid());
      }
      if (input.imageKey && !imageKeyBelongsTo(input.weddingId, input.imageKey)) {
        return yield* Effect.fail(new ImageKeyNotInWedding());
      }
      if (!inQuantityRange(input.quantityWanted, 1, Number.MAX_SAFE_INTEGER)) {
        return yield* Effect.fail(new InvalidQuantity());
      }
      const [agg] = yield* dbQuery(() =>
        db
          .select({
            count: count(),
            maxSort: sql<number>`coalesce(max(${registryItems.sortOrder}), -1)`.mapWith(Number),
          })
          .from(registryItems)
          .where(eq(registryItems.weddingId, input.weddingId))
          .all(),
      );
      const { count: items, maxSort } = agg ?? { count: 0, maxSort: -1 };
      if (items >= MAX_ITEMS_PER_WEDDING) {
        return yield* Effect.fail(new RegistryItemLimitReached());
      }
      const now = Temporal.Now.instant();
      const row: ItemRow = {
        id: `reg_${crypto.randomUUID()}`,
        weddingId: input.weddingId,
        kind,
        title: input.title,
        description: input.description,
        imageKey: input.imageKey,
        imageCrop: null,
        externalUrl: input.externalUrl,
        priceMinor: input.priceMinor,
        quantityWanted: input.quantityWanted,
        allowPartial,
        targetMinor: input.targetMinor ?? null,
        category: input.category,
        sortOrder: maxSort + 1,
        createdAt: now,
        updatedAt: now,
      };
      yield* dbQuery(() => db.insert(registryItems).values(row).run());
      return toItemDto(row, 0);
    }).pipe(Effect.withSpan("cire.registry.createItem"));
  },

  updateItem(input: {
    weddingId: string;
    itemId: string;
    patch: UpdateRegistryItemPatch;
  }): Effect.Effect<
    RegistryItemDto,
    ImageKeyNotInWedding | InvalidQuantity | RegistryItemNotInWedding | RegistryItemFieldsInvalid,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, patch } = input;

      const needs = kindTheFieldsNeed(patch);
      if (needs === "both") return yield* Effect.fail(new RegistryItemFieldsInvalid());
      const clearsTarget = patch.targetMinor === null;
      if (patch.imageKey && !imageKeyBelongsTo(weddingId, patch.imageKey)) {
        return yield* Effect.fail(new ImageKeyNotInWedding());
      }
      if (patch.quantityWanted !== undefined) {
        if (!inQuantityRange(patch.quantityWanted, 1, Number.MAX_SAFE_INTEGER)) {
          return yield* Effect.fail(new InvalidQuantity());
        }
      }

      const set: Partial<typeof registryItems.$inferInsert> = { updatedAt: Temporal.Now.instant() };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.description !== undefined) set.description = patch.description;
      if (patch.imageKey !== undefined) set.imageKey = patch.imageKey;
      if (patch.imageCrop !== undefined) set.imageCrop = patch.imageCrop;
      if (patch.externalUrl !== undefined) set.externalUrl = patch.externalUrl;
      if (patch.priceMinor !== undefined) set.priceMinor = patch.priceMinor;
      if (patch.quantityWanted !== undefined) set.quantityWanted = patch.quantityWanted;
      if (patch.category !== undefined) set.category = patch.category;
      if (patch.targetMinor !== undefined) set.targetMinor = patch.targetMinor;

      const [returned] = yield* dbQuery(() =>
        db
          .update(registryItems)
          .set(set)
          .where(
            and(
              eq(registryItems.id, itemId),
              eq(registryItems.weddingId, weddingId),
              needs === null ? undefined : eq(registryItems.kind, needs),
              clearsTarget ? eq(registryItems.allowPartial, false) : undefined,
            ),
          )
          .returning({ ...getTableColumns(registryItems), ...raisedColumns() })
          .all(),
      );
      const updated = returned as (ItemRow & RaisedColumns) | undefined;
      if (!updated) {
        if (needs === null && !clearsTarget) {
          return yield* Effect.fail(new RegistryItemNotInWedding());
        }
        const [exists] = yield* dbQuery(() =>
          db
            .select({ id: registryItems.id })
            .from(registryItems)
            .where(and(eq(registryItems.id, itemId), eq(registryItems.weddingId, weddingId)))
            .all(),
        );
        return yield* Effect.fail(
          exists ? new RegistryItemFieldsInvalid() : new RegistryItemNotInWedding(),
        );
      }
      if (updated.kind === "cash_fund") return toItemDto(updated, 0, raisedOf(updated));
      const [claimedRow] = yield* dbQuery(() =>
        db
          .select({
            claimed: sql<number>`coalesce(sum(${registryClaims.quantity}), 0)`.mapWith(Number),
          })
          .from(registryClaims)
          .where(
            and(
              eq(registryClaims.weddingId, weddingId),
              eq(registryClaims.itemId, itemId),
              sql`${registryClaims.status} <> 'released'`,
            ),
          )
          .all(),
      );
      const claimed = claimedRow?.claimed ?? 0;
      return toItemDto(updated, claimed);
    }).pipe(Effect.withSpan("cire.registry.updateItem"));
  },

  /**
   * Delete an item and report the R2 key it was holding, and whether that key
   * is now unreferenced.
   *
   * The ROUTE reaps the object (best-effort, outside this Effect's requirements)
   * — this service stays DB-only, exactly as `eventImageService` keeps its R2
   * work in the module that owns the bucket. But whether the object may be
   * reaped is a DB question, so it is answered here, right after the delete:
   * nothing stops two items naming the same key — duplicate an item,
   * or paste the same shop link twice and save it once — and reaping on the
   * first delete would blank the survivor's picture. Counting AFTER the delete
   * and in the same step is what makes the answer true at reap time.
   *
   * The count is scoped to the wedding, which is complete rather than merely
   * cheap: `imageKeyBelongsTo` refuses any key whose middle segment is another
   * wedding, so no row outside this wedding can hold this key. It also lets the
   * `wedding_id` index do the work.
   */
  removeItem(
    weddingId: string,
    itemId: string,
  ): Effect.Effect<
    {
      kind: RegistryItemKind;
      allowPartial: boolean;
      imageKey: string | null;
      imageKeyOrphaned: boolean;
    },
    RegistryItemNotInWedding,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(registryItems)
          .where(and(eq(registryItems.id, itemId), eq(registryItems.weddingId, weddingId)))
          .returning({
            id: registryItems.id,
            kind: registryItems.kind,
            allowPartial: registryItems.allowPartial,
            imageKey: registryItems.imageKey,
          })
          .all(),
      );
      if (!removed) return yield* Effect.fail(new RegistryItemNotInWedding());
      const { kind, allowPartial, imageKey } = removed as {
        kind: RegistryItemKind;
        allowPartial: boolean;
        imageKey: string | null;
      };
      if (!imageKey) return { kind, allowPartial, imageKey: null, imageKeyOrphaned: false };
      const [row] = yield* dbQuery(() =>
        db
          .select({ total: count() })
          .from(registryItems)
          .where(and(eq(registryItems.weddingId, weddingId), eq(registryItems.imageKey, imageKey)))
          .all(),
      );
      const remaining = row?.total ?? 0;
      return { kind, allowPartial, imageKey, imageKeyOrphaned: remaining === 0 };
    }).pipe(Effect.withSpan("cire.registry.removeItem"));
  },

  reorderItems(
    weddingId: string,
    orderedIds: readonly string[],
  ): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* dbQuery(() =>
        commitGroupedBatches(
          db,
          orderedIds.map((id, index) => [
            db
              .update(registryItems)
              .set({ sortOrder: index })
              .where(and(eq(registryItems.id, id), eq(registryItems.weddingId, weddingId))),
          ]),
        ),
      );
    }).pipe(Effect.withSpan("cire.registry.reorderItems"));
  },

  /**
   * Claim (or re-claim) an item for a household.
   *
   * ONE statement, deliberately. SQLite has no row lock a read-then-write can
   * rely on, and two guests clicking the last item at the same moment is the
   * ordinary case for a registry, not an edge case. The INSERT..SELECT's WHERE
   * re-evaluates the remaining quantity as part of the write, so a claim that
   * would take the item past `quantity_wanted` inserts zero rows instead of
   * over-subscribing it.
   *
   * The subquery excludes THIS household's own row (`family_id <> ?`), so a
   * household raising its own quantity is measured against everyone else's
   * claims — which is what makes the same statement serve both the first claim
   * and a later change, via the ON CONFLICT arm.
   *
   * The same WHERE also proves the household belongs to this wedding. A
   * guest session names a `family_id`; without the EXISTS, a leaked id from
   * another wedding would write a claim row carrying THIS wedding's `wedding_id`
   * and a foreign family's — a cross-tenant row that then shows up in the
   * couple's gift log under a household they have never heard of.
   *
   * The EXISTS also requires a `guest` household. The wedding's host preview
   * household reads the list and never writes to it: a reservation it held
   * would read as taken to every real guest.
   *
   * And the item must be a `product`. A cash fund is given to, never reserved:
   * a claim on one would mark the couple's honeymoon as taken.
   */
  claim(input: {
    weddingId: string;
    itemId: string;
    familyId: string;
    quantity: number;
    status: Exclude<RegistryClaimStatus, "released">;
    note: string | null;
    displayName: string | null;
  }): Effect.Effect<
    void,
    | FamilyNotInWedding
    | InvalidQuantity
    | ItemFullyClaimed
    | RegistryItemNotInWedding
    | RegistryPreviewSession,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, itemId, familyId, quantity, status, note, displayName } = input;
      if (!inQuantityRange(quantity, MIN_CLAIM_QUANTITY, MAX_CLAIM_QUANTITY)) {
        return yield* Effect.fail(new InvalidQuantity());
      }
      const id = `rcl_${crypto.randomUUID()}`;
      const nowS = toEpochSeconds(Temporal.Now.instant());

      const written = yield* dbQuery(() =>
        db.all(sql`
          INSERT INTO ${registryClaims}
            (id, wedding_id, item_id, family_id, quantity, status, note, display_name,
             created_at, updated_at)
          SELECT ${id}, ri.wedding_id, ri.id, ${familyId}, ${quantity}, ${status},
                 ${note}, ${displayName}, ${nowS}, ${nowS}
          FROM ${registryItems} ri
          WHERE ri.id = ${itemId}
            AND ri.wedding_id = ${weddingId}
            AND ri.kind = 'product'
            AND EXISTS (
                  SELECT 1 FROM ${families} f
                  WHERE f.id = ${familyId} AND f.wedding_id = ${weddingId}
                    AND f.kind = 'guest'
                )
            AND ${quantity} + coalesce((
                  SELECT sum(rc.quantity) FROM ${registryClaims} rc
                  WHERE rc.item_id = ri.id
                    AND rc.status <> 'released'
                    AND rc.family_id <> ${familyId}
                ), 0) <= ri.quantity_wanted
          ON CONFLICT (item_id, family_id) DO UPDATE SET
            quantity = excluded.quantity,
            status = excluded.status,
            note = excluded.note,
            display_name = excluded.display_name,
            updated_at = excluded.updated_at
          RETURNING id
        `),
      );
      if ((written as unknown[]).length > 0) return;

      const { familyRows, itemRows } = yield* Effect.all(
        {
          itemRows: dbQuery(() =>
            db
              .select({ kind: registryItems.kind })
              .from(registryItems)
              .where(and(eq(registryItems.id, itemId), eq(registryItems.weddingId, weddingId)))
              .all(),
          ),
          familyRows: dbQuery(() =>
            db
              .select({ kind: families.kind })
              .from(families)
              .where(and(eq(families.id, familyId), eq(families.weddingId, weddingId)))
              .all(),
          ),
        },
        { concurrency: "unbounded" },
      );
      // WARNING: check the family before the item: the other order tells any session holder whether a guessed item id exists on another wedding.
      const [family] = familyRows;
      if (!family) return yield* Effect.fail(new FamilyNotInWedding());
      if (family.kind === "host") return yield* Effect.fail(new RegistryPreviewSession());
      const [item] = itemRows;
      if (!item || item.kind !== "product") {
        return yield* Effect.fail(new RegistryItemNotInWedding());
      }
      return yield* Effect.fail(new ItemFullyClaimed());
    }).pipe(Effect.withSpan("cire.registry.claim"));
  },

  /**
   * Release a household's claim, freeing its quantity for someone else.
   *
   * Only a `guest` household's: the wedding's host preview household never
   * writes to the list, a release included.
   */
  releaseClaim(input: {
    weddingId: string;
    itemId: string;
    familyId: string;
  }): Effect.Effect<
    void,
    RegistryItemNotInWedding | FamilyNotInWedding | RegistryPreviewSession,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [released] = yield* dbQuery(() =>
        db
          .update(registryClaims)
          .set({ status: "released", updatedAt: Temporal.Now.instant() })
          .where(
            and(
              eq(registryClaims.weddingId, input.weddingId),
              eq(registryClaims.itemId, input.itemId),
              eq(registryClaims.familyId, input.familyId),
              sql`EXISTS (SELECT 1 FROM ${families} WHERE ${families.id} = ${input.familyId} AND ${families.kind} = 'guest')`,
            ),
          )
          .returning({ id: registryClaims.id })
          .all(),
      );
      if (!released) {
        const kind = yield* householdKind(input.weddingId, input.familyId);
        if (kind === null) return yield* Effect.fail(new FamilyNotInWedding());
        if (kind === "host") return yield* Effect.fail(new RegistryPreviewSession());
        return yield* Effect.fail(new RegistryItemNotInWedding());
      }
    }).pipe(Effect.withSpan("cire.registry.releaseClaim"));
  },

  /**
   * Flip a gift's thank-you status. `kind` picks the table. A failed
   * contribution is refused, as `setNoteHidden` refuses one: the gift log
   * never shows it.
   */
  setThanked(input: {
    weddingId: string;
    kind: GiftKind;
    giftId: string;
    thanked: boolean;
    actorOsnProfileId: string;
  }): Effect.Effect<void, GiftNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, kind, giftId, thanked, actorOsnProfileId } = input;
      const now = Temporal.Now.instant();
      const set = {
        thankedAt: thanked ? now : null,
        thankedBy: thanked ? actorOsnProfileId : null,
        updatedAt: now,
      };
      const [updated] = yield* dbQuery(() =>
        kind === "claim"
          ? db
              .update(registryClaims)
              .set(set)
              .where(and(eq(registryClaims.id, giftId), eq(registryClaims.weddingId, weddingId)))
              .returning({ id: registryClaims.id })
              .all()
          : db
              .update(registryContributions)
              .set(set)
              .where(
                and(
                  eq(registryContributions.id, giftId),
                  eq(registryContributions.weddingId, weddingId),
                  ne(registryContributions.status, "failed"),
                ),
              )
              .returning({ id: registryContributions.id })
              .all(),
      );
      if (!updated) return yield* Effect.fail(new GiftNotInWedding());
    }).pipe(Effect.withSpan("cire.registry.setThanked"));
  },

  /**
   * Hide a gift's note from the couple's gift log and its CSV, or show it again.
   * `kind` picks the table.
   *
   * The text stays in the row: the guest's own view and a data-subject request
   * still read it, and the retention sweep deletes it with the gift as before.
   * The two columns record the hide in force — who and when — and unhiding
   * clears both. A guest who rewrites the note leaves the hide standing.
   *
   * Answers with the note as the gift log now shows it, so the portal can show
   * the text again after an unhide without re-reading the log.
   */
  setNoteHidden(input: {
    weddingId: string;
    kind: GiftKind;
    giftId: string;
    hidden: boolean;
    actorOsnProfileId: string;
  }): Effect.Effect<GiftNoteView, GiftNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, kind, giftId, hidden, actorOsnProfileId } = input;
      const now = Temporal.Now.instant();
      const set = {
        noteHiddenAt: hidden ? now : null,
        noteHiddenByOsnProfileId: hidden ? actorOsnProfileId : null,
        updatedAt: now,
      };
      const [updated] = yield* dbQuery(() =>
        kind === "claim"
          ? db
              .update(registryClaims)
              .set(set)
              .where(and(eq(registryClaims.id, giftId), eq(registryClaims.weddingId, weddingId)))
              .returning({ note: registryClaims.note, noteHiddenAt: registryClaims.noteHiddenAt })
              .all()
          : db
              .update(registryContributions)
              .set(set)
              .where(
                and(
                  eq(registryContributions.id, giftId),
                  eq(registryContributions.weddingId, weddingId),
                  ne(registryContributions.status, "failed"),
                ),
              )
              .returning({
                note: registryContributions.message,
                noteHiddenAt: registryContributions.noteHiddenAt,
              })
              .all(),
      );
      if (!updated) return yield* Effect.fail(new GiftNotInWedding());
      return giftNoteView(updated.note, updated.noteHiddenAt);
    }).pipe(Effect.withSpan("cire.registry.setNoteHidden"));
  },

  /** Does this wedding have any registry rows? Gates the currency-change confirm. */
  hasRows(weddingId: string): Effect.Effect<boolean, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [itemRows, contributionRows] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({ id: registryItems.id })
              .from(registryItems)
              .where(eq(registryItems.weddingId, weddingId))
              .limit(1)
              .all(),
          ),
          dbQuery(() =>
            db
              .select({ id: registryContributions.id })
              .from(registryContributions)
              .where(eq(registryContributions.weddingId, weddingId))
              .limit(1)
              .all(),
          ),
        ],
        { concurrency: "unbounded" },
      );
      return itemRows.length > 0 || contributionRows.length > 0;
    }).pipe(Effect.withSpan("cire.registry.hasRows"));
  },
};

/**
 * One item as a guest sees it.
 *
 * `imageName` is the LAST SEGMENT of the R2 key, not the key — the guest image
 * route rebuilds `assets/<weddingId>/<name>` server-side, so the payload has no
 * reason to carry the wedding id, and a key shaped wrongly (or naming another
 * wedding's object) resolves to null rather than a URL the serve route would
 * refuse anyway.
 *
 * No `weddingId`, no `imageKey`, no timestamps: nothing a guest renders needs
 * them, and every field here is public bytes the moment the registry publishes.
 */
export interface PublicRegistryItemDto {
  id: string;
  kind: RegistryItemKind;
  title: string;
  description: string | null;
  imageName: string | null;
  imageCrop: string | null;
  externalUrl: string | null;
  priceMinor: number | null;
  quantityWanted: number;
  /** Everyone's non-released claims, summed. An aggregate — never who claimed. */
  quantityClaimed: number;
  category: string | null;
  sortOrder: number;
}

/**
 * One cash fund as a guest sees it: its name, its picture, the couple's words
 * about it and whether it is a group gift, and nothing else.
 *
 * No target, no price and no count. The target is the couple's planning
 * number, and how much has come in — in total or from anyone — is theirs too:
 * a guest choosing where to give sees what each fund is for, never how near it
 * is to anything. A narrow type of its own, rather than the item DTO with fields
 * left out, so a field added to items cannot reach a fund by accident.
 */
export interface PublicRegistryFundDto {
  id: string;
  title: string;
  description: string | null;
  /** As on {@link PublicRegistryItemDto}: the key's last segment, never the key. */
  imageName: string | null;
  imageCrop: string | null;
  sortOrder: number;
  /**
   * A group gift: one item several households give towards, which the couple
   * buy themselves. Said so the page can say it; nothing about how near it is.
   */
  groupGift: boolean;
}

/**
 * The published registry as a guest sees it: the couple's copy and the list.
 *
 * What is ABSENT is the point — no gift log, no Stripe identifiers, no
 * `familyId`, no claimant name or note, no shipping address. A guest may learn
 * that two of three pans are spoken for; never by whom.
 */
export interface PublicRegistryDto {
  headline: string | null;
  message: string | null;
  /**
   * The gift section's own intro from the invite's copy (`registry_body`),
   * which a guest reads in place of `message` when the couple wrote one. It
   * travels in the signed-in gift reads alone: the public invite payload
   * carries the section's eyebrow and heading and never this.
   */
  intro: string | null;
  /**
   * Whether a guest may give money RIGHT NOW — the couple's intent AND Stripe's
   * capability AND a deployment that can take a payment at all, ANDed here so
   * the guest surface never has to reason about them separately. A contribute
   * button the couple meant to offer but nothing can honour is a refund and a
   * support case, or a button that leads nowhere; one they never meant to offer
   * is worse.
   */
  cashGiftsEnabled: boolean;
  /** The wedding's primary currency — what every `priceMinor` is denominated in. */
  currency: string;
  /** The gifts to reserve. Never a cash fund: a fund is given to, not reserved. */
  items: PublicRegistryItemDto[];
  /**
   * The couple's cash funds, in list order. Empty whenever `cashGiftsEnabled`
   * is false: a fund nobody can give to is not offered.
   */
  funds: PublicRegistryFundDto[];
}

/**
 * What the invitation's gift band shows of a published list: the couple's copy
 * and up to four picture names, in list order. No item rows, no counts and no
 * money settings, so its size does not grow with the list.
 */
export interface PublicRegistrySummaryDto {
  headline: string | null;
  message: string | null;
  /** As on {@link PublicRegistryDto}. */
  intro: string | null;
  /** As {@link PublicRegistryItemDto}'s `imageName`: each key's last segment. */
  previewImageNames: string[];
}

/** One of THIS household's live claims. */
export interface HouseholdClaimDto {
  itemId: string;
  quantity: number;
  status: Exclude<RegistryClaimStatus, "released">;
  note: string | null;
  displayName: string | null;
}

/**
 * What a signed-in household may see beyond the guest list read.
 *
 * `shippingAddress` is OPTIONAL rather than nullable: absent means "you may not
 * see it", and there is no second field saying why. A household that has claimed
 * nothing, or one reading before the couple's embargo date, gets the same shape
 * as a couple who set no address at all.
 *
 * `preview` is present, and `true`, only for the wedding's host preview
 * household: the organiser's "Preview invite" session, which reads the list
 * and never writes to it. The gift page reads it to show the controls a guest
 * sees without offering them.
 */
export interface HouseholdRegistryDto {
  claims: HouseholdClaimDto[];
  shippingAddress?: string;
  preview?: true;
}

const todayIso = (): string => utcDay(Temporal.Now.instant());

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function embargoLifted(visibleFrom: string | null): boolean {
  if (!visibleFrom || !ISO_DATE.test(visibleFrom)) return true;
  return visibleFrom <= todayIso();
}

const toPublicItemDto = (
  weddingId: string,
  r: ItemRow,
  quantityClaimed: number,
): PublicRegistryItemDto => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  imageName: publicImageName(weddingId, r.imageKey),
  imageCrop: r.imageCrop,
  externalUrl: r.externalUrl,
  priceMinor: r.priceMinor,
  quantityWanted: r.quantityWanted,
  quantityClaimed,
  category: r.category,
  sortOrder: r.sortOrder,
});

const publicImageName = (weddingId: string, imageKey: string | null): string | null =>
  imageKey && imageKeyBelongsTo(weddingId, imageKey) ? (imageKey.split("/")[2] ?? null) : null;

const toPublicFundDto = (weddingId: string, r: ItemRow): PublicRegistryFundDto => ({
  id: r.id,
  title: r.title,
  description: r.description,
  imageName: publicImageName(weddingId, r.imageKey),
  imageCrop: r.imageCrop,
  sortOrder: r.sortOrder,
  groupGift: isGroupGift(r),
});

function resolveVisibleRegistry(
  slug: string,
  also: GateChecks = {},
): Effect.Effect<
  {
    weddingId: string;
    settings: RegistrySettingsRecord;
    currency: string;
    intro: string | null;
    fundTitle: string | null;
    imageKind: RegistryItemKind;
    familyKind: FamilyKind;
  },
  RegistryNotVisible,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const { imageName, familyId, itemId, intro } = also;
    const [found] = yield* dbQuery(() =>
      db
        .select({
          id: weddings.id,
          currency: weddings.currency,
          tier: weddings.tier,
          imageKind: (imageName === undefined
            ? sql<RegistryItemKind | null>`'product'`
            : sql<RegistryItemKind | null>`(SELECT max(${registryItems.kind}) FROM ${registryItems} WHERE ${registryItems.weddingId} = ${outerColumn(weddings.id)} AND ${registryItems.imageKey} = 'assets/' || ${outerColumn(weddings.id)} || '/' || ${imageName})`
          ).as("image_kind"),
          familyKind: (familyId === undefined
            ? sql<FamilyKind | null>`'guest'`
            : sql<FamilyKind | null>`(SELECT ${families.kind} FROM ${families} WHERE ${families.id} = ${familyId} AND ${families.weddingId} = ${outerColumn(weddings.id)})`
          ).as("family_kind"),
          fundTitle: (itemId === undefined
            ? sql<string | null>`NULL`
            : sql<
                string | null
              >`(SELECT ${registryItems.title} FROM ${registryItems} WHERE ${registryItems.id} = ${itemId} AND ${registryItems.weddingId} = ${outerColumn(weddings.id)} AND ${registryItems.kind} = 'cash_fund')`
          ).as("fund_title"),
          intro: (intro
            ? sql<
                string | null
              >`(SELECT ${weddingInviteCustomisations.registryBody} FROM ${weddingInviteCustomisations} WHERE ${weddingInviteCustomisations.weddingId} = ${outerColumn(weddings.id)})`
            : sql<string | null>`NULL`
          ).as("intro"),
          settingsWeddingId: registrySettings.weddingId,
          published: registrySettings.published,
          headline: registrySettings.headline,
          message: registrySettings.message,
          cashGiftsEnabled: registrySettings.cashGiftsEnabled,
          shippingAddress: registrySettings.shippingAddress,
          shippingVisibleFrom: registrySettings.shippingVisibleFrom,
          stripeAccountId: registrySettings.stripeAccountId,
          stripeAccountType: registrySettings.stripeAccountType,
          stripeChargesEnabled: registrySettings.stripeChargesEnabled,
          stripePayoutsEnabled: registrySettings.stripePayoutsEnabled,
          stripeDefaultCurrency: registrySettings.stripeDefaultCurrency,
          stripeAccountGeneration: registrySettings.stripeAccountGeneration,
          updatedAt: registrySettings.updatedAt,
          payoutHolderAbsent: payoutHolderAbsentSql(),
        })
        .from(weddings)
        .leftJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
        .where(and(eq(weddings.slug, slug), weddingIsLive))
        .all(),
    );
    const row = found as GateRow | undefined;
    if (!row) return yield* Effect.fail(new RegistryNotVisible());
    const settings = row.settingsWeddingId === null ? defaultSettings(row.id) : gateSettings(row);
    const onGold = tierAtLeast(normaliseTier(row.tier), "gold");
    if (!onGold || !settings.published || row.imageKind === null || row.familyKind === null) {
      return yield* Effect.fail(new RegistryNotVisible());
    }
    return {
      weddingId: row.id,
      settings,
      currency: row.currency ?? "AUD",
      intro: row.intro,
      fundTitle: row.fundTitle,
      imageKind: row.imageKind,
      familyKind: row.familyKind,
    };
  });
}

type FamilyKind = "guest" | "host";

interface GateChecks {
  imageName?: string;
  familyId?: string;
  itemId?: string;
  intro?: true;
}

interface GateRow {
  id: string;
  currency: string | null;
  tier: string;
  imageKind: RegistryItemKind | null;
  familyKind: FamilyKind | null;
  fundTitle: string | null;
  intro: string | null;
  settingsWeddingId: string | null;
  published: boolean | null;
  headline: string | null;
  message: string | null;
  cashGiftsEnabled: boolean | null;
  shippingAddress: string | null;
  shippingVisibleFrom: string | null;
  stripeAccountId: string | null;
  stripeAccountType: StripeAccountType | null;
  stripeChargesEnabled: boolean | null;
  stripePayoutsEnabled: boolean | null;
  stripeDefaultCurrency: string | null;
  stripeAccountGeneration: number | null;
  updatedAt: Temporal.Instant | null;
  payoutHolderAbsent: number | null;
}

const gateSettings = (r: GateRow): RegistrySettingsRecord => ({
  weddingId: r.id,
  published: r.published === true,
  headline: r.headline,
  message: r.message,
  cashGiftsEnabled: r.cashGiftsEnabled === true,
  shippingAddress: r.shippingAddress,
  shippingVisibleFrom: r.shippingVisibleFrom,
  stripeAccountId: r.stripeAccountId,
  stripeConnectedByOsnProfileId: null,
  stripeAccountType: r.stripeAccountType,
  stripeChargesEnabled: r.stripeChargesEnabled === true,
  stripePayoutsEnabled: r.stripePayoutsEnabled === true,
  stripeDefaultCurrency: r.stripeDefaultCurrency,
  payoutHolderAbsent: r.payoutHolderAbsent === 1,
  stripeAccountGeneration: r.stripeAccountGeneration ?? 0,
  updatedAt: r.updatedAt ? r.updatedAt.epochMilliseconds : null,
});

/**
 * One household's live claims on one wedding's list, in item order. The unary
 * `+` keeps the wedding check out of index choice: every claim of the wedding
 * shares that value, while `registry_claims_family_idx` finds only the
 * household's own rows.
 */
export function householdClaimsQuery(db: Db, weddingId: string, familyId: string) {
  return db
    .select({
      itemId: registryClaims.itemId,
      quantity: registryClaims.quantity,
      status: registryClaims.status,
      note: registryClaims.note,
      displayName: registryClaims.displayName,
    })
    .from(registryClaims)
    .where(
      and(
        sql`+${registryClaims.weddingId} = ${weddingId}`,
        eq(registryClaims.familyId, familyId),
        sql`${registryClaims.status} <> 'released'`,
      ),
    )
    .orderBy(asc(registryClaims.itemId));
}

export const registryGuestService = {
  /**
   * The wedding a guest route may act on, or `RegistryNotVisible`.
   *
   * The write routes resolve the wedding from the SLUG and hand the id to
   * `registryService.claim` / `releaseClaim`, so a `cire_session` cookie minted
   * for wedding A carries no authority on wedding B's slug: the claim statement
   * proves the household belongs to the wedding it names and fails
   * `FamilyNotInWedding` when it does not.
   */
  visibleWeddingId(slug: string): Effect.Effect<string, RegistryNotVisible, DbService> {
    return resolveVisibleRegistry(slug).pipe(
      Effect.map((r) => r.weddingId),
      Effect.withSpan("cire.registry.visibleWeddingId"),
    );
  },

  /**
   * The R2 key of a gift image a guest may fetch, or `RegistryNotVisible`.
   *
   * The list must be visible AND an item of this wedding must still name the
   * image, so withdrawing one gift — deleting it, or saving a new picture over
   * it — closes its image URL without unpublishing the list. The key is rebuilt
   * from the wedding the SLUG resolves to and a `name` the caller has already
   * matched against `REGISTRY_IMAGE_NAME`, so no request can name another
   * wedding's object or climb out of the prefix.
   *
   * A picture only a cash fund names serves only while funds are offered
   * (`takesPayments`, as {@link registryGuestService.guestView} takes it): when
   * the couple stop taking money their funds leave the list, and turning money
   * off withdraws a fund's picture as deleting the fund would.
   */
  visibleImageKey(
    slug: string,
    name: string,
    takesPayments: boolean,
  ): Effect.Effect<string, RegistryNotVisible, DbService> {
    return Effect.gen(function* () {
      const { weddingId, imageKind, settings, currency } = yield* resolveVisibleRegistry(slug, {
        imageName: name,
      });
      if (imageKind === "cash_fund" && !moneyIsOpen(takesPayments, settings, currency)) {
        return yield* Effect.fail(new RegistryNotVisible());
      }
      return `assets/${weddingId}/${name}`;
    }).pipe(Effect.withSpan("cire.registry.visibleImageKey"));
  },

  /**
   * The published list for one of THIS wedding's households, with per-item
   * claimed totals. No identities, ever.
   *
   * **It takes a `familyId` because the list is not public.** A gift list names
   * what a couple want and what they cost, and they only ever showed it to the
   * people they invited — so it is gated on the same `cire_session` the rest of
   * the invitation is, and a guest who has not entered their code gets a 401
   * rather than the list.
   *
   * The family is checked against the WEDDING, not merely required to exist: a
   * `cire_session` names a household, not a wedding, so without this one
   * leaked code would open every couple's list on the platform. A family from
   * another wedding fails `RegistryNotVisible` — the same failure, and so the
   * same 404, as a registry that is unpublished or below Gold. A distinct code
   * would confirm to any cookie-holder which weddings have a list.
   */
  guestView(input: {
    slug: string;
    familyId: string;
    /**
     * Whether this deployment can take a payment at all: true exactly when the
     * contribute route is mounted, which needs a Stripe key and the Connect
     * webhook secret. Required, with no default, so no caller can offer money
     * by leaving it out.
     */
    takesPayments: boolean;
  }): Effect.Effect<PublicRegistryDto, RegistryNotVisible, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { settings, weddingId, currency, intro } = yield* resolveVisibleRegistry(input.slug, {
        familyId: input.familyId,
        intro: true,
      });
      const { claimed, itemRows } = yield* Effect.all(
        {
          itemRows: dbQuery(() =>
            db
              .select()
              .from(registryItems)
              .where(eq(registryItems.weddingId, weddingId))
              .orderBy(asc(registryItems.sortOrder), asc(registryItems.id))
              .all(),
          ),
          claimed: claimedByItem(weddingId),
        },
        { concurrency: "unbounded" },
      );
      const cashGiftsEnabled = moneyIsOpen(input.takesPayments, settings, currency);
      const rows = itemRows as ItemRow[];
      return {
        headline: settings.headline,
        message: settings.message,
        intro,
        cashGiftsEnabled,
        currency,
        items: rows
          .filter((r) => r.kind === "product")
          .map((r) => toPublicItemDto(weddingId, r, claimed.get(r.id) ?? 0)),
        funds: cashGiftsEnabled
          ? rows.filter((r) => r.kind === "cash_fund").map((r) => toPublicFundDto(weddingId, r))
          : [],
      };
    }).pipe(Effect.withSpan("cire.registry.guestView"));
  },

  /**
   * The published list in brief, for the invitation's gift band.
   *
   * Gated as {@link registryGuestService.guestView} is, on the household's own
   * wedding and with the one failure. The pictures are the ones that list would
   * show first, so a cash fund's is named only while the couple take money: the
   * image route refuses it otherwise.
   */
  guestSummary(input: {
    slug: string;
    familyId: string;
    /** As {@link registryGuestService.guestView} takes it. */
    takesPayments: boolean;
  }): Effect.Effect<PublicRegistrySummaryDto, RegistryNotVisible, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { settings, weddingId, currency, intro } = yield* resolveVisibleRegistry(input.slug, {
        familyId: input.familyId,
        intro: true,
      });
      const pictured = yield* dbQuery(() =>
        db
          .select({ imageKey: registryItems.imageKey })
          .from(registryItems)
          .where(
            and(
              eq(registryItems.weddingId, weddingId),
              isNotNull(registryItems.imageKey),
              moneyIsOpen(input.takesPayments, settings, currency)
                ? undefined
                : eq(registryItems.kind, "product"),
            ),
          )
          .orderBy(asc(registryItems.sortOrder), asc(registryItems.id))
          .limit(SUMMARY_PICTURES)
          .all(),
      );
      return {
        headline: settings.headline,
        message: settings.message,
        intro,
        previewImageNames: pictured
          .map((r) => publicImageName(weddingId, r.imageKey))
          .filter((name) => name !== null),
      };
    }).pipe(Effect.withSpan("cire.registry.guestSummary"));
  },

  /**
   * This household's own claims, plus the shipping address when it has earned it.
   *
   * RELEASED claims are left out. The row survives release as a tombstone so a
   * re-claim can reuse it (the unique `(item_id, family_id)` index), but to a
   * guest a released claim means "you have not claimed this" — returning it would
   * have the UI show a claim that is not one.
   *
   * The address ships only to a household with something live on the list, and
   * only once the couple's date has passed. It is the one piece of the couple's
   * own PII this surface hands out, so both conditions are checked here rather
   * than in the route: every caller gets them.
   */
  householdView(input: {
    slug: string;
    familyId: string;
  }): Effect.Effect<HouseholdRegistryDto, RegistryNotVisible, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { settings, weddingId, familyKind } = yield* resolveVisibleRegistry(input.slug, {
        familyId: input.familyId,
      });
      const rows = yield* dbQuery(() => householdClaimsQuery(db, weddingId, input.familyId).all());
      const claims = (
        rows as Array<{
          itemId: string;
          quantity: number;
          status: Exclude<RegistryClaimStatus, "released">;
          note: string | null;
          displayName: string | null;
        }>
      ).map((r) => ({
        itemId: r.itemId,
        quantity: r.quantity,
        status: r.status,
        note: r.note,
        displayName: r.displayName,
      }));

      const showAddress =
        settings.shippingAddress !== null &&
        claims.length > 0 &&
        embargoLifted(settings.shippingVisibleFrom);
      const view: HouseholdRegistryDto = { claims };
      if (showAddress) view.shippingAddress = settings.shippingAddress as string;
      if (familyKind === "host") view.preview = true;
      return view;
    }).pipe(Effect.withSpan("cire.registry.householdView"));
  },
};
