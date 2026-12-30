import { type AuthFetch, redirectToLogin } from "./api";
import { markDirectoryListingGone } from "./directory-store";
import type { EnquiryListItem } from "./enquiries-store";
import { isDeleting, settleDelete } from "./undo-delete";
import { ensureVendors, markListingGone, type VendorRow } from "./vendors-store";
import { needsSignIn } from "./wedding-read";

/** A vendor's name in the undo helper. */
export const vendorKey = (vendorId: string): string => `vendor:${vendorId}`;

/** An enquiry's name in the undo helper. */
export const enquiryKey = (enquiryId: string): string => `enquiry:${enquiryId}`;

const deletedFrom = new Map<string, string>();
const enquiryDeletedFrom = new Map<string, string>();
const placeOf = (weddingId: string, listingId: string) => `${weddingId}:${listingId}`;

/** A vendor is being deleted: remember which one, by the listing it came from. */
export function noteVendorDelete(
  weddingId: string,
  { id, directoryVendorId }: Pick<VendorRow, "id" | "directoryVendorId">,
): void {
  if (directoryVendorId) deletedFrom.set(placeOf(weddingId, directoryVendorId), id);
}

/** An enquiry is being deleted: remember which one, by the listing it was sent to. */
export function noteEnquiryDelete(
  weddingId: string,
  { id, directoryVendorId }: Pick<EnquiryListItem, "id" | "directoryVendorId">,
): void {
  enquiryDeletedFrom.set(placeOf(weddingId, directoryVendorId), id);
}

/** What is leaving a listing: its vendor, the enquiry sent to it, or both. */
export interface LeavingRows {
  vendorId: string | null;
  enquiryId: string | null;
}

/** The listing's vendor and enquiry whose delete the server has not answered, on its toast or sent; `null` when neither. */
export function leavingRows(weddingId: string, listingId: string): LeavingRows | null {
  const place = placeOf(weddingId, listingId);
  const vendorId = deletedFrom.get(place) ?? null;
  const enquiryId = enquiryDeletedFrom.get(place) ?? null;
  const rows = {
    vendorId: vendorId !== null && isDeleting(vendorKey(vendorId)) ? vendorId : null,
    enquiryId: enquiryId !== null && isDeleting(enquiryKey(enquiryId)) ? enquiryId : null,
  };
  return rows.vendorId === null && rows.enquiryId === null ? null : rows;
}

/**
 * See the delete of a listing's vendor through. Wait for this before adding the
 * vendor again: the DELETE would take the row that was just added.
 */
export async function settleVendorDelete(weddingId: string, listingId: string): Promise<void> {
  const vendorId = leavingRows(weddingId, listingId)?.vendorId ?? null;
  if (vendorId !== null) await settleDelete(vendorKey(vendorId));
}

/**
 * See the delete of a listing's vendor, and of the enquiry sent to it, through.
 * Wait for this before a new enquiry: the server would answer with the one that
 * is about to go, and the DELETE would take what was just sent.
 */
export async function settleListingDeletes(weddingId: string, listingId: string): Promise<void> {
  const enquiryId = leavingRows(weddingId, listingId)?.enquiryId ?? null;
  await Promise.all([
    settleVendorDelete(weddingId, listingId),
    enquiryId === null ? undefined : settleDelete(enquiryKey(enquiryId)),
  ]);
}

/**
 * A vendor has left Cire, and an answer has just said so: My vendors and Browse
 * stop offering them, and each is read again when it next opens.
 */
export function noteVendorLeftCire(weddingId: string, listingId: string): void {
  markListingGone(weddingId, listingId);
  markDirectoryListingGone(weddingId, listingId);
}

/** Read the vendors again when the list is marked stale, for a view that only draws them. */
export function readVendors(weddingId: string, authFetch: AuthFetch): void {
  ensureVendors(weddingId, authFetch).catch((err: unknown) => {
    if (needsSignIn(err)) redirectToLogin();
  });
}
