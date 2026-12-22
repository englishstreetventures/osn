import { Temporal } from "@shared/temporal";
import { Data } from "effect";
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
  importJWK,
  calculateJwkThumbprint,
  type JWK,
} from "jose";

export class ArcTokenError extends Data.TaggedError("ArcTokenError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const SUPPORTED_SIGNING_ALGS = ["ES256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;

export type SigningAlgorithm = (typeof SUPPORTED_SIGNING_ALGS)[number];

export type MldsaAlgorithm = Exclude<SigningAlgorithm, "ES256">;

export const DEFAULT_ALLOWED_ALGORITHMS = ["ES256"] as const satisfies readonly SigningAlgorithm[];

export const ARC_ALG: SigningAlgorithm = "ES256";

const MLDSA_ALGS: ReadonlySet<string> = new Set<MldsaAlgorithm>([
  "ML-DSA-44",
  "ML-DSA-65",
  "ML-DSA-87",
]);

const SUPPORTED_ALG_SET: ReadonlySet<string> = new Set<SigningAlgorithm>(SUPPORTED_SIGNING_ALGS);

/** True when `value` is a supported ML-DSA JWS/AKP algorithm identifier. */
export function isMldsaAlgorithm(value: unknown): value is MldsaAlgorithm {
  return typeof value === "string" && MLDSA_ALGS.has(value);
}

/** True when `value` is a supported signing/verifying algorithm identifier. */
export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
  return typeof value === "string" && SUPPORTED_ALG_SET.has(value);
}

/**
 * Validates and deduplicates an explicit algorithm allowlist. Returns `null`
 * when empty or when any entry is unsupported, so verifiers fail closed.
 */
export function normaliseAllowedAlgorithms(
  algorithms: readonly string[] = DEFAULT_ALLOWED_ALGORITHMS,
): readonly SigningAlgorithm[] | null {
  if (algorithms.length === 0) return null;
  const out: SigningAlgorithm[] = [];
  for (const alg of algorithms) {
    if (!isSigningAlgorithm(alg)) return null;
    if (!out.includes(alg)) out.push(alg);
  }
  return out.length > 0 ? out : null;
}

/**
 * Derives the JWS `alg` identifier from a Web Crypto `CryptoKey`.
 * Throws `ArcTokenError` for unsupported key algorithms.
 */
export function signingAlgorithmOf(key: CryptoKey): SigningAlgorithm {
  const algo = key.algorithm as { readonly name: string; readonly namedCurve?: string };
  if (algo.name === "ECDSA" && algo.namedCurve === "P-256") {
    return "ES256";
  }
  if (isMldsaAlgorithm(algo.name)) {
    return algo.name;
  }
  throw new ArcTokenError({
    message: `Unsupported signing key algorithm: "${algo.name}"`,
  });
}

/**
 * Returns the Web Crypto `AlgorithmIdentifier` for `crypto.subtle.sign`/`verify`
 * corresponding to `key`.
 */
export function subtleSignAlgorithmOf(
  key: CryptoKey,
): { readonly name: "ECDSA"; readonly hash: "SHA-256" } | { readonly name: MldsaAlgorithm } {
  const alg = signingAlgorithmOf(key);
  if (alg === "ES256") return { name: "ECDSA", hash: "SHA-256" };
  return { name: alg };
}

/**
 * Generates an extractable signing key pair for ARC / JWT signing and verification.
 * Defaults to `ES256` (ECDSA P-256); also supports `ML-DSA-44`, `ML-DSA-65`, and `ML-DSA-87`.
 */
export async function generateArcKeyPair(alg: SigningAlgorithm = ARC_ALG): Promise<CryptoKeyPair> {
  if (alg === "ES256") {
    const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    if (!("privateKey" in key)) {
      throw new TypeError(`generateKey returned a single key for ${alg}`);
    }
    return key;
  }
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  return { privateKey, publicKey };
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
  readonly alg?: "ES256";
  readonly use?: string;
}

/**
 * An RFC 9964 Algorithm Key Pair (`AKP`) JWK for ML-DSA keys.
 * `priv` carries the 32-byte seed on private keys and is absent on public keys.
 */
export interface AkpJwk {
  readonly kty: "AKP";
  readonly alg: MldsaAlgorithm;
  /** Base64url public key material. */
  readonly pub: string;
  /** Base64url private seed — private keys only. */
  readonly priv?: string;
  readonly kid?: string;
  readonly use?: string;
}

/** A supported signing/verifying JWK (`EC` P-256 or RFC 9964 `AKP`). */
export type SigningJwk = Es256Jwk | AkpJwk;

/** Options controlling which algorithms a JWK import permits. */
export interface ImportJwkOptions {
  readonly algorithms?: readonly SigningAlgorithm[];
}

interface RawJwkFields {
  readonly kty?: unknown;
  readonly crv?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly d?: unknown;
  readonly pub?: unknown;
  readonly priv?: unknown;
  readonly alg?: unknown;
}

interface ValidatedSigningJwk {
  readonly jwk: JWK;
  readonly alg: SigningAlgorithm;
}

function validateSigningJwk(
  jwk: unknown,
  allowed: readonly SigningAlgorithm[],
): ValidatedSigningJwk {
  if (typeof jwk !== "object" || jwk === null) {
    throw new ArcTokenError({ message: `Invalid JWK: expected an object, got "${typeof jwk}"` });
  }
  const obj = jwk as RawJwkFields;
  const kty = obj.kty;

  if (kty === "EC") {
    const crv = obj.crv;
    if (crv !== "P-256") {
      throw new ArcTokenError({
        message: `Invalid JWK: expected crv "P-256", got "${String(crv)}"`,
      });
    }
    const x = obj.x;
    const y = obj.y;
    if (typeof x !== "string" || x.length === 0 || typeof y !== "string" || y.length === 0) {
      throw new ArcTokenError({ message: "Invalid JWK: missing x or y coordinates" });
    }
    if (obj.pub !== undefined || obj.priv !== undefined) {
      throw new ArcTokenError({ message: "Invalid JWK: EC key carries AKP members" });
    }
    if (obj.alg !== undefined && obj.alg !== "ES256") {
      throw new ArcTokenError({
        message: `Invalid JWK: EC P-256 key carries mismatched alg "${String(obj.alg)}"`,
      });
    }
    if (!allowed.includes("ES256")) {
      throw new ArcTokenError({ message: 'Invalid JWK: algorithm "ES256" is not allowed' });
    }
    return { jwk: jwk as JWK, alg: "ES256" };
  }

  if (kty === "AKP") {
    const alg = obj.alg;
    if (!isMldsaAlgorithm(alg)) {
      throw new ArcTokenError({
        message: `Invalid JWK: unsupported AKP alg "${String(alg)}"`,
      });
    }
    const pub = obj.pub;
    if (typeof pub !== "string" || pub.length === 0) {
      throw new ArcTokenError({ message: "Invalid JWK: missing AKP pub material" });
    }
    if (
      obj.crv !== undefined ||
      obj.x !== undefined ||
      obj.y !== undefined ||
      obj.d !== undefined
    ) {
      throw new ArcTokenError({ message: "Invalid JWK: AKP key carries EC members" });
    }
    if (!allowed.includes(alg)) {
      throw new ArcTokenError({ message: `Invalid JWK: algorithm "${alg}" is not allowed` });
    }
    return { jwk: jwk as JWK, alg };
  }

  throw new ArcTokenError({
    message: `Invalid JWK: expected kty "EC" or "AKP", got "${String(kty)}"`,
  });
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
 * land here — so it is parsed and validated into a {@link SigningJwk} first.
 * Anything outside the allowed algorithm set throws `ArcTokenError`.
 */
export async function importKeyFromJwk(
  jwk: unknown,
  options?: ImportJwkOptions,
): Promise<CryptoKey> {
  const allowed = normaliseAllowedAlgorithms(options?.algorithms ?? SUPPORTED_SIGNING_ALGS);
  if (!allowed) {
    throw new ArcTokenError({ message: "Invalid algorithm allowlist" });
  }
  const parsed: unknown = typeof jwk === "string" ? JSON.parse(jwk) : jwk;
  const validated = validateSigningJwk(parsed, allowed);
  return importJWK(validated.jwk, validated.alg) as Promise<CryptoKey>;
}

/**
 * Imports a public signing JWK (`EC` P-256 or RFC 9964 `AKP`) to a verifying CryptoKey.
 * Rejects any JWK carrying private key material (`d` or `priv`).
 */
export async function importPublicKeyFromJwk(
  jwk: unknown,
  options?: ImportJwkOptions,
): Promise<CryptoKey> {
  const allowed = normaliseAllowedAlgorithms(options?.algorithms ?? SUPPORTED_SIGNING_ALGS);
  if (!allowed) {
    throw new ArcTokenError({ message: "Invalid algorithm allowlist" });
  }
  const parsed: unknown = typeof jwk === "string" ? JSON.parse(jwk) : jwk;
  if (typeof parsed === "object" && parsed !== null) {
    const raw = parsed as RawJwkFields;
    if (raw.d !== undefined || raw.priv !== undefined) {
      throw new ArcTokenError({ message: "Invalid JWK: expected a public key" });
    }
  }
  const validated = validateSigningJwk(parsed, allowed);
  const key = (await importJWK(validated.jwk, validated.alg)) as CryptoKey;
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

  const alg = signingAlgorithmOf(privateKey);
  const issuedAt = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

  return new SignJWT({ scope: scopes.join(",") })
    .setProtectedHeader({ alg, kid: claims.kid })
    .setIssuer(claims.iss)
    .setAudience(claims.aud)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttl)
    .sign(privateKey);
}
