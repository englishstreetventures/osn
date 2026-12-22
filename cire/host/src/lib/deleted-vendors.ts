import { createSharedSignal } from "./shared-signal";

const [deleted, setDeleted] = createSharedSignal<ReadonlySet<string>>(new Set());

/**
 * Take a vendor off every screen: its row, its count and its enquiry. The
 * caches keep what they hold and leave the vendor out as they are read, so a
 * read that lands meanwhile, or crosses the DELETE, brings nothing back.
 */
export function hideVendor(vendorId: string): void {
  setDeleted((ids) => new Set(ids).add(vendorId));
}

/** Put a vendor back as the caches hold it now: Undo, or a refused delete. */
export function showVendor(vendorId: string): void {
  setDeleted((ids) => {
    const rest = new Set(ids);
    rest.delete(vendorId);
    return rest;
  });
}

/** The rows whose vendor has not been deleted: the same array when none has. Reactive. */
export function withoutDeleted<T>(rows: T[] | null, vendorIdOf: (row: T) => string): T[] | null {
  const ids = deleted();
  return rows?.some((row) => ids.has(vendorIdOf(row)))
    ? rows.filter((row) => !ids.has(vendorIdOf(row)))
    : rows;
}

/** Test-only. */
export function __resetDeletedVendors(): void {
  setDeleted(new Set<string>());
}
