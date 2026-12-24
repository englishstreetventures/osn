import { jsonEachIn } from "@shared/db-utils";
import {
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { OsnArcVerification } from "@shared/osn-auth-client/arc";
import {
  clientNetwork,
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { chatMembers, chats, messages } from "@zap/db/schema";
import { DbLive, Db, type Db as DbType } from "@zap/db/service";
import { and, desc, eq, inArray, isNotNull, lte, or } from "drizzle-orm";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import {
  PERMITTED_INBOUND_SCOPES,
  registerServiceKey,
  requireArc,
  revokeServiceKey,
} from "../lib/arc-middleware";
import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { isNonLocalEnv } from "../lib/cors-config";
import { instrumentDeletionRecords } from "../lib/deletion-records";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { MAX_CHAT_MEMBERS, MAX_EXPORT_PROFILE_IDS, MESSAGE_KEY_PATTERN } from "../lib/limits";
import { metricInternalRateLimited, type ZapInternalRateLimitedEndpoint } from "../metrics";
import { purgeAccount } from "../services/accountErasure";
import { addC2bMember, provisionC2bChat } from "../services/chats";
import { sendC2bMessage, listC2bMessages } from "../services/messages";
import { createDefaultZapRateLimiters, type ZapRateLimiters } from "./chats";

const ProfileId = t.String({ minLength: 1, maxLength: 50 });

const AUDIENCE = "zap-api";
const SCOPE_ACCOUNT_EXPORT = "account:export";
const SCOPE_ACCOUNT_ERASE = "account:erase";
const SCOPE_DELETION_PREVIEW = "account:deletion-preview";
const MAX_EXPORT_C2B_MESSAGES = 5_000;
const INTERNAL_SERVICE_SECRET_MIN_LENGTH = 32;

interface ExportChatMemberRecord {
  readonly chatId: string;
  readonly role: string;
  readonly joinedAt: string | null;
}

const loadChatMemberships = (
  profileIds: readonly string[],
): Effect.Effect<ExportChatMemberRecord[], never, DbType> =>
  Effect.gen(function* () {
    if (profileIds.length === 0) return [];
    const { db } = yield* Db;
    const rows = yield* Effect.promise(
      (): Promise<{ chatId: string; role: string; joinedAt: Date | null }[]> =>
        db
          .select({
            chatId: chatMembers.chatId,
            role: chatMembers.role,
            joinedAt: chatMembers.joinedAt,
          })
          .from(chatMembers)
          .where(inArray(chatMembers.profileId, jsonEachIn(profileIds))) as Promise<
          { chatId: string; role: string; joinedAt: Date | null }[]
        >,
    );
    return rows.map((r) => ({
      chatId: r.chatId,
      role: r.role,
      joinedAt: r.joinedAt ? r.joinedAt.toISOString() : null,
    }));
  }).pipe(Effect.withSpan("zap.internal.account_export"));

interface ExportC2bMessageRecord {
  readonly chatId: string;
  readonly body: string;
  readonly createdAt: string;
}

const loadC2bMessages = (
  profileIds: readonly string[],
): Effect.Effect<ExportC2bMessageRecord[], never, DbType> =>
  Effect.gen(function* () {
    if (profileIds.length === 0) return [];
    const { db } = yield* Db;
    const msgRows = yield* Effect.promise(
      (): Promise<{ chatId: string; body: string; createdAt: Date }[]> =>
        db
          .select({
            chatId: messages.chatId,
            body: messages.body,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(chatMembers, eq(chatMembers.chatId, messages.chatId))
          .innerJoin(chats, and(eq(chats.id, messages.chatId), eq(chats.class, "c2b")))
          .where(
            and(
              inArray(chatMembers.profileId, jsonEachIn(profileIds)),
              isNotNull(messages.body),
              or(
                eq(messages.senderProfileId, chatMembers.profileId),
                lte(chatMembers.joinedAt, chats.createdAt),
              ),
            ),
          )
          .groupBy(messages.id)
          .orderBy(desc(messages.createdAt))
          .limit(MAX_EXPORT_C2B_MESSAGES) as Promise<
          { chatId: string; body: string; createdAt: Date }[]
        >,
    );
    return msgRows.map((r) => ({
      chatId: r.chatId,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
    }));
  }).pipe(Effect.withSpan("zap.internal.account_export_c2b_messages"));

/**
 * Internal zap-api endpoints — ARC-gated (osn-api's account export and
 * account deletion, cire-api's consumer-to-business chats) and
 * shared-secret-gated (register-service / service-keys/:keyId revoke).
 */
export const createInternalRoutes = (
  dbLayer: Layer.Layer<DbType> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  deletionRecords: DeletionRecordStore = missingDeletionRecordStore(),
  rateLimiters: Pick<
    ZapRateLimiters,
    "registerService" | "revokeServiceKey" | "arcKeyMiss"
  > = createDefaultZapRateLimiters(),
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = { trustCloudflare: true },
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const runDb = <A, E>(eff: Effect.Effect<A, E, DbType>): Promise<A> => runtime.runPromise(eff);
  const records = instrumentDeletionRecords(deletionRecords);
  const osnArc = (): OsnArcVerification => ({
    osnIssuer: verification.issuer,
    kidSecret: process.env.OSN_ARC_KID_SECRET,
  });

  const checkRateLimit = async (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
    endpoint: ZapInternalRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<boolean> => {
    const ip = getClientIp(headers, {
      ...clientIpConfig,
      socketIp: server?.requestIP?.(request)?.address ?? null,
    });
    if (isUnresolvedIp(ip)) {
      metricInternalRateLimited(endpoint);
      return false;
    }
    let allowed: boolean;
    try {
      allowed = await limiter.check(clientNetwork(ip));
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricInternalRateLimited(endpoint);
      return false;
    }
    return true;
  };

  const checkArcMissRateLimit = (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
  ) => {
    return async (): Promise<boolean> => {
      const ip = getClientIp(headers, {
        ...clientIpConfig,
        socketIp: server?.requestIP?.(request)?.address ?? null,
      });
      const bucket = isUnresolvedIp(ip) ? "unresolved" : clientNetwork(ip);
      let allowed: boolean;
      try {
        allowed = await rateLimiters.arcKeyMiss.check(bucket);
      } catch {
        allowed = false;
      }
      if (!allowed) {
        metricInternalRateLimited("arc_key_miss");
        return false;
      }
      return true;
    };
  };

  const serviceSecretMinLength = (): number =>
    isNonLocalEnv(process.env) || process.env.NODE_ENV === "production"
      ? INTERNAL_SERVICE_SECRET_MIN_LENGTH
      : 1;

  return new Elysia({ prefix: "/internal" })
    .post(
      "/register-service",
      {
        body: t.Object({
          serviceId: t.String({
            minLength: 2,
            maxLength: 31,
            pattern: "^[a-z][a-z0-9-]{1,30}$",
          }),
          keyId: t.String({ minLength: 1, maxLength: 128 }),
          publicKeyJwk: t.String({ minLength: 2, maxLength: 8192 }),
          allowedScopes: t.String({ minLength: 1, maxLength: 256 }),
          expiresAt: t.Optional(t.Integer({ minimum: 0 })),
        }),
      },
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        if (
          !(await checkRateLimit(
            headers,
            server,
            request,
            "register_service",
            rateLimiters.registerService,
          ))
        ) {
          set.status = 429;
          return { error: "Too many requests" };
        }
        const refused = refuseWithoutBearerSecret(
          process.env.INTERNAL_SERVICE_SECRET,
          headers["authorization"],
          set,
          "Service registration is disabled on this instance",
          serviceSecretMinLength(),
        );
        if (refused) return refused;

        const requestedScopes = body.allowedScopes
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (requestedScopes.length === 0) {
          set.status = 400;
          return { error: "At least one scope is required" };
        }
        const invalid = requestedScopes.filter((s) => !PERMITTED_INBOUND_SCOPES.has(s));
        if (invalid.length > 0) {
          set.status = 400;
          return { error: `Unknown scopes: ${invalid.join(", ")}` };
        }

        return runtime.runPromise(
          registerServiceKey({
            serviceId: body.serviceId,
            keyId: body.keyId,
            publicKeyJwk: body.publicKeyJwk,
            allowedScopes: requestedScopes.join(","),
            expiresAt: body.expiresAt,
          }).pipe(
            Effect.as({ ok: true as const }),
            Effect.catchTags({
              ServiceKeyMismatchError: () =>
                Effect.sync(() => {
                  set.status = 409;
                  return { error: "kid_serviceid_mismatch" } as const;
                }),
              RevokedKeyError: () =>
                Effect.sync(() => {
                  set.status = 409;
                  return { error: "kid_revoked" } as const;
                }),
              ReservedServiceIdError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "service_id_reserved" } as const;
                }),
              InvalidServiceKeyInputError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Invalid serviceId or keyId format" } as const;
                }),
              InvalidScopesError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "At least one scope is required" } as const;
                }),
              InvalidPublicKeyError: () =>
                Effect.sync(() => {
                  set.status = 400;
                  return { error: "Invalid public key JWK" } as const;
                }),
              ServiceKeyDbError: (e) =>
                Effect.logError("zap.internal register-service DB failure").pipe(
                  Effect.annotateLogs({ tag: e._tag }),
                  Effect.map(() => {
                    set.status = 500;
                    return { error: "Internal server error" } as const;
                  }),
                ),
            }),
          ),
        );
      },
    )
    .delete(
      "/service-keys/:keyId",
      { params: t.Object({ keyId: t.String({ minLength: 1, maxLength: 128 }) }) },
      async ({ params, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        if (
          !(await checkRateLimit(
            headers,
            server,
            request,
            "revoke_service_key",
            rateLimiters.revokeServiceKey,
          ))
        ) {
          set.status = 429;
          return { error: "Too many requests" };
        }
        const refused = refuseWithoutBearerSecret(
          process.env.INTERNAL_SERVICE_SECRET,
          headers["authorization"],
          set,
          "Service registration is disabled on this instance",
          serviceSecretMinLength(),
        );
        if (refused) return refused;

        return runtime.runPromise(
          revokeServiceKey(params.keyId).pipe(
            Effect.map((outcome) => {
              if (outcome === "unknown") {
                set.status = 404;
                return { error: "Key not found" } as const;
              }
              return outcome === "already_revoked"
                ? { ok: true as const, alreadyRevoked: true as const }
                : { ok: true as const };
            }),
            Effect.catchTag("ServiceKeyDbError", (e) =>
              Effect.logError("zap.internal revoke-service-key DB failure").pipe(
                Effect.annotateLogs({ tag: e._tag }),
                Effect.map(() => {
                  set.status = 500;
                  return { error: "Internal server error" } as const;
                }),
              ),
            ),
          ),
        );
      },
    )
    .post(
      "/account-export",
      {
        body: t.Object({
          account_id: t.String(),
          profile_ids: t.Array(t.String()),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          SCOPE_ACCOUNT_EXPORT,
          osnArc(),
        );
        if (!caller) return { error: "Unauthorized" };

        if (body.profile_ids.length > MAX_EXPORT_PROFILE_IDS) {
          set.status = 400;
          return { error: `profile_ids exceeds max of ${MAX_EXPORT_PROFILE_IDS}` };
        }

        const [membershipRecords, c2bMessageRecords] = await runtime.runPromise(
          Effect.all([loadChatMemberships(body.profile_ids), loadC2bMessages(body.profile_ids)], {
            concurrency: "unbounded",
          }),
        );

        const ndjsonLines: string[] = [
          ...membershipRecords.map((record) => JSON.stringify({ section: "zap.chats", record })),
          ...c2bMessageRecords.map((record) =>
            JSON.stringify({ section: "zap.c2b_messages", record }),
          ),
        ];
        const ndjson = ndjsonLines.join("\n");

        set.status = 200;
        set.headers["content-type"] = "application/x-ndjson";
        return ndjson;
      },
    )
    .post(
      "/account-deletion-preview",
      {
        body: t.Object({
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_EXPORT_PROFILE_IDS }),
          deletesAt: t.Integer({ minimum: 0 }),
        }),
      },
      async ({ headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          SCOPE_DELETION_PREVIEW,
          osnArc(),
        );
        if (!caller) return { error: "Unauthorized" };
        return { openActions: [] };
      },
    )
    .post(
      "/account-deleted",
      {
        body: t.Object({
          accountId: t.String({ minLength: 1 }),
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_EXPORT_PROFILE_IDS }),
          choices: t.Optional(
            t.Record(
              t.String({ maxLength: 128 }),
              t.Object({ choice: t.String({ maxLength: 32 }) }),
              { maxProperties: 500 },
            ),
          ),
          deleteEverything: t.Optional(t.Boolean()),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          SCOPE_ACCOUNT_ERASE,
          osnArc(),
        );
        if (!caller) return { error: "Unauthorized" };
        try {
          const result = await runtime.runPromise(
            records
              .write({
                v: 1,
                kind: "account_erased",
                at: Date.now(),
                accountId: body.accountId,
                profileIds: body.profileIds,
              })
              .pipe(
                Effect.andThen(purgeAccount(body.accountId, body.profileIds)),
                Effect.map((erased) => ({ recorded: true as const, kept: erased.kept })),
                Effect.catchTag("DeletionRecordWriteError", () =>
                  Effect.succeed({ recorded: false as const }),
                ),
              ),
          );
          if (!result.recorded) {
            set.status = 503;
            return { error: "not_recorded" };
          }
          return { kept: result.kept };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
    )
    .post(
      "/chats",
      {
        body: t.Object({
          memberProfileIds: t.Array(ProfileId, {
            minItems: 1,
            maxItems: MAX_CHAT_MEMBERS,
          }),
          createdByProfileId: ProfileId,
          title: t.Optional(t.String()),
        }),
      },
      async ({ body, headers, set, server, request }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          "chat:c2b",
          osnArc(),
          { checkMissRateLimit: checkArcMissRateLimit(headers, server, request) },
        );
        if (!caller) {
          return set.status === 429 ? { error: "Too many requests" } : { error: "Unauthorized" };
        }

        const result = await runtime.runPromise(
          provisionC2bChat({
            memberProfileIds: body.memberProfileIds,
            createdByProfileId: body.createdByProfileId,
            title: body.title,
          }).pipe(
            Effect.catchTag("ValidationError", () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "Invalid request" } as const;
              }),
            ),
            Effect.catchTag("DatabaseError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal server error" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        set.status = 201;
        return { chatId: result.id };
      },
    )
    .post(
      "/chats/:chatId/members",
      {
        params: t.Object({ chatId: t.String({ minLength: 1 }) }),
        body: t.Object({ profileId: ProfileId }),
      },
      async ({ body, headers, params, set, server, request }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          "chat:c2b",
          osnArc(),
          { checkMissRateLimit: checkArcMissRateLimit(headers, server, request) },
        );
        if (!caller) {
          return set.status === 429 ? { error: "Too many requests" } : { error: "Unauthorized" };
        }

        return runtime.runPromise(
          addC2bMember(params.chatId, body.profileId).pipe(
            Effect.as({ member: true as const }),
            Effect.catchTag("ChatNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "Chat not found" } as const;
              }),
            ),
            Effect.catchTag("NotC2bChat", () =>
              Effect.sync(() => {
                set.status = 409;
                return { error: "Not a c2b chat" } as const;
              }),
            ),
            Effect.catchTag("MemberLimitReached", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Chat is full" } as const;
              }),
            ),
            Effect.catchTag("DatabaseError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal server error" } as const;
              }),
            ),
          ),
        );
      },
    )
    .post(
      "/chats/:chatId/messages",
      {
        params: t.Object({ chatId: t.String({ minLength: 1 }) }),
        body: t.Object({
          senderProfileId: ProfileId,
          body: t.String({ minLength: 1 }),
          side: t.Optional(t.Union([t.Literal("consumer"), t.Literal("business")])),
          key: t.Optional(t.String({ pattern: MESSAGE_KEY_PATTERN })),
        }),
      },
      async ({ body, headers, params, set, server, request }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          "chat:c2b",
          osnArc(),
          { checkMissRateLimit: checkArcMissRateLimit(headers, server, request) },
        );
        if (!caller) {
          return set.status === 429 ? { error: "Too many requests" } : { error: "Unauthorized" };
        }

        const result = await runtime.runPromise(
          sendC2bMessage(params.chatId, body.senderProfileId, {
            body: body.body,
            side: body.side,
            key: body.key,
          }).pipe(
            Effect.catchTag("ValidationError", () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "Invalid request" } as const;
              }),
            ),
            Effect.catchTag("ChatNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "Chat not found" } as const;
              }),
            ),
            Effect.catchTag("NotC2bChat", () =>
              Effect.sync(() => {
                set.status = 409;
                return { error: "Not a c2b chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatMember", () =>
              Effect.sync(() => {
                set.status = 403;
                return { error: "Sender is not a chat member" } as const;
              }),
            ),
            Effect.catchTag("DatabaseError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal server error" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        set.status = 201;
        return {
          messageId: result.id,
          createdAt: result.createdAt.toISOString(),
          body: result.body ?? "",
        };
      },
    )
    .get(
      "/chats/:chatId/messages",
      {
        params: t.Object({ chatId: t.String({ minLength: 1 }) }),
        query: t.Object({
          limit: t.Optional(t.Numeric()),
          before: t.Optional(t.String()),
        }),
      },
      async ({ headers, params, query, set, server, request }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          runDb,
          AUDIENCE,
          "chat:c2b",
          osnArc(),
          { checkMissRateLimit: checkArcMissRateLimit(headers, server, request) },
        );
        if (!caller) {
          return set.status === 429 ? { error: "Too many requests" } : { error: "Unauthorized" };
        }

        const limit = query.limit;
        const before = query.before ?? undefined;

        const result = await runtime.runPromise(
          listC2bMessages(params.chatId, { limit, before }).pipe(
            Effect.catchTag("ValidationError", () =>
              Effect.sync(() => {
                set.status = 400;
                return { error: "Invalid cursor" } as const;
              }),
            ),
            Effect.catchTag("ChatNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "Chat not found" } as const;
              }),
            ),
            Effect.catchTag("NotC2bChat", () =>
              Effect.sync(() => {
                set.status = 409;
                return { error: "Not a c2b chat" } as const;
              }),
            ),
            Effect.catchTag("DatabaseError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal server error" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        return {
          messages: result.map((m) => ({
            id: m.id,
            senderProfileId: m.senderProfileId,
            body: m.body ?? "",
            side: m.senderSide,
            createdAt: m.createdAt.toISOString(),
          })),
        };
      },
    );
};
