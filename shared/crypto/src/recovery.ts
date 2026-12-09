import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const CODE_HEX_LENGTH = 16;

/** Default number of codes per generation. */
export const RECOVERY_CODE_COUNT = 10;

/** Generates one recovery code with 64 bits of entropy. */
export function generateRecoveryCode(): string {
  const hex = Array.from(randomBytes(CODE_HEX_LENGTH / 2), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

/** Generates a full batch of `count` recovery codes. */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => generateRecoveryCode());
}

function normaliseCode(input: string): string {
  return input.toLowerCase().replace(/[^0-9a-f]/g, "");
}

/**
 * SHA-256 hash of the normalised code. Hex-encoded so it sits naturally in
 * a TEXT column and can be compared byte-for-byte.
 */
export function hashRecoveryCode(code: string): string {
  const normalised = normaliseCode(code);
  return createHash("sha256").update(normalised).digest("hex");
}

/**
 * Constant-time comparison of a user-supplied code against a stored hash.
 * Returns false for length mismatch (the hash is always 64 hex chars so a
 * mismatch here indicates a malformed stored value — treat as invalid).
 */
export function verifyRecoveryCode(input: string, storedHash: string): boolean {
  const computed = hashRecoveryCode(input);
  if (computed.length !== storedHash.length) return false;
  return timingSafeEqual(Buffer.from(computed, "utf8"), Buffer.from(storedHash, "utf8"));
}
