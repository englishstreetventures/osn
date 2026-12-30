import { currencyDecimals } from "./codes";

/**
 * How many decimals an amount in `currency` is kept and shown with: ISO 4217's,
 * and two for a code on no list. Pass it to `Intl.NumberFormat` as both the
 * least and the most fraction digits, and never read the decimals back from
 * `Intl`: browsers disagree over them.
 */
export const decimalsOf = (currency: string): number =>
  currencyDecimals(currency.toUpperCase()) ?? 2;

/**
 * An amount written in digits with at most one point, in the smallest unit of a
 * currency with `decimals` decimals. More decimals than that are rounded by the
 * digits, half-way going up. The text must have no sign and no exponent.
 */
export function roundedMinor(text: string, decimals: number): number {
  const [whole = "", fraction = ""] = text.split(".");
  const digits = fraction.padEnd(decimals + 1, "0");
  const roundUp = digits.charAt(decimals) >= "5" ? 1 : 0;
  return Number(whole + digits.slice(0, decimals)) + roundUp;
}
