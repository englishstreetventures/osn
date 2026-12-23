import { createHiddenRows } from "./hidden-rows";

const deleted = createHiddenRows();

/** Take a vendor off every screen: its row, its count, its enquiry and its name on a budget line. */
export const hideVendor = deleted.hide;

/** Put a vendor back as the caches hold it now: Undo, or a refused delete. */
export const showVendor = deleted.show;

/** The vendor is being deleted, or is gone. Reactive. */
export const isVendorDeleted = (vendorId: string): boolean => deleted.ids().has(vendorId);

/** The rows whose vendor has not been deleted: the same array when none has. Reactive. */
export function withoutDeleted<T>(rows: T[] | null, vendorIdOf: (row: T) => string): T[] | null {
  const ids = deleted.ids();
  return rows?.some((row) => ids.has(vendorIdOf(row)))
    ? rows.filter((row) => !ids.has(vendorIdOf(row)))
    : rows;
}

/** Test-only. */
export const __resetDeletedVendors = deleted.reset;
