import { directoryVendorPackages, directoryVendors } from "@cire/db";
import type { PackagePriceKind } from "@cire/db";
import { asc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery, outerColumn } from "../db";

/** What a package costs, in minor units of its currency. */
export interface PackagePrice {
  amountMinor: number;
  currency: string;
  kind: PackagePriceKind;
}

/** One package of a listing, at a price or at none. */
export interface PackageDto {
  id: string;
  name: string;
  description: string | null;
  price: PackagePrice | null;
}

type PackageRow = Pick<
  typeof directoryVendorPackages.$inferSelect,
  "id" | "name" | "description" | "priceMinor" | "currency" | "priceKind"
>;

/** A package's row as the API answers it. */
export const toPackageDto = (row: PackageRow): PackageDto => ({
  id: row.id,
  name: row.name,
  description: row.description,
  price:
    row.priceMinor === null || row.currency === null || row.priceKind === null
      ? null
      : { amountMinor: row.priceMinor, currency: row.currency, kind: row.priceKind },
});

/**
 * A listing's packages in their order, as a column of a statement on
 * `directory_vendors`: a write's `RETURNING`, or a select with the listing's
 * other columns, answers them with no read of its own.
 */
export const packagesColumn =
  sql`(select json_group_array(json_object('id', id, 'name', name, 'description', description, 'priceMinor', price_minor, 'currency', currency, 'priceKind', price_kind)) from (select ${outerColumn(directoryVendorPackages.id)}, ${outerColumn(directoryVendorPackages.name)}, ${outerColumn(directoryVendorPackages.description)}, ${outerColumn(directoryVendorPackages.priceMinor)}, ${outerColumn(directoryVendorPackages.currency)}, ${outerColumn(directoryVendorPackages.priceKind)} from ${directoryVendorPackages} where ${outerColumn(directoryVendorPackages.directoryVendorId)} = ${outerColumn(directoryVendors.id)} order by ${outerColumn(directoryVendorPackages.position)}))`
    .mapWith((packages): PackageDto[] =>
      (JSON.parse(String(packages)) as PackageRow[]).map(toPackageDto),
    )
    .as("packages");

/** A listing's packages in their order. */
export function packagesOf(listingId: string): Effect.Effect<PackageDto[], never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select()
        .from(directoryVendorPackages)
        .where(eq(directoryVendorPackages.directoryVendorId, listingId))
        .orderBy(asc(directoryVendorPackages.position))
        .all(),
    );
    return rows.map(toPackageDto);
  });
}
