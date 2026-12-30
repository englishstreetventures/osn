import { decimalsOf, roundedMinor } from "@cire/places/amount";

const formats = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: string): Intl.NumberFormat {
  let known = formats.get(currency);
  if (!known) {
    const decimals = decimalsOf(currency);
    known = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    formats.set(currency, known);
  }
  return known;
}

/** `formatMinor(50000, "JPY")` → `"¥50,000"`; `formatMinor(1500, "KWD")` → `"KWD 1.500"`. */
export function formatMinor(minor: number, currency: string): string {
  return formatterFor(currency).format(minor / 10 ** decimalsOf(currency));
}

/** A plan's price as its card shows it: in English, a whole price without decimals (`"A$49"`). */
export function formatPrice(minor: number, currency: string): string {
  const decimals = decimalsOf(currency);
  const major = minor / 10 ** decimals;
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(major) ? 0 : decimals,
    maximumFractionDigits: decimals,
  }).format(major);
}

/**
 * An amount typed in whole units ("12.50") in the currency's minor units, as
 * the organiser portal's `parseMinor` reads one (`cire/host/src/lib/money.ts`).
 *
 * Half-way amounts round up by decimal rules, on the number's text: `1.005 *
 * 100` is `100.49999999999999`. `null` for empty, non-numeric or negative text,
 * and for a positive amount that rounds to nothing, which
 * {@link belowSmallestUnitError} words.
 */
export function parseMinor(text: string, currency: string): number | null {
  const units = Number(text);
  if (text.trim() === "" || !Number.isFinite(units) || units < 0) return null;
  const decimals = decimalsOf(currency);
  const shortest = String(units);
  const minor = shortest.includes("e")
    ? Math.round(units * 10 ** decimals)
    : roundedMinor(shortest, decimals);
  return minor === 0 && units > 0 ? null : minor;
}

/** Why {@link parseMinor} refused a positive amount: "Amounts between 0 and ¥1 are not allowed." `null` for any other text. */
export function belowSmallestUnitError(text: string, currency: string): string | null {
  if (!(Number(text) > 0) || parseMinor(text, currency) !== null) return null;
  return `Amounts between 0 and ${formatMinor(1, currency)} are not allowed.`;
}
