import { Database } from "bun:sqlite";

import { it } from "@effect/vitest";
import { chats as chatsTable, chatMembers } from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { applySchema } from "@zap/db/testing";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Fiber, Layer, Result } from "effect";
import { describe, expect, beforeEach, afterEach } from "vitest";

import { MAX_CHAT_MEMBERS } from "../../src/lib/limits";
import {
  createChat,
  getChat,
  listChats,
  updateChat,
  addMember,
  removeMember,
  getChatMembers,
  addC2bMember,
  provisionC2bChat,
  isUniqueConstraintFailure,
} from "../../src/services/chats";
import { setConsentGate, resetConsentGate } from "../../src/services/consent";
import { sendC2bMessage } from "../../src/services/messages";
import { createTestDb, createTestLayer, seedC2bChat, seedChat, seedMember } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";

describe("chats service", () => {
  beforeEach(() => setConsentGate(() => Promise.resolve(true)));
  afterEach(() => resetConsentGate());

  it.effect("createChat creates a group chat with creator as admin", () =>
    Effect.gen(function* () {
      const chat = yield* createChat({ type: "group", title: "Test Group" }, "usr_alice");
      expect(chat.id).toMatch(/^chat_/);
      expect(chat.type).toBe("group");
      expect(chat.title).toBe("Test Group");
      expect(chat.createdByProfileId).toBe("usr_alice");

      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
      expect(members[0]!.profileId).toBe("usr_alice");
      expect(members[0]!.role).toBe("admin");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat creates a DM with exactly two members", () =>
    Effect.gen(function* () {
      const chat = yield* createChat({ type: "dm", memberProfileIds: ["usr_bob"] }, "usr_alice");
      expect(chat.type).toBe("dm");
      expect(chat.title).toBeNull();
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(2);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("getChat fails with ChatNotFound for missing id", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(getChat("chat_nonexistent"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ChatNotFound");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats returns only chats the user is a member of", () =>
    Effect.gen(function* () {
      const chat1 = yield* seedChat({ type: "group", title: "Chat 1" });
      const chat2 = yield* seedChat({ type: "group", title: "Chat 2" });
      yield* seedChat({ type: "group", title: "Chat 3" });

      yield* seedMember(chat1.id, "usr_alice", "admin");
      yield* seedMember(chat2.id, "usr_alice");

      const { chats: result } = yield* listChats("usr_alice");
      expect(result).toHaveLength(2);
      const ids = result.map((c) => c.id).toSorted();
      expect(ids).toEqual([chat1.id, chat2.id].toSorted());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat fails for non-admin", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group", title: "Admin Only" });
      yield* seedMember(chat.id, "usr_bob");
      const result = yield* Effect.result(updateChat(chat.id, { title: "Nope" }, "usr_bob"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatAdmin");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember adds a new member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const member = yield* addMember(chat.id, "usr_bob", "usr_alice");
      expect(member.profileId).toBe("usr_bob");
      expect(member.role).toBe("member");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember fails with AlreadyMember for duplicate", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      const result = yield* Effect.result(addMember(chat.id, "usr_bob", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("AlreadyMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember removes a member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      yield* removeMember(chat.id, "usr_bob", "usr_alice");
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
      expect(members[0]!.profileId).toBe("usr_alice");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember allows self-removal (leaving)", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      yield* removeMember(chat.id, "usr_bob", "usr_bob");
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember fails with NotChatMember for non-member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const result = yield* Effect.result(removeMember(chat.id, "usr_nobody", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat fails with ValidationError for oversized title", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        createChat({ type: "group", title: "X".repeat(201) }, "usr_alice"),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember fails with NotChatAdmin when non-admin removes another member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      yield* seedMember(chat.id, "usr_charlie");
      const result = yield* Effect.result(removeMember(chat.id, "usr_charlie", "usr_bob"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatAdmin");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats returns empty when chats exist but user is not a member", () =>
    Effect.gen(function* () {
      const chat1 = yield* seedChat({ type: "group", title: "Not Mine" });
      const chat2 = yield* seedChat({ type: "dm" });
      yield* seedMember(chat1.id, "usr_bob", "admin");
      yield* seedMember(chat2.id, "usr_charlie", "admin");

      const { chats: result } = yield* listChats("usr_nobody");
      expect(result).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("getChatMembers fails with ChatNotFound for missing chat", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(getChatMembers("chat_nonexistent"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ChatNotFound");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember rejected with ConsentDenied when not connected", () =>
    Effect.gen(function* () {
      setConsentGate(() => Promise.resolve(false));
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const result = yield* Effect.result(addMember(chat.id, "usr_bob", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ConsentDenied");
        if (result.failure._tag === "ConsentDenied") {
          expect(result.failure.reason).toBe("not_connected");
        }
      }
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember fails closed (ConsentDenied/graph_unreachable) when the graph throws", () =>
    Effect.gen(function* () {
      setConsentGate(() => Promise.reject(new Error("ECONNREFUSED")));
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const result = yield* Effect.result(addMember(chat.id, "usr_bob", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ConsentDenied");
        if (result.failure._tag === "ConsentDenied") {
          expect(result.failure.reason).toBe("graph_unreachable");
        }
      }
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "createChat rejects when an initial member is not connected (no chat left behind)",
    () =>
      Effect.gen(function* () {
        setConsentGate(() => Promise.resolve(false));
        const result = yield* Effect.result(
          createChat({ type: "group", title: "Spam", memberProfileIds: ["usr_bob"] }, "usr_alice"),
        );
        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure._tag).toBe("ConsentDenied");
        }
        const { chats: mine } = yield* listChats("usr_alice");
        expect(mine).toHaveLength(0);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat rejects a DM with no other member", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(createChat({ type: "dm" }, "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("InvalidDmMembership");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat rejects a DM with more than two members", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        createChat({ type: "dm", memberProfileIds: ["usr_bob", "usr_charlie"] }, "usr_alice"),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("InvalidDmMembership");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember rejects widening a DM into a group", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "dm" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      const result = yield* Effect.result(addMember(chat.id, "usr_charlie", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("InvalidDmMembership");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  const seedDm = Effect.gen(function* () {
    const chat = yield* seedChat({ type: "dm" });
    yield* seedMember(chat.id, "usr_alice", "admin");
    yield* seedMember(chat.id, "usr_bob");
    return chat;
  });

  const dmRemovals = [
    { name: "the member leaving a DM", profileId: "usr_bob", requester: "usr_bob" },
    { name: "the admin leaving a DM", profileId: "usr_alice", requester: "usr_alice" },
    { name: "the admin removing a DM's member", profileId: "usr_bob", requester: "usr_alice" },
  ] as const;

  for (const removal of dmRemovals) {
    it.effect(`removeMember refuses ${removal.name}`, () =>
      Effect.gen(function* () {
        const chat = yield* seedDm;
        const result = yield* Effect.result(
          removeMember(chat.id, removal.profileId, removal.requester),
        );
        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure._tag).toBe("InvalidDmMembership");
        }
        const { members } = yield* getChatMembers(chat.id);
        expect(members.map((m) => m.profileId).toSorted()).toEqual(["usr_alice", "usr_bob"]);
      }).pipe(Effect.provide(createTestLayer())),
    );
  }

  it.effect("removeMember on a DM answers a non-member as on any chat, not as a DM", () =>
    Effect.gen(function* () {
      const chat = yield* seedDm;
      const removing = yield* Effect.result(removeMember(chat.id, "usr_bob", "usr_mallory"));
      const leaving = yield* Effect.result(removeMember(chat.id, "usr_mallory", "usr_mallory"));
      expect(Result.isFailure(removing) ? removing.failure._tag : "ok").toBe("NotChatAdmin");
      expect(Result.isFailure(leaving) ? leaving.failure._tag : "ok").toBe("NotChatMember");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember rejects removing the only admin", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob");
      const result = yield* Effect.result(removeMember(chat.id, "usr_alice", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("LastAdmin");
      }
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(2);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember allows removing an admin when another admin remains", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMember(chat.id, "usr_bob", "admin");
      yield* removeMember(chat.id, "usr_alice", "usr_bob");
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(1);
      expect(members[0]!.profileId).toBe("usr_bob");
    }).pipe(Effect.provide(createTestLayer())),
  );

  describe("removeMember holds at the delete", () => {
    function held() {
      const { db } = createTestDb();
      const queries = holdQueries(db);
      return { layer: Layer.succeed(Db, { db: queries.db }), hold: queries.hold };
    }

    const DELETE = /^delete from "chat_members"/;

    const tagOf = (outcome: Result.Result<void, { readonly _tag: string }>) =>
      Result.isFailure(outcome) ? outcome.failure._tag : "ok";

    it.live("of two admins leaving at once, the second is refused LastAdmin", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        yield* seedMember(chat.id, "usr_bob", "admin");
        yield* seedMember(chat.id, "usr_carol");

        const remove = h.hold(DELETE);
        const alice = yield* Effect.forkChild(
          Effect.result(removeMember(chat.id, "usr_alice", "usr_alice")),
        );
        yield* Effect.promise(() => remove.reached);
        yield* removeMember(chat.id, "usr_bob", "usr_bob");
        remove.release();

        expect(tagOf(yield* Fiber.join(alice))).toBe("LastAdmin");
        const { members } = yield* getChatMembers(chat.id);
        expect(members.filter((m) => m.role === "admin").map((m) => m.profileId)).toEqual([
          "usr_alice",
        ]);
      }).pipe(Effect.provide(h.layer));
    });

    it.live("a requester removed before its delete removes no one", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        yield* seedMember(chat.id, "usr_bob", "admin");
        yield* seedMember(chat.id, "usr_carol");

        const remove = h.hold(DELETE);
        const byAlice = yield* Effect.forkChild(
          Effect.result(removeMember(chat.id, "usr_carol", "usr_alice")),
        );
        yield* Effect.promise(() => remove.reached);
        yield* removeMember(chat.id, "usr_alice", "usr_bob");
        remove.release();

        expect(tagOf(yield* Fiber.join(byAlice))).toBe("NotChatAdmin");
        const { members } = yield* getChatMembers(chat.id);
        expect(members.map((m) => m.profileId).toSorted()).toEqual(["usr_bob", "usr_carol"]);
      }).pipe(Effect.provide(h.layer));
    });

    it.live("a member who leaves before the delete is answered NotChatMember", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        yield* seedMember(chat.id, "usr_carol");

        const remove = h.hold(DELETE);
        const byAlice = yield* Effect.forkChild(
          Effect.result(removeMember(chat.id, "usr_carol", "usr_alice")),
        );
        yield* Effect.promise(() => remove.reached);
        yield* removeMember(chat.id, "usr_carol", "usr_carol");
        remove.release();

        expect(tagOf(yield* Fiber.join(byAlice))).toBe("NotChatMember");
      }).pipe(Effect.provide(h.layer));
    });
  });

  describe("addMember and updateChat hold the admin role at the write", () => {
    function held() {
      const { db } = createTestDb();
      const queries = holdQueries(db);
      return { layer: Layer.succeed(Db, { db: queries.db }), hold: queries.hold };
    }

    const tagOf = (outcome: Result.Result<unknown, { readonly _tag: string }>) =>
      Result.isFailure(outcome) ? outcome.failure._tag : "ok";

    const twoAdmins = () =>
      Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group", title: "Before" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        yield* seedMember(chat.id, "usr_bob", "admin");
        return chat;
      });

    const losses: ReadonlyArray<{
      readonly name: string;
      readonly lose: (chatId: string) => Effect.Effect<unknown, unknown, Db>;
    }> = [
      {
        name: "removed by the other admin",
        lose: (chatId) => removeMember(chatId, "usr_alice", "usr_bob"),
      },
      {
        name: "demoted",
        lose: (chatId) =>
          Effect.gen(function* () {
            const { db } = yield* Db;
            yield* Effect.promise(() =>
              db
                .update(chatMembers)
                .set({ role: "member" })
                .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.profileId, "usr_alice"))),
            );
          }),
      },
    ];

    for (const loss of losses) {
      it.live(`addMember by a requester ${loss.name} before its insert adds no one`, () => {
        const h = held();
        return Effect.gen(function* () {
          const chat = yield* twoAdmins();

          const insert = h.hold(/^insert into "chat_members"/);
          const adding = yield* Effect.forkChild(
            Effect.result(addMember(chat.id, "usr_carol", "usr_alice")),
          );
          yield* Effect.promise(() => insert.reached);
          yield* loss.lose(chat.id);
          insert.release();

          expect(tagOf(yield* Fiber.join(adding))).toBe("NotChatAdmin");
          const { members } = yield* getChatMembers(chat.id);
          expect(members.map((m) => m.profileId)).not.toContain("usr_carol");
        }).pipe(Effect.provide(h.layer));
      });

      it.live(`updateChat by a requester ${loss.name} before its update changes nothing`, () => {
        const h = held();
        return Effect.gen(function* () {
          const chat = yield* twoAdmins();

          const update = h.hold(/^update "chats"/);
          const renaming = yield* Effect.forkChild(
            Effect.result(updateChat(chat.id, { title: "After" }, "usr_alice")),
          );
          yield* Effect.promise(() => update.reached);
          yield* loss.lose(chat.id);
          update.release();

          expect(tagOf(yield* Fiber.join(renaming))).toBe("NotChatAdmin");
          expect((yield* getChat(chat.id)).title).toBe("Before");
        }).pipe(Effect.provide(h.layer));
      });
    }
  });

  describe("addMember holds the member cap at the write", () => {
    function held() {
      const { db } = createTestDb();
      const queries = holdQueries(db);
      return { layer: Layer.succeed(Db, { db: queries.db }), hold: queries.hold };
    }

    const tagOf = (outcome: Result.Result<unknown, { readonly _tag: string }>) =>
      Result.isFailure(outcome) ? outcome.failure._tag : "ok";

    const oneShortOfTheCap = () =>
      Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        yield* seedMember(chat.id, "usr_bob", "admin");
        for (let i = 0; i < MAX_CHAT_MEMBERS - 3; i++) {
          yield* seedMember(chat.id, `usr_filler_${i}`);
        }
        return chat;
      });

    const membersOf = (chatId: string) =>
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.promise(() =>
          db
            .select({ profileId: chatMembers.profileId })
            .from(chatMembers)
            .where(eq(chatMembers.chatId, chatId)),
        );
      });

    it.live("of two adds that both read the last free place, the second is refused", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* oneShortOfTheCap();

        const insert = h.hold(/^insert into "chat_members"/);
        const adding = yield* Effect.forkChild(
          Effect.result(addMember(chat.id, "usr_dave", "usr_alice")),
        );
        yield* Effect.promise(() => insert.reached);
        yield* addMember(chat.id, "usr_erin", "usr_bob");
        insert.release();

        expect(tagOf(yield* Fiber.join(adding))).toBe("MemberLimitReached");
        const members = yield* membersOf(chat.id);
        expect(members).toHaveLength(MAX_CHAT_MEMBERS);
        expect(members.map((m) => m.profileId)).not.toContain("usr_dave");
      }).pipe(Effect.provide(h.layer));
    });

    it.live("a requester demoted while the chat filled is refused for the role first", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* oneShortOfTheCap();

        const insert = h.hold(/^insert into "chat_members"/);
        const adding = yield* Effect.forkChild(
          Effect.result(addMember(chat.id, "usr_dave", "usr_alice")),
        );
        yield* Effect.promise(() => insert.reached);
        yield* addMember(chat.id, "usr_erin", "usr_bob");
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .update(chatMembers)
            .set({ role: "member" })
            .where(and(eq(chatMembers.chatId, chat.id), eq(chatMembers.profileId, "usr_alice"))),
        );
        insert.release();

        expect(tagOf(yield* Fiber.join(adding))).toBe("NotChatAdmin");
        expect((yield* membersOf(chat.id)).map((m) => m.profileId)).not.toContain("usr_dave");
      }).pipe(Effect.provide(h.layer));
    });
  });

  it.effect("listChats applies the default limit (50) and returns newest first", () =>
    Effect.gen(function* () {
      const base = Date.now();
      for (let i = 0; i < 55; i++) {
        const chat = yield* seedChat({
          type: "group",
          title: `Chat ${i}`,
          createdAt: new Date(base + i * 1000),
        });
        yield* seedMember(chat.id, "usr_alice");
      }
      const { chats: page } = yield* listChats("usr_alice");
      expect(page).toHaveLength(50);
      expect(page[0]!.title).toBe("Chat 54");
      expect(page[49]!.title).toBe("Chat 5");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats respects an explicit limit and clamps above the max (100)", () =>
    Effect.gen(function* () {
      const base = Date.now();
      for (let i = 0; i < 105; i++) {
        const chat = yield* seedChat({
          type: "group",
          title: `Chat ${i}`,
          createdAt: new Date(base + i * 1000),
        });
        yield* seedMember(chat.id, "usr_alice");
      }
      const { chats: small } = yield* listChats("usr_alice", { limit: 2 });
      expect(small).toHaveLength(2);
      expect(small[0]!.title).toBe("Chat 104");
      expect(small[1]!.title).toBe("Chat 103");

      const { chats: clamped } = yield* listChats("usr_alice", { limit: 9999 });
      expect(clamped).toHaveLength(100);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats supports cursor-based pagination", () =>
    Effect.gen(function* () {
      const base = Date.now();
      for (let i = 0; i < 5; i++) {
        const chat = yield* seedChat({
          type: "group",
          title: `Chat ${i}`,
          createdAt: new Date(base + i * 1000),
        });
        yield* seedMember(chat.id, "usr_alice");
      }
      const page1 = yield* listChats("usr_alice", { limit: 2 });
      expect(page1.chats.map((c) => c.title)).toEqual(["Chat 4", "Chat 3"]);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextCursor).toBe(page1.chats[1]!.id);

      const page2 = yield* listChats("usr_alice", { limit: 2, cursor: page1.nextCursor! });
      expect(page2.chats.map((c) => c.title)).toEqual(["Chat 2", "Chat 1"]);
      expect(page2.hasMore).toBe(true);

      const page3 = yield* listChats("usr_alice", { limit: 2, cursor: page2.nextCursor! });
      expect(page3.chats.map((c) => c.title)).toEqual(["Chat 0"]);
      expect(page3.hasMore).toBe(false);
      expect(page3.nextCursor).toBeNull();

      const page4 = yield* listChats("usr_alice", { limit: 2, cursor: page3.chats[0]!.id });
      expect(page4.chats).toHaveLength(0);
      expect(page4.hasMore).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats does not skip chats created in the same second", () =>
    Effect.gen(function* () {
      const ts = new Date(Math.floor(Date.now() / 1000) * 1000);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const chat = yield* seedChat({ type: "group", title: `Burst ${i}`, createdAt: ts });
        yield* seedMember(chat.id, "usr_alice");
        ids.push(chat.id);
      }
      const seen: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = yield* listChats("usr_alice", { limit: 2, cursor });
        seen.push(...page.chats.map((c) => c.id));
        if (!page.hasMore) break;
        cursor = page.nextCursor!;
      }
      expect(seen.toSorted()).toEqual(ids.toSorted());
      expect(new Set(seen).size).toBe(ids.length);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats rejects an unknown cursor instead of returning page 1", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice");
      const result = yield* Effect.result(
        listChats("usr_alice", { cursor: "chat_does_not_exist" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listChats rejects a cursor naming a chat the caller is not a member of", () =>
    Effect.gen(function* () {
      const mine = yield* seedChat({ type: "group", title: "Mine" });
      yield* seedMember(mine.id, "usr_alice");
      const foreign = yield* seedChat({ type: "group", title: "Not Mine" });
      yield* seedMember(foreign.id, "usr_bob", "admin");

      const result = yield* Effect.result(listChats("usr_alice", { cursor: foreign.id }));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember rejects with MemberLimitReached at the member cap", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      for (let i = 0; i < 499; i++) {
        yield* seedMember(chat.id, `usr_filler_${i}`);
      }
      const result = yield* Effect.result(addMember(chat.id, "usr_overflow", "usr_alice"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("MemberLimitReached");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("getChatMembers applies the default limit (100)", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      for (let i = 0; i < 105; i++) {
        yield* seedMember(chat.id, `usr_member_${i}`);
      }
      const { members: page } = yield* getChatMembers(chat.id);
      expect(page).toHaveLength(100);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("getChatMembers pages with limit/offset without overlap or gaps", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      for (let i = 0; i < 4; i++) {
        yield* seedMember(chat.id, `usr_member_${i}`);
      }
      const { members: all } = yield* getChatMembers(chat.id);
      expect(all).toHaveLength(5);

      const { members: page1 } = yield* getChatMembers(chat.id, { limit: 2, offset: 0 });
      const { members: page2 } = yield* getChatMembers(chat.id, { limit: 2, offset: 2 });
      const { members: page3 } = yield* getChatMembers(chat.id, { limit: 2, offset: 4 });
      expect(page1.map((m) => m.id)).toEqual(all.slice(0, 2).map((m) => m.id));
      expect(page2.map((m) => m.id)).toEqual(all.slice(2, 4).map((m) => m.id));
      expect(page3.map((m) => m.id)).toEqual(all.slice(4, 5).map((m) => m.id));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("getChatMembers returns empty for an offset beyond the end", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const { members: page } = yield* getChatMembers(chat.id, { limit: 10, offset: 50 });
      expect(page).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat creates a class='c2b', type='group' chat with all members", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      expect(chat.class).toBe("c2b");
      expect(chat.type).toBe("group");
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(2);
      const profileIds = members.map((m) => m.profileId).toSorted();
      expect(profileIds).toEqual(["usr_a", "usr_b"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat opens a chat with one member, counting a repeat once", () =>
    Effect.gen(function* () {
      for (const memberProfileIds of [["usr_a"], ["usr_a", "usr_a"]]) {
        const chat = yield* provisionC2bChat({ memberProfileIds, createdByProfileId: "usr_a" });
        const { members } = yield* getChatMembers(chat.id);
        expect(members.map((m) => m.profileId)).toEqual(["usr_a"]);
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat rejects a chat with no members", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        provisionC2bChat({ memberProfileIds: [], createdByProfileId: "usr_a" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat includes a title when provided", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
        title: "Enquiry #1",
      });
      expect(chat.title).toBe("Enquiry #1");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const returned = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
        title: "Enquiry #1",
      });
      const stored = yield* getChat(returned.id);
      expect(stored).toEqual(returned);
      expect(returned.class).toBe("c2b");
      expect(returned.createdAt.getTime() % 1000).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember does not disclose the class to a non-member", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(removeMember(chat.id, "usr_zed", "usr_zed"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotChatMember");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat does not disclose the class to a non-member", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(updateChat(chat.id, { title: "x" }, "usr_zed"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotChatAdmin");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat rejects a c2b chat member without disclosing the class", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(updateChat(chat.id, { title: "Nope" }, "usr_a"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotChatAdmin");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat rejects a c2b chat once someone can pass the admin gate", () =>
    Effect.gen(function* () {
      const chat = yield* seedC2bChat({ type: "group" });
      yield* seedMember(chat.id, "usr_a", "admin");

      const result = yield* Effect.result(updateChat(chat.id, { title: "Nope" }, "usr_a"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotC2cChat");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember rejects a c2b chat member without disclosing the class", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(addMember(chat.id, "usr_c", "usr_a"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotChatAdmin");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("addMember rejects a c2b chat once someone can pass the admin gate", () =>
    Effect.gen(function* () {
      const chat = yield* seedC2bChat({ type: "group" });
      yield* seedMember(chat.id, "usr_a", "admin");

      const result = yield* Effect.result(addMember(chat.id, "usr_c", "usr_a"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotC2cChat");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("removeMember rejects a c2b chat, including self-removal", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const selfLeave = yield* Effect.result(removeMember(chat.id, "usr_a", "usr_a"));
      expect(Result.isFailure(selfLeave)).toBe(true);
      if (Result.isFailure(selfLeave)) expect(selfLeave.failure._tag).toBe("NotC2cChat");

      const { members } = yield* getChatMembers(chat.id);
      expect(members.map((m) => m.profileId).toSorted()).toEqual(["usr_a", "usr_b"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  describe("addC2bMember", () => {
    function held() {
      const { db } = createTestDb();
      const queries = holdQueries(db);
      return { layer: Layer.succeed(Db, { db: queries.db }), hold: queries.hold };
    }

    const tagOf = (outcome: Result.Result<unknown, { readonly _tag: string }>) =>
      Result.isFailure(outcome) ? outcome.failure._tag : "ok";

    const membersOf = (chatId: string) =>
      Effect.map(getChatMembers(chatId, { limit: MAX_CHAT_MEMBERS }), ({ members }) => members);

    const openedByOne = provisionC2bChat({
      memberProfileIds: ["usr_couple"],
      createdByProfileId: "usr_couple",
    });

    const c2bChatOf = (size: number) =>
      provisionC2bChat({
        memberProfileIds: Array.from({ length: size }, (_, i) => `usr_member_${i}`),
        createdByProfileId: "usr_member_0",
      });

    it.effect("adds a member, who can then send", () =>
      Effect.gen(function* () {
        const chat = yield* openedByOne;
        const before = yield* Effect.result(sendC2bMessage(chat.id, "usr_vendor", { body: "Hi" }));
        expect(tagOf(before)).toBe("NotChatMember");

        yield* addC2bMember(chat.id, "usr_vendor");

        const joined = (yield* membersOf(chat.id)).find((m) => m.profileId === "usr_vendor");
        expect(joined?.role).toBe("member");
        expect(joined?.id).toMatch(/^cmem_/);
        const sent = yield* sendC2bMessage(chat.id, "usr_vendor", { body: "Hi" });
        expect(sent.senderProfileId).toBe("usr_vendor");
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.effect("records a join as at least one second after the chat opened", () =>
      Effect.gen(function* () {
        const openedAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000);
        const chat = yield* seedC2bChat({ type: "group", createdAt: openedAt });
        yield* addC2bMember(chat.id, "usr_vendor");
        const [joined] = yield* membersOf(chat.id);
        expect(joined!.joinedAt.getTime()).toBe(openedAt.getTime() + 1000);
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.effect("records the time of a join to an older chat", () =>
      Effect.gen(function* () {
        const chat = yield* seedC2bChat({ type: "group", createdAt: new Date(1_700_000_000_000) });
        const from = Math.floor(Date.now() / 1000) * 1000;
        yield* addC2bMember(chat.id, "usr_vendor");
        const [joined] = yield* membersOf(chat.id);
        expect(joined!.joinedAt.getTime()).toBeGreaterThanOrEqual(from);
        expect(joined!.joinedAt.getTime()).toBeLessThanOrEqual(Date.now());
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.effect("joining again changes nothing", () =>
      Effect.gen(function* () {
        const chat = yield* openedByOne;
        yield* addC2bMember(chat.id, "usr_vendor");
        const once = yield* membersOf(chat.id);
        yield* addC2bMember(chat.id, "usr_vendor");
        yield* addC2bMember(chat.id, "usr_couple");
        expect(yield* membersOf(chat.id)).toEqual(once);
        expect(once).toHaveLength(2);
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.live("two joins at once by one person leave one row, and both succeed", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* openedByOne;
        const insert = h.hold(/^insert into "chat_members"/);
        const first = yield* Effect.forkChild(Effect.result(addC2bMember(chat.id, "usr_vendor")));
        yield* Effect.promise(() => insert.reached);
        const second = yield* Effect.result(addC2bMember(chat.id, "usr_vendor"));
        insert.release();

        expect([tagOf(yield* Fiber.join(first)), tagOf(second)]).toEqual(["ok", "ok"]);
        const joined = (yield* membersOf(chat.id)).map((m) => m.profileId).toSorted();
        expect(joined).toEqual(["usr_couple", "usr_vendor"]);
      }).pipe(Effect.provide(h.layer));
    });

    it.live("two colleagues joining at once each get a row, and both can send", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* openedByOne;
        const reply = (profileId: string) =>
          Effect.andThen(
            addC2bMember(chat.id, profileId),
            sendC2bMessage(chat.id, profileId, { body: `From ${profileId}` }),
          );
        const insert = h.hold(/^insert into "chat_members"/);
        const first = yield* Effect.forkChild(reply("usr_vendor"));
        yield* Effect.promise(() => insert.reached);
        const second = yield* reply("usr_colleague");
        insert.release();

        expect((yield* Fiber.join(first)).body).toBe("From usr_vendor");
        expect(second.body).toBe("From usr_colleague");
        const joined = (yield* membersOf(chat.id)).map((m) => m.profileId).toSorted();
        expect(joined).toEqual(["usr_colleague", "usr_couple", "usr_vendor"]);
      }).pipe(Effect.provide(h.layer));
    });

    it.effect("refuses a c2c chat, for a stranger to it and for one of its members", () =>
      Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");
        for (const profileId of ["usr_vendor", "usr_alice"]) {
          const result = yield* Effect.result(addC2bMember(chat.id, profileId));
          expect(tagOf(result)).toBe("NotC2bChat");
        }
        expect((yield* membersOf(chat.id)).map((m) => m.profileId)).toEqual(["usr_alice"]);
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.effect("fails ChatNotFound for a chat that is not there", () =>
      Effect.gen(function* () {
        const result = yield* Effect.result(addC2bMember("chat_nonexistent", "usr_vendor"));
        expect(tagOf(result)).toBe("ChatNotFound");
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.effect("a full chat takes nobody new, and still answers someone already in it", () =>
      Effect.gen(function* () {
        const chat = yield* c2bChatOf(MAX_CHAT_MEMBERS);
        const refused = yield* Effect.result(addC2bMember(chat.id, "usr_vendor"));
        expect(tagOf(refused)).toBe("MemberLimitReached");
        yield* addC2bMember(chat.id, "usr_member_1");
        expect(yield* membersOf(chat.id)).toHaveLength(MAX_CHAT_MEMBERS);
      }).pipe(Effect.provide(createTestLayer())),
    );

    it.live("of two joins for the last place, the second to write is refused", () => {
      const h = held();
      return Effect.gen(function* () {
        const chat = yield* c2bChatOf(MAX_CHAT_MEMBERS - 1);
        const insert = h.hold(/^insert into "chat_members"/);
        const first = yield* Effect.forkChild(Effect.result(addC2bMember(chat.id, "usr_vendor")));
        yield* Effect.promise(() => insert.reached);
        yield* addC2bMember(chat.id, "usr_colleague");
        insert.release();

        expect(tagOf(yield* Fiber.join(first))).toBe("MemberLimitReached");
        const members = yield* membersOf(chat.id);
        expect(members).toHaveLength(MAX_CHAT_MEMBERS);
        expect(members.map((m) => m.profileId)).not.toContain("usr_vendor");
      }).pipe(Effect.provide(h.layer));
    });
  });

  it.effect("addMember returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const past = new Date(1_700_000_000_000);
      const chat = yield* createChat({ type: "group" }, "usr_alice");
      const returned = yield* addMember(chat.id, "usr_bob", "usr_alice");

      const { members } = yield* getChatMembers(chat.id);
      const stored = members.find((m) => m.profileId === "usr_bob");
      expect(stored).toEqual(returned);
      expect(returned.joinedAt.getTime() % 1000).toBe(0);
      expect(returned.id).toMatch(/^cmem_/);
      expect(returned.joinedAt.getTime()).toBeGreaterThan(past.getTime());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const past = new Date(1_700_000_000_000);
      const chat = yield* seedChat({ type: "group", title: "Before", createdAt: past });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const returned = yield* updateChat(chat.id, { title: "After" }, "usr_alice");

      const stored = yield* getChat(chat.id);
      expect(stored).toEqual(returned);
      expect(returned.title).toBe("After");
      expect(returned.updatedAt.getTime() % 1000).toBe(0);
      expect(returned.updatedAt.getTime()).toBeGreaterThan(past.getTime());
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("updateChat with no title keeps the stored one, in the row it returns", () =>
    Effect.gen(function* () {
      const chat = yield* createChat({ type: "group", title: "Keep me" }, "usr_alice");
      const returned = yield* updateChat(chat.id, {}, "usr_alice");

      expect(returned.title).toBe("Keep me");
      expect(yield* getChat(chat.id)).toEqual(returned);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const returned = yield* createChat(
        {
          type: "event",
          title: "Team",
          eventId: "evt_123",
          memberProfileIds: ["usr_bob"],
        },
        "usr_alice",
      );
      const stored = yield* getChat(returned.id);
      expect(stored).toEqual(returned);
      expect(stored.eventId).toBe("evt_123");
      expect(returned.class).toBe("c2c");
      expect(returned.createdAt.getTime() % 1000).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat rejects memberProfileIds over the cap without ever checking consent", () =>
    Effect.gen(function* () {
      let consentCalls = 0;
      setConsentGate(() => {
        consentCalls++;
        return Promise.resolve(true);
      });
      const overCap = Array.from({ length: MAX_CHAT_MEMBERS + 1 }, (_, i) => `usr_overflow_${i}`);
      const result = yield* Effect.result(
        createChat({ type: "group", memberProfileIds: overCap }, "usr_alice"),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
      expect(consentCalls).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat refuses the creator plus MAX_CHAT_MEMBERS others before any write", () =>
    Effect.gen(function* () {
      let consentCalls = 0;
      setConsentGate(() => {
        consentCalls++;
        return Promise.resolve(true);
      });
      const others = Array.from({ length: MAX_CHAT_MEMBERS }, (_, i) => `usr_other_${i}`);
      const result = yield* Effect.result(
        createChat({ type: "group", memberProfileIds: others }, "usr_alice"),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("MemberLimitReached");
      }
      expect(consentCalls).toBe(0);
      const { db } = yield* Db;
      expect(yield* Effect.promise(() => db.select().from(chatsTable))).toHaveLength(0);
      expect(yield* Effect.promise(() => db.select().from(chatMembers))).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat counts each person once, so a full list naming the creator fits", () =>
    Effect.gen(function* () {
      const others = Array.from({ length: MAX_CHAT_MEMBERS - 1 }, (_, i) => `usr_other_${i}`);
      const chat = yield* createChat(
        { type: "group", memberProfileIds: ["usr_alice", ...others] },
        "usr_alice",
      );
      const { members } = yield* getChatMembers(chat.id, { limit: MAX_CHAT_MEMBERS });
      expect(members).toHaveLength(MAX_CHAT_MEMBERS);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat counts each person once, so a full list with a repeated id fits", () =>
    Effect.gen(function* () {
      const others = Array.from({ length: MAX_CHAT_MEMBERS - 1 }, (_, i) => `usr_other_${i}`);
      const chat = yield* createChat(
        { type: "group", memberProfileIds: [...others, others[0]!] },
        "usr_alice",
      );
      const { members } = yield* getChatMembers(chat.id, { limit: MAX_CHAT_MEMBERS });
      expect(members).toHaveLength(MAX_CHAT_MEMBERS);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "provisionC2bChat rejects memberProfileIds over the cap without creating a chat row",
    () =>
      Effect.gen(function* () {
        const overCap = Array.from({ length: MAX_CHAT_MEMBERS + 1 }, (_, i) => `usr_overflow_${i}`);
        const result = yield* Effect.result(
          provisionC2bChat({ memberProfileIds: overCap, createdByProfileId: "usr_a" }),
        );
        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure._tag).toBe("ValidationError");
        }
        const { db } = yield* Db;
        const rows = yield* Effect.promise(() => db.select().from(chatsTable));
        expect(rows).toHaveLength(0);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("createChat lands every member across more than one chunked INSERT", () =>
    Effect.gen(function* () {
      const memberIds = Array.from({ length: 25 }, (_, i) => `usr_member_${i}`);
      const chat = yield* createChat({ type: "group", memberProfileIds: memberIds }, "usr_alice");
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(26);
      const profileIds = new Set(members.map((m) => m.profileId));
      expect(profileIds.has("usr_alice")).toBe(true);
      for (const id of memberIds) expect(profileIds.has(id)).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("provisionC2bChat lands every member across more than one chunked INSERT", () =>
    Effect.gen(function* () {
      const memberIds = Array.from({ length: 26 }, (_, i) => `usr_biz_${i}`);
      const chat = yield* provisionC2bChat({
        memberProfileIds: memberIds,
        createdByProfileId: memberIds[0]!,
      });
      const { members } = yield* getChatMembers(chat.id);
      expect(members).toHaveLength(26);
      const profileIds = new Set(members.map((m) => m.profileId));
      for (const id of memberIds) expect(profileIds.has(id)).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.live(
    "concurrent addMember for the same profile yields exactly one success and one AlreadyMember",
    () => {
      const queries = holdQueries(createTestDb().db);
      return Effect.gen(function* () {
        const chat = yield* seedChat({ type: "group" });
        yield* seedMember(chat.id, "usr_alice", "admin");

        const insert = queries.hold(/^insert into "chat_members"/);
        const first = yield* Effect.forkChild(
          Effect.result(addMember(chat.id, "usr_racer", "usr_alice")),
        );
        yield* Effect.promise(() => insert.reached);
        const second = yield* Effect.result(addMember(chat.id, "usr_racer", "usr_alice"));
        insert.release();
        const firstOutcome = yield* Fiber.join(first);

        expect(Result.isSuccess(second)).toBe(true);
        expect(Result.isFailure(firstOutcome) ? firstOutcome.failure._tag : "ok").toBe(
          "AlreadyMember",
        );
        const { members } = yield* getChatMembers(chat.id);
        expect(members).toHaveLength(2);
        expect(members.filter((m) => m.profileId === "usr_racer")).toHaveLength(1);
      }).pipe(Effect.provide(Layer.succeed(Db, { db: queries.db })));
    },
  );

  describe("isUniqueConstraintFailure", () => {
    it("matches an unwrapped bun:sqlite-style top-level message", () => {
      const error = new Error(
        "UNIQUE constraint failed: chat_members.chat_id, chat_members.profile_id",
      );
      expect(isUniqueConstraintFailure(error)).toBe(true);
    });

    it("matches at the deepest checked level (5 nested errors, depth 4)", () => {
      const bottom = new Error(
        "UNIQUE constraint failed: chat_members.chat_id, chat_members.profile_id",
      );
      const level3 = new Error("level3", { cause: bottom });
      const level2 = new Error("level2", { cause: level3 });
      const level1 = new Error("level1", { cause: level2 });
      const top = new Error("top", { cause: level1 });
      expect(isUniqueConstraintFailure(top)).toBe(true);
    });

    it("does not match past the 5-level bound", () => {
      const bottom = new Error(
        "UNIQUE constraint failed: chat_members.chat_id, chat_members.profile_id",
      );
      const level4 = new Error("level4", { cause: bottom });
      const level3 = new Error("level3", { cause: level4 });
      const level2 = new Error("level2", { cause: level3 });
      const level1 = new Error("level1", { cause: level2 });
      const top = new Error("top", { cause: level1 });
      expect(isUniqueConstraintFailure(top)).toBe(false);
    });

    it("does not match a differently-shaped constraint failure", () => {
      expect(isUniqueConstraintFailure(new Error("FOREIGN KEY constraint failed"))).toBe(false);
    });

    it("does not match a non-Error value", () => {
      expect(isUniqueConstraintFailure("boom")).toBe(false);
      expect(isUniqueConstraintFailure(undefined)).toBe(false);
      expect(isUniqueConstraintFailure(null)).toBe(false);
    });

    it("matches a genuine bun:sqlite error from a real duplicate insert", async () => {
      const sqlite = new Database(":memory:");
      applySchema(sqlite);
      const db = drizzle({ client: sqlite });
      const chatId = "chat_unique_test";
      const now = new Date();
      await db.insert(chatsTable).values({
        id: chatId,
        type: "group",
        class: "c2c",
        title: null,
        eventId: null,
        createdByProfileId: "usr_alice",
        createdAt: now,
        updatedAt: now,
      });
      const memberRow = {
        id: "cmem_unique_test",
        chatId,
        profileId: "usr_bob",
        role: "member" as const,
        joinedAt: now,
      };
      await db.insert(chatMembers).values(memberRow);

      let captured: unknown;
      try {
        await db.insert(chatMembers).values({ ...memberRow, id: "cmem_unique_test_2" });
      } catch (error) {
        captured = error;
      }
      expect(captured).toBeDefined();
      expect(isUniqueConstraintFailure(captured)).toBe(true);
    });
  });
});
