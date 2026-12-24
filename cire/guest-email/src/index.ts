export {
  buildInviteMessage,
  invitationPageUrl,
  type InviteMessage,
  inviteOpeningLine,
} from "./invite-message";

/** The longest address stored (RFC 5321's path limit, less the brackets). */
export const MAX_GUEST_EMAIL_LENGTH = 254;

const MAX_LOCAL_PART_LENGTH = 64;

const FORBIDDEN = /[^\u0021-\u007e]|[,;"<>()[\]\\]/u;

const STRAY_DOT = /^\.|\.$|\.\./;

/**
 * The stored form of an address: surrounding space removed and lower-cased,
 * so two spellings of one address store one value. The comparison the import
 * diff makes and the suppression hash are both taken over this form, and
 * {@link isValidGuestEmail} admits only printable ASCII in it, so the form is
 * the only one a mailbox has.
 */
export function normaliseGuestEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Whether an already-normalised address is one this product will store: one
 * `@`, a local part of 1–64 characters whose name and `+tag`s each neither
 * start nor end with a dot nor hold two together, a domain of dot-separated
 * non-empty labels with at least one dot, printable ASCII only and nothing else
 * from {@link FORBIDDEN}, and at most {@link MAX_GUEST_EMAIL_LENGTH} characters
 * in all. Deliberately not a full RFC 5322 parser: it refuses what cannot be one
 * deliverable address, and any second spelling of one. For an address being
 * given: one already stored is not checked again.
 */
export function isValidGuestEmail(address: string): boolean {
  if (address.length > MAX_GUEST_EMAIL_LENGTH) return false;
  if (FORBIDDEN.test(address)) return false;
  const parts = address.split("@");
  if (parts.length !== 2) return false;
  const [local = "", domain = ""] = parts;
  if (local.length === 0 || local.length > MAX_LOCAL_PART_LENGTH) return false;
  if (local.split("+").some((part) => STRAY_DOT.test(part))) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  return labels.every((label) => label.length > 0);
}

/** The stored form of `raw` when it is a valid address, else null. */
export function parseGuestEmail(raw: string): string | null {
  const address = normaliseGuestEmail(raw);
  return isValidGuestEmail(address) ? address : null;
}

const DOTLESS = new Set(["gmail.com", "googlemail.com"]);

const PLUS_TAGGED = new Set([
  ...DOTLESS,
  "outlook.com",
  "hotmail.com",
  "live.com",
  "fastmail.com",
  "proton.me",
  "protonmail.com",
]);

/**
 * The mailbox an already-normalised address reaches, where its provider is known
 * to treat other spellings as the same mailbox: at Gmail (`gmail.com` and
 * `googlemail.com`, one service) without dots or a `+tag`; at `outlook.com`,
 * `hotmail.com`, `live.com`, `fastmail.com`, `proton.me` and `protonmail.com`
 * without a `+tag`. Anywhere else it is the address itself, since `a+b@` and `a@`
 * may be two people there. For stopping the emails to one mailbox, and as the
 * first step of counting them (`mailboxTag` in cire-api, which drops a `+tag` at
 * every domain), never for sending: mail goes to the address as it was given.
 */
export function guestMailbox(address: string): string {
  const [local = "", domain = ""] = address.split("@");
  if (!PLUS_TAGGED.has(domain)) return address;
  const gmail = DOTLESS.has(domain);
  const untagged = local.replace(/\+.*$/, "");
  const box = gmail ? untagged.replaceAll(".", "") : untagged;
  if (box === "") return address;
  return `${box}@${gmail ? "gmail.com" : domain}`;
}

/**
 * What a guest agrees to when they give their own address on the invite, and
 * the version that names those words.
 *
 * The invite renders `text` beside the box and sends `version` with the
 * address; the API refuses an address whose version is not this one, and
 * stamps this one into `guests.email_consent_version`. So an invite and an API
 * built from different commits cannot store evidence naming words that were
 * not on screen.
 *
 * Changing `text` means changing `version` in the same commit (the test beside
 * this package pins the two together). `wiki/compliance/data-map.md` names
 * the current version and moves with it.
 */
export const GUEST_EMAIL_CONSENT = {
  /** Prefixed, so the stored value alone says whose words it names. */
  version: "guest-email-2026-10-21",
  text: "I’d like emails about this wedding from my hosts, sent through Cire to this address. I can remove it here at any time.",
} as const;

/**
 * What a guest is told, in the "Link your musubi account" box before its Link
 * button, about where the wedding's emails go once the seat is linked, and the
 * version that names those words.
 *
 * The invite sends `version` with the link; the API refuses a link whose
 * version is present and not this one, and stores it in
 * `guest_account_links.email_notice_version`. Only a link holding a version
 * is ever mailed at the account's address, so a link made without the words
 * on screen keeps the seat's own address.
 *
 * Changing `text` means changing `version` in the same commit.
 */
export const ACCOUNT_EMAIL_NOTICE = {
  /** Prefixed, so the stored value alone says whose words it names. */
  version: "account-email-2026-12-15",
  text: "Once linked, this wedding’s emails go to your musubi account’s email address instead of any address saved on this invite.",
} as const;

/**
 * What an organiser (an owner or editor) confirms when they add or change a
 * guest's address in the portal's guest editor or a spreadsheet, and the
 * version that names those words.
 *
 * The organiser is not the guest, so their tick is an attestation that the
 * guest agreed, given on behalf of the wedding's owners, who decide what is
 * collected ([[dpia/cire-guest-data]]). The address was not obtained from the
 * guest, so the words also commit the organiser to passing on the guest
 * privacy notice (GDPR Art. 14); the portal links the notice under the box.
 * The portal renders `text` beside the box and sends `version` with the
 * apply; the API refuses an apply that sets an address unless the version is
 * this one, and stamps it onto each address it sets.
 *
 * Changing `text` means changing `version` in the same commit.
 */
export const ORGANISER_EMAIL_ATTESTATION = {
  /** Prefixed, so the stored value alone says whose words it names. */
  version: "organiser-email-2026-10-21",
  text: "I confirm each guest whose email address I’m adding or changing agreed to get emails about this wedding, and I’ll share Cire’s guest privacy notice with them.",
} as const;
