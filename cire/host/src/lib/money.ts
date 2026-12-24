/** Distinct formatter shapes the organiser asks for. */
interface MoneyFormatOptions {
  /** Drop the cents (the Overview's payment rows), or with `"exact"` only
   *  where there are none to lose. Default: keep them. */
  wholeUnits?: boolean | "exact";
}

/** The two lines a foreign-currency gift renders as. See {@link formatMinorPair}. */
interface MoneyPair {
  /** The amount as it was actually given — always shown. */
  given: string;
  /** Its primary-currency equivalent, or `null` when the two already match. */
  primary: string | null;
}

const formatters = new Map<string, Intl.NumberFormat | null>();

const exponents = new Map<string, number>();

function exponentFor(currency: string): number {
  const hit = exponents.get(currency);
  if (hit !== undefined) return hit;
  const resolved = formatterFor(currency, false)?.resolvedOptions().maximumFractionDigits;
  const exponent = resolved ?? 2;
  exponents.set(currency, exponent);
  return exponent;
}

function formatterFor(currency: string, wholeUnits: boolean): Intl.NumberFormat | null {
  const key = `${currency}|${wholeUnits ? "0" : "d"}`;
  const hit = formatters.get(key);
  if (hit !== undefined) return hit;

  let built: Intl.NumberFormat | null = null;
  try {
    const options: Intl.NumberFormatOptions = { style: "currency", currency };
    if (wholeUnits) options.maximumFractionDigits = 0;
    built = new Intl.NumberFormat(undefined, options);
  } catch {
    built = null;
  }
  formatters.set(key, built);
  return built;
}

/**
 * Format a minor-unit amount (cents) for display.
 *
 * Falls back to a plain fixed-point number when the currency code is one
 * `Intl` will not accept, so a bad code shows an amount rather than throwing
 * through a render.
 */
export function formatMinor(
  minor: number,
  currency: string,
  options: MoneyFormatOptions = {},
): string {
  const exponent = exponentFor(currency);
  const wholeUnits =
    options.wholeUnits === "exact" ? minor % 10 ** exponent === 0 : (options.wholeUnits ?? false);
  const units = minor / 10 ** exponent;
  return (
    formatterFor(currency, wholeUnits)?.format(units) ?? units.toFixed(wholeUnits ? 0 : exponent)
  );
}

/**
 * Parse a major-unit amount typed into a price field ("12.50") into minor units.
 *
 * The inverse of {@link formatMinor}, and it exists for the same reason that one
 * reads the exponent instead of dividing by 100: the portal's older price inputs
 * multiply by a hardcoded 100, which is right for AUD and wrong by 100× the
 * moment a wedding's primary currency is JPY. Reuses the memoised exponent, so
 * parsing constructs no extra formatter.
 *
 * Rounds half-way amounts up by decimal rules, not by the binary product:
 * `1.005 * 100` is `100.49999999999999` in floating point, so "1.005" AUD would
 * come out at 100. The decimal point is shifted in the number's shortest string
 * form instead, so "1.005" AUD is 101.
 *
 * Returns `null` for empty, non-numeric or negative input, and for a positive
 * amount below half the currency's smallest unit (¥0.4, 0.0004 KWD), which
 * would otherwise save as zero without a word. A typed 0 parses to 0. Callers
 * show {@link belowSmallestUnitError} for that last case.
 */
export function parseMinor(text: string, currency: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const units = Number(trimmed);
  if (!Number.isFinite(units) || units < 0) return null;
  const minor = unitsToMinor(units, exponentFor(currency));
  if (minor === 0 && units > 0) return null;
  return minor;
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
 * The message for a positive amount {@link parseMinor} refused because it
 * rounds to zero minor units: "Amounts between 0 and ¥1 are not allowed."
 * `null` when that is not why the text was refused.
 */
export function belowSmallestUnitError(text: string, currency: string): string | null {
  const units = Number(text.trim());
  if (!Number.isFinite(units) || units <= 0) return null;
  if (unitsToMinor(units, exponentFor(currency)) !== 0) return null;
  return `Amounts between 0 and ${formatMinor(1, currency)} are not allowed.`;
}

/**
 * Minor units back into the bare major-unit string a `<input type="number">`
 * holds — "12.50", not "$12.50".
 *
 * The other half of {@link parseMinor}, and needed for the same reason: an edit
 * form seeded with `minor / 100` is wrong by 100× in JPY the moment the host
 * opens the row, and SAVES that wrong number if they touch anything else. No
 * currency symbol and no grouping separators, because a number input rejects
 * both and would silently come up empty.
 */
export function minorToInput(minor: number, currency: string): string {
  const exponent = exponentFor(currency);
  return (minor / 10 ** exponent).toFixed(exponent);
}

/** {@link minorToInput} without cents that are all nought: "1200", and "1200.50". */
export const moneyField = (minor: number, currency: string): string =>
  minorToInput(minor, currency).replace(/\.0+$/, "");

/** An amount as typed: its minor units, `null` for an empty field, or why it
 *  cannot be taken. */
export type TypedMoney = { ok: true; minor: number | null } | { ok: false; refused: string };

/**
 * Read a number field that may be left empty. It takes the field and not its
 * text: a number field holding "1e" or "-" gives an empty value, and only its
 * `validity` tells that from a field nobody typed in.
 */
export function readMoney(
  { value: text, validity }: Pick<HTMLInputElement, "value" | "validity">,
  currency: string,
): TypedMoney {
  if (text.trim() === "" && !validity.badInput) return { ok: true, minor: null };
  const minor = parseMinor(text, currency);
  if (minor !== null) return { ok: true, minor };
  return {
    ok: false,
    refused: belowSmallestUnitError(text, currency) ?? "Enter an amount of zero or more.",
  };
}

/**
 * Format a gift the way the host should read it: the amount **as given** first,
 * with its primary-currency equivalent underneath — and a single figure when the
 * gift already arrived in the wedding's primary currency.
 *
 * The caller passes the primary side only when the stored row HAS one. A
 * contribution in the primary currency carries no FX snapshot (those columns are
 * NULL), which is the common case, so `primary` comes back `null` and the UI
 * renders one line. This function never converts anything itself: rates are
 * snapshotted per gift at charge time, and re-deriving one at render would make
 * the gift log quietly re-value itself as rates move.
 */
export function formatMinorPair(
  given: { minor: number; currency: string },
  primary: { minor: number; currency: string } | null,
  options: MoneyFormatOptions = {},
): MoneyPair {
  const givenText = formatMinor(given.minor, given.currency, options);
  if (!primary || primary.currency === given.currency) return { given: givenText, primary: null };
  return { given: givenText, primary: formatMinor(primary.minor, primary.currency, options) };
}

/** Test-only: drop the memoised formatters so each test starts cold. */
export function __resetMoneyFormatters(): void {
  formatters.clear();
  exponents.clear();
}
