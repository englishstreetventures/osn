import { decimalsOf } from "./amount";

/** How a package's amount reads: "From A$900.00", "A$95.00 per person" or the amount alone. */
export type PriceKind = "from" | "per_person" | "fixed";

/** What a vendor's package costs, in minor units of its currency by {@link decimalsOf}. */
export interface PackagePrice {
  amountMinor: number;
  currency: string;
  kind: PriceKind;
}

/** A package's price in words: "From A$1,200.00", "A$95.00 per person", or the amount alone. */
export function priceWords({ amountMinor, currency, kind }: PackagePrice): string {
  const decimals = decimalsOf(currency);
  const amount = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amountMinor / 10 ** decimals);
  if (kind === "from") return `From ${amount}`;
  return kind === "per_person" ? `${amount} per person` : amount;
}
