import { tooLong } from "./row-edits";
import type { VendorRow } from "./vendors-store";

const MAX_NAME_CHARS = 200;
const MAX_NOTES_CHARS = 2000;

/** Where a vendor stands, in the order a couple moves through them. */
export const VENDOR_STATUSES = [
  { key: "researching", label: "Researching" },
  { key: "contacted", label: "Contacted" },
  { key: "quoted", label: "Quoted" },
  { key: "booked", label: "Booked" },
  { key: "declined", label: "Declined" },
] as const;

export type VendorStatus = (typeof VENDOR_STATUSES)[number]["key"];

/** A stored status as the page says it. */
export const statusWord = (status: string): string =>
  VENDOR_STATUSES.find(({ key }) => key === status)?.label ?? status;

/** A vendor's details as they are typed, the quote apart (`quote-entry.ts`). */
export interface VendorWords {
  name: string;
  category: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
}

/** The same details as cire-api takes them: trimmed, and `null` for an empty optional one. */
type VendorDetails = Pick<VendorRow, keyof VendorWords>;

/** What a PATCH may change from the edit form. */
export type VendorChanges = Partial<VendorDetails & Pick<VendorRow, "quotedMinor">>;

export const wordsOf = (vendor: VendorRow): VendorWords => ({
  name: vendor.name,
  category: vendor.category,
  contactName: vendor.contactName ?? "",
  email: vendor.email ?? "",
  phone: vendor.phone ?? "",
  notes: vendor.notes ?? "",
});

export const detailsOf = (words: VendorWords): VendorDetails => ({
  name: words.name.trim(),
  category: words.category,
  contactName: words.contactName.trim() || null,
  email: words.email.trim() || null,
  phone: words.phone.trim() || null,
  notes: words.notes.trim() || null,
});

/** Why these words cannot be sent, or `null` when they can. */
export function wordsRefusal(words: VendorWords): string | null {
  const { name, notes } = detailsOf(words);
  if (name === "") return "A vendor needs a name.";
  return (
    tooLong(name, MAX_NAME_CHARS, { is: "That name is", shorten: "Shorten it" }) ??
    tooLong(notes ?? "", MAX_NOTES_CHARS, { is: "These notes are", shorten: "Shorten them" })
  );
}

/**
 * Only what the couple changed since the form opened, so a field they never
 * touched cannot put an old value back over one the vendor or a co-host has
 * since written.
 */
export function changesSince(
  opened: VendorRow,
  words: VendorWords,
  quotedMinor: number | null,
): VendorChanges {
  const was = wordsOf(opened);
  const now: VendorDetails & Pick<VendorRow, "quotedMinor"> = { ...detailsOf(words), quotedMinor };
  const typed = (key: string) =>
    key === "quotedMinor" || words[key as keyof VendorWords] !== was[key as keyof VendorWords];
  return Object.fromEntries(
    Object.entries(now).filter(
      ([key, value]) => typed(key) && value !== opened[key as keyof VendorRow],
    ),
  );
}
