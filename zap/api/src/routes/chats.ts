import { extractClaims } from "@shared/osn-auth-client/verify";
import {
  clientNetwork,
  createRateLimiter,
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { DbLive, type Db } from "@zap/db/service";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { MAX_CHAT_MEMBERS, MAX_CIPHERTEXT_LENGTH, MAX_NONCE_LENGTH } from "../lib/limits";
import { ZAP_RATE_LIMITS } from "../lib/native-rate-limiters";
import {
  metricAccessDenied,
  metricChatRateLimited,
  type ZapChatRateLimitedEndpoint,
} from "../metrics";
import {
  createChat,
  getChat,
  listChats,
  updateChat,
  addMember,
  removeMember,
  getChatMembers,
  assertC2cMember,
} from "../services/chats";
import { sendMessage, listMessages } from "../services/messages";

const chatTypeEnum = t.Union([t.Literal("dm"), t.Literal("group"), t.Literal("event")]);

const ACCESS_AUDIENCE = "osn-access";

async function resolveProfileId(
  authHeader: string | undefined,
  verification: OsnTokenVerification,
  testKey: CryptoKey | undefined,
): Promise<{ profileId: string } | null> {
  const claims = await extractClaims(authHeader, verification.jwksUrl, {
    testKey: testKey as CryptoKey,
    audience: ACCESS_AUDIENCE,
    issuer: verification.issuer,
  });
  if (!claims) return null;
  if (!claims.profileId.startsWith("usr_")) return null;
  return { profileId: claims.profileId };
}

/** Rate limiter configuration for Zap chat and internal service-key endpoints. */
export interface ZapRateLimiters {
  /** GET /chats — 60 req/IP/min */
  readonly listChats: RateLimiterBackend;
  /** GET /chats/:id — 60 req/IP/min */
  readonly getChat: RateLimiterBackend;
  /** POST /chats — 20 req/IP/min */
  readonly createChat: RateLimiterBackend;
  /** PATCH /chats/:id — 30 req/IP/min */
  readonly updateChat: RateLimiterBackend;
  /** GET /chats/:id/members — 60 req/IP/min */
  readonly getChatMembers: RateLimiterBackend;
  /** POST /chats/:id/members — 30 req/IP/min */
  readonly addMember: RateLimiterBackend;
  /** DELETE /chats/:id/members/:profileId — 30 req/IP/min */
  readonly removeMember: RateLimiterBackend;
  /** POST /chats/:id/messages — 60 req/IP/min */
  readonly sendMessage: RateLimiterBackend;
  /** GET /chats/:id/messages — 60 req/IP/min */
  readonly listMessages: RateLimiterBackend;
  /** GET /chats — 60 req/user/min */
  readonly listChatsUser: RateLimiterBackend;
  /** GET /chats/:id — 60 req/user/min */
  readonly getChatUser: RateLimiterBackend;
  /** POST /chats — 20 req/user/min */
  readonly createChatUser: RateLimiterBackend;
  /** PATCH /chats/:id — 30 req/user/min */
  readonly updateChatUser: RateLimiterBackend;
  /** GET /chats/:id/members — 60 req/user/min */
  readonly getChatMembersUser: RateLimiterBackend;
  /** POST /chats/:id/members — 30 req/user/min */
  readonly addMemberUser: RateLimiterBackend;
  /** DELETE /chats/:id/members/:profileId — 30 req/user/min */
  readonly removeMemberUser: RateLimiterBackend;
  /** POST /chats/:id/messages — 60 req/user/min */
  readonly sendMessageUser: RateLimiterBackend;
  /** GET /chats/:id/messages — 60 req/user/min */
  readonly listMessagesUser: RateLimiterBackend;
  /** POST /internal/register-service — 20 req/IP/min */
  readonly registerService: RateLimiterBackend;
  /** DELETE /internal/service-keys/:keyId — 20 req/IP/min */
  readonly revokeServiceKey: RateLimiterBackend;
  /** Cold ARC key-cache misses on /internal/chats* — 60 req/IP/min */
  readonly arcKeyMiss: RateLimiterBackend;
}

export function createDefaultZapRateLimiters(): ZapRateLimiters {
  return {
    listChats: createRateLimiter(ZAP_RATE_LIMITS.listChats),
    getChat: createRateLimiter(ZAP_RATE_LIMITS.getChat),
    createChat: createRateLimiter(ZAP_RATE_LIMITS.createChat),
    updateChat: createRateLimiter(ZAP_RATE_LIMITS.updateChat),
    getChatMembers: createRateLimiter(ZAP_RATE_LIMITS.getChatMembers),
    addMember: createRateLimiter(ZAP_RATE_LIMITS.addMember),
    removeMember: createRateLimiter(ZAP_RATE_LIMITS.removeMember),
    sendMessage: createRateLimiter(ZAP_RATE_LIMITS.sendMessage),
    listMessages: createRateLimiter(ZAP_RATE_LIMITS.listMessages),
    listChatsUser: createRateLimiter(ZAP_RATE_LIMITS.listChatsUser),
    getChatUser: createRateLimiter(ZAP_RATE_LIMITS.getChatUser),
    createChatUser: createRateLimiter(ZAP_RATE_LIMITS.createChatUser),
    updateChatUser: createRateLimiter(ZAP_RATE_LIMITS.updateChatUser),
    getChatMembersUser: createRateLimiter(ZAP_RATE_LIMITS.getChatMembersUser),
    addMemberUser: createRateLimiter(ZAP_RATE_LIMITS.addMemberUser),
    removeMemberUser: createRateLimiter(ZAP_RATE_LIMITS.removeMemberUser),
    sendMessageUser: createRateLimiter(ZAP_RATE_LIMITS.sendMessageUser),
    listMessagesUser: createRateLimiter(ZAP_RATE_LIMITS.listMessagesUser),
    registerService: createRateLimiter(ZAP_RATE_LIMITS.registerService),
    revokeServiceKey: createRateLimiter(ZAP_RATE_LIMITS.revokeServiceKey),
    arcKeyMiss: createRateLimiter(ZAP_RATE_LIMITS.arcKeyMiss),
  };
}

export const createChatsRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  _testKey?: CryptoKey,
  rateLimiters: ZapRateLimiters = createDefaultZapRateLimiters(),
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = { trustCloudflare: true },
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const resolveIp = (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
  ) =>
    getClientIp(headers, {
      ...clientIpConfig,
      socketIp: server?.requestIP?.(request)?.address ?? null,
    });

  const checkIpLimit = async (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
    endpoint: ZapChatRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<boolean> => {
    const ip = resolveIp(headers, server, request);
    if (isUnresolvedIp(ip)) {
      metricChatRateLimited(endpoint, "ip");
      return false;
    }
    let allowed: boolean;
    try {
      allowed = await limiter.check(clientNetwork(ip));
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricChatRateLimited(endpoint, "ip");
      return false;
    }
    return true;
  };

  const checkUserLimit = async (
    profileId: string,
    endpoint: ZapChatRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<boolean> => {
    let allowed: boolean;
    try {
      allowed = await limiter.check(profileId);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricChatRateLimited(endpoint, "user");
      return false;
    }
    return true;
  };

  return new Elysia({ prefix: "/chats" })
    .get(
      "/",
      {
        query: t.Object({
          limit: t.Optional(t.String()),
          cursor: t.Optional(t.String()),
        }),
      },
      async ({ query, headers, set, server, request }) => {
        if (!(await checkIpLimit(headers, server, request, "list_chats", rateLimiters.listChats))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkUserLimit(claims.profileId, "list_chats", rateLimiters.listChatsUser))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          listChats(claims.profileId, {
            limit: query.limit ? Number(query.limit) : undefined,
            cursor: query.cursor,
          }).pipe(
            Effect.catchTag("ValidationError", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Invalid cursor" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        return { chats: result.chats, nextCursor: result.nextCursor, hasMore: result.hasMore };
      },
    )
    .get(
      "/:id",
      { params: t.Object({ id: t.String() }) },
      async ({ params, headers, set, server, request }) => {
        if (!(await checkIpLimit(headers, server, request, "get_chat", rateLimiters.getChat))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkUserLimit(claims.profileId, "get_chat", rateLimiters.getChatUser))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            const chat = yield* getChat(params.id);
            yield* assertC2cMember(params.id, claims.profileId);
            return chat;
          }).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotChatMember", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("chat", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          metricAccessDenied("chat", "not_found");
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("message" in result) return result;
        return { chat: result };
      },
    )
    .post(
      "/",
      {
        body: t.Object({
          type: chatTypeEnum,
          title: t.Optional(t.String()),
          eventId: t.Optional(t.String()),
          memberProfileIds: t.Optional(t.Array(t.String(), { maxItems: MAX_CHAT_MEMBERS })),
        }),
      },
      async ({ body, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(headers, server, request, "create_chat", rateLimiters.createChat))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkUserLimit(claims.profileId, "create_chat", rateLimiters.createChatUser))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          createChat(body, claims.profileId).pipe(
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
            Effect.catchTag("InvalidDmMembership", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "A DM must have exactly two members" } as const;
              }),
            ),
            Effect.catchTag("MemberLimitReached", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Member limit reached" } as const;
              }),
            ),
            Effect.catchTag("ConsentDenied", () =>
              Effect.sync(() => {
                set.status = 403;
                return { error: "Not permitted to message this profile" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        set.status = 201;
        return { chat: result };
      },
    )
    .patch(
      "/:id",
      {
        params: t.Object({ id: t.String() }),
        body: t.Object({ title: t.Optional(t.String()) }),
      },
      async ({ params, body, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(headers, server, request, "update_chat", rateLimiters.updateChat))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkUserLimit(claims.profileId, "update_chat", rateLimiters.updateChatUser))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            yield* assertC2cMember(params.id, claims.profileId);
            return yield* updateChat(params.id, body, claims.profileId);
          }).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotChatMember", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("chat", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatAdmin", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Forbidden" } as const;
              }),
            ),
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("error" in result || "message" in result) return result;
        return { chat: result };
      },
    )
    .get(
      "/:id/members",
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({
          limit: t.Optional(t.String()),
          offset: t.Optional(t.String()),
        }),
      },
      async ({ params, query, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(
            headers,
            server,
            request,
            "get_members",
            rateLimiters.getChatMembers,
          ))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (
          !(await checkUserLimit(claims.profileId, "get_members", rateLimiters.getChatMembersUser))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          Effect.gen(function* () {
            yield* assertC2cMember(params.id, claims.profileId);
            return yield* getChatMembers(params.id, {
              limit: query.limit ? Number(query.limit) : undefined,
              offset: query.offset ? Number(query.offset) : undefined,
              assertedExists: true,
            });
          }).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotChatMember", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("members", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("message" in result) return result;
        return { members: result.members, hasMore: result.hasMore };
      },
    )
    .post(
      "/:id/members",
      {
        params: t.Object({ id: t.String() }),
        body: t.Object({ profileId: t.String() }),
      },
      async ({ params, body, headers, set, server, request }) => {
        if (!(await checkIpLimit(headers, server, request, "add_member", rateLimiters.addMember))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkUserLimit(claims.profileId, "add_member", rateLimiters.addMemberUser))) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          addMember(params.id, body.profileId, claims.profileId).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("members", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatAdmin", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Forbidden" } as const;
              }),
            ),
            Effect.catchTag("MemberLimitReached", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Member limit reached" } as const;
              }),
            ),
            Effect.catchTag("AlreadyMember", () =>
              Effect.sync(() => {
                set.status = 409;
                return { error: "Already a member" } as const;
              }),
            ),
            Effect.catchTag("InvalidDmMembership", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Cannot add members to a DM" } as const;
              }),
            ),
            Effect.catchTag("ConsentDenied", () =>
              Effect.sync(() => {
                set.status = 403;
                return { error: "Not permitted to add this profile" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("error" in result || "message" in result) return result;
        set.status = 201;
        return { member: result };
      },
    )
    .delete(
      "/:id/members/:profileId",
      { params: t.Object({ id: t.String(), profileId: t.String() }) },
      async ({ params, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(
            headers,
            server,
            request,
            "remove_member",
            rateLimiters.removeMember,
          ))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (
          !(await checkUserLimit(claims.profileId, "remove_member", rateLimiters.removeMemberUser))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          removeMember(params.id, params.profileId, claims.profileId).pipe(
            Effect.map(() => ({ ok: true }) as const),
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("members", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatAdmin", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Forbidden" } as const;
              }),
            ),
            Effect.catchTag("NotChatMember", () =>
              Effect.sync(() => {
                set.status = 404;
                return { message: "Not a member" } as const;
              }),
            ),
            Effect.catchTag("InvalidDmMembership", () =>
              Effect.sync(() => {
                set.status = 422;
                return { message: "Cannot remove members from a DM" } as const;
              }),
            ),
            Effect.catchTag("LastAdmin", () =>
              Effect.sync(() => {
                set.status = 409;
                return { message: "Cannot remove the last admin" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("message" in result) return result;
        set.status = 204;
        return null;
      },
    )
    .post(
      "/:id/messages",
      {
        params: t.Object({ id: t.String() }),
        body: t.Object({
          ciphertext: t.String({ maxLength: MAX_CIPHERTEXT_LENGTH }),
          nonce: t.String({ maxLength: MAX_NONCE_LENGTH }),
        }),
      },
      async ({ params, body, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(headers, server, request, "send_message", rateLimiters.sendMessage))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (
          !(await checkUserLimit(claims.profileId, "send_message", rateLimiters.sendMessageUser))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          sendMessage(params.id, claims.profileId, body).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("messages", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatMember", () =>
              Effect.sync(() => {
                metricAccessDenied("messages", "not_member");
                set.status = 403;
                return { message: "Not a member" } as const;
              }),
            ),
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if ("error" in result || "message" in result) return result;
        set.status = 201;
        return { message: result };
      },
    )
    .get(
      "/:id/messages",
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({
          limit: t.Optional(t.String()),
          cursor: t.Optional(t.String()),
        }),
      },
      async ({ params, query, headers, set, server, request }) => {
        if (
          !(await checkIpLimit(
            headers,
            server,
            request,
            "list_messages",
            rateLimiters.listMessages,
          ))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const claims = await resolveProfileId(headers["authorization"], verification, _testKey);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (
          !(await checkUserLimit(claims.profileId, "list_messages", rateLimiters.listMessagesUser))
        ) {
          set.status = 429;
          return { message: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          listMessages(params.id, claims.profileId, {
            limit: query.limit ? Number(query.limit) : undefined,
            cursor: query.cursor,
          }).pipe(
            Effect.catchTag("ChatNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotC2cChat", () =>
              Effect.sync(() => {
                metricAccessDenied("messages", "wrong_class");
                set.status = 409;
                return { message: "Not a c2c chat" } as const;
              }),
            ),
            Effect.catchTag("NotChatMember", () =>
              Effect.sync(() => {
                metricAccessDenied("messages", "not_member");
                set.status = 403;
                return { message: "Not a member" } as const;
              }),
            ),
            Effect.catchTag("ValidationError", () =>
              Effect.sync(() => {
                set.status = 422;
                return { error: "Invalid cursor" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Chat not found" };
        }
        if (!Array.isArray(result) && ("message" in result || "error" in result)) return result;
        return { messages: result };
      },
    );
};
