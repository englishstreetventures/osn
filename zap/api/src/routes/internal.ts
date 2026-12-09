import { jsonEachIn } from "@shared/db-utils";
import {
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { OsnArcVerification } from "@shared/osn-auth-client/arc";
import { chatMembers, chats, messages } from "@zap/db/schema";
import { DbLive, Db, type Db as DbType } from "@zap/db/service";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import {
  PERMITTED_INBOUND_SCOPES,
  ReservedServiceIdError,
  ServiceKeyMismatchError,
  registerServiceKey,
  requireArc,
  revokeServiceKey,
} from "../lib/arc-middleware";
import { instrumentDeletionRecords } from "../lib/deletion-records";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { MAX_CHAT_MEMBERS, MAX_EXPORT_PROFILE_IDS } from "../lib/limits";
import { purgeAccount } from "../services/accountErasure";
import { provisionC2bChat } from "../services/chats";
import { sendC2bMessage, listC2bMessages } from "../services/messages";

const AUDIENCE = "zap-api";
const SCOPE_ACCOUNT_EXPORT = "account:export";
const SCOPE_ACCOUNT_ERASE = "account:erase";
const SCOPE_DELETION_PREVIEW = "account:deletion-preview";
const MAX_EXPORT_C2B_MESSAGES = 5_000;

function isTimingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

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
            and(inArray(chatMembers.profileId, jsonEachIn(profileIds)), isNotNull(messages.body)),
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
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const records = instrumentDeletionRecords(deletionRecords);
  const osnArc = (): OsnArcVerification => ({
    osnIssuer: verification.issuer,
    kidSecret: process.env.OSN_ARC_KID_SECRET,
  });
  return new Elysia({ prefix: "/internal" })
    .post(
      "/register-service",
      async ({ body, headers, set }) => {
        const secret = process.env.INTERNAL_SERVICE_SECRET;
        if (!secret) {
          set.status = 501;
          return { error: "Service registration is disabled on this instance" };
        }
        if (!isTimingSafeEqual(headers["authorization"] ?? "", `Bearer ${secret}`)) {
          set.status = 401;
          return { error: "Unauthorized" };
        }

        const requestedScopes = body.allowedScopes
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const invalid = requestedScopes.filter((s) => !PERMITTED_INBOUND_SCOPES.has(s));
        if (invalid.length > 0) {
          set.status = 400;
          return { error: `Unknown scopes: ${invalid.join(", ")}` };
        }

        try {
          await registerServiceKey({
            serviceId: body.serviceId,
            keyId: body.keyId,
            publicKeyJwk: body.publicKeyJwk,
            allowedScopes: requestedScopes.join(","),
            expiresAt: body.expiresAt,
          });
          return { ok: true };
        } catch (e) {
          if (e instanceof ServiceKeyMismatchError) {
            set.status = 409;
            return { error: "kid_serviceid_mismatch" };
          }
          if (e instanceof ReservedServiceIdError) {
            set.status = 400;
            return { error: "service_id_reserved" };
          }
          set.status = 400;
          return { error: "Invalid public key JWK" };
        }
      },
      {
        body: t.Object({
          serviceId: t.String({ minLength: 1 }),
          keyId: t.String({ minLength: 1 }),
          publicKeyJwk: t.String({ minLength: 1 }),
          allowedScopes: t.String({ minLength: 1 }),
          expiresAt: t.Optional(t.Number()),
        }),
      },
    )
    .delete(
      "/service-keys/:keyId",
      ({ params, headers, set }) => {
        const secret = process.env.INTERNAL_SERVICE_SECRET;
        if (!secret) {
          set.status = 501;
          return { error: "Service registration is disabled on this instance" };
        }
        if (!isTimingSafeEqual(headers["authorization"] ?? "", `Bearer ${secret}`)) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        revokeServiceKey(params.keyId);
        return { ok: true };
      },
      { params: t.Object({ keyId: t.String({ minLength: 1 }) }) },
    )
    .post(
      "/account-export",
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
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
      {
        body: t.Object({
          account_id: t.String(),
          profile_ids: t.Array(t.String()),
        }),
      },
    )
    .post(
      "/account-deletion-preview",
      async ({ headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          AUDIENCE,
          SCOPE_DELETION_PREVIEW,
          osnArc(),
        );
        if (!caller) return { error: "Unauthorized" };
        return { openActions: [] };
      },
      {
        body: t.Object({
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_EXPORT_PROFILE_IDS }),
          deletesAt: t.Integer({ minimum: 0 }),
        }),
      },
    )
    .post(
      "/account-deleted",
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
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
    )
    .post(
      "/chats",
      async ({ body, headers, set }) => {
        const caller = await requireArc(headers.authorization, set, AUDIENCE, "chat:c2b", osnArc());
        if (!caller) return { error: "Unauthorized" };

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
      {
        body: t.Object({
          memberProfileIds: t.Array(t.String(), { minItems: 2, maxItems: MAX_CHAT_MEMBERS }),
          createdByProfileId: t.String({ minLength: 1 }),
          title: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/chats/:chatId/messages",
      async ({ body, headers, params, set }) => {
        const caller = await requireArc(headers.authorization, set, AUDIENCE, "chat:c2b", osnArc());
        if (!caller) return { error: "Unauthorized" };

        const result = await runtime.runPromise(
          sendC2bMessage(params.chatId, body.senderProfileId, { body: body.body }).pipe(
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
        };
      },
      {
        params: t.Object({ chatId: t.String({ minLength: 1 }) }),
        body: t.Object({
          senderProfileId: t.String({ minLength: 1 }),
          body: t.String({ minLength: 1 }),
        }),
      },
    )
    .get(
      "/chats/:chatId/messages",
      async ({ headers, params, query, set }) => {
        const caller = await requireArc(headers.authorization, set, AUDIENCE, "chat:c2b", osnArc());
        if (!caller) return { error: "Unauthorized" };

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
            createdAt: m.createdAt.toISOString(),
          })),
        };
      },
      {
        params: t.Object({ chatId: t.String({ minLength: 1 }) }),
        query: t.Object({
          limit: t.Optional(t.Numeric()),
          before: t.Optional(t.String()),
        }),
      },
    );
};
