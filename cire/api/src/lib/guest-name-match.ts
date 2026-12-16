const compact = (name: string): string =>
  name
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .replaceAll(/[^\p{L}\p{M}\p{N}]/gu, "")
    .toLowerCase();

/** A guest's names as the household sees them. */
export interface GuestNames {
  readonly firstName: string;
  readonly lastName: string;
  readonly nickname: string | null;
}

/**
 * Whether an account's display name is this guest's name: their first name or
 * nickname, alone or with their last name on either side. Case, accents,
 * spacing and punctuation do not count. A last name alone names the household
 * and not a guest, so it never matches, and neither does a name with no
 * letters.
 */
export function namesGuest(displayName: string | null, guest: GuestNames): boolean {
  const shown = compact(displayName ?? "");
  const last = compact(guest.lastName);
  return [guest.firstName, guest.nickname ?? ""]
    .map(compact)
    .some((given) => given !== "" && [given, given + last, last + given].includes(shown));
}
