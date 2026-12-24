import { type AuthFetch, redirectToLogin } from "./api";
import { isDeleting, settleDelete } from "./undo-delete";
import { ensureVendors, type VendorRow } from "./vendors-store";
import { needsSignIn } from "./wedding-read";

/** A vendor's name in the undo helper. */
export const vendorKey = (vendorId: string): string => `vendor:${vendorId}`;

const deletedFrom = new Map<string, string>();
const placeOf = (weddingId: string, listingId: string) => `${weddingId}:${listingId}`;

/** A vendor is being deleted: remember which one, by the listing it came from. */
export function noteVendorDelete(
  weddingId: string,
  { id, directoryVendorId }: Pick<VendorRow, "id" | "directoryVendorId">,
): void {
  if (directoryVendorId) deletedFrom.set(placeOf(weddingId, directoryVendorId), id);
}

/** The listing's vendor whose delete the server has not answered, on its toast or sent; else `null`. */
export function leavingVendor(weddingId: string, listingId: string): string | null {
  const id = deletedFrom.get(placeOf(weddingId, listingId));
  return id !== undefined && isDeleting(vendorKey(id)) ? id : null;
}

/**
 * See the delete of a listing's vendor through. Wait for this before writing to
 * the listing: the server would put the write on the row that is about to go,
 * and the DELETE would take both.
 */
export async function settleVendorDelete(weddingId: string, listingId: string): Promise<void> {
  const id = leavingVendor(weddingId, listingId);
  if (id !== null) await settleDelete(vendorKey(id));
}

/** Read the vendors again when the list is marked stale, for a view that only draws them. */
export function readVendors(weddingId: string, authFetch: AuthFetch): void {
  ensureVendors(weddingId, authFetch).catch((err: unknown) => {
    if (needsSignIn(err)) redirectToLogin();
  });
}
