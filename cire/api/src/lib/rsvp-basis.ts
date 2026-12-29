import { deriveKey } from "./derive-key";

const RSVP_BASIS_INFO = "cire-rsvp-basis-v1";

/** The key {@link rsvpBasis} signs with, derived on first use and kept. */
export type RsvpBasisKey = () => Promise<CryptoKey>;

/** The basis key of `secret` (`CIRE_OIDC_CLIENT_SECRET`), or null without one. */
export function rsvpBasisKeyFor(secret: string | null): RsvpBasisKey | null {
  if (!secret) return null;
  let key: Promise<CryptoKey> | undefined;
  return () =>
    (key ??= deriveKey(secret, RSVP_BASIS_INFO, { name: "HMAC", hash: "SHA-256", length: 256 }, [
      "sign",
    ]));
}

/** The reply a basis is of. */
export interface RsvpBasisTarget {
  weddingId: string;
  guestId: string;
  eventId: string;
}

/**
 * What stands for one reply as it was read: the HMAC-SHA-256, in lower-case
 * hex, of `text` (`replyText`) and the ids it belongs to. The text holds answers
 * the couple may not read, so it is never sent, and a plain hash would let a
 * short answer be found by trying every value.
 */
export async function rsvpBasis(
  key: RsvpBasisKey,
  { weddingId, guestId, eventId }: RsvpBasisTarget,
  text: string,
): Promise<string> {
  const payload = new TextEncoder().encode(JSON.stringify([weddingId, guestId, eventId, text]));
  const tag = await crypto.subtle.sign("HMAC", await key(), payload);
  return new Uint8Array(tag).toHex();
}
