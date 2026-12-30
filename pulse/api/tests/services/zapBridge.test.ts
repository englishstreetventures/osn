import { Database } from "bun:sqlite";

import { it } from "@effect/vitest";
import { events } from "@pulse/db/schema";
import { Db as PulseDb } from "@pulse/db/service";
import { applySchema as applyPulseSchema } from "@pulse/db/testing";
import { chatMembers, chats } from "@zap/db/schema";
import { Db as ZapDb } from "@zap/db/service";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { describe, expect } from "vitest";

import { provisionEventChat, addEventChatMember } from "../../src/services/zapBridge";
import { holdQueries } from "../helpers/held-query";
import { moment } from "../helpers/time";

function createDualTestLayer() {
  const pulseSqlite = new Database(":memory:");
  applyPulseSchema(pulseSqlite);
  const pulseDb = drizzle({ client: pulseSqlite });

  const zapSqlite = new Database(":memory:");
  zapSqlite.run(`
    CREATE TABLE chats (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, class TEXT NOT NULL DEFAULT 'c2c', title TEXT, event_id TEXT,
      created_by_profile_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )
  `);
  zapSqlite.run(`
    CREATE TABLE chat_members (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id),
      profile_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
      joined_at INTEGER NOT NULL, UNIQUE (chat_id, profile_id)
    )
  `);
  zapSqlite.run(`
    CREATE TABLE messages (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id),
      sender_profile_id TEXT NOT NULL, ciphertext TEXT, nonce TEXT, body TEXT,
      created_at INTEGER NOT NULL, expires_at INTEGER
    )
  `);
  const zapDb = drizzle({ client: zapSqlite });

  const layer = Layer.mergeAll(
    Layer.succeed(PulseDb, { db: pulseDb }),
    Layer.succeed(ZapDb, { db: zapDb }),
  );
  return { layer, pulseDb, zapDb };
}

const seedEvent = (
  pulseDb: ReturnType<typeof createDualTestLayer>["pulseDb"],
  id: string,
  createdByProfileId: string,
): Effect.Effect<void> => {
  const now = moment();
  return Effect.promise(() =>
    pulseDb.insert(events).values({
      id,
      title: "Test Event",
      startTime: moment("2030-06-01T10:00:00.000Z"),
      createdByProfileId,
      createdAt: now,
      updatedAt: now,
    }),
  ).pipe(Effect.asVoid);
};

describe("zapBridge", () => {
  describe("provisionEventChat", () => {
    it.effect("provisions a new event chat and links it to the event", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_test1", "usr_alice");

        const chat = yield* provisionEventChat("evt_test1", "usr_alice", "Event Chat");
        expect(chat.id).toMatch(/^chat_/);
        expect(chat.type).toBe("event");
        expect(chat.title).toBe("Event Chat");
        expect(chat.eventId).toBe("evt_test1");

        const eventRows = yield* Effect.promise(() =>
          pulseDb.select({ chatId: events.chatId }).from(events).where(eq(events.id, "evt_test1")),
        );
        expect(eventRows[0]!.chatId).toBe(chat.id);

        const members = yield* Effect.promise(() =>
          zapDb.select().from(chatMembers).where(eq(chatMembers.chatId, chat.id)),
        );
        expect(members).toHaveLength(1);
        expect(members[0]!.profileId).toBe("usr_alice");
        expect(members[0]!.role).toBe("admin");
      }).pipe(Effect.provide(layer));
    });

    it.effect("returns existing chat on idempotent re-provision", () => {
      const { layer, pulseDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_idem", "usr_alice");

        const chat1 = yield* provisionEventChat("evt_idem", "usr_alice", "Event Chat");
        const chat2 = yield* provisionEventChat("evt_idem", "usr_alice", "Event Chat");
        expect(chat2.id).toBe(chat1.id);
      }).pipe(Effect.provide(layer));
    });
  });

  describe("provisionEventChat, called twice", () => {
    it("overlapping calls answer one chat, and leave one", async () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      const h = holdQueries(pulseDb);
      const run = <A, E>(effect: Effect.Effect<A, E, PulseDb | ZapDb>) =>
        Effect.runPromise(
          effect.pipe(Effect.provide(Layer.succeed(PulseDb, { db: h.db })), Effect.provide(layer)),
        );
      await Effect.runPromise(seedEvent(pulseDb, "evt_two", "usr_alice"));

      const link = h.hold(/^update "events"/);
      const slow = run(provisionEventChat("evt_two", "usr_alice", "Event Chat"));
      await link.reached;
      const quick = await run(provisionEventChat("evt_two", "usr_alice", "Event Chat"));
      link.release();

      expect((await slow).id).toBe(quick.id);
      expect((await pulseDb.select().from(events))[0]!.chatId).toBe(quick.id);
      expect((await zapDb.select().from(chats)).map((c) => c.id)).toEqual([quick.id]);
      const members = await zapDb.select().from(chatMembers);
      expect(members.map((m) => [m.chatId, m.profileId, m.role])).toEqual([
        [quick.id, "usr_alice", "admin"],
      ]);
    });

    it.effect("a repeat makes the chat an earlier call linked and never wrote", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_half", "usr_alice");
        yield* Effect.promise(async () => pulseDb.update(events).set({ chatId: "chat_half" }));
        const chat = yield* provisionEventChat("evt_half", "usr_alice", "Event Chat");
        expect(chat.id).toBe("chat_half");
        const members = yield* Effect.promise(async () => zapDb.select().from(chatMembers));
        expect(members.map((m) => [m.chatId, m.profileId])).toEqual([["chat_half", "usr_alice"]]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("overlapping repeats make that chat once", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_half", "usr_alice");
        yield* Effect.promise(async () => pulseDb.update(events).set({ chatId: "chat_half" }));
        const repeat = provisionEventChat("evt_half", "usr_alice", "Event Chat");
        const both = yield* Effect.all([repeat, repeat], { concurrency: "unbounded" });
        expect(both.map((chat) => chat.id)).toEqual(["chat_half", "chat_half"]);
        const members = yield* Effect.promise(async () => zapDb.select().from(chatMembers));
        expect(members.map((m) => m.profileId)).toEqual(["usr_alice"]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("a repeat does not put back an admin who left", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_quit", "usr_alice");
        yield* provisionEventChat("evt_quit", "usr_alice", "Event Chat");
        yield* Effect.promise(async () => zapDb.delete(chatMembers));
        yield* provisionEventChat("evt_quit", "usr_alice", "Event Chat");
        expect(yield* Effect.promise(async () => zapDb.select().from(chatMembers))).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("makes no chat for an event that is not there", () => {
      const { layer, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        const err = yield* Effect.flip(provisionEventChat("evt_none", "usr_alice", "Event Chat"));
        expect(err._tag).toBe("ZapBridgeError");
        expect(yield* Effect.promise(async () => zapDb.select().from(chats))).toEqual([]);
      }).pipe(Effect.provide(layer));
    });
  });

  describe("addEventChatMember", () => {
    it.effect("overlapping calls for one person leave one row", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_twice", "usr_alice");
        const chat = yield* provisionEventChat("evt_twice", "usr_alice", "Event Chat");
        const add = addEventChatMember(chat.id, "usr_bob");
        yield* Effect.all([add, add], { concurrency: "unbounded" });
        const members = yield* Effect.promise(async () => zapDb.select().from(chatMembers));
        expect(members.map((m) => m.profileId).toSorted()).toEqual(["usr_alice", "usr_bob"]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("adds a new member to the event chat", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_mem", "usr_alice");
        const chat = yield* provisionEventChat("evt_mem", "usr_alice", "Event Chat");
        yield* addEventChatMember(chat.id, "usr_bob");

        const members = yield* Effect.promise(() =>
          zapDb.select().from(chatMembers).where(eq(chatMembers.chatId, chat.id)),
        );
        expect(members).toHaveLength(2);
        const profileIds = members.map((m) => m.profileId).toSorted();
        expect(profileIds).toEqual(["usr_alice", "usr_bob"]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("is idempotent for existing members", () => {
      const { layer, pulseDb, zapDb } = createDualTestLayer();
      return Effect.gen(function* () {
        yield* seedEvent(pulseDb, "evt_idem2", "usr_alice");
        const chat = yield* provisionEventChat("evt_idem2", "usr_alice", "Event Chat");
        yield* addEventChatMember(chat.id, "usr_bob");
        yield* addEventChatMember(chat.id, "usr_bob");

        const members = yield* Effect.promise(() =>
          zapDb.select().from(chatMembers).where(eq(chatMembers.chatId, chat.id)),
        );
        expect(members).toHaveLength(2);
      }).pipe(Effect.provide(layer));
    });
  });
});
