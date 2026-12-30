import { decimalsOf } from "@cire/places/amount";
import { giftAmounts } from "@cire/places/gift-amount";

import model, { type Ch, type List } from "../../laws/gift-amount/model.mjs";
import { array, list, seeded } from "./bend";

const STRIPE_DECIMALS: Readonly<Record<string, number>> = { ISK: 2, UGX: 2, MGA: 0 };

/**
 * What the model is told of a currency: its limits, its decimals and Stripe's,
 * which are ISO 4217's but for the three its page gave on 2026-12-30.
 */
export function currencyInputs(currency: string) {
  const { least, most } = giftAmounts(currency);
  const iso = decimalsOf(currency);
  return { least, most, iso, stripe: STRIPE_DECIMALS[currency] ?? iso };
}

const mark = (character: string): Ch => {
  if (/[0-9]/.test(character)) return { $: "Digit", d: Number(character) };
  if (character === ".") return { $: "Point" };
  return /\s/.test(character) ? { $: "Blank" } : { $: "Other" };
};

const lastCharacterFirst = (text: string): List<Ch> => list([...text].toReversed().map(mark));

const written = (text: List<Ch>): string =>
  array(text)
    .toReversed()
    .map((ch) => (ch.$ === "Digit" ? String(ch.d) : "."))
    .join("");

/** What the model says of `text` typed as a gift, in the words `readGift` uses. */
export function modelRead(text: string, currency: string) {
  const { least, most, iso, stripe } = currencyInputs(currency);
  const read = model["gift:read"](least, most, iso, stripe, lastCharacterFirst(text));
  switch (read.$) {
    case "Taken":
      return { ok: true, minor: read.minor } as const;
    case "Missing":
      return { ok: false, refused: "missing" } as const;
    case "NotPlain":
      return { ok: false, refused: "not_plain" } as const;
    case "TooLow":
      return { ok: false, refused: "too_low" } as const;
    case "TooHigh":
      return { ok: false, refused: "too_high" } as const;
  }
}

/** The gift the model opens for `text`: its row, the amount shown and Stripe's figure, or null for none. */
export function modelGift(text: string, currency: string) {
  const { least, most, iso, stripe } = currencyInputs(currency);
  const gift = model["gift:give"](least, most, iso, stripe, lastCharacterFirst(text));
  if (gift.$ === "None") return null;
  const { row, shown, figure } = gift.value;
  return { row, shown: written(shown), figure };
}

export const modelToStripe = (minor: number, currency: string): number => {
  const { iso, stripe } = currencyInputs(currency);
  return model["gift:to_stripe"](iso, stripe, minor);
};

export const modelFromStripe = (figure: number, currency: string): number | null => {
  const { iso, stripe } = currencyInputs(currency);
  const read = model["gift:from_stripe"](iso, stripe, figure);
  return read.$ === "Some" ? read.value : null;
};

/** The refund the model records on a gift of `row` after Stripe's notices, first one first. */
export const modelRefunded = (
  notices: readonly number[],
  row: number,
  currency: string,
): number => {
  const { iso, stripe } = currencyInputs(currency);
  return model["gift:refunded"](list(notices), row, iso, stripe, 0);
};

const plainText = (minor: number, decimals: number): string => {
  const digits = String(minor).padStart(decimals + 1, "0");
  return decimals === 0 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
};

const ODD_TEXTS = ["", " ", "\t\n", ".", " . ", "5.0.0", "1,000", "50,00", "+50", "-50", "1e3"];
const ODDER_TEXTS = ["0x64", "$50", "5 0", "50 AUD", "٥٠", "５０", "NaN", "Infinity", "½"];

/**
 * Texts a guest could type in `currency`: every kind that is no plain number,
 * each limit and its neighbours down to half a smallest unit, and amounts drawn
 * from `seed` with up to five decimals, spare noughts and white space. None
 * comes to 2^48 smallest units or over, where the compiled model stops.
 */
export function typedTexts(currency: string, seed: number, drawn: number): string[] {
  const random = seeded(seed);
  const { least, most, iso } = currencyInputs(currency);
  const point = iso === 0 ? "." : "";
  const edges = [least, most].flatMap((limit) =>
    [limit - 1, limit, limit + 1].flatMap((minor) => {
      const exact = plainText(minor, iso);
      return [exact, `${exact}${point}4`, `${exact}${point}49`, `${exact}${point}5`];
    }),
  );
  const digits = (count: number) => Array.from({ length: count }, () => random.int(10)).join("");
  const amounts = Array.from({ length: drawn }, () => {
    const whole = digits(random.int(String(most).length - iso + 2));
    const fraction = random.chance(0.7) ? `.${digits(random.int(6))}` : "";
    const blank = () => random.pick(["", "", " ", "\u00a0", "\t"]);
    return `${blank()}${whole}${fraction}${blank()}`;
  });
  return [...ODD_TEXTS, ...ODDER_TEXTS, ...edges, ...amounts];
}
