import { serviceAccounts, serviceAccountKeys } from "@osn/db";
import { Db } from "@osn/db/service";
import { Temporal } from "@shared/temporal";
import { and, eq, isNull, gt, or } from "drizzle-orm";
import { Effect } from "effect";
import { jwtVerify, type JWTVerifyOptions } from "jose";

import {
  classifyArcVerifyError,
  metricArcPublicKeyCacheHit,
  metricArcPublicKeyCacheMiss,
  metricArcTokenCacheHit,
  metricArcTokenCacheMiss,
  metricArcTokenIssued,
  metricArcTokenVerification,
} from "./arc-metrics";
import {
  ArcTokenError,
  ARC_DEFAULT_TTL_SECONDS,
  DEFAULT_ALLOWED_ALGORITHMS,
  importPublicKeyFromJwk,
  normaliseAllowedAlgorithms,
  normaliseScopes,
  signArcToken,
  signingAlgorithmOf,
  validateTtl,
  type ArcTokenClaims,
  type SigningAlgorithm,
} from "./jwk";

export type { ArcTokenClaims } from "./jwk";

/** Verified payload claims returned from verifyArcToken. Does not include `kid` (a JWT header field). */
export interface ArcTokenPayload {
  readonly iss: string;
  readonly aud: string;
  readonly scope: string;
  readonly iat: number;
  readonly exp: number;
}

const CACHE_REISSUE_BUFFER_SECONDS = 30;
const MAX_CACHE_SIZE = 1000;

/**
 * Creates a signed ARC token (ES256 JWT) and records the issuance metric.
 *
 * Thin wrapper over `signArcToken` (the pure, Worker-safe signer in ./jwk):
 * signs the token, then increments `arc.token.issued`. Worker consumers that
 * cannot pull the OpenTelemetry SDK call `signArcToken` directly instead.
 *
 * @param privateKey - The calling service's private key
 * @param claims - iss (issuer service ID), aud (target service), scope (permissions)
 * @param ttl - Time-to-live in seconds (default: 300 = 5 minutes)
 */
export async function createArcToken(
  privateKey: CryptoKey,
  claims: ArcTokenClaims,
  ttl: number = ARC_DEFAULT_TTL_SECONDS,
): Promise<string> {
  const token = await signArcToken(privateKey, claims, ttl);
  metricArcTokenIssued(claims.iss, claims.aud);
  return token;
}

/**
 * Verifies an ARC token's signature, expiry, audience, issuer and scope.
 *
 * @param token - The JWT string
 * @param publicKey - The issuer's public key
 * @param expectedAudience - The service ID that this token should be addressed to
 * @param requiredScope - If given, the token must include this scope
 * @param expectedIssuer - The token's `iss` claim must equal it. Pass the
 *   service-account issuer the public key was resolved for, so jose
 *   cryptographically binds the signed `iss` to the kid→issuer DB mapping.
 *   An empty string throws {@link ArcTokenError} before the token is read.
 */
export interface VerifyArcTokenOptions {
  /** Permitted JWS signing algorithms. Defaults to `["ES256"]`. */
  readonly algorithms?: readonly SigningAlgorithm[];
}

export async function verifyArcToken(
  token: string,
  publicKey: CryptoKey,
  expectedAudience: string,
  requiredScope: string | undefined,
  expectedIssuer: string,
  options?: VerifyArcTokenOptions,
): Promise<ArcTokenPayload> {
  if (expectedIssuer === "") {
    throw new ArcTokenError({ message: "ARC token verification needs an expected issuer" });
  }
  const allowed = normaliseAllowedAlgorithms(options?.algorithms ?? DEFAULT_ALLOWED_ALGORITHMS);
  if (!allowed) {
    throw new ArcTokenError({
      message: "ARC token verification needs a valid algorithm allowlist",
    });
  }
  let issForMetric = "unknown";
  try {
    const keyAlg = signingAlgorithmOf(publicKey);
    if (!allowed.includes(keyAlg)) {
      throw new ArcTokenError({
        message: `ARC token key algorithm "${keyAlg}" is not permitted by allowlist`,
      });
    }
    const verifyOptions: JWTVerifyOptions = {
      algorithms: [...allowed],
      audience: expectedAudience,
      issuer: expectedIssuer,
      requiredClaims: ["exp", "iat", "iss", "aud"],
    };
    const { payload } = await jwtVerify(token, publicKey, verifyOptions).catch((cause) => {
      throw new ArcTokenError({ message: "ARC token verification failed", cause });
    });

    if (typeof payload.iss === "string") issForMetric = payload.iss;

    const scope = payload.scope as string | undefined;
    if (!scope) {
      throw new ArcTokenError({ message: "ARC token missing scope claim" });
    }

    if (requiredScope) {
      const scopes = normaliseScopes(scope);
      if (!scopes.includes(requiredScope.trim().toLowerCase())) {
        throw new ArcTokenError({
          message: `ARC token missing required scope: ${requiredScope}`,
        });
      }
    }

    metricArcTokenVerification(issForMetric, "ok");

    return {
      iss: payload.iss!,
      aud: (Array.isArray(payload.aud) ? payload.aud[0] : payload.aud)!,
      scope,
      iat: payload.iat!,
      exp: payload.exp!,
    };
  } catch (err) {
    metricArcTokenVerification(issForMetric, classifyArcVerifyError(err));
    throw err;
  }
}

const publicKeyCache = new Map<
  string,
  { key: CryptoKey; allowedScopes: Set<string>; expiresAt: number }
>();
const publicKeyAccessOrder = new Map<string, number>();
let publicKeyAccessClock = 0;

function touchPublicKey(key: string): void {
  publicKeyAccessOrder.set(key, ++publicKeyAccessClock);
}

const pkCacheKey = (issuer: string, kid: string): string => `${issuer}\n${kid}`;

/**
 * Public-key cache TTL (seconds). Bounds how long a revoked key keeps
 * verifying: `evictPublicKeyCacheEntry(kid)` on the revoking isolate takes
 * effect at once, but *other* isolates that already cached the key keep
 * serving it until their own entry expires — at most this TTL.
 * Overridable via `ARC_PUBLIC_KEY_CACHE_TTL_SECONDS`; defaults to 300 (5 min).
 * A finite, conservative default is the trade-off for having no eviction
 * across isolates (englishstreetventures/osn#693).
 * It also bounds how long an isolate keeps a key's old scopes after the
 * service's scopes change, which is why osn-api's scope renewal reports it.
 */
export const PUBLIC_KEY_CACHE_TTL_SECONDS = (() => {
  const raw = Number(process.env.ARC_PUBLIC_KEY_CACHE_TTL_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 300;
})();

let _publicKeyCacheMaxSize = MAX_CACHE_SIZE;

/**
 * Resolves a service's public key from the `service_account_keys` table by `kid`.
 * Also validates that `serviceId == issuer` and the token's scopes are within
 * the service's `allowed_scopes` (from `service_accounts`).
 *
 * Results are cached in-memory for 5 minutes (by `kid`) to avoid repeated
 * DB + JWK import. Revoked and expired keys are never cached. On cache hit,
 * scope validation runs against the cached `allowedScopes` — no DB round-trip.
 */
export const resolvePublicKey = (
  kid: string,
  issuer: string,
  tokenScopes?: string[],
): Effect.Effect<CryptoKey, ArcTokenError, Db> =>
  Effect.gen(function* () {
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

    const pkKey = pkCacheKey(issuer, kid);
    const cached = publicKeyCache.get(pkKey);
    if (cached && cached.expiresAt > now) {
      if (tokenScopes && tokenScopes.length > 0) {
        for (const s of tokenScopes) {
          if (!cached.allowedScopes.has(s.trim().toLowerCase())) {
            return yield* Effect.fail(
              new ArcTokenError({
                message: `Service "${issuer}" not authorised for scope: ${s}`,
              }),
            );
          }
        }
      }
      touchPublicKey(pkKey);
      metricArcPublicKeyCacheHit(issuer);
      return cached.key;
    }

    const { db } = yield* Db;

    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            publicKeyJwk: serviceAccountKeys.publicKeyJwk,
            allowedScopes: serviceAccounts.allowedScopes,
          })
          .from(serviceAccountKeys)
          .innerJoin(serviceAccounts, eq(serviceAccountKeys.serviceId, serviceAccounts.serviceId))
          .where(
            and(
              eq(serviceAccountKeys.keyId, kid),
              eq(serviceAccountKeys.serviceId, issuer),
              isNull(serviceAccountKeys.revokedAt),
              or(isNull(serviceAccountKeys.expiresAt), gt(serviceAccountKeys.expiresAt, now)),
            ),
          )
          .limit(1),
      catch: (cause) =>
        new ArcTokenError({ message: "Failed to query service_account_keys", cause }),
    });

    if (rows.length === 0) {
      metricArcPublicKeyCacheMiss("unknown");
      return yield* Effect.fail(
        new ArcTokenError({ message: `Unknown or invalid key: ${kid} for service: ${issuer}` }),
      );
    }

    metricArcPublicKeyCacheMiss(issuer);

    const { publicKeyJwk, allowedScopes } = rows[0];

    if (tokenScopes && tokenScopes.length > 0) {
      const allowed = normaliseScopes(allowedScopes);
      for (const s of tokenScopes) {
        if (!allowed.includes(s.trim().toLowerCase())) {
          return yield* Effect.fail(
            new ArcTokenError({
              message: `Service "${issuer}" not authorised for scope: ${s}`,
            }),
          );
        }
      }
    }

    const key = yield* Effect.tryPromise({
      try: () => importPublicKeyFromJwk(publicKeyJwk),
      catch: (cause) => new ArcTokenError({ message: `Invalid public key for ${issuer}`, cause }),
    });

    if (publicKeyCache.size >= _publicKeyCacheMaxSize) {
      let lruKid: string | undefined;
      let lruRank = Infinity;
      for (const [k, t] of publicKeyAccessOrder) {
        if (t < lruRank) {
          lruRank = t;
          lruKid = k;
        }
      }
      if (lruKid !== undefined) {
        publicKeyCache.delete(lruKid);
        publicKeyAccessOrder.delete(lruKid);
      }
    }
    publicKeyCache.set(pkKey, {
      key,
      allowedScopes: new Set(normaliseScopes(allowedScopes)),
      expiresAt: now + PUBLIC_KEY_CACHE_TTL_SECONDS,
    });
    touchPublicKey(pkKey);

    return key;
  });

/**
 * Clears the public key cache. Useful for testing.
 */
export function clearPublicKeyCache(): void {
  publicKeyCache.clear();
  publicKeyAccessOrder.clear();
  publicKeyAccessClock = 0;
}

/**
 * Evicts every cached entry for a `kid` by scanning for the composite
 * `(issuer, kid)` keys that end in `\n${kid}`. A kid is registered to exactly
 * one service, so at most one entry matches — but revocation is keyed on kid
 * only, and the cache is now keyed on `(issuer, kid)`, so we resolve the issuer
 * side by suffix. O(n) over a ≤256-entry cache, and only on the rare
 * revocation path. Call immediately after revoking a key so the revocation
 * takes effect in this process without waiting for the cache TTL.
 */
export function evictPublicKeyCacheEntry(kid: string): void {
  const suffix = `\n${kid}`;
  for (const key of publicKeyCache.keys()) {
    if (key.endsWith(suffix)) {
      publicKeyCache.delete(key);
      publicKeyAccessOrder.delete(key);
    }
  }
}

/** Returns the current public key cache size. Useful for testing. */
export function publicKeyCacheSize(): number {
  return publicKeyCache.size;
}

/**
 * Overrides the public key cache max size. **Tests only** — restores to
 * MAX_CACHE_SIZE in the same afterEach that calls clearPublicKeyCache().
 */
export function _setPublicKeyCacheMaxSizeForTest(n: number): void {
  _publicKeyCacheMaxSize = n;
}

/** Resets the public key cache max size to the production default. */
export function _resetPublicKeyCacheMaxSize(): void {
  _publicKeyCacheMaxSize = MAX_CACHE_SIZE;
}

/**
 * The LRU rank of a cached `(issuer, kid)` pair, or undefined if it is not
 * cached. **Tests only** — it exists so a test can assert the property the
 * eviction scan depends on: that two accesses never compare equal. A wall
 * clock cannot promise that, which is the bug this replaced.
 */
export function _publicKeyAccessRankForTest(issuer: string, kid: string): number | undefined {
  return publicKeyAccessOrder.get(pkCacheKey(issuer, kid));
}

interface CachedToken {
  readonly token: string;
  readonly expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();
const tokenLastAccess = new Map<string, number>();

function canonicaliseScope(raw: string): string {
  return normaliseScopes(raw).join(",");
}

function cacheKey(kid: string, iss: string, aud: string, scope: string, ttl: number): string {
  return `${kid}:${iss}:${aud}:${canonicaliseScope(scope)}:${ttl}`;
}

/**
 * Returns a cached ARC token if it's still valid (with 30s buffer),
 * or creates a new one. The cache is bounded to MAX_CACHE_SIZE entries;
 * expired entries are evicted at most once per 30 seconds.
 */
export async function getOrCreateArcToken(
  privateKey: CryptoKey,
  claims: ArcTokenClaims,
  ttl: number = ARC_DEFAULT_TTL_SECONDS,
): Promise<string> {
  validateTtl(ttl);

  const key = cacheKey(claims.kid, claims.iss, claims.aud, claims.scope, ttl);
  const nowMs = Temporal.Now.instant().epochMilliseconds;
  const now = Math.floor(nowMs / 1000);

  maybeSweepExpiredTokens(nowMs);

  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - CACHE_REISSUE_BUFFER_SECONDS > now) {
    tokenLastAccess.set(key, nowMs);
    metricArcTokenCacheHit(claims.iss);
    return cached.token;
  }

  metricArcTokenCacheMiss(claims.iss);
  const token = await createArcToken(privateKey, claims, ttl);

  if (tokenCache.size >= MAX_CACHE_SIZE) {
    let lruKey: string | undefined;
    let lruTime = Infinity;
    for (const [k, t] of tokenLastAccess) {
      if (t < lruTime) {
        lruTime = t;
        lruKey = k;
      }
    }
    if (lruKey !== undefined) {
      tokenCache.delete(lruKey);
      tokenLastAccess.delete(lruKey);
    }
  }

  tokenCache.set(key, { token, expiresAt: now + ttl });
  tokenLastAccess.set(key, Temporal.Now.instant().epochMilliseconds);
  return token;
}

/**
 * Clears all cached tokens. Useful for testing.
 */
export function clearTokenCache(): void {
  tokenCache.clear();
  tokenLastAccess.clear();
  _lastEvictionMs = 0;
}

let _lastEvictionMs = 0;
const EVICTION_DEBOUNCE_MS = 30_000;

function sweepExpiredTokens(nowMs: number): void {
  _lastEvictionMs = nowMs;
  const now = Math.floor(nowMs / 1000);
  for (const [key, entry] of tokenCache) {
    if (entry.expiresAt <= now) {
      tokenCache.delete(key);
      tokenLastAccess.delete(key);
    }
  }
}

function maybeSweepExpiredTokens(nowMs: number): void {
  if (nowMs - _lastEvictionMs < EVICTION_DEBOUNCE_MS) return;
  sweepExpiredTokens(nowMs);
}

/**
 * Evicts all expired entries from the token cache immediately (no debounce).
 * Also resets the debounce window so the next automatic sweep can run.
 * Exported for testing and explicit cache management.
 */
export function evictExpiredTokens(): void {
  sweepExpiredTokens(Temporal.Now.instant().epochMilliseconds);
}

/** Exposed for testing — returns the current token cache size. */
export function tokenCacheSize(): number {
  return tokenCache.size;
}
