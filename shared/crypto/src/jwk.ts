import { Temporal } from "@shared/temporal";
import { Data } from "effect";
import { SignJWT, exportJWK, importJWK, calculateJwkThumbprint } from "jose";

export class ArcTokenError extends Data.TaggedError("ArcTokenError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const ARC_ALG = "ES256";

/**
 * Generates an ES256 (ECDSA P-256) key pair for ARC token signing/verification.
 * Returns Web Crypto CryptoKeyPair with extractable keys suitable for JWK export.
 */
export async function generateArcKeyPair(): Promise<CryptoKeyPair> {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  if (!("privateKey" in key)) {
    throw new TypeError("generateKey returned a single key for ECDSA P-256");
  }
  return key;
}

/**
 * Exports a CryptoKey to JWK format (JSON string for DB storage).
 */
export async function exportKeyToJwk(key: CryptoKey): Promise<string> {
  const jwk = await exportJWK(key);
  return JSON.stringify(jwk);
}

/**
 * An ES256 (EC P-256) JWK, as this module accepts one. `d` is the private
 * scalar — present on a private key, absent on a public one. A JWKS entry may
 * carry further registry members (`use`, `key_ops`, `x5c`, …); they are not
 * read here and pass through to `importJWK` untouched.
 */
export interface Es256Jwk {
  readonly kty: "EC";
  readonly crv: "P-256";
  /** Base64url x coordinate. */
  readonly x: string;
  /** Base64url y coordinate. */
  readonly y: string;
  /** Base64url private scalar — private keys only. */
  readonly d?: string;
  /** Key ID, when the publisher set one (JWKS entries carry one). */
  readonly kid?: string;
  readonly alg?: string;
  readonly use?: string;
}

function validateEs256Jwk(jwk: unknown): asserts jwk is Es256Jwk {
  if (typeof jwk !== "object" || jwk === null) {
    throw new ArcTokenError({ message: `Invalid JWK: expected an object, got "${typeof jwk}"` });
  }
  const kty = "kty" in jwk ? jwk.kty : undefined;
  if (kty !== "EC") {
    throw new ArcTokenError({
      message: `Invalid JWK: expected kty "EC", got "${String(kty)}"`,
    });
  }
  const crv = "crv" in jwk ? jwk.crv : undefined;
  if (crv !== "P-256") {
    throw new ArcTokenError({
      message: `Invalid JWK: expected crv "P-256", got "${String(crv)}"`,
    });
  }
  const x = "x" in jwk ? jwk.x : undefined;
  const y = "y" in jwk ? jwk.y : undefined;
  if (typeof x !== "string" || typeof y !== "string") {
    throw new ArcTokenError({ message: "Invalid JWK: missing x or y coordinates" });
  }
}

/**
 * Computes an RFC 7638 SHA-256 JWK thumbprint for a public key.
 * Stable across restarts for the same key — suitable for use as a `kid`.
 */
export async function thumbprintKid(publicKey: CryptoKey): Promise<string> {
  const jwk = await exportJWK(publicKey);
  return calculateJwkThumbprint(jwk);
}

/**
 * Imports a JWK (JSON string or already-parsed value) to a CryptoKey.
 *
 * The input is untrusted — DB rows, env vars and fetched JWKS documents all
 * land here — so it is parsed and validated into an `Es256Jwk` first. Anything
 * that is not an ES256 (EC P-256) key throws `ArcTokenError`.
 */
export async function importKeyFromJwk(jwk: unknown): Promise<CryptoKey> {
  const parsed: unknown = typeof jwk === "string" ? JSON.parse(jwk) : jwk;
  validateEs256Jwk(parsed);
  return importJWK(parsed, ARC_ALG) as Promise<CryptoKey>;
}

/**
 * Imports a public ES256 (EC P-256) JWK to a verifying CryptoKey.
 * Rejects any JWK carrying private key material (`d` or `priv`).
 */
export async function importPublicKeyFromJwk(jwk: unknown): Promise<CryptoKey> {
  const parsed: unknown = typeof jwk === "string" ? JSON.parse(jwk) : jwk;
  validateEs256Jwk(parsed);
  if (
    ("d" in parsed && parsed.d !== undefined) ||
    ("priv" in parsed && (parsed as { priv?: unknown }).priv !== undefined)
  ) {
    throw new ArcTokenError({ message: "Invalid JWK: expected a public key" });
  }
  const key = (await importJWK(parsed, ARC_ALG)) as CryptoKey;
  if (key.type !== "public" || !key.usages.includes("verify")) {
    throw new ArcTokenError({ message: "Invalid JWK: expected a verifying public key" });
  }
  return key;
}

/** Default ARC token TTL — 5 minutes. */
export const ARC_DEFAULT_TTL_SECONDS = 300;

const SCOPE_PATTERN = /^[a-z0-9_:-]+$/;

export interface ArcTokenClaims {
  readonly iss: string;
  readonly aud: string;
  readonly scope: string;
  /** Key ID — identifies which public key to use for verification. Becomes the `kid` JWT header. */
  readonly kid: string;
}

/** Normalises a comma-separated scope string into a trimmed, lowercased list. */
export function normaliseScopes(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Validates that every scope token matches the allowed pattern. */
export function validateScopeFormat(scopes: string[]): void {
  for (const s of scopes) {
    if (!SCOPE_PATTERN.test(s)) {
      throw new ArcTokenError({ message: `Invalid scope format: "${s}"` });
    }
  }
}

/** Rejects TTLs outside the 1–600 second band. */
export function validateTtl(ttl: number): void {
  if (ttl <= 0 || ttl > 600) {
    throw new ArcTokenError({
      message: `Invalid TTL: ${ttl}. Must be between 1 and 600 seconds.`,
    });
  }
}

/**
 * Signs an ARC token (ES256 JWT) — the pure, metric-free signing primitive.
 *
 * Validates the TTL and scope format, then mints a short-lived JWT carrying
 * `iss` / `aud` / `scope`, with `kid` in the protected header. Callers on
 * bun/node should prefer `createArcToken` (from `@shared/crypto`) which adds
 * the issuance metric; Worker callers import this directly from
 * `@shared/crypto/jwk`.
 *
 * @param privateKey - The calling service's ES256 private key
 * @param claims - iss (issuer service ID), aud (target service), scope, kid
 * @param ttl - Time-to-live in seconds (default: 300 = 5 minutes)
 */
export async function signArcToken(
  privateKey: CryptoKey,
  claims: ArcTokenClaims,
  ttl: number = ARC_DEFAULT_TTL_SECONDS,
): Promise<string> {
  validateTtl(ttl);

  const scopes = normaliseScopes(claims.scope);
  validateScopeFormat(scopes);

  const issuedAt = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

  return new SignJWT({ scope: scopes.join(",") })
    .setProtectedHeader({ alg: ARC_ALG, kid: claims.kid })
    .setIssuer(claims.iss)
    .setAudience(claims.aud)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttl)
    .sign(privateKey);
}
