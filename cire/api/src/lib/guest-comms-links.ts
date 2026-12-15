import { guestMailbox } from "@cire/guest-email";

const UNSUBSCRIBE_INFO = "cire-guest-unsubscribe-v1";
const CONFIRM_INFO = "cire-guest-confirm-v1";
const MAILBOX_INFO = "cire-guest-mailbox-v1";
const PAYLOAD_VERSION = "v1";
const IV_BYTES = 12;
const MAX_TOKEN_LENGTH = 512;

/** The shortest `CIRE_GUEST_LINK_SECRET` the links take; a shorter one is treated as none. */
export const GUEST_LINK_SECRET_MIN_LENGTH = 32;

/** The test value the Bun dev server uses when `CIRE_GUEST_LINK_SECRET` is unset. */
export const LOCAL_GUEST_LINK_SECRET = "local-guest-link-secret-not-for-deploy";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function b64urlToBytes(raw: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    return Uint8Array.from(atob(raw.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    return null;
  }
}

type DeriveKey = Parameters<typeof crypto.subtle.deriveKey>;

async function deriveKey(
  secret: string,
  info: string,
  use: DeriveKey[2],
  usages: DeriveKey[4],
): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode(info) },
    ikm,
    use,
    false,
    usages,
  );
}

const linkKey = (secret: string, info: string): Promise<CryptoKey> =>
  deriveKey(secret, info, { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]);

/**
 * One key per kind of link, so a token made for one never opens as the other,
 * and one that seals nothing, for {@link mailboxTag}.
 */
export interface GuestLinkKeys {
  readonly unsubscribe: CryptoKey;
  readonly confirm: CryptoKey;
  readonly mailbox: CryptoKey;
}

/** Every guest mail key from `CIRE_GUEST_LINK_SECRET`. Derive once per isolate or run. */
export async function deriveGuestLinkKeys(secret: string): Promise<GuestLinkKeys> {
  const [unsubscribe, confirm, mailbox] = await Promise.all([
    linkKey(secret, UNSUBSCRIBE_INFO),
    linkKey(secret, CONFIRM_INFO),
    deriveKey(secret, MAILBOX_INFO, { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]),
  ]);
  return { unsubscribe, confirm, mailbox };
}

/**
 * What stands for the mailbox `email` reaches, whatever its spelling
 * (`guestMailbox`), in a count no wedding keys: its HMAC-SHA-256 under the
 * `mailbox` key, in lower-case hex. Without `CIRE_GUEST_LINK_SECRET` nobody can
 * test it against a guessed address, which a plain hash would allow.
 */
export async function mailboxTag(key: CryptoKey, email: string): Promise<string> {
  const tag = await crypto.subtle.sign("HMAC", key, encoder.encode(guestMailbox(email)));
  return new Uint8Array(tag).toHex();
}

/**
 * The keys for `secret`, derived on first use, or `null` when the secret is
 * absent or shorter than {@link GUEST_LINK_SECRET_MIN_LENGTH}: then no email
 * carries a link and the link routes answer 503.
 */
export function guestLinkKeysFor(
  secret: string | null | undefined,
): (() => Promise<GuestLinkKeys>) | null {
  if (!secret || secret.length < GUEST_LINK_SECRET_MIN_LENGTH) return null;
  let keys: Promise<GuestLinkKeys> | undefined;
  return () => (keys ??= deriveGuestLinkKeys(secret));
}

/**
 * Where the email a link came in went: the seat's own address, named by
 * `hashGuestEmail(weddingId, address)` (64 lower-case hex), or the address of
 * the Musubi account linked to the seat, named by the account's id, which an
 * unlink and a new link do not change, and never by a hash, so stopping it
 * leaves no row a guessed address can be tested against.
 */
export type GuestLinkChannel =
  | { readonly address: string; readonly account?: never }
  | { readonly account: string; readonly address?: never };

/** Who a guest link speaks for: one seat, one wedding, the channel the email went to. */
export interface GuestLinkTarget {
  readonly weddingId: string;
  readonly guestId: string;
  readonly to: GuestLinkChannel;
}

const ADDRESS_TAG = "h";
const ACCOUNT_TAG = "a";

/**
 * `<base64url IV ‖ AES-GCM ciphertext and tag>`. Sealed, not signed in the
 * clear: the URL shows no id and no hash, and the tag refuses any change.
 */
export async function sealGuestLink(key: CryptoKey, target: GuestLinkTarget): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const channel =
    target.to.account === undefined
      ? [ADDRESS_TAG, target.to.address]
      : [ACCOUNT_TAG, target.to.account];
  const payload = encoder.encode(
    [PAYLOAD_VERSION, target.weddingId, target.guestId, ...channel].join("\n"),
  );
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return out.toBase64({ alphabet: "base64url", omitPadding: true });
}

/** The target a token names, or `null` when it is malformed or does not open under `key`. */
export async function openGuestLink(
  key: CryptoKey,
  token: string,
): Promise<GuestLinkTarget | null> {
  if (token.length > MAX_TOKEN_LENGTH) return null;
  const bytes = b64urlToBytes(token);
  if (!bytes) return null;
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES) },
      key,
      bytes.slice(IV_BYTES),
    );
  } catch {
    return null;
  }
  let text: string;
  try {
    text = decoder.decode(plain);
  } catch {
    return null;
  }
  const [version, weddingId, guestId, tag, value, ...rest] = text.split("\n");
  if (version !== PAYLOAD_VERSION || rest.length > 0) return null;
  if (!weddingId || !guestId || !value) return null;
  if (tag === ADDRESS_TAG && /^[0-9a-f]{64}$/.test(value)) {
    return { weddingId, guestId, to: { address: value } };
  }
  if (tag === ACCOUNT_TAG) return { weddingId, guestId, to: { account: value } };
  return null;
}

/** A guest link on the API's own origin. */
export function guestLinkUrl(
  apiOrigin: string,
  kind: "unsubscribe" | "confirm",
  token: string,
): string {
  return `${apiOrigin.replace(/\/+$/, "")}/api/guest-comms/${kind}?t=${encodeURIComponent(token)}`;
}
