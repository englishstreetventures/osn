import { events } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { commitBatch } from "@shared/db-utils";
import { chats, chatMembers } from "@zap/db/schema";
import type { Chat } from "@zap/db/schema";
import { Db as ZapDb } from "@zap/db/service";
import { and, eq, isNull } from "drizzle-orm";
import { Data, Effect } from "effect";

class ZapBridgeError extends Data.TaggedError("ZapBridgeError")<{
  readonly cause: unknown;
}> {}

const memberId = () => "cmem_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

/**
 * Provision an event chat in Zap and link it to the Pulse event.
 *
 * Idempotent: the event is linked first, and only while it has no chat, so
 * calls that overlap all answer the chat the first one linked. The chat and
 * its admin are then written as one batch in Zap's own database, unless the
 * chat is there: a call after one that failed in between writes them. Fails
 * for an event that does not exist.
 */
export const provisionEventChat = (
  eventId: string,
  creatorProfileId: string,
  title: string,
): Effect.Effect<Chat, ZapBridgeError, Db | ZapDb> =>
  Effect.gen(function* () {
    const pulseDb = (yield* Db).db;
    const zapDb = (yield* ZapDb).db;
    const newId = "chat_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

    const linked = yield* Effect.tryPromise({
      try: async () => {
        const [claimed] = await pulseDb
          .update(events)
          .set({ chatId: newId })
          .where(and(eq(events.id, eventId), isNull(events.chatId)))
          .returning({ chatId: events.chatId });
        if (claimed) return claimed;
        const [stored] = await pulseDb
          .select({ chatId: events.chatId })
          .from(events)
          .where(eq(events.id, eventId))
          .limit(1);
        return stored;
      },
      catch: (cause) => new ZapBridgeError({ cause }),
    });
    const chatId = linked?.chatId;
    if (!chatId) return yield* Effect.fail(new ZapBridgeError({ cause: "event not found" }));

    const storedChat = Effect.tryPromise({
      try: () => zapDb.select().from(chats).where(eq(chats.id, chatId)).limit(1) as Promise<Chat[]>,
      catch: (cause) => new ZapBridgeError({ cause }),
    });
    if (chatId !== newId) {
      const [existing] = yield* storedChat;
      if (existing) return existing;
    }

    // oxlint-disable-next-line house/no-date -- drizzle takes a Date
    const now = new Date();
    yield* Effect.tryPromise({
      try: () =>
        commitBatch(zapDb, [
          zapDb
            .insert(chats)
            .values({
              id: chatId,
              type: "event",
              title,
              eventId,
              createdByProfileId: creatorProfileId,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({ target: chats.id }),
          zapDb
            .insert(chatMembers)
            .values({
              id: memberId(),
              chatId,
              profileId: creatorProfileId,
              role: "admin",
              joinedAt: now,
            })
            .onConflictDoNothing({ target: [chatMembers.chatId, chatMembers.profileId] }),
        ]),
      catch: (cause) => new ZapBridgeError({ cause }),
    });
    return (yield* storedChat)[0]!;
  }).pipe(Effect.withSpan("pulse.zap_bridge.provision_event_chat"));

/**
 * Add a user to an event chat (e.g. when they RSVP). Someone already in it
 * keeps the row they have.
 */
export const addEventChatMember = (
  chatId: string,
  profileId: string,
): Effect.Effect<void, ZapBridgeError, ZapDb> =>
  Effect.gen(function* () {
    const zapDb = (yield* ZapDb).db;
    yield* Effect.tryPromise({
      try: () =>
        zapDb
          .insert(chatMembers)
          .values({
            id: memberId(),
            chatId,
            profileId,
            role: "member",
            // oxlint-disable-next-line house/no-date -- drizzle takes a Date
            joinedAt: new Date(),
          })
          .onConflictDoNothing({ target: [chatMembers.chatId, chatMembers.profileId] }),
      catch: (cause) => new ZapBridgeError({ cause }),
    });
  }).pipe(Effect.withSpan("pulse.zap_bridge.add_event_chat_member"));
