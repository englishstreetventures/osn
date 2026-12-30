import type { ListingPackage } from "./vendor-store";

/** Whether two lists hold the same packages in the same order. */
export function samePackages(a: readonly ListingPackage[], b: readonly ListingPackage[]): boolean {
  const words = (all: readonly ListingPackage[]) =>
    JSON.stringify(
      all.map(({ name, description, price }) => [
        name,
        description,
        price && [price.amountMinor, price.currency, price.kind],
      ]),
    );
  return words(a) === words(b);
}
