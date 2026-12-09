const formatters = new Map<string, Intl.NumberFormat | null>();

const exponents = new Map<string, number>();

function formatterFor(currency: string): Intl.NumberFormat | null {
  const hit = formatters.get(currency);
  if (hit !== undefined) return hit;
  let built: Intl.NumberFormat | null = null;
  try {
    built = new Intl.NumberFormat(undefined, { style: "currency", currency });
  } catch {
    built = null;
  }
  formatters.set(currency, built);
  return built;
}

function exponentFor(currency: string): number {
  const hit = exponents.get(currency);
  if (hit !== undefined) return hit;
  const exponent = formatterFor(currency)?.resolvedOptions().maximumFractionDigits ?? 2;
  exponents.set(currency, exponent);
  return exponent;
}

/** `minorToDecimal(1250, "AUD")` → `"12.50"`; `minorToDecimal(1000, "JPY")` → `"1000"`. */
export function minorToDecimal(minor: number, currency: string): string {
  const exponent = exponentFor(currency);
  return (minor / 10 ** exponent).toFixed(exponent);
}

/**
 * A minor-unit amount as a person reads it, in the runtime's locale:
 * `formatMinor(45000, "AUD")` → `"A$450.00"`, `formatMinor(1000, "JPY")` →
 * `"¥1,000"`. A code `Intl` rejects prints the bare decimal and the code, so a
 * bad row still shows an amount and says what it is in: `"125.00 XX"`.
 */
export function formatMinor(minor: number, currency: string): string {
  const formatter = formatterFor(currency);
  if (!formatter) return `${minorToDecimal(minor, currency)} ${currency}`;
  return formatter.format(minor / 10 ** exponentFor(currency));
}

/** Test-only: drop the memoised formatters and exponents so each test starts cold. */
export function resetMoneyCache(): void {
  formatters.clear();
  exponents.clear();
}
