import type { SQLQueryBindings } from "bun:sqlite";

import { it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { describe, expect } from "vitest";

import { provisionC2bChat } from "../../src/services/chats";
import {
  sendMessage,
  listMessages,
  sendC2bMessage,
  listC2bMessages,
} from "../../src/services/messages";
import {
  createCapturingTestLayer,
  createTestLayer,
  seedChat,
  seedC2bMessage,
  seedMember,
  seedMessage,
} from "../helpers/db";

describe("messages service", () => {
  it.effect("sendMessage stores an encrypted message", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const msg = yield* sendMessage(chat.id, "usr_alice", {
        ciphertext: "dGVzdCBtZXNzYWdl",
        nonce: "YWJjZGVmMTIzNDU2",
      });
      expect(msg.id).toMatch(/^msg_/);
      expect(msg.chatId).toBe(chat.id);
      expect(msg.senderProfileId).toBe("usr_alice");
      expect(msg.ciphertext).toBe("dGVzdCBtZXNzYWdl");
      expect(msg.nonce).toBe("YWJjZGVmMTIzNDU2");
      expect(msg.createdAt).toBeInstanceOf(Date);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage fails for non-member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const result = yield* Effect.result(
        sendMessage(chat.id, "usr_bob", { ciphertext: "dGVzdA==", nonce: "bm9uY2U=" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage fails for nonexistent chat", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        sendMessage("chat_nope", "usr_alice", { ciphertext: "dGVzdA==", nonce: "bm9uY2U=" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ChatNotFound");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages fails for non-member", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const result = yield* Effect.result(listMessages(chat.id, "usr_bob"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage fails with ValidationError for oversized ciphertext", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const result = yield* Effect.result(
        sendMessage(chat.id, "usr_alice", {
          ciphertext: "X".repeat(262_145),
          nonce: "bm9uY2U=",
        }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages supports cursor-based pagination", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");

      const baseTime = new Date("2030-01-01T00:00:00.000Z").getTime();
      for (let i = 0; i < 5; i++) {
        yield* seedMessage(chat.id, "usr_alice", `msg${i}`, new Date(baseTime + i * 1000));
      }

      const page1 = yield* listMessages(chat.id, "usr_alice", { limit: 2 });
      expect(page1).toHaveLength(2);
      expect(page1[0]!.ciphertext).toBe("msg4");
      expect(page1[1]!.ciphertext).toBe("msg3");

      const cursor = page1[1]!.id;
      const page2 = yield* listMessages(chat.id, "usr_alice", { limit: 2, cursor });
      expect(page2).toHaveLength(2);
      expect(page2[0]!.ciphertext).toBe("msg2");
      expect(page2[1]!.ciphertext).toBe("msg1");

      const cursor2 = page2[1]!.id;
      const page3 = yield* listMessages(chat.id, "usr_alice", { limit: 2, cursor: cursor2 });
      expect(page3).toHaveLength(1);
      expect(page3[0]!.ciphertext).toBe("msg0");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages rejects an unknown cursor instead of returning page 1", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      yield* seedMessage(chat.id, "usr_alice", "msg0", new Date("2030-01-01T00:00:00Z"));

      const result = yield* Effect.result(
        listMessages(chat.id, "usr_alice", { cursor: "msg_does_not_exist" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages rejects a cursor that belongs to a different chat", () =>
    Effect.gen(function* () {
      const chatA = yield* seedChat({ type: "group" });
      const chatB = yield* seedChat({ type: "group" });
      yield* seedMember(chatA.id, "usr_alice", "admin");
      yield* seedMember(chatB.id, "usr_alice", "admin");

      yield* seedMessage(chatA.id, "usr_alice", "a0", new Date("2030-01-01T00:00:00Z"));
      const foreign = yield* seedMessage(
        chatB.id,
        "usr_alice",
        "b0",
        new Date("2030-01-01T00:00:00Z"),
      );

      const result = yield* Effect.result(
        listMessages(chatA.id, "usr_alice", { cursor: foreign.id }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendC2bMessage stores plaintext body, null ciphertext/nonce", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const msg = yield* sendC2bMessage(chat.id, "usr_a", { body: "hello" });
      expect(msg.body).toBe("hello");
      expect(msg.ciphertext).toBeNull();
      expect(msg.nonce).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages does not disclose the class to a non-member", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(listMessages(chat.id, "usr_outsider"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotChatMember");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages fails NotC2cChat on a c2b chat", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      yield* sendC2bMessage(chat.id, "usr_a", { body: "commercially sensitive" });

      const result = yield* Effect.result(listMessages(chat.id, "usr_a"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) expect(result.failure._tag).toBe("NotC2cChat");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage fails NotC2cChat on a c2b chat", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });

      const result = yield* Effect.result(
        sendMessage(chat.id, "usr_a", { ciphertext: "dGVzdA==", nonce: "bm9uY2U=" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotC2cChat");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage does not disclose the class to a non-member", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });

      const result = yield* Effect.result(
        sendMessage(chat.id, "usr_outsider", { ciphertext: "dGVzdA==", nonce: "bm9uY2U=" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendC2bMessage fails NotC2bChat on a c2c chat", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const result = yield* Effect.result(sendC2bMessage(chat.id, "usr_alice", { body: "hello" }));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotC2bChat");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendC2bMessage fails NotChatMember for a non-member sender", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(
        sendC2bMessage(chat.id, "usr_outsider", { body: "hello" }),
      );
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotChatMember");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendC2bMessage fails ValidationError for empty body", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const result = yield* Effect.result(sendC2bMessage(chat.id, "usr_a", { body: "" }));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages fails NotC2bChat on a c2c chat", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      const result = yield* Effect.result(listC2bMessages(chat.id));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("NotC2bChat");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages fails ChatNotFound for missing chat", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(listC2bMessages("chat_nonexistent"));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ChatNotFound");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages tells an empty chat from a missing one", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      expect(yield* listC2bMessages(chat.id)).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages names the chat's fault before the cursor's", () =>
    Effect.gen(function* () {
      const c2c = yield* seedChat({ type: "group" });
      const missing = yield* Effect.flip(listC2bMessages("chat_none", { before: "msg_none" }));
      const wrong = yield* Effect.flip(listC2bMessages(c2c.id, { before: "msg_none" }));
      expect([missing._tag, wrong._tag]).toEqual(["ChatNotFound", "NotC2bChat"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages reads the chat and its page in one statement, in index order", () => {
    const { layer, captured, sqlite } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      for (const body of ["m1", "m2", "m3"]) {
        yield* seedC2bMessage(chat.id, "usr_b", body, new Date(1_756_500_000_000));
      }
      captured.length = 0;
      const page = yield* listC2bMessages(chat.id, { limit: 2 });
      expect(page.map((m) => m.senderSide)).toEqual(["business", "business"]);
      expect(captured).toHaveLength(1);
      const plan = sqlite
        .query<{ detail: string }, SQLQueryBindings[]>(`EXPLAIN QUERY PLAN ${captured[0]!.sql}`)
        .all(...(captured[0]!.params as SQLQueryBindings[]))
        .map((step) => step.detail);
      expect(plan).toEqual([
        expect.stringMatching(/^SEARCH chats USING INDEX sqlite_autoindex_chats_1 \(id=\?\)$/),
        expect.stringMatching(
          /^SEARCH messages USING INDEX messages_chat_created_idx \(chat_id=\?\) LEFT-JOIN$/,
        ),
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("listC2bMessages rejects an unknown before cursor", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      yield* sendC2bMessage(chat.id, "usr_a", { body: "first" });

      const result = yield* Effect.result(listC2bMessages(chat.id, { before: "msg_nope" }));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages rejects a cursor from another chat", () =>
    Effect.gen(function* () {
      const mine = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const theirs = yield* provisionC2bChat({
        memberProfileIds: ["usr_c", "usr_d"],
        createdByProfileId: "usr_c",
      });
      yield* sendC2bMessage(mine.id, "usr_a", { body: "mine" });
      const other = yield* sendC2bMessage(theirs.id, "usr_c", { body: "theirs" });

      const result = yield* Effect.result(listC2bMessages(mine.id, { before: other.id }));
      expect(Result.isFailure(result)).toBe(true);
      if (Result.isFailure(result)) {
        expect(result.failure._tag).toBe("ValidationError");
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendC2bMessage returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const returned = yield* sendC2bMessage(chat.id, "usr_a", { body: "hello" });
      const [stored] = yield* listC2bMessages(chat.id);
      expect(stored).toEqual(returned);
      expect(returned.createdAt.getTime() % 1000).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages pages through messages sharing one second", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const sameSecond = new Date(1_756_500_000_000);
      for (const body of ["m1", "m2", "m3", "m4", "m5"]) {
        yield* seedC2bMessage(chat.id, "usr_a", body, sameSecond);
      }

      const seen: string[] = [];
      let before: string | undefined;
      for (let page = 0; page < 5; page++) {
        const rows = yield* listC2bMessages(chat.id, { limit: 2, before });
        if (rows.length === 0) break;
        seen.push(...rows.map((r) => r.body!));
        before = rows[rows.length - 1]!.id;
      }

      expect(seen).toHaveLength(5);
      expect(seen.toSorted()).toEqual(["m1", "m2", "m3", "m4", "m5"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listMessages pages through messages sharing one second", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const sameSecond = new Date(1_756_500_000_000);
      for (const text of ["c1", "c2", "c3", "c4", "c5"]) {
        yield* seedMessage(chat.id, "usr_alice", text, sameSecond);
      }

      const seen: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const rows = yield* listMessages(chat.id, "usr_alice", { limit: 2, cursor });
        if (rows.length === 0) break;
        seen.push(...rows.map((r) => r.ciphertext!));
        cursor = rows[rows.length - 1]!.id;
      }

      expect(seen).toHaveLength(5);
      expect(seen.toSorted()).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("listC2bMessages returns the page after a valid cursor", () =>
    Effect.gen(function* () {
      const chat = yield* provisionC2bChat({
        memberProfileIds: ["usr_a", "usr_b"],
        createdByProfileId: "usr_a",
      });
      const base = new Date(1_756_500_000_000);
      yield* seedC2bMessage(chat.id, "usr_a", "oldest", new Date(base.getTime()));
      yield* seedC2bMessage(chat.id, "usr_a", "middle", new Date(base.getTime() + 1000));
      yield* seedC2bMessage(chat.id, "usr_a", "newest", new Date(base.getTime() + 2000));

      const page1 = yield* listC2bMessages(chat.id, { limit: 2 });
      expect(page1.map((m) => m.body)).toEqual(["newest", "middle"]);

      const page2 = yield* listC2bMessages(chat.id, { limit: 2, before: page1[1]!.id });
      expect(page2.map((m) => m.body)).toEqual(["oldest"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("sendMessage returns exactly what a later read returns", () =>
    Effect.gen(function* () {
      const chat = yield* seedChat({ type: "group" });
      yield* seedMember(chat.id, "usr_alice", "admin");
      const returned = yield* sendMessage(chat.id, "usr_alice", {
        ciphertext: "dGVzdCBtZXNzYWdl",
        nonce: "YWJjZGVmMTIzNDU2",
      });
      const [stored] = yield* listMessages(chat.id, "usr_alice");
      expect(stored).toEqual(returned);
      expect(returned.createdAt.getTime() % 1000).toBe(0);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
