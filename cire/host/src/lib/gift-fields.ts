import { belowSmallestUnitError, parseMinor } from "./money";
import { isGroupGift, type RegistryItem } from "./registry-store";

/** The three things a host can put on the gift list. */
export type GiftKind = "product" | "cash_fund" | "group_gift";

export const giftKindOf = (item: RegistryItem): GiftKind =>
  isGroupGift(item) ? "group_gift" : item.kind;

export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 99;

/** The fields of a gift a host writes, as the API takes them. */
export type GiftPatch = Partial<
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

/** A gift as the API is asked to make it. */
export type NewGift = GiftPatch & { title: string; kind?: "cash_fund"; allowPartial?: boolean };

/** Why a gift was not written; `why` is null where all there is to say is that it was not. */
export interface GiftRefusal {
  why: string | null;
}

/** What a typed field holds, or what is wrong with it in words for the host. */
export type Typed<T> = { value: T } | { wrong: string };

export function typedPrice(raw: string, currency: string): Typed<number | null> {
  const typed = raw.trim();
  if (typed === "") return { value: null };
  const minor = parseMinor(typed, currency);
  if (minor !== null) return { value: minor };
  return { wrong: belowSmallestUnitError(typed, currency) ?? "Price must be a positive amount." };
}

export function typedQuantity(raw: string): Typed<number> {
  const wanted = Number(raw);
  if (Number.isInteger(wanted) && wanted >= MIN_QUANTITY && wanted <= MAX_QUANTITY) {
    return { value: wanted };
  }
  return {
    wrong: `How many must be a whole number between ${MIN_QUANTITY} and ${MAX_QUANTITY}.`,
  };
}

/** A cash fund's goal, which it may do without. */
export function typedGoal(raw: string, currency: string): Typed<number | null> {
  const typed = raw.trim();
  if (typed === "") return { value: null };
  const minor = parseMinor(typed, currency);
  if (minor) return { value: minor };
  return { wrong: belowSmallestUnitError(typed, currency) ?? "A goal must be a positive amount." };
}

/** A group gift's target, which it cannot do without. */
export function typedTarget(raw: string, currency: string): Typed<number | null> {
  if (raw.trim() === "") return { wrong: "A group gift needs a target: what it costs." };
  return typedGoal(raw, currency);
}
