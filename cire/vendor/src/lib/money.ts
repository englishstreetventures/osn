interface CurrencyFormat {
  format: Intl.NumberFormat;
  exponent: number;
}

const formats = new Map<string, CurrencyFormat>();

function formatterFor(currency: string): CurrencyFormat {
  let known = formats.get(currency);
  if (!known) {
    const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
    known = { format, exponent: format.resolvedOptions().maximumFractionDigits ?? 2 };
    formats.set(currency, known);
  }
  return known;
}

/** `formatMinor(50000, "JPY")` → `"¥50,000"`; `formatMinor(1500, "KWD")` → `"KWD 1.500"`. */
export function formatMinor(minor: number, currency: string): string {
  const { format, exponent } = formatterFor(currency);
  return format.format(minor / 10 ** exponent);
}

/** A plan's price as its card shows it: in English, a whole price without decimals (`"A$49"`). */
export function formatPrice(minor: number, currency: string): string {
  const { exponent } = formatterFor(currency);
  const major = minor / 10 ** exponent;
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(major) ? 0 : exponent,
  }).format(major);
}

function unitsToMinor(units: number, exponent: number): number {
  const text = String(units);
  if (text.includes("e")) return Math.round(units * 10 ** exponent);
  const [whole = "0", fraction = ""] = text.split(".");
  const digits = fraction.padEnd(exponent + 1, "0");
  const roundUp = digits.charAt(exponent) >= "5" ? 1 : 0;
  return Number(whole + digits.slice(0, exponent)) + roundUp;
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
  const minor = unitsToMinor(units, formatterFor(currency).exponent);
  return minor === 0 && units > 0 ? null : minor;
}

/** Why {@link parseMinor} refused a positive amount: "Amounts between 0 and ¥1 are not allowed." `null` for any other text. */
export function belowSmallestUnitError(text: string, currency: string): string | null {
  if (!(Number(text) > 0) || parseMinor(text, currency) !== null) return null;
  return `Amounts between 0 and ${formatMinor(1, currency)} are not allowed.`;
}
