import {
  accounts,
  blocks,
  connections,
  serviceAccounts,
  serviceAccountKeys,
  users,
} from "@osn/db/schema";
import { Db, DbLive } from "@osn/db/service";
import {
  evictPublicKeyCacheEntry,
  importPublicKeyFromJwk,
  PUBLIC_KEY_CACHE_TTL_SECONDS,
} from "@shared/crypto";
import { jsonEachIn } from "@shared/db-utils";
import { handlePrefixRange, likeContains, normaliseHandleQuery } from "@shared/db-utils/search";
import { and, asc, exists, gt, gte, inArray, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { requireArc } from "../lib/arc-middleware";
import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { now, toDbDate, toEpochSeconds } from "../lib/clock";
import { errorClasses } from "../lib/error-classes";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { makeSafeError } from "../lib/safe-error";
import { createGraphService } from "../services/graph";

const AUDIENCE = "osn-api";
const SCOPE_GRAPH_READ = "graph:read";
const SCOPE_RESOLVE_ACCOUNT = "graph:resolve-account";
const MAX_BATCH_PROFILE_IDS = 200;
const MIN_SEARCH_PREFIX = 2;
const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 10;
const requesterBlocked = alias(blocks, "requester_blocked");
const blockedRequester = alias(blocks, "blocked_requester");
const MAX_CONNECTION_QUERY_LEN = 64;
const MAIN_PROFILE_CALLER = "cire-api";
const PERMITTED_SCOPES = new Set([
  "graph:read",
  "graph:resolve-account",
  "account:erase",
  "step-up:verify",
  "app-enrollment:write",
  "org:read",
  "account:email-read",
]);

const safeError = makeSafeError(["GraphError", "NotFoundError"]);

function normaliseHandle(raw: string): string | null {
  const stripped = normaliseHandleQuery(raw);
  return stripped.length > 0 ? stripped : null;
}

const refuseWithoutServiceSecret = (
  secret: string | undefined,
  authorization: string | undefined,
  set: { status?: number | string },
): { error: string } | null =>
  refuseWithoutBearerSecret(
    secret,
    authorization,
    set,
    "Service registration is disabled on this instance",
  );

type ScopeRenewal = "renewed" | "unknown_service" | "no_live_key";

const renewServiceScopes = (
  serviceId: string,
  scopes: readonly string[],
): Effect.Effect<ScopeRenewal, Error, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const at = now();
    const nowSecs = toEpochSeconds(at);
    const renewed = yield* Effect.tryPromise({
      try: () =>
        db
          .update(serviceAccounts)
          .set({ allowedScopes: scopes.join(","), updatedAt: toDbDate(at) })
          .where(
            and(
              eq(serviceAccounts.serviceId, serviceId),
              exists(
                db
                  .select({ keyId: serviceAccountKeys.keyId })
                  .from(serviceAccountKeys)
                  .where(
                    and(
                      eq(serviceAccountKeys.serviceId, serviceId),
                      isNull(serviceAccountKeys.revokedAt),
                      or(
                        isNull(serviceAccountKeys.expiresAt),
                        gt(serviceAccountKeys.expiresAt, nowSecs),
                      ),
                    ),
                  ),
              ),
            ),
          )
          .returning({ serviceId: serviceAccounts.serviceId }),
      catch: (cause) => new Error("DB error renewing service scopes", { cause }),
    });
    if (renewed.length > 0) {
      yield* Effect.logInfo("ARC service scopes renewed").pipe(
        Effect.annotateLogs({ service_id: serviceId, scopes: scopes.join(",") }),
      );
      return "renewed" as const;
    }
    const known = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ serviceId: serviceAccounts.serviceId })
          .from(serviceAccounts)
          .where(eq(serviceAccounts.serviceId, serviceId))
          .limit(1),
      catch: (cause) => new Error("DB error reading service_accounts", { cause }),
    });
    const reason = known.length > 0 ? ("no_live_key" as const) : ("unknown_service" as const);
    yield* Effect.logWarning("ARC service scopes renewal refused").pipe(
      Effect.annotateLogs({ service_id: serviceId, reason }),
    );
    return reason;
  }).pipe(
    Effect.withSpan("arc.service_scopes.renew", { attributes: { "arc.service_id": serviceId } }),
  );

/**
 * Creates the `/graph/internal/*` route group for service-to-service calls.
 *
 * All routes require `Authorization: ARC <token>` with `graph:read` scope
 * and audience `"osn-api"`. These are read-only endpoints consumed by
 * other OSN services (e.g. Pulse API via the graphBridge).
 *
 * @param dbLayer - Effect Layer providing Db (defaults to DbLive)
 */
export function createInternalGraphRoutes(
  dbLayer: Layer.Layer<Db> = DbLive,
  runtime?: AppRuntime,
  internalServiceSecret: string | undefined = process.env.INTERNAL_SERVICE_SECRET,
  loggerLayer: Layer.Layer<never> = Layer.empty,
) {
  const graph = createGraphService();

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  const failed = async (
    e: unknown,
    set: { status?: number | string },
    route: string,
    annotations: Record<string, string> = {},
  ): Promise<{ error: string }> => {
    set.status = 500;
    await run(
      Effect.suspend(() =>
        Effect.logError("graph internal route failed").pipe(
          Effect.annotateLogs({ route, ...errorClasses(e), ...annotations }),
        ),
      ),
    ).catch(() => undefined);
    return { error: safeError(e) };
  };

  return (
    new Elysia({ prefix: "/graph/internal" })
      .get(
        "/either-blocked",
        {
          query: t.Object({
            profileA: t.String({ minLength: 1 }),
            profileB: t.String({ minLength: 1 }),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          try {
            const blocked = await run(graph.eitherBlocked(query.profileA, query.profileB));
            return { blocked };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .get(
        "/connection-status",
        {
          query: t.Object({
            viewerId: t.String({ minLength: 1 }),
            targetId: t.String({ minLength: 1 }),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          try {
            const status = await run(graph.getConnectionStatus(query.viewerId, query.targetId));
            return { status };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .get(
        "/connections",
        {
          query: t.Object({
            profileId: t.String({ minLength: 1 }),
            limit: t.Optional(t.String()),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          const limit = query.limit ? parseInt(query.limit, 10) : undefined;

          try {
            const list = await run(
              graph.listConnections(query.profileId, {
                limit: Number.isFinite(limit) ? limit : undefined,
              }),
            );
            return { connectionIds: list.map((c) => c.profile.id) };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .post(
        "/register-service",
        {
          body: t.Object({
            serviceId: t.String({ minLength: 1 }),
            keyId: t.String({ minLength: 1 }),
            publicKeyJwk: t.String({ minLength: 1 }),
            allowedScopes: t.String({ minLength: 1 }),
            expiresAt: t.Optional(t.Number()),
          }),
        },
        async ({ body, headers, set, route, path }) => {
          const refused = refuseWithoutServiceSecret(
            internalServiceSecret,
            headers["authorization"],
            set,
          );
          if (refused) return refused;
          const requestedScopes = body.allowedScopes
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          const invalidScopes = requestedScopes.filter((s) => !PERMITTED_SCOPES.has(s));
          if (invalidScopes.length > 0) {
            set.status = 400;
            return { error: `Unknown scopes: ${invalidScopes.join(", ")}` };
          }
          try {
            await importPublicKeyFromJwk(body.publicKeyJwk);
          } catch {
            set.status = 400;
            return { error: "Invalid public key JWK" };
          }
          try {
            const ts = toDbDate(now());
            const readKey = () =>
              run(
                Effect.gen(function* () {
                  const { db } = yield* Db;
                  const rows = yield* Effect.tryPromise({
                    try: () =>
                      db
                        .select({
                          serviceId: serviceAccountKeys.serviceId,
                          revokedAt: serviceAccountKeys.revokedAt,
                        })
                        .from(serviceAccountKeys)
                        .where(eq(serviceAccountKeys.keyId, body.keyId))
                        .limit(1),
                    catch: (cause) =>
                      new Error("DB error checking service_account_keys", { cause }),
                  });
                  return rows[0] ?? null;
                }),
              );
            const refusal = (key: Awaited<ReturnType<typeof readKey>>) => {
              if (key && key.serviceId !== body.serviceId) return "kid_serviceid_mismatch";
              if (key && key.revokedAt !== null) return "kid_revoked";
              return null;
            };
            const keyRefusal = refusal(await readKey());
            if (keyRefusal) {
              set.status = 409;
              return { error: keyRefusal };
            }
            const written = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                yield* Effect.tryPromise({
                  try: () =>
                    db
                      .insert(serviceAccounts)
                      .values({
                        serviceId: body.serviceId,
                        allowedScopes: body.allowedScopes,
                        createdAt: ts,
                        updatedAt: ts,
                      })
                      .onConflictDoUpdate({
                        target: serviceAccounts.serviceId,
                        set: { allowedScopes: body.allowedScopes, updatedAt: ts },
                      }),
                  catch: (cause) => new Error("DB error upserting service_accounts", { cause }),
                });
                const keys = yield* Effect.tryPromise({
                  try: () =>
                    db
                      .insert(serviceAccountKeys)
                      .values({
                        keyId: body.keyId,
                        serviceId: body.serviceId,
                        publicKeyJwk: body.publicKeyJwk,
                        registeredAt: ts,
                        expiresAt: body.expiresAt ?? null,
                        revokedAt: null,
                      })
                      .onConflictDoUpdate({
                        target: serviceAccountKeys.keyId,
                        set: {
                          publicKeyJwk: body.publicKeyJwk,
                          expiresAt: body.expiresAt ?? null,
                        },
                        setWhere: and(
                          eq(serviceAccountKeys.serviceId, body.serviceId),
                          isNull(serviceAccountKeys.revokedAt),
                        ),
                      })
                      .returning({ keyId: serviceAccountKeys.keyId }),
                  catch: (cause) => new Error("DB error upserting service_account_keys", { cause }),
                });
                return keys.length > 0;
              }),
            );
            if (!written) {
              set.status = 409;
              return { error: refusal(await readKey()) ?? "kid_revoked" };
            }
            return { ok: true };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .delete(
        "/service-keys/:keyId",
        {
          params: t.Object({ keyId: t.String({ minLength: 1 }) }),
        },
        async ({ params, headers, set, route, path }) => {
          const refused = refuseWithoutServiceSecret(
            internalServiceSecret,
            headers["authorization"],
            set,
          );
          if (refused) return refused;
          try {
            const nowSecs = toEpochSeconds(now());
            const outcome = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                const revoked = yield* Effect.tryPromise({
                  try: () =>
                    db
                      .update(serviceAccountKeys)
                      .set({ revokedAt: nowSecs })
                      .where(
                        and(
                          eq(serviceAccountKeys.keyId, params.keyId),
                          isNull(serviceAccountKeys.revokedAt),
                        ),
                      )
                      .returning({ keyId: serviceAccountKeys.keyId }),
                  catch: (cause) => new Error("DB error revoking key", { cause }),
                });
                if (revoked.length > 0) return "revoked" as const;
                const known = yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({ keyId: serviceAccountKeys.keyId })
                      .from(serviceAccountKeys)
                      .where(eq(serviceAccountKeys.keyId, params.keyId))
                      .limit(1),
                  catch: (cause) => new Error("DB error reading key", { cause }),
                });
                return known.length > 0 ? ("already_revoked" as const) : ("unknown" as const);
              }),
            );
            if (outcome === "unknown") {
              set.status = 404;
              return { error: "Key not found" };
            }
            evictPublicKeyCacheEntry(params.keyId);
            return outcome === "already_revoked"
              ? { ok: true, alreadyRevoked: true }
              : { ok: true };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .put(
        "/service-scopes/:serviceId",
        {
          params: t.Object({ serviceId: t.String({ minLength: 1 }) }),
          body: t.Object({
            scopes: t.Array(t.String({ minLength: 1 }), {
              minItems: 1,
              maxItems: PERMITTED_SCOPES.size,
              uniqueItems: true,
            }),
          }),
        },
        async ({ params, body, headers, set, route, path }) => {
          const refused = refuseWithoutServiceSecret(
            internalServiceSecret,
            headers["authorization"],
            set,
          );
          if (refused) return refused;
          const invalidScopes = body.scopes.filter((s) => !PERMITTED_SCOPES.has(s));
          if (invalidScopes.length > 0) {
            set.status = 400;
            return { error: `Unknown scopes: ${invalidScopes.join(", ")}` };
          }
          try {
            const outcome = await run(renewServiceScopes(params.serviceId, body.scopes));
            if (outcome === "unknown_service") {
              set.status = 404;
              return { error: outcome };
            }
            if (outcome === "no_live_key") {
              set.status = 409;
              return { error: outcome };
            }
            return {
              ok: true as const,
              scopes: body.scopes,
              staleForUpToSeconds: PUBLIC_KEY_CACHE_TTL_SECONDS,
            };
          } catch (e) {
            return failed(e, set, route ?? path, { service_id: params.serviceId });
          }
        },
      )
      .get(
        "/profile-account",
        {
          query: t.Object({
            profileId: t.String({ minLength: 1 }),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_RESOLVE_ACCOUNT,
          );
          if (!caller) return { error: "Unauthorized" };

          try {
            const rows = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                return yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({ accountId: users.accountId })
                      .from(users)
                      .innerJoin(accounts, eq(users.accountId, accounts.id))
                      .where(and(eq(users.id, query.profileId), isNull(accounts.deletedAt)))
                      .limit(1),
                  catch: (cause) => new Error("DB query failed", { cause }),
                });
              }),
            );
            const row = rows[0];
            if (!row) {
              set.status = 404;
              return { error: "Profile not found" };
            }
            return { accountId: row.accountId };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .get(
        "/profile-by-handle",
        {
          query: t.Object({
            handle: t.String({ minLength: 1, maxLength: 64 }),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          const handle = normaliseHandle(query.handle);
          if (!handle) {
            set.status = 404;
            return { error: "Profile not found" };
          }

          try {
            const rows = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                return yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({
                        id: users.id,
                        handle: users.handle,
                        displayName: users.displayName,
                        isMain: users.isDefault,
                      })
                      .from(users)
                      .innerJoin(accounts, eq(users.accountId, accounts.id))
                      .where(and(eq(users.handle, handle), isNull(accounts.deletedAt)))
                      .limit(1),
                  catch: (cause) => new Error("DB query failed", { cause }),
                });
              }),
            );
            const row = rows[0];
            if (!row) {
              set.status = 404;
              return { error: "Profile not found" };
            }
            const profile = {
              profileId: row.id,
              handle: row.handle,
              displayName: row.displayName,
            };
            return caller.iss === MAIN_PROFILE_CALLER
              ? { ...profile, isMain: row.isMain }
              : profile;
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      // WARNING: ARC proves the calling service, not its user; a caller must send its own user's token sub as requesterId, never a client's value.
      .get(
        "/profile-search",
        {
          query: t.Object({
            prefix: t.String({ minLength: 1, maxLength: 64 }),
            limit: t.Optional(t.String()),
            requesterId: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          const prefix = normaliseHandle(query.prefix);
          if (!prefix || prefix.length < MIN_SEARCH_PREFIX) {
            return { profiles: [] };
          }

          const parsedLimit = query.limit ? parseInt(query.limit, 10) : DEFAULT_SEARCH_LIMIT;
          const limit =
            Number.isFinite(parsedLimit) && parsedLimit > 0
              ? Math.min(parsedLimit, MAX_SEARCH_LIMIT)
              : DEFAULT_SEARCH_LIMIT;

          const range = handlePrefixRange(prefix);
          if (!range) return { profiles: [] };

          const requesterId = query.requesterId;

          try {
            const rows = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                const matches = db
                  .select({
                    id: users.id,
                    handle: users.handle,
                    displayName: users.displayName,
                    avatarUrl: users.avatarUrl,
                  })
                  .from(users)
                  .innerJoin(accounts, eq(users.accountId, accounts.id));
                const inRange = and(
                  gte(users.handle, range.lower),
                  lt(users.handle, range.upper),
                  isNull(accounts.deletedAt),
                  caller.iss === MAIN_PROFILE_CALLER ? eq(users.isDefault, true) : undefined,
                );
                return yield* Effect.tryPromise({
                  try: () =>
                    requesterId
                      ? matches
                          .leftJoin(
                            requesterBlocked,
                            and(
                              eq(requesterBlocked.blockerId, requesterId),
                              eq(requesterBlocked.blockedId, users.id),
                            ),
                          )
                          .leftJoin(
                            blockedRequester,
                            and(
                              eq(blockedRequester.blockerId, users.id),
                              eq(blockedRequester.blockedId, requesterId),
                            ),
                          )
                          .where(
                            and(
                              inRange,
                              ne(users.id, requesterId),
                              isNull(requesterBlocked.id),
                              isNull(blockedRequester.id),
                            ),
                          )
                          .orderBy(asc(users.handle))
                          .limit(limit)
                      : matches.where(inRange).orderBy(asc(users.handle)).limit(limit),
                  catch: (cause) => new Error("DB query failed", { cause }),
                });
              }),
            );
            return { profiles: rows };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      // WARNING: ARC proves the calling service, not its user; a caller must send its own user's token sub as profileId, never a client's value.
      .get(
        "/connection-search",
        {
          query: t.Object({
            profileId: t.String({ minLength: 1 }),
            q: t.Optional(t.String({ maxLength: 256 })),
            limit: t.Optional(t.String()),
          }),
        },
        async ({ query, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          const viewerId = query.profileId;

          const parsedLimit = query.limit ? parseInt(query.limit, 10) : DEFAULT_SEARCH_LIMIT;
          const limit =
            Number.isFinite(parsedLimit) && parsedLimit > 0
              ? Math.min(parsedLimit, MAX_SEARCH_LIMIT)
              : DEFAULT_SEARCH_LIMIT;

          const fragment = normaliseHandleQuery(query.q ?? "");
          if (fragment.length > MAX_CONNECTION_QUERY_LEN) {
            return { profiles: [] };
          }
          const range = handlePrefixRange(fragment);
          const namePattern = likeContains(fragment);

          try {
            const rows = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                return yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({
                        id: users.id,
                        handle: users.handle,
                        displayName: users.displayName,
                        avatarUrl: users.avatarUrl,
                      })
                      .from(connections)
                      .innerJoin(
                        users,
                        or(
                          and(
                            eq(connections.requesterId, viewerId),
                            eq(users.id, connections.addresseeId),
                          ),
                          and(
                            eq(connections.addresseeId, viewerId),
                            eq(users.id, connections.requesterId),
                          ),
                        ),
                      )
                      .innerJoin(accounts, eq(users.accountId, accounts.id))
                      .where(
                        and(
                          eq(connections.status, "accepted"),
                          isNull(accounts.deletedAt),
                          caller.iss === MAIN_PROFILE_CALLER
                            ? eq(users.isDefault, true)
                            : undefined,
                          fragment.length > 0
                            ? or(
                                range
                                  ? and(
                                      gte(users.handle, range.lower),
                                      lt(users.handle, range.upper),
                                    )
                                  : undefined,
                                sql`${users.displayName} LIKE ${namePattern} ESCAPE '\\'`,
                              )
                            : undefined,
                        ),
                      )
                      .orderBy(asc(users.handle))
                      .limit(limit),
                  catch: (cause) => new Error("DB query failed", { cause }),
                });
              }),
            );
            return { profiles: rows };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
      .post(
        "/profile-displays",
        {
          body: t.Object({
            profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_BATCH_PROFILE_IDS }),
          }),
        },
        async ({ body, headers, set, route, path }) => {
          const caller = await requireArc(
            headers.authorization,
            set,
            run,
            AUDIENCE,
            SCOPE_GRAPH_READ,
          );
          if (!caller) return { error: "Unauthorized" };

          try {
            if (body.profileIds.length === 0) return { profiles: [] };

            const rows = await run(
              Effect.gen(function* () {
                const { db } = yield* Db;
                return yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({
                        id: users.id,
                        handle: users.handle,
                        displayName: users.displayName,
                        avatarUrl: users.avatarUrl,
                      })
                      .from(users)
                      .where(inArray(users.id, jsonEachIn(body.profileIds))),
                  catch: (cause) => new Error("DB query failed", { cause }),
                });
              }),
            );

            return { profiles: rows };
          } catch (e) {
            return failed(e, set, route ?? path);
          }
        },
      )
  );
}
