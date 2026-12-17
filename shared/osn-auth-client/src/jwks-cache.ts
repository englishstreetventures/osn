import { importPublicKeyFromJwk } from "@shared/crypto/jwk";
import { Temporal } from "@shared/temporal";

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const NEGATIVE_TTL_MS = 30 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5000;
const CACHE_MAX_SIZE = 256;
const NEGATIVE_CACHE_MAX_SIZE = 1024;
const FORCED_REFRESH_COOLDOWN_MS = NEGATIVE_TTL_MS;

interface CachedKey {
  key: CryptoKey;
  fetchedAt: number;
  ttlMs: number;
}

interface JwksEntry {
  readonly kid: string;
}

/**
 * Which published `kid` a lookup wants. Exact by default; an ARC lookup whose
 * kid carries a part the app could not verify names the entry by the part it
 * did verify (`@shared/crypto/arc-kid`, `checkArcKid`).
 */
export type KidNames = (publishedKid: string) => boolean;

/**
 * How an ARC lookup finds its key: which published kid it wants, the URL that
 * answers for that one key, and how long the key is kept. The lookup id is
 * what the key is cached under; `from` may carry parts of the kid the app did
 * not verify, so no fetch count and no cache entry depends on it.
 */
export interface KeyLookup {
  readonly names: KidNames;
  /** The URL to fetch: the JWKS URL, asking for one kid. */
  readonly from: string;
  /** How long the key is kept, from when its fetch started. */
  readonly ttlMs: number;
}

function isNamedEntry(value: unknown, names: KidNames): value is JwksEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "kid" in value &&
    typeof value.kid === "string" &&
    names(value.kid)
  );
}

const cache = new Map<string, CachedKey>();
const lastAccess = new Map<string, number>();
const negativeCache = new Map<string, number>();
const lastForcedRefresh = new Map<string, number>();
const inFlight = new Map<string, Promise<unknown[]>>();
const lookupsInFlight = new Map<string, Promise<unknown[]>>();

function recordNegative(ck: string): void {
  if (!negativeCache.has(ck) && negativeCache.size >= NEGATIVE_CACHE_MAX_SIZE) {
    const oldest = negativeCache.keys().next().value;
    if (oldest !== undefined) negativeCache.delete(oldest);
  }
  negativeCache.set(ck, Temporal.Now.instant().epochMilliseconds);
}

function cacheKey(kid: string, jwksUrl: string): string {
  return `${jwksUrl}:${kid}`;
}

function evictLru(): void {
  let lruKey: string | undefined;
  let lruTime = Infinity;
  for (const [k, t] of lastAccess) {
    if (t < lruTime) {
      lruTime = t;
      lruKey = k;
    }
  }
  if (lruKey !== undefined) {
    cache.delete(lruKey);
    lastAccess.delete(lruKey);
  }
}

async function fetchJwksKeys(
  url: string,
  flights: Map<string, Promise<unknown[]>> = inFlight,
  flight: string = url,
): Promise<unknown[]> {
  const existing = flights.get(flight);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
    const body = (await res.json()) as { keys?: unknown[] };
    return Array.isArray(body.keys) ? body.keys : [];
  })();

  flights.set(flight, promise);
  try {
    return await promise;
  } finally {
    flights.delete(flight);
  }
}

async function fetchPublicKey(
  kid: string,
  jwksUrl: string,
  lookup?: KeyLookup,
): Promise<CryptoKey | null> {
  const ck = cacheKey(kid, jwksUrl);
  const names: KidNames = lookup?.names ?? ((published) => published === kid);
  let keys: unknown[];
  try {
    keys = lookup
      ? await fetchJwksKeys(lookup.from, lookupsInFlight, ck)
      : await fetchJwksKeys(jwksUrl);
  } catch {
    recordNegative(ck);
    return null;
  }

  const jwk = keys.find((k): k is JwksEntry => isNamedEntry(k, names));

  if (!jwk) {
    recordNegative(ck);
    return null;
  }

  try {
    return await importPublicKeyFromJwk(jwk);
  } catch {
    recordNegative(ck);
    return null;
  }
}

function storeInCache(
  ck: string,
  key: CryptoKey,
  ttlMs: number = JWKS_CACHE_TTL_MS,
  fetchedAt: number = Temporal.Now.instant().epochMilliseconds,
): void {
  if (cache.size >= CACHE_MAX_SIZE) evictLru();
  const now = Temporal.Now.instant().epochMilliseconds;
  cache.set(ck, { key, fetchedAt, ttlMs });
  lastAccess.set(ck, now);
  negativeCache.delete(ck);
}

function isNegativelyCached(ck: string): boolean {
  const at = negativeCache.get(ck);
  if (at === undefined) return false;
  if (Temporal.Now.instant().epochMilliseconds - at < NEGATIVE_TTL_MS) return true;
  negativeCache.delete(ck);
  return false;
}

/**
 * Returns the CryptoKey for `kid` from the cache or the JWKS endpoint.
 * Returns `null` if the key cannot be resolved (network error, unknown kid,
 * malformed JWK). Unknown kids are negative-cached for NEGATIVE_TTL_MS so a
 * flood of junk-`kid` tokens doesn't re-fetch upstream on every request.
 *
 * Both caches are keyed by `kid` as given. Without `lookup` the key is the
 * entry published under exactly `kid`, fetched from `jwksUrl` and kept
 * JWKS_CACHE_TTL_MS. An ARC lookup ({@link KeyLookup}) passes the part of the
 * kid it verified as `kid`, a `names` matching it, the URL that answers for
 * that key and how long to keep it.
 */
export async function resolvePublicKeyForKid(
  kid: string,
  jwksUrl: string,
  lookup?: KeyLookup,
): Promise<CryptoKey | null> {
  const ck = cacheKey(kid, jwksUrl);
  const now = Temporal.Now.instant().epochMilliseconds;
  const cached = cache.get(ck);
  if (cached && now - cached.fetchedAt < cached.ttlMs) {
    lastAccess.set(ck, now);
    return cached.key;
  }

  if (isNegativelyCached(ck)) return null;

  const startedAt = Temporal.Now.instant().epochMilliseconds;
  const key = await fetchPublicKey(kid, jwksUrl, lookup);
  if (key) storeInCache(ck, key, lookup?.ttlMs, lookup ? startedAt : undefined);
  return key;
}

/**
 * Bypasses both the positive and negative caches and re-fetches the JWKS
 * endpoint for `kid`, matched exactly: never pass it an ARC lookup id, which
 * names no published kid by itself (ARC never refreshes). Call this when token verification fails against a cached
 * key — it may have been rotated. A genuine rotation must never be masked by a
 * stale negative entry, so this path ignores the negative cache. Updates the
 * cache on success.
 */
export async function refreshPublicKeyForKid(
  kid: string,
  jwksUrl: string,
): Promise<CryptoKey | null> {
  const ck = cacheKey(kid, jwksUrl);
  const now = Temporal.Now.instant().epochMilliseconds;

  const last = lastForcedRefresh.get(ck);
  if (last !== undefined && now - last < FORCED_REFRESH_COOLDOWN_MS) {
    const cached = cache.get(ck);
    return cached ? cached.key : null;
  }
  lastForcedRefresh.set(ck, now);

  negativeCache.delete(ck);
  const key = await fetchPublicKey(kid, jwksUrl);
  if (key) storeInCache(ck, key);
  return key;
}

/** Clears the key cache (positive, negative, and in-flight). Tests only. */
export function clearJwksCache(): void {
  cache.clear();
  lastAccess.clear();
  negativeCache.clear();
  lastForcedRefresh.clear();
  inFlight.clear();
  lookupsInFlight.clear();
}
