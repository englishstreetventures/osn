import { commitBatchResults, rowsChanged } from "@shared/db-utils";
import { chats, chatMembers, messages } from "@zap/db/schema";
import type { Chat, Message } from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { and, desc, eq, exists, isNotNull, lt, or } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import {
  MAX_CIPHERTEXT_LENGTH,
  MAX_NONCE_LENGTH,
  DEFAULT_MESSAGE_LIMIT,
  MAX_MESSAGE_LIMIT,
  MAX_BODY_LENGTH,
  MESSAGE_KEY_PATTERN,
} from "../lib/limits";
import { storedNow } from "../lib/storedNow";
import { metricMessageSent, metricMessagesListed } from "../metrics";
import { NotC2bChat, NotC2cChat } from "./chats";

class ChatNotFound extends Data.TaggedError("ChatNotFound")<{
  readonly id: string;
}> {}

class NotChatMember extends Data.TaggedError("NotChatMember")<{
  readonly chatId: string;
}> {}

class DatabaseError extends Data.TaggedError("DatabaseError")<{
  readonly cause: unknown;
}> {}

class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly cause: unknown;
}> {}

const CiphertextString = Schema.String.check(Schema.isMaxLength(MAX_CIPHERTEXT_LENGTH));
const NonceString = Schema.String.check(Schema.isMaxLength(MAX_NONCE_LENGTH));

const SendMessageSchema = Schema.Struct({
  ciphertext: CiphertextString,
  nonce: NonceString,
});

const SendC2bMessageSchema = Schema.Struct({
  body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BODY_LENGTH)),
  side: Schema.optional(Schema.Literals(["consumer", "business"])),
  key: Schema.optional(Schema.String.check(Schema.isPattern(new RegExp(MESSAGE_KEY_PATTERN)))),
});

type MessageSide = NonNullable<Message["senderSide"]>;

/** A c2b message with its side known, whether or not the row holds one. */
export type C2bMessage = Message & { readonly senderSide: MessageSide };

const sideOf = (chat: Pick<Chat, "createdByProfileId">, senderProfileId: string): MessageSide =>
  senderProfileId === chat.createdByProfileId ? "consumer" : "business";

export const sendMessage = (
  chatId: string,
  senderProfileId: string,
  data: unknown,
): Effect.Effect<
  Message,
  ChatNotFound | NotChatMember | NotC2cChat | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat; memberId: string | null }[]> =>
        db
          .select({ chat: chats, memberId: chatMembers.id })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, senderProfileId)),
          )
          .where(eq(chats.id, chatId))
          .limit(1) as Promise<{ chat: Chat; memberId: string | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    }
    const { chat, memberId } = rows[0]!;
    if (memberId === null) {
      return yield* Effect.fail(new NotChatMember({ chatId }));
    }

    if (chat.class !== "c2c") {
      return yield* Effect.fail(new NotC2cChat({ chatId }));
    }

    const validated = yield* Schema.decodeUnknownEffect(SendMessageSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const id = "msg_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = storedNow();

    const row: Message = {
      id,
      chatId,
      senderProfileId,
      ciphertext: validated.ciphertext,
      nonce: validated.nonce,
      body: null,
      senderSide: null,
      clientKey: null,
      createdAt: now,
      expiresAt: null,
    };

    yield* Effect.tryPromise({
      try: () => db.insert(messages).values(row),
      catch: (cause) => new DatabaseError({ cause }),
    });

    metricMessageSent(chat.type as "dm" | "group" | "event", validated.ciphertext.length, "ok");

    return row;
  }).pipe(Effect.withSpan("zap.messages.send"));

export const listMessages = (
  chatId: string,
  profileId: string,
  opts: { limit?: number; cursor?: string } = {},
): Effect.Effect<
  Message[],
  ChatNotFound | NotChatMember | NotC2cChat | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat; memberId: string | null }[]> =>
        db
          .select({ chat: chats, memberId: chatMembers.id })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, profileId)),
          )
          .where(eq(chats.id, chatId))
          .limit(1) as Promise<{ chat: Chat; memberId: string | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    }
    const { chat, memberId } = rows[0]!;
    if (memberId === null) {
      return yield* Effect.fail(new NotChatMember({ chatId }));
    }

    if (chat.class !== "c2c") {
      return yield* Effect.fail(new NotC2cChat({ chatId }));
    }

    const limit = Math.min(Math.max(1, opts.limit ?? DEFAULT_MESSAGE_LIMIT), MAX_MESSAGE_LIMIT);

    const conditions = [eq(messages.chatId, chatId)];
    if (opts.cursor) {
      const cursorRows = yield* Effect.tryPromise({
        try: (): Promise<Message[]> =>
          db
            .select()
            .from(messages)
            .where(and(eq(messages.id, opts.cursor!), eq(messages.chatId, chatId)))
            .limit(1) as Promise<Message[]>,
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (cursorRows.length === 0) {
        return yield* Effect.fail(new ValidationError({ cause: "Unknown cursor for this chat" }));
      }
      const cursor = cursorRows[0]!;
      conditions.push(
        or(
          lt(messages.createdAt, cursor.createdAt),
          and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
        )!,
      );
    }

    const results = yield* Effect.tryPromise({
      try: (): Promise<Message[]> =>
        db
          .select()
          .from(messages)
          .where(and(...conditions))
          .orderBy(desc(messages.createdAt), desc(messages.id))
          .limit(limit) as Promise<Message[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });

    metricMessagesListed(results.length);
    return results;
  }).pipe(Effect.withSpan("zap.messages.list"));

/**
 * Stores one message in a c2b chat and moves the chat to the top of its lists.
 * With a `key` the sender has used in this chat before, it writes nothing and
 * answers the message stored under it, whatever `body` says; of two sends at
 * once under one key, one is stored and both are answered with it.
 */
export const sendC2bMessage = (
  chatId: string,
  senderProfileId: string,
  data: unknown,
): Effect.Effect<
  C2bMessage,
  ChatNotFound | NotChatMember | NotC2bChat | ValidationError | DatabaseError,
  Db
> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const rows = yield* Effect.tryPromise({
      try: (): Promise<{ chat: Chat; memberId: string | null }[]> =>
        db
          .select({ chat: chats, memberId: chatMembers.id })
          .from(chats)
          .leftJoin(
            chatMembers,
            and(eq(chatMembers.chatId, chats.id), eq(chatMembers.profileId, senderProfileId)),
          )
          .where(eq(chats.id, chatId))
          .limit(1) as Promise<{ chat: Chat; memberId: string | null }[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rows.length === 0) {
      return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    }
    const { chat, memberId } = rows[0]!;

    if (chat.class !== "c2b") {
      return yield* Effect.fail(new NotC2bChat({ chatId }));
    }

    if (memberId === null) {
      return yield* Effect.fail(new NotChatMember({ chatId }));
    }

    const validated = yield* Schema.decodeUnknownEffect(SendC2bMessageSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );

    const id = "msg_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const now = storedNow();

    const row: C2bMessage = {
      id,
      chatId,
      senderProfileId,
      ciphertext: null,
      nonce: null,
      body: validated.body,
      senderSide: validated.side ?? sideOf(chat, senderProfileId),
      clientKey: validated.key ?? null,
      createdAt: now,
      expiresAt: null,
    };

    const [inserted] = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .insert(messages)
            .values(row)
            .onConflictDoNothing({
              target: [messages.chatId, messages.senderProfileId, messages.clientKey],
              where: isNotNull(messages.clientKey),
            }),
          db
            .update(chats)
            .set({ updatedAt: now })
            .where(
              and(
                eq(chats.id, chatId),
                exists(db.select({ id: messages.id }).from(messages).where(eq(messages.id, id))),
              ),
            ),
        ]),
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (rowsChanged(inserted) === 1 || validated.key === undefined) return row;

    const key = validated.key;
    const [stored] = yield* Effect.tryPromise({
      try: (): Promise<Message[]> =>
        db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.chatId, chatId),
              eq(messages.senderProfileId, senderProfileId),
              eq(messages.clientKey, key),
            ),
          )
          .limit(1) as Promise<Message[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    if (!stored) {
      return yield* Effect.fail(
        new DatabaseError({ cause: "The message stored under this key is gone" }),
      );
    }
    return Object.assign(stored, {
      senderSide: stored.senderSide ?? sideOf(chat, senderProfileId),
    });
  }).pipe(Effect.withSpan("zap.messages.send_c2b"));

interface C2bPageRow {
  chat: Pick<Chat, "class" | "createdByProfileId">;
  message: Message | null;
}

export const listC2bMessages = (
  chatId: string,
  opts: { limit?: number; before?: string } = {},
): Effect.Effect<C2bMessage[], ChatNotFound | NotC2bChat | ValidationError | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const { before } = opts;

    const [cursor] = before
      ? yield* Effect.tryPromise({
          try: (): Promise<Message[]> =>
            db
              .select()
              .from(messages)
              .where(and(eq(messages.id, before), eq(messages.chatId, chatId)))
              .limit(1) as Promise<Message[]>,
          catch: (cause) => new DatabaseError({ cause }),
        })
      : [];

    const rows = yield* Effect.tryPromise({
      try: (): Promise<C2bPageRow[]> =>
        db
          .select({
            chat: { class: chats.class, createdByProfileId: chats.createdByProfileId },
            message: messages,
          })
          .from(chats)
          .leftJoin(
            messages,
            and(
              eq(messages.chatId, chats.id),
              cursor &&
                or(
                  lt(messages.createdAt, cursor.createdAt),
                  and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
                ),
            ),
          )
          .where(eq(chats.id, chatId))
          .orderBy(desc(messages.createdAt), desc(messages.id))
          .limit(
            Math.min(Math.max(1, opts.limit ?? DEFAULT_MESSAGE_LIMIT), MAX_MESSAGE_LIMIT),
          ) as Promise<C2bPageRow[]>,
      catch: (cause) => new DatabaseError({ cause }),
    });
    const chat = rows[0]?.chat;
    if (!chat) {
      return yield* Effect.fail(new ChatNotFound({ id: chatId }));
    }
    if (chat.class !== "c2b") {
      return yield* Effect.fail(new NotC2bChat({ chatId }));
    }
    if (before && !cursor) {
      return yield* Effect.fail(new ValidationError({ cause: "Unknown cursor for this chat" }));
    }

    const page = rows.flatMap(({ message }) =>
      message
        ? [
            Object.assign(message, {
              senderSide: message.senderSide ?? sideOf(chat, message.senderProfileId),
            }),
          ]
        : [],
    );
    metricMessagesListed(page.length);
    return page;
  }).pipe(Effect.withSpan("zap.messages.list_c2b"));
