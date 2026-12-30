import { decimalsOf, roundedMinor } from "./amount";

const STRIPE_DECIMALS: ReadonlyMap<string, number> = new Map([
  ["ISK", 2],
  ["UGX", 2],
  ["MGA", 0],
]);

const CURRENCIES_BY_POWER_OF_TEN = [
  [-1, "BHD KWD OMR"],
  [
    1,
    "BOB BRL BWP CNY CUP CZK DKK ERN GHS GTQ HKD HNL LSL LYD MAD MDL MOP MRU MUR MVR MXN NAD NIO NOK RON SBD SCR SEK SLE SRD STN SVC SZL THB TJS TTD TWD UAH UYU ZAR ZMW",
  ],
  [
    2,
    "AFN ALL AMD BDT BTN CRC CVE DJF DOP DZD EGP ETB GMD GYD HTG HUF INR ISK JMD JPY KES KGS KMF KZT LKR LRD MKD MZN NPR PHP PKR RSD RUB SDG SYP TRY VUV XPF YER",
  ],
  [
    3,
    "AOA ARS BIF CDF CLP COP IQD KHR KPW KRW MGA MMK MNT MWK NGN RWF SOS TZS UGX VED VES XAF XOF",
  ],
  [4, "GNF IDR LAK PYG SSP UZS VND"],
  [5, "LBP"],
  [6, "IRR"],
] as const;

const stripeDecimalsOf = (currency: string): number =>
  STRIPE_DECIMALS.get(currency.toUpperCase()) ?? decimalsOf(currency);

/** The amounts a gift can be, each in the currency's smallest unit. */
export interface GiftAmounts {
  /** The three a guest can pick, smallest first. */
  readonly offered: readonly [number, number, number];
  readonly least: number;
  readonly most: number;
}

/**
 * What a guest is offered, and the least and most a gift can be: 50, 100 and
 * 200, from 5 to 10,000, times the power of ten that brings 50 nearest to
 * A$50.
 */
export function giftAmounts(currency: string): GiftAmounts {
  const code = currency.toUpperCase();
  const power =
    CURRENCIES_BY_POWER_OF_TEN.find(([, listed]) => listed.split(" ").includes(code))?.[0] ?? 0;
  const unit = 10 ** (decimalsOf(code) + power);
  return {
    offered: [50 * unit, 100 * unit, 200 * unit],
    least: 5 * unit,
    most: 10_000 * unit,
  };
}

/**
 * The figure Stripe takes for an amount in the currency's smallest unit.
 * Stripe's decimals are ISO 4217's but for three currencies: it takes Icelandic
 * krónur and Ugandan shillings times 100, and Malagasy ariary with no decimals
 * (https://docs.stripe.com/currencies).
 */
export function toStripeAmount(minor: number, currency: string): number {
  const shift = stripeDecimalsOf(currency) - decimalsOf(currency);
  return shift < 0 ? Math.trunc(minor / 10 ** -shift) : minor * 10 ** shift;
}

/**
 * A figure of Stripe's in the currency's smallest unit: the inverse of
 * {@link toStripeAmount}. Null for a figure that is no whole number of them.
 */
export function fromStripeAmount(figure: number, currency: string): number | null {
  const shift = stripeDecimalsOf(currency) - decimalsOf(currency);
  if (shift < 0) return figure * 10 ** -shift;
  return figure % 10 ** shift === 0 ? figure / 10 ** shift : null;
}

/** The most characters a typed gift may have. The API refuses a longer one. */
export const MAX_GIFT_TEXT_CHARS = 32;

/** Why a typed gift was not taken. */
export type GiftRefusal = "missing" | "not_plain" | "too_low" | "too_high";

/** A typed gift: its amount in the currency's smallest unit, or why not. */
export type GiftRead =
  | { readonly ok: true; readonly minor: number }
  | { readonly ok: false; readonly refused: GiftRefusal };

/**
 * A gift as a guest typed it: digits with at most one point, and spaces around
 * them. More decimals than Stripe can charge are rounded, half-way going up,
 * and the limits are held to the rounded amount. The guest's page shows what
 * this returns and the API charges it, so both read the text here.
 */
export function readGift(text: string, currency: string): GiftRead {
  const typed = text.trim();
  if (typed === "") return { ok: false, refused: "missing" };
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(typed)) return { ok: false, refused: "not_plain" };
  const decimals = decimalsOf(currency);
  const charged = Math.min(decimals, stripeDecimalsOf(currency));
  const minor = roundedMinor(typed, charged) * 10 ** (decimals - charged);
  const { least, most } = giftAmounts(currency);
  if (minor < least) return { ok: false, refused: "too_low" };
  if (minor > most) return { ok: false, refused: "too_high" };
  return { ok: true, minor };
}
