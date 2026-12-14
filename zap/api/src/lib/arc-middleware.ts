import { verifyArcToken, type ArcTokenPayload } from "@shared/crypto";
import {
  metricArcPublicKeyCacheHit,
  metricArcPublicKeyCacheMiss,
  metricArcTokenVerification,
} from "@shared/crypto/arc-metrics";
import { importPublicKeyFromJwk } from "@shared/crypto/jwk";
import {
  OSN_ARC_ISSUER,
  peekArcIssuer,
  verifyOsnArcToken,
  type OsnArcVerification,
} from "@shared/osn-auth-client/arc";
import { serviceAccountKeys, serviceAccounts } from "@zap/db/schema";
import { Db, type Db as DbType } from "@zap/db/service";
import { and, eq, isNull } from "drizzle-orm";
import { Data, Effect } from "effect";

/** Bounded per-isolate public-key cache TTL (seconds), mirroring osn-api's 5-minute default. */
export const PUBLIC_KEY_CACHE_TTL_SECONDS = 300;
const MAX_PUBLIC_KEY_CACHE_SIZE = 1_000;
const MAX_KID_LENGTH = 128;
const ISSUER_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;

interface CachedKeyEntry {
  readonly issuer: string;
  readonly publicKey: CryptoKey;
  readonly allowedScopes: ReadonlySet<string>;
  readonly keyExpiresAt: number | null;
  readonly cacheExpiresAt: number;
}

const publicKeyCache = new Map<string, CachedKeyEntry>();
const publicKeyAccessOrder = new Map<string, number>();
let publicKeyAccessClock = 0;

const cacheKeyFor = (issuer: string, kid: string): string => `${issuer}\n${kid}`;

function touchCacheKey(key: string): void {
  publicKeyAccessOrder.set(key, ++publicKeyAccessClock);
}

function deleteCacheKey(key: string): void {
  publicKeyCache.delete(key);
  publicKeyAccessOrder.delete(key);
}

function evictServiceKeyCacheEntries(target: { keyId?: string; serviceId?: string }): void {
  const servicePrefix = target.serviceId !== undefined ? `${target.serviceId}\n` : null;
  const kidSuffix = target.keyId !== undefined ? `\n${target.keyId}` : null;
  for (const key of publicKeyCache.keys()) {
    if (
      (servicePrefix !== null && key.startsWith(servicePrefix)) ||
      (kidSuffix !== null && key.endsWith(kidSuffix))
    ) {
      deleteCacheKey(key);
    }
  }
}

function storeCacheEntry(key: string, entry: CachedKeyEntry): void {
  if (!publicKeyCache.has(key) && publicKeyCache.size >= MAX_PUBLIC_KEY_CACHE_SIZE) {
    let lruKey: string | undefined;
    let lruRank = Infinity;
    for (const [candidate, rank] of publicKeyAccessOrder) {
      if (rank < lruRank) {
        lruRank = rank;
        lruKey = candidate;
      }
    }
    if (lruKey !== undefined) deleteCacheKey(lruKey);
  }
  publicKeyCache.set(key, entry);
  touchCacheKey(key);
}

/** Clears the isolate-local ARC public-key cache (tests only). */
export function _resetServiceKeyCacheForTests(): void {
  publicKeyCache.clear();
  publicKeyAccessOrder.clear();
  publicKeyAccessClock = 0;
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

/** Raised when a registration attempts to reuse an already-revoked key ID. */
export class RevokedKeyError extends Data.TaggedError("RevokedKeyError")<{
  readonly message: string;
}> {}

/** Raised when a supplied JWK is malformed or contains private key material. */
export class InvalidPublicKeyError extends Data.TaggedError("InvalidPublicKeyError")<{
  readonly message: string;
}> {}

/** Raised when a registration supplies no valid scopes after normalisation. */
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

/**
 * Persists an inbound ARC service account and public key in D1 and evicts any
 * stale entries for the service or key ID from this isolate's cache.
 */
export const registerServiceKey = (
  input: RegisterServiceKeyInput,
): Effect.Effect<
  void,
  | ReservedServiceIdError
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

    const scopes = normaliseScopesList(input.allowedScopes);
    if (scopes.length === 0) {
      return yield* Effect.fail(
        new InvalidScopesError({ message: "At least one scope is required" }),
      );
    }

    yield* Effect.tryPromise({
      try: () => importPublicKeyFromJwk(input.publicKeyJwk),
      catch: (err) =>
        new InvalidPublicKeyError({
          message: err instanceof Error ? err.message : "Invalid public key JWK",
        }),
    });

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

    yield* Effect.tryPromise({
      try: () =>
        db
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
          }),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });

    const written = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(serviceAccountKeys)
          .values({
            keyId: input.keyId,
            serviceId: input.serviceId,
            publicKeyJwk: input.publicKeyJwk,
            registeredAt: now,
            expiresAt: input.expiresAt ?? null,
            revokedAt: null,
          })
          .onConflictDoUpdate({
            target: serviceAccountKeys.keyId,
            set: {
              publicKeyJwk: input.publicKeyJwk,
              expiresAt: input.expiresAt ?? null,
            },
            setWhere: and(
              eq(serviceAccountKeys.serviceId, input.serviceId),
              isNull(serviceAccountKeys.revokedAt),
            ),
          })
          .returning({ keyId: serviceAccountKeys.keyId }),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });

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
 * already revoked.
 */
export const revokeServiceKey = (
  keyId: string,
): Effect.Effect<RevokeServiceKeyOutcome, ServiceKeyDbError, DbType> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = Math.floor(Date.now() / 1_000);
    const updated = yield* Effect.tryPromise({
      try: () =>
        db
          .update(serviceAccountKeys)
          .set({ revokedAt: nowSec })
          .where(and(eq(serviceAccountKeys.keyId, keyId), isNull(serviceAccountKeys.revokedAt)))
          .returning({ keyId: serviceAccountKeys.keyId }),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });
    if (updated.length > 0) {
      evictServiceKeyCacheEntries({ keyId });
      return "revoked" as const;
    }
    const existing = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ keyId: serviceAccountKeys.keyId })
          .from(serviceAccountKeys)
          .where(eq(serviceAccountKeys.keyId, keyId))
          .limit(1),
      catch: (cause) => new ServiceKeyDbError({ cause }),
    });
    if (existing.length > 0) {
      evictServiceKeyCacheEntries({ keyId });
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
  const m = authorization.match(/^ARC\s+(.+)$/i);
  return m ? m[1] : null;
}

function decodeJwtSegment(segment: string): string {
  const padded =
    segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  return atob(padded);
}

function peekHeaderAndIssuer(token: string): { kid: string; iss: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const header: unknown = JSON.parse(decodeJwtSegment(parts[0]!));
    if (typeof header !== "object" || header === null || !("kid" in header)) return null;
    if (typeof header.kid !== "string") return null;
    const payload: unknown = JSON.parse(decodeJwtSegment(parts[1]!));
    if (typeof payload !== "object" || payload === null || !("iss" in payload)) return null;
    if (typeof payload.iss !== "string") return null;
    return { kid: header.kid, iss: payload.iss };
  } catch {
    return null;
  }
}

/** Every scope Zap lets osn-api use: the account export and the account deletion. */
export const PERMITTED_OSN_SCOPES: ReadonlySet<string> = new Set([
  "account:export",
  "account:erase",
  "account:deletion-preview",
]);

/**
 * ARC token verification guard for Zap Elysia routes. Routes `iss: "osn-api"`
 * to osn-api's published JWKS and verifies every other registered service
 * against Zap's D1 `service_accounts` / `service_account_keys` tables with a
 * bounded per-isolate LRU cache.
 */
export async function requireArc(
  authorization: string | undefined,
  set: { status?: number | string },
  run: <A, E>(eff: Effect.Effect<A, E, DbType>) => Promise<A>,
  expectedAudience: string,
  requiredScope: string,
  osnArc: OsnArcVerification,
): Promise<ArcCaller | null> {
  if (peekArcIssuer(authorization) === OSN_ARC_ISSUER) {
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

  const raw = extractToken(authorization);
  if (!raw) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const peeked = peekHeaderAndIssuer(raw);
  if (
    !peeked ||
    peeked.kid.length === 0 ||
    peeked.kid.length > MAX_KID_LENGTH ||
    !ISSUER_PATTERN.test(peeked.iss)
  ) {
    metricArcTokenVerification("unknown", "malformed");
    set.status = 401;
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1_000);
  const key = cacheKeyFor(peeked.iss, peeked.kid);
  let entry = publicKeyCache.get(key);

  if (entry && entry.cacheExpiresAt > nowSec) {
    if (entry.keyExpiresAt !== null && entry.keyExpiresAt <= nowSec) {
      deleteCacheKey(key);
      metricArcTokenVerification(entry.issuer, "revoked_key");
      set.status = 401;
      return null;
    }
    if (!entry.allowedScopes.has(requiredScope.toLowerCase())) {
      metricArcTokenVerification(entry.issuer, "scope_denied");
      set.status = 401;
      return null;
    }
    touchCacheKey(key);
    metricArcPublicKeyCacheHit(entry.issuer);
  } else {
    if (entry) deleteCacheKey(key);
    let row: ResolvedKeyRow | null;
    try {
      row = await run(
        queryServiceKeyRow(peeked.kid, peeked.iss).pipe(
          Effect.tapError((e) =>
            Effect.logError("zap.arc service key lookup failed").pipe(
              Effect.annotateLogs({ tag: e._tag }),
            ),
          ),
        ),
      );
    } catch {
      set.status = 401;
      return null;
    }

    if (!row) {
      metricArcPublicKeyCacheMiss("unknown");
      metricArcTokenVerification("unknown", "unknown_issuer");
      set.status = 401;
      return null;
    }

    metricArcPublicKeyCacheMiss(row.serviceId);

    if (row.revokedAt !== null || (row.expiresAt !== null && row.expiresAt <= nowSec)) {
      metricArcTokenVerification(row.serviceId, "revoked_key");
      set.status = 401;
      return null;
    }

    let publicKey: CryptoKey;
    try {
      publicKey = await importPublicKeyFromJwk(row.publicKeyJwk);
    } catch {
      metricArcTokenVerification(row.serviceId, "unknown_issuer");
      set.status = 401;
      return null;
    }

    const allowedScopes = new Set(normaliseScopesList(row.allowedScopes));
    const cacheExpiresAt =
      row.expiresAt === null
        ? nowSec + PUBLIC_KEY_CACHE_TTL_SECONDS
        : Math.min(nowSec + PUBLIC_KEY_CACHE_TTL_SECONDS, row.expiresAt);
    entry = {
      issuer: row.serviceId,
      publicKey,
      allowedScopes,
      keyExpiresAt: row.expiresAt,
      cacheExpiresAt,
    };
    storeCacheEntry(key, entry);

    if (!entry.allowedScopes.has(requiredScope.toLowerCase())) {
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

/**
 * Scopes a registered key may hold: `chat:c2b` lets a trusted service
 * (cire-api) provision consumer-to-business chats and CRUD their
 * server-visible messages via `/internal/chats*`. osn-api's scopes are
 * {@link PERMITTED_OSN_SCOPES}, through its published keys.
 */
export const PERMITTED_INBOUND_SCOPES = new Set(["chat:c2b"]);
