import { currencyDecimals } from "./codes";

/** How a package's amount reads: "From A$900.00", "A$95.00 per person" or the amount alone. */
export type PriceKind = "from" | "per_person" | "fixed";

/** What a vendor's package costs, in minor units of its currency by {@link priceDecimals}. */
export interface PackagePrice {
  amountMinor: number;
  currency: string;
  kind: PriceKind;
}

/** The decimals a package's price is written, stored and shown with: ISO 4217's, or two for a code on no list. */
export const priceDecimals = (currency: string): number => currencyDecimals(currency) ?? 2;

/** A package's price in words: "From A$1,200.00", "A$95.00 per person", or the amount alone. */
export function priceWords({ amountMinor, currency, kind }: PackagePrice): string {
  const decimals = priceDecimals(currency);
  const amount = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amountMinor / 10 ** decimals);
  if (kind === "from") return `From ${amount}`;
  return kind === "per_person" ? `${amount} per person` : amount;
}
