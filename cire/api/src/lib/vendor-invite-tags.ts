import { deriveKey } from "./derive-key";
import { mailboxTag } from "./guest-comms-links";
import { MIN_MARK_SECRET_LENGTH } from "./owner-notice-markers";

const MAILBOX_INFO = "cire-vendor-invite-mailbox-v1";
const ORGANISER_INFO = "cire-vendor-invite-organiser-v1";

/**
 * What stands for the two sides of a vendor claim invite in the day's counts:
 * an HMAC-SHA-256 in lower-case hex, each under a key of its own. Without the
 * secret nobody can test either against a guessed address or profile id.
 */
export interface VendorInviteTags {
  /** The mailbox the invite goes to, whatever its spelling (`guestMailbox`). */
  readonly mailbox: string;
  /** The OSN profile of the organiser who asks for it. */
  readonly organiser: string;
}

/** The tags for one invite. `email` is what `parseGuestEmail` answered. */
export type VendorInviteTagger = (osnProfileId: string, email: string) => Promise<VendorInviteTags>;

const hmacKey = (secret: string, info: string): Promise<CryptoKey> =>
  deriveKey(secret, info, { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);

/**
 * The tagger keyed from `secret` (`CIRE_OWNER_NOTICE_MARK_SECRET`), its keys
 * derived on first use, or `null` when the secret is absent or shorter than
 * {@link MIN_MARK_SECRET_LENGTH}: then no invite can be counted, and none is
 * sent.
 */
export function vendorInviteTagsFor(secret: string | null | undefined): VendorInviteTagger | null {
  if (!secret || secret.length < MIN_MARK_SECRET_LENGTH) return null;
  let keys: Promise<[CryptoKey, CryptoKey]> | undefined;
  return async (osnProfileId, email) => {
    keys ??= Promise.all([hmacKey(secret, MAILBOX_INFO), hmacKey(secret, ORGANISER_INFO)]);
    const [mailboxKey, organiserKey] = await keys;
    const [mailbox, organiser] = await Promise.all([
      mailboxTag(mailboxKey, email),
      crypto.subtle.sign("HMAC", organiserKey, new TextEncoder().encode(osnProfileId)),
    ]);
    return { mailbox, organiser: new Uint8Array(organiser).toHex() };
  };
}
