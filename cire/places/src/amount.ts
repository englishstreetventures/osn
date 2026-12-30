const NO_DECIMALS = new Set(
  "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" "),
);

const THREE_DECIMALS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));

/**
 * How many decimals an amount in `currency` is kept and shown with: ISO 4217's,
 * and two for a code on no list. Pass it to `Intl.NumberFormat` as both the
 * least and the most fraction digits, and never read the decimals back from
 * `Intl`: browsers disagree over them.
 */
export function decimalsOf(currency: string): number {
  const code = currency.toUpperCase();
  if (NO_DECIMALS.has(code)) return 0;
  return THREE_DECIMALS.has(code) ? 3 : 2;
}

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
