import { createHmac, timingSafeEqual } from "node:crypto";

import { clientNetwork } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";

import { now as clockNow } from "../../lib/clock";

const PROBE_KEY_LABEL = "osn-api probe key\0";
const CHALLENGE_LABEL = "osn-api discoverable passkey challenge\0";
const PAIRING_CANDIDATES_LABEL = "osn-api email link candidates\0";
const PAIRING_DIGEST_LABEL = "osn-api email link pairing\0";
const RECOVERY_SEND_KEY_LABEL = "osn-api recovery send key\0";
const TYPED_PAIRING_LABEL = "osn-api email link typed number\0";
const EMAIL_VERIFICATION_NONCE_LABEL = "osn-api email verification nonce\0";

const TYPED_SPAN = 100;
const TYPED_BYTE_CEILING = Math.floor(256 / TYPED_SPAN) * TYPED_SPAN;

const PROBE_KEY_PREFIX = "prb_";

/** Whether `key` is a probe key, which names no account. */
export const isProbeKey = (key: string): boolean => key.startsWith(PROBE_KEY_PREFIX);

const PAIRING_MIN = 10;
const PAIRING_SPAN = 90;
const PAIRING_BYTE_CEILING = Math.floor(256 / PAIRING_SPAN) * PAIRING_SPAN;

const NONCE_BYTES = 16;
const EXPIRY_BYTES = 8;
const MAC_BYTES = 32;
const CHALLENGE_BYTES = NONCE_BYTES + EXPIRY_BYTES + MAC_BYTES;

/** What opening a discoverable challenge found. */
type OpenedChallenge =
  | { readonly ok: true; readonly nonce: string; readonly expiresAt: Temporal.Instant }
  | { readonly ok: false; readonly reason: "malformed" | "forged" | "expired" };

export interface ServerMac {
  /**
   * The store key a refusal pads with for `normalisedIdentifier`: `prb_` and
   * 12 hex digits, the length of an account id (`acc_` and 12), and the same
   * for every request naming that identifier, so a padding call reaches an
   * object of the same name shape and age as a real account's call does. The
   * `prb_` prefix keeps it from ever naming a real account's entry.
   *
   * Keyed, so a list of email addresses cannot be run through it to learn
   * which of them someone asked about.
   */
  probeKey(normalisedIdentifier: string): string;
  /**
   * A discoverable passkey challenge good until `expiresAt`: 16 random
   * bytes, the expiry in epoch milliseconds, and a MAC over both. The bytes are the WebAuthn
   * challenge itself, so the browser signs them and sends them back in
   * `clientDataJSON`; nothing is stored until the challenge is used.
   */
  mintChallenge(expiresAt: Temporal.Instant): Uint8Array<ArrayBuffer>;
  /**
   * The nonce and expiry of a challenge this secret minted, from its
   * base64url form. Refuses anything of the wrong length (`malformed`), any
   * change to a minted challenge (`forged`, compared in constant time), and a
   * challenge past its expiry (`expired`). A challenge opens as often as it
   * is presented: single use is the caller's, by claiming the nonce.
   */
  openChallenge(challenge: string, now?: Temporal.Instant): OpenedChallenge;
  /**
   * The `count` two-digit numbers (`10`–`99`, distinct, ascending) an emailed
   * link's confirm page offers for `requestId`. Derived, never stored: the
   * same request always gets the same list, and nobody without this secret can
   * work it out from the request id.
   */
  pairingCandidates(requestId: string, count: number): string[];
  /**
   * The keyed digest a request stores in place of its pairing number. The
   * number space is small, so only the key keeps the stored digest from
   * naming it.
   */
  pairingDigest(requestId: string, value: string): string;
  /**
   * The key a recovery link's per-address cap counts under: `rsk_` and 16 hex
   * digits of a digest of the account and the network of the client address
   * that asked (`clientNetwork`: an IPv4 address as it is, an IPv6 address by
   * its /64), so rotating through one subscriber's IPv6 block earns no new
   * allowance. Keyed, so the store's object names hold neither the account nor
   * the address in a form anyone can read back.
   */
  recoverySendKey(accountId: string, clientIp: string): string;
  /**
   * The number a flow whose reader types it (rather than picks it) shows on
   * its waiting screen for `requestId`: two digits, `00`–`99`, uniform.
   * Derived, never stored, and the same on every call, so a poll can show it
   * again; nobody without this secret can work it out from the request id.
   */
  typedPairing(requestId: string): string;
  /**
   * A browser Email Verification API nonce secret good until `expiresAt`,
   * base64url: 16 random bytes, the expiry in epoch milliseconds, and a MAC over both,
   * under a label of its own, so it never opens as a passkey challenge nor a
   * challenge as it. The sign-up tab keeps it; the form's nonce is its
   * SHA-256. Nothing is stored until it is used.
   */
  mintEmailVerificationNonce(expiresAt: Temporal.Instant): string;
  /** {@link openChallenge}'s checks, for a nonce secret this secret minted. */
  openEmailVerificationNonce(secret: string, now?: Temporal.Instant): OpenedChallenge;
}

export function createServerMac(secret: string | undefined): ServerMac {
  const key: string | Uint8Array = secret ?? crypto.getRandomValues(new Uint8Array(32));
  const mac = (label: string) => createHmac("sha256", key).update(label);
  const macUnder =
    (label: string) =>
    (signed: Uint8Array): Uint8Array =>
      new Uint8Array(mac(label).update(signed).digest());
  const challengeMac = macUnder(CHALLENGE_LABEL);
  const nonceMac = macUnder(EMAIL_VERIFICATION_NONCE_LABEL);
  const mint = (sign: (signed: Uint8Array) => Uint8Array, expiresAt: Temporal.Instant) => {
    const bytes = new Uint8Array(CHALLENGE_BYTES);
    crypto.getRandomValues(bytes.subarray(0, NONCE_BYTES));
    new DataView(bytes.buffer).setBigUint64(
      NONCE_BYTES,
      BigInt(Math.max(0, expiresAt.epochMilliseconds)),
    );
    const signed = bytes.subarray(0, NONCE_BYTES + EXPIRY_BYTES);
    bytes.set(sign(signed), NONCE_BYTES + EXPIRY_BYTES);
    return bytes;
  };
  const open = (
    sign: (signed: Uint8Array) => Uint8Array,
    encoded: string,
    now: Temporal.Instant,
  ): OpenedChallenge => {
    const bytes = new Uint8Array(Buffer.from(encoded, "base64url"));
    if (bytes.length !== CHALLENGE_BYTES) return { ok: false, reason: "malformed" };
    const signed = bytes.subarray(0, NONCE_BYTES + EXPIRY_BYTES);
    const presented = bytes.subarray(NONCE_BYTES + EXPIRY_BYTES);
    if (!timingSafeEqual(presented, sign(signed))) return { ok: false, reason: "forged" };
    const expiresAt = Temporal.Instant.fromEpochMilliseconds(
      Number(new DataView(bytes.buffer).getBigUint64(NONCE_BYTES)),
    );
    if (Temporal.Instant.compare(expiresAt, now) <= 0) return { ok: false, reason: "expired" };
    const nonce = Array.from(bytes.subarray(0, NONCE_BYTES), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return { ok: true, nonce, expiresAt };
  };
  return {
    probeKey(normalisedIdentifier) {
      return `${PROBE_KEY_PREFIX}${mac(PROBE_KEY_LABEL).update(normalisedIdentifier).digest("hex").slice(0, 12)}`;
    },
    mintChallenge(expiresAt) {
      return mint(challengeMac, expiresAt);
    },
    mintEmailVerificationNonce(expiresAt) {
      return Buffer.from(mint(nonceMac, expiresAt)).toString("base64url");
    },
    openEmailVerificationNonce(encoded, now = clockNow()) {
      return open(nonceMac, encoded, now);
    },
    pairingCandidates(requestId, count) {
      const found = new Set<number>();
      for (let round = 0; found.size < count; round++) {
        const digest = mac(PAIRING_CANDIDATES_LABEL).update(`${requestId}\0${round}`).digest();
        for (const byte of digest) {
          if (byte >= PAIRING_BYTE_CEILING) continue;
          found.add(PAIRING_MIN + (byte % PAIRING_SPAN));
          if (found.size === count) break;
        }
      }
      return [...found].toSorted((a, b) => a - b).map(String);
    },
    pairingDigest(requestId, value) {
      return mac(PAIRING_DIGEST_LABEL).update(`${requestId}\0${value}`).digest("hex");
    },
    typedPairing(requestId) {
      for (let round = 0; ; round++) {
        const digest = mac(TYPED_PAIRING_LABEL).update(`${requestId}\0${round}`).digest();
        for (const byte of digest) {
          if (byte < TYPED_BYTE_CEILING) return String(byte % TYPED_SPAN).padStart(2, "0");
        }
      }
    },
    recoverySendKey(accountId, clientIp) {
      const network = clientNetwork(clientIp);
      return `rsk_${mac(RECOVERY_SEND_KEY_LABEL).update(`${accountId}\0${network}`).digest("hex").slice(0, 16)}`;
    },
    openChallenge(challenge, now = clockNow()) {
      return open(challengeMac, challenge, now);
    },
  };
}
