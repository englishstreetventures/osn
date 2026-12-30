import { guestMailbox } from "@cire/guest-email";

import { deriveKey } from "./derive-key";
import { MIN_MARK_SECRET_LENGTH } from "./owner-notice-markers";

const INFO = {
  mailbox: "cire-vendor-invite-mailbox-v1",
  pair: "cire-vendor-invite-pair-v1",
  organiser: "cire-vendor-invite-organiser-v1",
  wedding: "cire-vendor-invite-wedding-v1",
} as const satisfies Record<keyof VendorInviteTags, string>;

const ONE_SERVICE = new Map([
  ["protonmail.com", "proton.me"],
  ["pm.me", "proton.me"],
  ["me.com", "icloud.com"],
  ["mac.com", "icloud.com"],
]);

/**
 * What stands for each side of a vendor claim invite in the day's counts: an
 * HMAC-SHA-256 in lower-case hex, each under a key of its own. Without the
 * secret nobody can test one against a guessed address or id.
 */
export interface VendorInviteTags {
  /** The mailbox the invite goes to. */
  readonly mailbox: string;
  /** The organiser who asks for it and that mailbox, together. */
  readonly pair: string;
  /** The OSN profile of the organiser who asks for it. */
  readonly organiser: string;
  /** The wedding the vendor is on. */
  readonly wedding: string;
}

/** The tags for one invite. `email` is what `parseGuestEmail` answered. */
export type VendorInviteTagger = (invite: {
  readonly osnProfileId: string;
  readonly weddingId: string;
  readonly email: string;
}) => Promise<VendorInviteTags>;

function countedMailbox(email: string): string {
  const [local = "", domain = ""] = guestMailbox(email).split("@");
  const service = ONE_SERVICE.get(domain) ?? domain;
  const untagged = local.replace(/\+.*$/, "") || local;
  const box = service === "proton.me" ? untagged.replaceAll(/[.\-_]/g, "") || untagged : untagged;
  return `${box}@${service}`;
}

const hmacKey = (secret: string, info: string): Promise<CryptoKey> =>
  deriveKey(secret, info, { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);

const tag = async (key: CryptoKey, value: string): Promise<string> =>
  new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))).toHex();

/**
 * The tagger keyed from `secret` (`CIRE_OWNER_NOTICE_MARK_SECRET`), its keys
 * derived on first use, or `null` when the secret is absent or shorter than
 * {@link MIN_MARK_SECRET_LENGTH}: then no invite can be counted, and none is
 * sent.
 */
export function vendorInviteTagsFor(secret: string | null | undefined): VendorInviteTagger | null {
  if (!secret || secret.length < MIN_MARK_SECRET_LENGTH) return null;
  const derive = () =>
    Promise.all([
      hmacKey(secret, INFO.mailbox),
      hmacKey(secret, INFO.pair),
      hmacKey(secret, INFO.organiser),
      hmacKey(secret, INFO.wedding),
    ]);
  let keys: ReturnType<typeof derive> | undefined;
  return async ({ osnProfileId, weddingId, email }) => {
    keys ??= derive();
    const [mailboxKey, pairKey, organiserKey, weddingKey] = await keys;
    const to = countedMailbox(email);
    const [mailbox, pair, organiser, wedding] = await Promise.all([
      tag(mailboxKey, to),
      tag(pairKey, JSON.stringify([osnProfileId, to])),
      tag(organiserKey, osnProfileId),
      tag(weddingKey, weddingId),
    ]);
    return { mailbox, pair, organiser, wedding };
  };
}
