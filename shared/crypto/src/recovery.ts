import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const CODE_BYTES = 16;
const GROUP_HEX_LENGTH = 4;
const PEPPER_DOMAIN_LABEL = "osn-recovery-code\0";

/** Default number of codes per generation. */
export const RECOVERY_CODE_COUNT = 10;

/** Generates one recovery code with 128 bits of entropy, formatted in eight 4-hex groups. */
export function generateRecoveryCode(): string {
  const hex = randomBytes(CODE_BYTES).toString("hex");
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += GROUP_HEX_LENGTH) {
    groups.push(hex.slice(i, i + GROUP_HEX_LENGTH));
  }
  return groups.join("-");
}

/** Generates a full batch of `count` recovery codes. */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => generateRecoveryCode());
}

/** Strips non-hex separators and lowercases a recovery or unlock code before hashing. */
export function normaliseRecoveryCode(input: string): string {
  return input.toLowerCase().replace(/[^0-9a-f]/g, "");
}

function hashNormalisedRecoveryCode(normalised: string, pepper?: string): string {
  if (pepper !== undefined) {
    if (pepper.length === 0) {
      throw new TypeError("recovery code pepper must be non-empty");
    }
    return createHmac("sha256", pepper)
      .update(PEPPER_DOMAIN_LABEL)
      .update(normalised)
      .digest("hex");
  }
  return createHash("sha256").update(normalised).digest("hex");
}

/**
 * Hex-encoded digest of the normalised code for database storage.
 *
 * When `pepper` is provided, computes a domain-separated HMAC-SHA-256 keyed by
 * `pepper`. Without `pepper`, computes plain SHA-256 (used for unpeppered
 * unlock codes and transitional reads of legacy rows). Passing an empty string
 * throws `TypeError` rather than silently keying HMAC with an empty secret.
 */
export function hashRecoveryCode(code: string, pepper?: string): string {
  return hashNormalisedRecoveryCode(normaliseRecoveryCode(code), pepper);
}

/**
 * Computes candidate digests for a recovery code by normalising once and
 * hashing under each distinct non-empty pepper in `peppers`, followed by the
 * unpeppered legacy SHA-256 digest.
 */
export function hashRecoveryCodeCandidates(
  code: string,
  peppers: readonly (string | undefined)[],
): string[] {
  const normalised = normaliseRecoveryCode(code);
  const seen = new Set<string>();
  const hashes: string[] = [];
  for (const pepper of peppers) {
    if (pepper && !seen.has(pepper)) {
      seen.add(pepper);
      hashes.push(hashNormalisedRecoveryCode(normalised, pepper));
    }
  }
  hashes.push(hashNormalisedRecoveryCode(normalised));
  return hashes;
}

/**
 * Constant-time comparison of a user-supplied code against a stored hash.
 * Returns false for length mismatch (the hash is always 64 hex chars so a
 * mismatch here indicates a malformed stored value — treat as invalid).
 */
export function verifyRecoveryCode(input: string, storedHash: string, pepper?: string): boolean {
  const computed = hashRecoveryCode(input, pepper);
  if (computed.length !== storedHash.length) return false;
  return timingSafeEqual(Buffer.from(computed, "utf8"), Buffer.from(storedHash, "utf8"));
}
