import { timingSafeEqualString } from "./timing-safe";

const MAC_LENGTH = 22;

/** The shortest secret used as a MAC key. */
export const ARC_KID_SECRET_MIN_LENGTH = 32;

/** `secret` when it is long enough to key a MAC; otherwise undefined, as if unset. */
export function arcKidMacSecret(secret: string | undefined): string | undefined {
  return secret !== undefined && secret.length >= ARC_KID_SECRET_MIN_LENGTH ? secret : undefined;
}

/** The secret a Worker holds for kid MACs; it may be unset. */
export interface ArcKidSecrets {
  /** `OSN_ARC_KID_SECRET`: held for the kid MAC alone. */
  readonly kidSecret: string | undefined;
}

const encoder = new TextEncoder();

const MAC_KEY_SALT = encoder.encode("osn-arc-kid-salt");
const MAC_KEY_INFO = "osn-arc-kid-mac-v2";

async function deriveMacKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: MAC_KEY_SALT, info: encoder.encode(MAC_KEY_INFO) },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
}

const macKeys = new Map<string, Promise<CryptoKey>>();

function macKey(secret: string): Promise<CryptoKey> {
  let key = macKeys.get(secret);
  if (!key) {
    const imported = deriveMacKey(secret);
    imported.catch(() => {
      if (macKeys.get(secret) === imported) macKeys.delete(secret);
    });
    macKeys.set(secret, imported);
    key = imported;
  }
  return key;
}

function base64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function macOf(secret: string, uuid: string, expiresAt: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    "HMAC",
    await macKey(secret),
    encoder.encode(`osn-arc-kid:${uuid}.${expiresAt}`),
  );
  return base64url(signature).slice(0, MAC_LENGTH);
}

/**
 * Whether `secrets` key a kid MAC: the rule {@link mintArcKid} mints by and
 * {@link checkArcKid} checks by. Never infer it from {@link checkArcKid}'s
 * answer, which passes every kid when the secret cannot key a MAC.
 */
export function holdsArcKidKey(secrets: ArcKidSecrets): boolean {
  return arcKidMacSecret(secrets.kidSecret) !== undefined;
}

/**
 * A new kid for a key that expires at `expiresAt` (unix seconds):
 * `<uuid>.<expiresAt>.<MAC>` under the kid secret, or `<uuid>.<expiresAt>`
 * alone when it cannot key one ({@link arcKidMacSecret}).
 */
export async function mintArcKid(secrets: ArcKidSecrets, expiresAt: number): Promise<string> {
  const uuid = crypto.randomUUID();
  const expiry = String(Math.floor(expiresAt));
  const secret = arcKidMacSecret(secrets.kidSecret);
  if (secret === undefined) return `${uuid}.${expiry}`;
  return `${uuid}.${expiry}.${await macOf(secret, uuid, expiry)}`;
}

/**
 * How an app looks up the key a kid names, once the kid has passed
 * {@link checkArcKid}.
 */
export interface ArcKidLookup {
  /**
   * What the app caches the key under. For a kid whose MAC verified, the
   * `<uuid>.<expiry>` that MAC covers: a 4-part kid carries a second MAC
   * part the app did not verify, which anyone can replace, so no lookup
   * depends on it. The whole kid only when the app holds no secret and
   * checked nothing.
   */
  readonly id: string;
  /** Whether a kid in osn-api's published set is the key this lookup wants. */
  readonly names: (publishedKid: string) => boolean;
  /**
   * What the app sends osn-api to ask for the key (`?kid=`), which osn-api
   * reads with {@link readArcKeyAsk}. For a kid whose MAC verified: its
   * `<uuid>.<expiry>` and every part shaped as a MAC (22 base64url
   * characters), in order, the verified one always among them, so osn-api
   * can check the MAC itself and never sees what a part the app could not
   * verify held otherwise. The kid as sent when the app checked nothing.
   */
  readonly ask: string;
}

const MAC_PART = /^[A-Za-z0-9_-]{22}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXPIRY = /^[1-9]\d{0,11}$/;

/**
 * The `<uuid>.<expiry>` an ask names, or `null` for an ask no osn-api could
 * have minted a kid for: a uuid as `crypto.randomUUID` writes it, an expiry
 * after `nowSec` and no more than `maxLifeSec` past it, and at most two MAC
 * parts of 22 base64url characters. Every ask {@link checkArcKid} builds
 * for a kid whose MAC verified reads, whatever its unverified parts held.
 */
export function readArcKeyAsk(ask: string, nowSec: number, maxLifeSec: number): string | null {
  const parts = ask.split(".");
  // DEFER: an ask with a second MAC part passes until englishstreetventures/osn#2740 lands.
  if (parts.length < 2 || parts.length > 4) return null;
  const [uuid, expiry, ...macs] = parts as [string, string, ...string[]];
  if (!UUID.test(uuid) || !EXPIRY.test(expiry)) return null;
  const expiresAt = Number(expiry);
  if (expiresAt <= nowSec || expiresAt > nowSec + maxLifeSec) return null;
  if (!macs.every((mac) => MAC_PART.test(mac))) return null;
  return `${uuid}.${expiry}`;
}

/**
 * Whether an app may fetch the key `kid` names, what it looks the key up by
 * and what it asks osn-api for ({@link ArcKidLookup}); `null` refuses. With a
 * kid secret that cannot key a MAC ({@link arcKidMacSecret}) every kid
 * passes, looked up exactly: the app cannot tell. With one, only a kid of one
 * or two MAC parts, each {@link MAC_LENGTH} characters, whose expiry is after
 * `nowSec`, and one of whose MAC parts verifies under the kid secret.
 */
export async function checkArcKid(
  kid: string,
  secrets: ArcKidSecrets,
  nowSec: number,
): Promise<ArcKidLookup | null> {
  const secret = arcKidMacSecret(secrets.kidSecret);
  if (secret === undefined) return { id: kid, names: (published) => published === kid, ask: kid };
  const parts = kid.split(".");
  // DEFER: a kid with a second MAC part passes until englishstreetventures/osn#2740 lands.
  if (parts.length < 3 || parts.length > 4) return null;
  const [uuid, expiry, ...macs] = parts as [string, string, ...string[]];
  if (!/^\d{1,12}$/.test(expiry) || Number(expiry) <= nowSec) return null;
  if (macs.some((mac) => mac.length !== MAC_LENGTH)) return null;
  const expected = await macOf(secret, uuid, expiry);
  if (!macs.some((part) => timingSafeEqualString(part, expected))) return null;
  const id = `${uuid}.${expiry}`;
  return {
    id,
    ask: [uuid, expiry, ...macs.filter((part) => MAC_PART.test(part))].join("."),
    names: (published) => {
      const named = published.split(".");
      return (named.length === 3 || named.length === 4) && `${named[0]}.${named[1]}` === id;
    },
  };
}
