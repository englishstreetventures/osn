import { verifyArcToken, type ArcTokenPayload } from "@shared/crypto";
import {
  metricArcPublicKeyCacheHit,
  metricArcPublicKeyCacheMiss,
  metricArcTokenVerification,
} from "@shared/crypto/arc-metrics";
import { importPublicKeyFromJwk, isMldsaAlgorithm } from "@shared/crypto/jwk";
import { commitBatchResults } from "@shared/db-utils";
import {
  OSN_ARC_ISSUER,
  verifyOsnArcToken,
  type OsnArcVerification,
} from "@shared/osn-auth-client/arc";
import { serviceAccountKeys, serviceAccounts } from "@zap/db/schema";
import { Db, type Db as DbType } from "@zap/db/service";
import { and, eq, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

/** Bounded per-isolate public-key cache TTL (seconds), mirroring osn-api's 5-minute default. */
export const PUBLIC_KEY_CACHE_TTL_SECONDS = 300;
const NEGATIVE_KEY_CACHE_TTL_SECONDS = 60;
const MAX_PUBLIC_KEY_CACHE_SIZE = 1_000;
const MAX_NEGATIVE_KEY_CACHE_SIZE = 1_000;
const MAX_KID_LENGTH = 128;
const ISSUER_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
const KID_PATTERN = /^[\x21-\x7e]{1,128}$/;

/** Every scope Zap lets osn-api use: the account export and the account deletion. */
export const PERMITTED_OSN_SCOPES: ReadonlySet<string> = new Set([
  "account:export",
  "account:erase",
  "account:deletion-preview",
]);

/**
 * Scopes a registered key may hold: `chat:c2b` lets a trusted service
 * (cire-api) provision consumer-to-business chats and CRUD their
 * server-visible messages via `/internal/chats*`. osn-api's scopes are
 * {@link PERMITTED_OSN_SCOPES}, through its published keys.
 */
export const PERMITTED_INBOUND_SCOPES: ReadonlySet<string> = new Set(["chat:c2b"]);

interface CachedKeyEntry {
  readonly issuer: string;
  readonly publicKey: CryptoKey;
  readonly allowedScopes: ReadonlySet<string>;
  readonly keyExpiresAt: number | null;
  readonly cacheExpiresAt: number;
}

interface NegativeCacheEntry {
  readonly issuer: string;
  readonly reason: "unknown_issuer" | "revoked_key";
  readonly expiresAt: number;
}

type LoadedKeyOutcome =
  | { readonly kind: "ok"; readonly entry: CachedKeyEntry }
  | {
      readonly kind: "negative";
      readonly issuer: string;
      readonly reason: "unknown_issuer" | "revoked_key";
      readonly ttlSeconds: number;
    }
  | { readonly kind: "db_error" };

const publicKeyCache = new Map<string, CachedKeyEntry>();
const negativeKeyCache = new Map<string, NegativeCacheEntry>();
const inFlightKeyLoads = new Map<string, Promise<LoadedKeyOutcome>>();
let publicKeyCacheGeneration = 0;

const cacheKeyFor = (issuer: string, kid: string): string => `${issuer}\n${kid}`;

function touchCacheKey(key: string, entry: CachedKeyEntry): void {
  publicKeyCache.delete(key);
  publicKeyCache.set(key, entry);
}

function storeCacheEntry(key: string, entry: CachedKeyEntry): void {
  if (!publicKeyCache.has(key) && publicKeyCache.size >= MAX_PUBLIC_KEY_CACHE_SIZE) {
    const oldest = publicKeyCache.keys().next().value;
    if (oldest !== undefined) publicKeyCache.delete(oldest);
  }
  publicKeyCache.delete(key);
  publicKeyCache.set(key, entry);
  negativeKeyCache.delete(key);
}

function storeNegativeEntry(key: string, entry: NegativeCacheEntry): void {
  if (!negativeKeyCache.has(key) && negativeKeyCache.size >= MAX_NEGATIVE_KEY_CACHE_SIZE) {
    const oldest = negativeKeyCache.keys().next().value;
    if (oldest !== undefined) negativeKeyCache.delete(oldest);
  }
  negativeKeyCache.delete(key);
  negativeKeyCache.set(key, entry);
}

function evictSingleKey(serviceId: string, keyId: string): void {
  publicKeyCacheGeneration += 1;
  const key = cacheKeyFor(serviceId, keyId);
  publicKeyCache.delete(key);
  negativeKeyCache.delete(key);
}

function evictServiceKeyCacheEntries(target: { keyId?: string; serviceId?: string }): void {
  publicKeyCacheGeneration += 1;
  const servicePrefix = target.serviceId !== undefined ? `${target.serviceId}\n` : null;
  const kidSuffix = target.keyId !== undefined ? `\n${target.keyId}` : null;
  for (const key of publicKeyCache.keys()) {
    if (
      (servicePrefix !== null && key.startsWith(servicePrefix)) ||
      (kidSuffix !== null && key.endsWith(kidSuffix))
    ) {
      publicKeyCache.delete(key);
    }
  }
  for (const key of negativeKeyCache.keys()) {
    if (
      (servicePrefix !== null && key.startsWith(servicePrefix)) ||
      (kidSuffix !== null && key.endsWith(kidSuffix))
    ) {
      negativeKeyCache.delete(key);
    }
  }
}

/** Clears the isolate-local ARC public-key and negative caches (tests only). */
export function _resetServiceKeyCacheForTests(): void {
  publicKeyCacheGeneration += 1;
  publicKeyCache.clear();
  negativeKeyCache.clear();
  inFlightKeyLoads.clear();
}

export interface RegisterServiceKeyInput {
  readonly serviceId: string;
  readonly keyId: string;
  readonly publicKeyJwk: string;
  readonly allowedScopes: string;
  readonly expiresAt?: number;
}

/** Raised when a registration attempts to claim a key ID already bound to another service. */
export class ServiceKeyMismatchError extends Data.TaggedError("ServiceKeyMismatchError")<{
  readonly message: string;
}> {}

/** The registry refuses keys for osn-api, whose keys it publishes itself. */
export class ReservedServiceIdError extends Data.TaggedError("ReservedServiceIdError")<{
  readonly message: string;
}> {}

/** Raised when a registration supplies an invalid service ID or key ID shape. */
export class InvalidServiceKeyInputError extends Data.TaggedError("InvalidServiceKeyInputError")<{
  readonly message: string;
}> {}

/** Raised when a registration attempts to reuse an already-revoked key ID. */
export class RevokedKeyError extends Data.TaggedError("RevokedKeyError")<{
  readonly message: string;
}> {}

/** Raised when a supplied JWK is malformed or contains private key material. */
export class InvalidPublicKeyError extends Data.TaggedError("InvalidPublicKeyError")<{
  readonly message: string;
}> {}

/** Raised when a registration supplies empty or unpermitted scopes after normalisation. */
export class InvalidScopesError extends Data.TaggedError("InvalidScopesError")<{
  readonly message: string;
}> {}

/** Raised when a D1 operation on `service_accounts` or `service_account_keys` fails. */
export class ServiceKeyDbError extends Data.TaggedError("ServiceKeyDbError")<{
  readonly cause: unknown;
}> {}

function normaliseScopesList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const scope = part.trim().toLowerCase();
    if (scope.length > 0 && !seen.has(scope)) {
      seen.add(scope);
      out.push(scope);
    }
  }
  return out;
}

interface RawPublicJwk {
  readonly kty?: unknown;
  readonly crv?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
  readonly alg?: unknown;
  readonly pub?: unknown;
}

function canonicalisePublicJwk(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as RawPublicJwk;
  if (obj.kty === "EC") {
    if (obj.crv !== "P-256" || typeof obj.x !== "string" || typeof obj.y !== "string") {
      return null;
    }
    return JSON.stringify({
      kty: "EC",
      crv: "P-256",
      x: obj.x,
      y: obj.y,
    });
  }
  if (obj.kty === "AKP") {
    const { alg, pub } = obj;
    if (!isMldsaAlgorithm(alg) || typeof pub !== "string" || pub.length === 0) {
      return null;
    }
    return JSON.stringify({ kty: "AKP", alg, pub });
  }
  return null;
}

/**
 * Persists an inbound ARC service account and public key in D1 inside a single
 * atomic batch and evicts any stale positive or negative entries for the
 * service or key ID from this isolate's caches.
 */
export const registerServiceKey = (
  input: RegisterServiceKeyInput,
): Effect.Effect<
  void,
  | ReservedServiceIdError
  | InvalidServiceKeyInputError
  | InvalidScopesError
  | InvalidPublicKeyError
  | ServiceKeyMismatchError
  | RevokedKeyError
  | ServiceKeyDbError,
  DbType
> =>
  Effect.gen(function* () {
    if (input.serviceId === OSN_ARC_ISSUER) {
      return yield* Effect.fail(
        new ReservedServiceIdError({
          message: "osn-api publishes its own ARC keys; none is registered here",
        }),
      );
    }

    if (
      !ISSUER_PATTERN.test(input.serviceId) ||
      input.keyId.length === 0 ||
      input.keyId.length > MAX_KID_LENGTH ||
      !KID_PATTERN.test(input.keyId)
    ) {
      return yield* Effect.fail(
        new InvalidServiceKeyInputError({
          message: "Invalid serviceId or keyId format",
        }),
      );
    }

    const scopes = normaliseScopesList(input.allowedScopes);
    if (scopes.length === 0) {
      return yield* Effect.fail(
        new InvalidScopesError({ message: "At least one scope is required" }),
      );
    }
    const invalidScopes = scopes.filter((scope) => !PERMITTED_INBOUND_SCOPES.has(scope));
    if (invalidScopes.length > 0) {
      return yield* Effect.fail(
        new InvalidScopesError({ message: `Unknown scopes: ${invalidScopes.join(", ")}` }),
      );
    }

    yield* Effect.tryPromise({
      try: () => importPublicKeyFromJwk(input.publicKeyJwk),
      catch: (err) =>
        new InvalidPublicKeyError({
          message: err instanceof Error ? err.message : "Invalid public key JWK",
        }),
    });

    const canonicalJwk = canonicalisePublicJwk(input.publicKeyJwk);
    if (!canonicalJwk) {
      return yield* Effect.fail(new InvalidPublicKeyError({ message: "Invalid public key JWK" }));
    }

    const { db } = yield* Db;

    const readExisting = () =>
      Effect.tryPromise({
        try: () =>
          db
            .select({
              serviceId: serviceAccountKeys.serviceId,
              revokedAt: serviceAccountKeys.revokedAt,
            })
            .from(serviceAccountKeys)
            .where(eq(serviceAccountKeys.keyId, input.keyId))
            .limit(1),
        catch: (cause) => new ServiceKeyDbError({ cause }),
      }).pipe(Effect.map((rows) => rows[0] ?? null));

    const existing = yield* readExisting();
    if (existing && existing.serviceId !== input.serviceId) {
      return yield* Effect.fail(
        new ServiceKeyMismatchError({
          message: `kid ${input.keyId} is already bound to service ${existing.serviceId}`,
        }),
      );
    }
    if (existing && existing.revokedAt !== null) {
      return yield* Effect.fail(
        new RevokedKeyError({ message: `kid ${input.keyId} has been revoked` }),
      );
    }

    const now = new Date();
    const normalisedScopes = scopes.join(",");

    const keyNotConflicting = notExists(
      db
        .select({ one: sql`1` })
        .from(serviceAccountKeys)
        .where(
          and(
            eq(serviceAccountKeys.keyId, input.keyId),
            or(
              ne(serviceAccountKeys.serviceId, input.serviceId),
              isNotNull(serviceAccountKeys.revokedAt),
            ),
          ),
        ),
    );

    const upsertAccount = db
      .insert(serviceAccounts)
      .values({
        serviceId: input.serviceId,
        allowedScopes: normalisedScopes,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: serviceAccounts.serviceId,
        set: { allowedScopes: normalisedScopes, updatedAt: now },
        setWhere: keyNotConflicting,
      });

    const upsertKey = db
      .insert(serviceAccountKeys)
      .values({
        keyId: input.keyId,
        serviceId: input.serviceId,
        publicKeyJwk: canonicalJwk,
        registeredAt: now,
        expiresAt: input.expiresAt ?? null,
        revokedAt: null,
      })
      .onConflictDoUpdate({
        target: serviceAccountKeys.keyId,
        set: {
          publicKeyJwk: canonicalJwk,
          expiresAt: input.expiresAt ?? null,
        },
        setWhere: and(
          eq(serviceAccountKeys.serviceId, input.serviceId),
          isNull(serviceAccountKeys.revokedAt),
        ),
      })
      .returning({ keyId: serviceAccountKeys.keyId });

    const cleanupOrphanAccount = db.delete(serviceAccounts).where(
      and(
        eq(serviceAccounts.serviceId, input.serviceId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(serviceAccountKeys)
            .where(eq(serviceAccountKeys.serviceId, input.serviceId)),
        ),
      ),
    );

    const results = yield* Effect.tryPromise({
      try: () => commitBatchResults(db, [upsertAccount, upsertKey, cleanupOrphanAccount]),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });

    const written = Array.isArray(results[1]) ? (results[1] as readonly { keyId: string }[]) : [];

    if (written.length === 0) {
      const raced = yield* readExisting();
      if (raced && raced.serviceId !== input.serviceId) {
        return yield* Effect.fail(
          new ServiceKeyMismatchError({
            message: `kid ${input.keyId} is already bound to service ${raced.serviceId}`,
          }),
        );
      }
      return yield* Effect.fail(
        new RevokedKeyError({ message: `kid ${input.keyId} has been revoked` }),
      );
    }

    evictServiceKeyCacheEntries({ keyId: input.keyId, serviceId: input.serviceId });
  }).pipe(Effect.withSpan("zap.arc.register_service_key"));

export type RevokeServiceKeyOutcome = "revoked" | "already_revoked" | "unknown";

/**
 * Revokes a registered ARC key in D1 and immediately evicts it from this
 * isolate's public-key cache. Preserves the original `revoked_at` timestamp if
 * already revoked, and never reports revocation unless `revoked_at` is non-null.
 */
export const revokeServiceKey = (
  keyId: string,
): Effect.Effect<RevokeServiceKeyOutcome, ServiceKeyDbError, DbType> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = Math.floor(Date.now() / 1_000);

    const attemptRevoke = () =>
      Effect.tryPromise({
        try: () =>
          db
            .update(serviceAccountKeys)
            .set({ revokedAt: nowSec })
            .where(and(eq(serviceAccountKeys.keyId, keyId), isNull(serviceAccountKeys.revokedAt)))
            .returning({
              keyId: serviceAccountKeys.keyId,
              serviceId: serviceAccountKeys.serviceId,
            }),
        catch: (cause) => new ServiceKeyDbError({ cause }),
      });

    const updated = yield* attemptRevoke();
    if (updated.length > 0) {
      evictSingleKey(updated[0]!.serviceId, keyId);
      return "revoked" as const;
    }

    const existing = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            keyId: serviceAccountKeys.keyId,
            serviceId: serviceAccountKeys.serviceId,
            revokedAt: serviceAccountKeys.revokedAt,
          })
          .from(serviceAccountKeys)
          .where(eq(serviceAccountKeys.keyId, keyId))
          .limit(1),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });

    const row = existing[0];
    if (!row) return "unknown" as const;
    if (row.revokedAt !== null) {
      evictSingleKey(row.serviceId, keyId);
      return "already_revoked" as const;
    }

    const retried = yield* attemptRevoke();
    if (retried.length > 0) {
      evictSingleKey(retried[0]!.serviceId, keyId);
      return "revoked" as const;
    }

    const confirmedRevoked = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ serviceId: serviceAccountKeys.serviceId })
          .from(serviceAccountKeys)
          .where(and(eq(serviceAccountKeys.keyId, keyId), isNotNull(serviceAccountKeys.revokedAt)))
          .limit(1),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });

    if (confirmedRevoked.length > 0) {
      evictSingleKey(confirmedRevoked[0]!.serviceId, keyId);
      return "already_revoked" as const;
    }
    return "unknown" as const;
  }).pipe(Effect.withSpan("zap.arc.revoke_service_key"));

interface ResolvedKeyRow {
  readonly serviceId: string;
  readonly publicKeyJwk: string;
  readonly allowedScopes: string;
  readonly expiresAt: number | null;
  readonly revokedAt: number | null;
}

const queryServiceKeyRow = (
  kid: string,
  issuer: string,
): Effect.Effect<ResolvedKeyRow | null, ServiceKeyDbError, DbType> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            serviceId: serviceAccountKeys.serviceId,
            publicKeyJwk: serviceAccountKeys.publicKeyJwk,
            allowedScopes: serviceAccounts.allowedScopes,
            expiresAt: serviceAccountKeys.expiresAt,
            revokedAt: serviceAccountKeys.revokedAt,
          })
          .from(serviceAccountKeys)
          .innerJoin(serviceAccounts, eq(serviceAccountKeys.serviceId, serviceAccounts.serviceId))
          .where(and(eq(serviceAccountKeys.keyId, kid), eq(serviceAccountKeys.serviceId, issuer)))
          .limit(1),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });
    return rows[0] ?? null;
  }).pipe(Effect.withSpan("zap.arc.resolve_service_key"));

interface ArcCaller {
  readonly iss: string;
  readonly aud: string;
  readonly scope: string;
}

function extractToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const m = authorization.match(/^ARC\s+(\S+)$/i);
  return m ? m[1] : null;
}

function decodeJwtSegment(segment: string): string {
  const padded =
    segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  return atob(padded);
}

function peekJwtPayloadIssuer(parts: readonly string[]): string | null {
  try {
    const payload: unknown = JSON.parse(decodeJwtSegment(parts[1]!));
    if (typeof payload !== "object" || payload === null || !("iss" in payload)) return null;
    return typeof payload.iss === "string" ? payload.iss : null;
  } catch {
    return null;
  }
}

function peekJwtHeaderKid(parts: readonly string[]): string | null {
  try {
    const header: unknown = JSON.parse(decodeJwtSegment(parts[0]!));
    if (typeof header !== "object" || header === null || !("kid" in header)) return null;
    return typeof header.kid === "string" ? header.kid : null;
  } catch {
    return null;
  }
}

async function fetchServiceKeyFromDb(
  kid: string,
  issuer: string,
  run: <A, E>(eff: Effect.Effect<A, E, DbType>) => Promise<A>,
  nowSec: number,
): Promise<LoadedKeyOutcome> {
  let row: ResolvedKeyRow | null;
  try {
    row = await run(
      queryServiceKeyRow(kid, issuer).pipe(
        Effect.tapError((e) =>
          Effect.logError("zap.arc service key lookup failed").pipe(
            Effect.annotateLogs({ tag: e._tag }),
          ),
        ),
      ),
    );
  } catch {
    return { kind: "db_error" };
  }

  if (!row) {
    metricArcPublicKeyCacheMiss("unknown");
    return {
      kind: "negative",
      issuer: "unknown",
      reason: "unknown_issuer",
      ttlSeconds: NEGATIVE_KEY_CACHE_TTL_SECONDS,
    };
  }

  metricArcPublicKeyCacheMiss(row.serviceId);

  if (row.revokedAt !== null) {
    return {
      kind: "negative",
      issuer: row.serviceId,
      reason: "revoked_key",
      ttlSeconds: PUBLIC_KEY_CACHE_TTL_SECONDS,
    };
  }

  if (row.expiresAt !== null && row.expiresAt <= nowSec) {
    return {
      kind: "negative",
      issuer: row.serviceId,
      reason: "revoked_key",
      ttlSeconds: NEGATIVE_KEY_CACHE_TTL_SECONDS,
    };
  }

  let publicKey: CryptoKey;
  try {
    publicKey = await importPublicKeyFromJwk(row.publicKeyJwk);
  } catch {
    return {
      kind: "negative",
      issuer: row.serviceId,
      reason: "unknown_issuer",
      ttlSeconds: NEGATIVE_KEY_CACHE_TTL_SECONDS,
    };
  }

  const allowedScopes = new Set(
    normaliseScopesList(row.allowedScopes).filter((scope) => PERMITTED_INBOUND_SCOPES.has(scope)),
  );
  const cacheExpiresAt =
    row.expiresAt === null
      ? nowSec + PUBLIC_KEY_CACHE_TTL_SECONDS
      : Math.min(nowSec + PUBLIC_KEY_CACHE_TTL_SECONDS, row.expiresAt);
  return {
    kind: "ok",
    entry: {
      issuer: row.serviceId,
      publicKey,
      allowedScopes,
      keyExpiresAt: row.expiresAt,
      cacheExpiresAt,
    },
  };
}

function loadServiceKeyCoalesced(
  key: string,
  kid: string,
  issuer: string,
  run: <A, E>(eff: Effect.Effect<A, E, DbType>) => Promise<A>,
  nowSec: number,
  generation: number,
): Promise<LoadedKeyOutcome> {
  const flightKey = `${generation}\n${key}`;
  const existing = inFlightKeyLoads.get(flightKey);
  if (existing) return existing;
  const load = fetchServiceKeyFromDb(kid, issuer, run, nowSec).finally(() => {
    inFlightKeyLoads.delete(flightKey);
  });
  inFlightKeyLoads.set(flightKey, load);
  return load;
}

/** Optional hooks for `requireArc`. */
export interface RequireArcOptions {
  /** Checked only on a cold cache miss before querying D1. Returns `false` to refuse with 429. */
  readonly checkMissRateLimit?: () => boolean | Promise<boolean>;
}

/**
 * ARC token verification guard for Zap Elysia routes. Routes `iss: "osn-api"`
 * to osn-api's published JWKS and verifies every other registered service
 * against Zap's D1 `service_accounts` / `service_account_keys` tables with a
 * bounded per-isolate O(1) LRU cache, negative cache, and in-flight coalescing.
 */
export async function requireArc(
  authorization: string | undefined,
  set: { status?: number | string },
  run: <A, E>(eff: Effect.Effect<A, E, DbType>) => Promise<A>,
  expectedAudience: string,
  requiredScope: string,
  osnArc: OsnArcVerification,
  options?: RequireArcOptions,
): Promise<ArcCaller | null> {
  const raw = extractToken(authorization);
  if (!raw) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const parts = raw.split(".");
  if (parts.length !== 3) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const iss = peekJwtPayloadIssuer(parts);
  if (iss === OSN_ARC_ISSUER) {
    const verdict = await verifyOsnArcToken(authorization, osnArc, {
      audience: expectedAudience,
      scope: requiredScope,
      allowedScopes: PERMITTED_OSN_SCOPES,
    });
    if (!verdict.ok) {
      set.status = 401;
      return null;
    }
    return { iss: OSN_ARC_ISSUER, aud: expectedAudience, scope: requiredScope };
  }

  const normalisedRequiredScope = requiredScope.toLowerCase();
  if (!PERMITTED_INBOUND_SCOPES.has(normalisedRequiredScope)) {
    metricArcTokenVerification(iss && ISSUER_PATTERN.test(iss) ? iss : "unknown", "scope_denied");
    set.status = 401;
    return null;
  }

  const kid = peekJwtHeaderKid(parts);
  if (
    !iss ||
    !kid ||
    kid.length === 0 ||
    kid.length > MAX_KID_LENGTH ||
    !KID_PATTERN.test(kid) ||
    !ISSUER_PATTERN.test(iss)
  ) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1_000);
  const key = cacheKeyFor(iss, kid);
  let entry = publicKeyCache.get(key);

  if (entry && entry.cacheExpiresAt > nowSec) {
    if (entry.keyExpiresAt !== null && entry.keyExpiresAt <= nowSec) {
      publicKeyCache.delete(key);
      metricArcTokenVerification(entry.issuer, "revoked_key");
      set.status = 401;
      return null;
    }
    if (!entry.allowedScopes.has(normalisedRequiredScope)) {
      metricArcTokenVerification(entry.issuer, "scope_denied");
      set.status = 401;
      return null;
    }
    touchCacheKey(key, entry);
    metricArcPublicKeyCacheHit(entry.issuer);
  } else {
    if (entry) publicKeyCache.delete(key);

    const neg = negativeKeyCache.get(key);
    if (neg && neg.expiresAt > nowSec) {
      negativeKeyCache.delete(key);
      negativeKeyCache.set(key, neg);
      metricArcTokenVerification(neg.issuer, neg.reason);
      set.status = 401;
      return null;
    }
    if (neg) negativeKeyCache.delete(key);

    if (options?.checkMissRateLimit) {
      let allowed: boolean;
      try {
        allowed = await options.checkMissRateLimit();
      } catch {
        allowed = false;
      }
      if (!allowed) {
        set.status = 429;
        return null;
      }
    }

    let generation = publicKeyCacheGeneration;
    let outcome = await loadServiceKeyCoalesced(key, kid, iss, run, nowSec, generation);

    if (publicKeyCacheGeneration !== generation) {
      generation = publicKeyCacheGeneration;
      outcome = await fetchServiceKeyFromDb(kid, iss, run, Math.floor(Date.now() / 1_000));
    }

    if (outcome.kind === "db_error") {
      set.status = 401;
      return null;
    }

    if (outcome.kind === "negative") {
      if (publicKeyCacheGeneration === generation) {
        storeNegativeEntry(key, {
          issuer: outcome.issuer,
          reason: outcome.reason,
          expiresAt: nowSec + outcome.ttlSeconds,
        });
      }
      metricArcTokenVerification(outcome.issuer, outcome.reason);
      set.status = 401;
      return null;
    }

    entry = outcome.entry;
    if (publicKeyCacheGeneration === generation) {
      storeCacheEntry(key, entry);
    }

    if (!entry.allowedScopes.has(normalisedRequiredScope)) {
      metricArcTokenVerification(entry.issuer, "scope_denied");
      set.status = 401;
      return null;
    }
  }

  try {
    const payload: ArcTokenPayload = await verifyArcToken(
      raw,
      entry.publicKey,
      expectedAudience,
      requiredScope,
      entry.issuer,
    );
    if (payload.iss !== entry.issuer) {
      set.status = 401;
      return null;
    }
    return { iss: payload.iss, aud: payload.aud, scope: payload.scope };
  } catch {
    set.status = 401;
    return null;
  }
}
