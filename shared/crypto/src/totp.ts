import { Temporal } from "@shared/temporal";

import { timingSafeEqualString } from "./timing-safe";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const BASE32_INPUT = /^[A-Za-z2-7]*$/;

const TOTP_SECRET_BYTES = 20;

const TOTP_MIN_SECRET_BYTES = 16;

function secretFloorError(functionName: string): TypeError {
  return new TypeError(`${functionName}: secret must be at least ${TOTP_MIN_SECRET_BYTES} bytes`);
}

const BASE32_MAX_INPUT_LENGTH = 512;

const TOTP_DIGITS = 6;

const TOTP_STEP_SECONDS = 30;

const TOTP_DEFAULT_WINDOW = 1;

const TOTP_MAX_WINDOW = 10;

const SIX_ASCII_DIGITS = /^[0-9]{6}$/;

const TOTP_DUMMY_SECRET = new Uint8Array(TOTP_SECRET_BYTES);

/** A fresh 160-bit TOTP shared secret. */
export function generateTotpSecret(): Uint8Array {
  const bytes = new Uint8Array(TOTP_SECRET_BYTES);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** Base32 of `bytes`: uppercase, unpadded, RFC 4648 alphabet. */
export function base32Encode(bytes: Uint8Array): string {
  let carry = 0;
  let bits = 0;
  let out = "";
  for (const byte of bytes) {
    carry = (carry << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(carry >>> bits) & 0x1f];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(carry << (5 - bits)) & 0x1f];
  return out;
}

/**
 * Bytes from base32. Tolerant of what a person retypes — lowercase, spaces
 * between groups, and the `=` padding some apps display — and strict about
 * everything else: any other character throws a `TypeError`. Bits left over in
 * a trailing partial group are discarded, so a truncated string decodes to the
 * whole bytes it does carry rather than failing.
 *
 * Input longer than 512 characters is refused before anything scans it, so an
 * unauthenticated caller cannot choose how long one decode runs.
 *
 * A general codec, and deliberately not a secret parser: it returns whatever
 * bytes the input carries, including none at all for a one- or two-character
 * input whose only bits are the leftover ones. Use `parseTotpSecret` for
 * anything that has to be a usable secret.
 *
 * The thrown message names no part of the input. This function's argument is a
 * shared secret a user pasted, and an error message is the one place a
 * fragment of it would reach a log.
 */
export function base32Decode(input: string): Uint8Array {
  if (input.length > BASE32_MAX_INPUT_LENGTH) {
    throw new TypeError(`base32Decode: input is longer than ${BASE32_MAX_INPUT_LENGTH} characters`);
  }

  const compact = input.replace(/[\s=]/g, "");
  if (!BASE32_INPUT.test(compact)) {
    throw new TypeError("base32Decode: input has a character outside the RFC 4648 alphabet");
  }

  const symbols = compact.toUpperCase();
  const out = new Uint8Array(Math.floor((symbols.length * 5) / 8));
  let carry = 0;
  let bits = 0;
  let index = 0;
  for (const symbol of symbols) {
    carry = (carry << 5) | BASE32_ALPHABET.indexOf(symbol);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[index] = (carry >>> bits) & 0xff;
      index += 1;
    }
  }
  return out;
}

/**
 * A shared secret from the base32 a user typed or pasted: `base32Decode`, then
 * RFC 4226 §4 R6's 128-bit floor.
 *
 * The floor is the whole difference from the codec, and it is what an enrolment
 * route needs. `base32Decode("A")` is not an error and is not a secret: five
 * bits do not fill a byte, so it decodes to zero bytes, and a zero-length key
 * is one WebCrypto refuses rather than one it verifies. Anything that becomes
 * a stored secret comes through here.
 *
 * Throws a `TypeError` naming no part of the input, for the reason
 * `base32Decode` gives.
 */
export function parseTotpSecret(input: string): Uint8Array {
  const secret = base32Decode(input);
  if (secret.length < TOTP_MIN_SECRET_BYTES) throw secretFloorError("parseTotpSecret");
  return secret;
}

/**
 * The `otpauth://` URI an authenticator app scans, per the Key Uri Format the
 * ecosystem settled on.
 *
 * **The return value is secret material**: it carries the whole shared secret
 * in its `secret` parameter, in the shape most likely to be logged. Do not log
 * it, cache it or persist it, and put it only in a `Cache-Control: no-store`
 * response, straight to the person enrolling.
 *
 * Throws a `TypeError` on a secret below the 128-bit floor, which
 * `deriveTotpCode` would refuse to derive against: a QR code is the one place
 * an unusable secret would otherwise be committed to, since the authenticator
 * keeps it and nothing checks it again until the first code fails.
 *
 * The issuer appears twice, as the label prefix and as the `issuer` parameter,
 * because apps differ in which they read. Both halves of the label are
 * percent-encoded and joined with a literal colon, so a colon inside either
 * field arrives as `%3A` and cannot be mistaken for the separator. The
 * parameters are assembled by hand rather than through `URLSearchParams`,
 * which form-encodes a space as `+` — an authenticator would show that plus
 * sign to the user.
 */
export function totpUri(opts: { secret: Uint8Array; accountName: string; issuer: string }): string {
  if (opts.secret.length < TOTP_MIN_SECRET_BYTES) throw secretFloorError("totpUri");

  const label = `${encodeURIComponent(opts.issuer)}:${encodeURIComponent(opts.accountName)}`;
  const params = [
    `secret=${base32Encode(opts.secret)}`,
    `issuer=${encodeURIComponent(opts.issuer)}`,
    "algorithm=SHA1",
    `digits=${TOTP_DIGITS}`,
    `period=${TOTP_STEP_SECONDS}`,
  ].join("&");
  return `otpauth://totp/${label}?${params}`;
}

/**
 * The six-digit code for one counter value: HMAC-SHA-1 over the counter as an
 * 8-byte big-endian integer, RFC 4226 §5.3 dynamic truncation, then modulo a
 * million and zero-padded.
 *
 * Throws a `TypeError` on a counter that is not a non-negative safe integer,
 * or a secret below the 128-bit floor. Both would otherwise fail quietly:
 * `setBigUint64` wraps a negative counter modulo 2^64 and returns a plausible
 * wrong code, and WebCrypto refuses a zero-length HMAC key with a `DataError`
 * that says nothing about which argument was wrong.
 */
export async function deriveTotpCode(secret: Uint8Array, counter: number): Promise<string> {
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new TypeError("deriveTotpCode: counter must be a non-negative safe integer");
  }
  if (secret.length < TOTP_MIN_SECRET_BYTES) throw secretFloorError("deriveTotpCode");

  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );

  const message = new ArrayBuffer(8);
  new DataView(message).setBigUint64(0, BigInt(counter), false);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));

  const offset = mac[mac.length - 1] & 0x0f;
  const truncated =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3];

  return (truncated % 10 ** TOTP_DIGITS).toString().padStart(TOTP_DIGITS, "0");
}

/**
 * The step `code` matched for `secret` at `at`, or `null` when it matched none,
 * allowing `window` steps of clock drift either side.
 *
 * Never throws and never returns early on a match: every candidate in the
 * window is derived and every one is compared, so a valid code and an invalid
 * code of the same shape do the same work. A malformed code, an unusable
 * secret or an unusable date is `null`, not an exception — this runs behind
 * routes that take the code from an untrusted request body.
 *
 * `null` does not say which of "wrong code" and "no TOTP on this account" it
 * means, and it costs the same either way: a secret below the 128-bit floor —
 * the shape an absent credential row takes — is run against a dummy secret so
 * the answer is not faster. A code that is not six ASCII digits is rejected
 * before any of that, which reveals nothing: the caller wrote the code.
 *
 * # Why a `{ step }` object rather than the bare number
 *
 * Counter 0 is a legal step (it is 1970, but the type cannot say so), so a
 * `number | null` return would make `if (!matched)` reject a valid match — a
 * bug that no type-checker catches and no ordinary test reaches. An object is
 * always truthy, so the wrong call site cannot be written.
 *
 * # Caller obligations
 *
 * Two things a complete implementation needs that a stateless function cannot
 * do, so the entry point above it must:
 *
 * - **Single use.** RFC 6238 §5.2: a code accepted once must be refused for the
 *   rest of its step, per account. That is what `step` is returned for —
 *   persist it against the credential and refuse any later code whose step is
 *   at or below the stored one. A code that mints a session — recovery, rather
 *   than step-up — makes a replay worth an account takeover rather than a
 *   repeated ceremony, and one code is valid for a minute and a half at the
 *   default window. Note that an enrolment ceremony verifies a code too: the
 *   step it matched has to be recorded on the row at creation, or the very
 *   first code is replayable for the rest of its window.
 * - **Attempt throttling.** RFC 4226 §7.3 requires a throttling parameter, and
 *   the arithmetic is why: six digits over ±1 step is three acceptable codes in
 *   a million, which is even odds inside a few hundred thousand attempts and
 *   under an hour of traffic at a hundred a second. A per-IP limit alone does
 *   not do it against a rotating fleet, so every entry point that reaches here
 *   needs a per-account lockout too.
 *
 * Encrypting the secret at rest is the caller's job in the same way — see the
 * module docstring.
 */
export async function verifyTotpCode(opts: {
  secret: Uint8Array;
  code: string;
  at?: Temporal.Instant;
  window?: number;
}): Promise<{ step: number } | null> {
  const { secret, code, at = Temporal.Now.instant(), window = TOTP_DEFAULT_WINDOW } = opts;

  if (!SIX_ASCII_DIGITS.test(code)) return null;

  const counter = Math.floor(at.epochMilliseconds / 1000 / TOTP_STEP_SECONDS);
  if (!Number.isSafeInteger(counter) || counter < 0) return null;

  const span = Number.isFinite(window)
    ? Math.min(TOTP_MAX_WINDOW, Math.max(0, Math.trunc(window)))
    : 0;

  const counters = Array.from({ length: span * 2 + 1 }, (_, index) =>
    Math.max(0, counter - span + index),
  );

  const usable = secret.length >= TOTP_MIN_SECRET_BYTES;
  const key = usable ? secret : TOTP_DUMMY_SECRET;
  const candidates = await Promise.all(counters.map((step) => deriveTotpCode(key, step)));

  // WARNING: no short-circuit or branch on a comparison here; the loop costs the same whether and where the code matched.
  let matched = 0;
  let step = -1;
  for (const [index, candidate] of candidates.entries()) {
    const eq = timingSafeEqualString(candidate, code) ? 1 : 0;
    matched |= eq;
    step += eq * (counters[index] - step);
  }
  return usable && matched === 1 ? { step } : null;
}
