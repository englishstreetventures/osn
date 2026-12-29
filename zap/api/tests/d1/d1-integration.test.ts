import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import type { D1Database as DrizzleD1, R2Bucket } from "@cloudflare/workers-types";
import { exportKeyToJwk, generateArcKeyPair, signArcToken } from "@shared/crypto/jwk";
import { createD1Db } from "@shared/db-utils";
import {
  chatMembers,
  chats,
  messages,
  serviceAccountKeys,
  serviceAccounts,
  zapAccountPurges,
} from "@zap/db/schema";
import { Db } from "@zap/db/service";
import { createSchemaSql } from "@zap/db/testing";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import worker, { type Env } from "../../src/index";
import { _resetServiceKeyCacheForTests } from "../../src/lib/arc-middleware";
import { MAX_CHAT_MEMBERS } from "../../src/lib/limits";
import { DELETED_SENDER, purgeAccount } from "../../src/services/accountErasure";
import {
  addC2bMember,
  addMember,
  createChat,
  getChatMembers,
  listChats,
  provisionC2bChat,
  removeMember,
  updateChat,
} from "../../src/services/chats";
import type { ConsentDenied } from "../../src/services/consent";
import { resetConsentGate, setConsentGate } from "../../src/services/consent";
import { listMessages, sendC2bMessage, sendMessage } from "../../src/services/messages";
import { holdQueries } from "../helpers/held-query";
import { OSN_ISSUER, osnArc } from "../helpers/osn-arc";

/* eslint-disable no-await-in-loop */

const ALICE = "usr_alice";
const BOB = "usr_bob";

let mf: Miniflare;
let layer: Layer.Layer<Db>;
let rawDb: ReturnType<typeof createD1Db>;
let entryD1: DrizzleD1;

const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
    r2Buckets: ["DELETION_RECORDS"],
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  entryD1 = d1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  rawDb = createD1Db(d1);
  layer = Layer.succeed(Db, { db: rawDb });
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  _resetServiceKeyCacheForTests();
  for (const table of [
    serviceAccountKeys,
    serviceAccounts,
    messages,
    chatMembers,
    chats,
    zapAccountPurges,
  ]) {
    await rawDb.delete(table);
  }
  resetConsentGate();
});

describe("zap/api over real D1 (Miniflare)", () => {
  it("createChat then listChats round-trips across async D1", async () => {
    const chat = await run(createChat({ type: "group", title: "Trip" }, ALICE));
    expect(chat.type).toBe("group");
    expect(chat.title).toBe("Trip");

    const mine = await run(listChats(ALICE));
    expect(mine.chats).toHaveLength(1);
    expect(mine.chats[0]!.id).toBe(chat.id);
  });

  it("sendMessage then listMessages persists via the async driver", async () => {
    setConsentGate(() => Promise.resolve(true));
    const chat = await run(createChat({ type: "dm", memberProfileIds: [BOB] }, ALICE));
    const members = await rawDb
      .select({ profileId: chatMembers.profileId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chat.id));
    expect(members.map((m) => m.profileId).toSorted()).toEqual([ALICE, BOB]);

    const sent = await run(
      sendMessage(chat.id, ALICE, { ciphertext: "deadbeef", nonce: "nonce123" }),
    );
    expect(sent.chatId).toBe(chat.id);

    const msgs = await run(listMessages(chat.id, ALICE));
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.ciphertext).toBe("deadbeef");
  });

  it("createChat fails closed when the consent gate throws, leaving no rows, over async D1", async () => {
    setConsentGate(() => Promise.reject(new Error("graph down")));
    const refused = await run(
      Effect.flip(createChat({ type: "dm", memberProfileIds: [BOB] }, ALICE)),
    );
    expect(refused._tag).toBe("ConsentDenied");
    expect((refused as ConsentDenied).reason).toBe("graph_unreachable");
    expect(await rawDb.select({ id: chats.id }).from(chats)).toHaveLength(0);
    expect(await rawDb.select({ id: chatMembers.id }).from(chatMembers)).toHaveLength(0);
  });

  it("rejects a message from a non-member over async D1", async () => {
    const chat = await run(createChat({ type: "group", title: "Private" }, ALICE));
    const refused = await run(
      Effect.flip(sendMessage(chat.id, BOB, { ciphertext: "ff", nonce: "n" })),
    );
    expect(refused._tag).toBe("NotChatMember");
  });

  it("removeMember removes a member, and refuses the last admin, over async D1", async () => {
    setConsentGate(() => Promise.resolve(true));
    const chat = await run(createChat({ type: "group", title: "Leaving" }, ALICE));
    await run(addMember(chat.id, BOB, ALICE));

    await run(removeMember(chat.id, BOB, ALICE));
    const refused = await run(Effect.flip(removeMember(chat.id, ALICE, ALICE)));
    expect(refused._tag).toBe("LastAdmin");

    const { members } = await run(getChatMembers(chat.id));
    expect(members.map((m) => [m.profileId, m.role])).toEqual([[ALICE, "admin"]]);
  });

  it("updateChat renames the chat for its admin over async D1", async () => {
    const chat = await run(createChat({ type: "group", title: "Before" }, ALICE));

    expect((await run(updateChat(chat.id, { title: "After" }, ALICE))).title).toBe("After");
    const mine = await run(listChats(ALICE));
    expect(mine.chats[0]!.title).toBe("After");
  });

  it("addMember holds the member cap in its insert over async D1", async () => {
    setConsentGate(() => Promise.resolve(true));
    const chat = await run(createChat({ type: "group", title: "Full" }, ALICE));
    await rawDb.run(
      sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MAX_CHAT_MEMBERS - 2})
          INSERT INTO chat_members (id, chat_id, profile_id, role, joined_at)
          SELECT 'cmem_seed_' || i, ${chat.id}, 'usr_seed_' || i, 'member', 0 FROM n`,
    );
    const queries = holdQueries(rawDb);
    const heldLayer = Layer.succeed(Db, { db: queries.db });
    const runHeld = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
      Effect.runPromise(eff.pipe(Effect.provide(heldLayer)));

    const insert = queries.hold(/^insert into "chat_members"/);
    const adding = runHeld(Effect.flip(addMember(chat.id, "usr_dave", ALICE)));
    await insert.reached;
    const erin = await runHeld(addMember(chat.id, "usr_erin", ALICE));
    insert.release();

    expect(erin.profileId).toBe("usr_erin");
    expect((await adding)._tag).toBe("MemberLimitReached");
    const members = await rawDb
      .select({ profileId: chatMembers.profileId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chat.id));
    expect(members).toHaveLength(MAX_CHAT_MEMBERS);
    expect(members.map((m) => m.profileId)).not.toContain("usr_dave");
  });

  it("addC2bMember tells a new member, a repeat and a c2c chat apart over async D1", async () => {
    const opened = await run(
      provisionC2bChat({ memberProfileIds: [ALICE], createdByProfileId: ALICE }),
    );
    const openedAt = new Date(opened.createdAt.getTime() + 60_000);
    await rawDb.update(chats).set({ createdAt: openedAt }).where(eq(chats.id, opened.id));
    const membersOf = (chatId: string) =>
      rawDb
        .select({
          profileId: chatMembers.profileId,
          role: chatMembers.role,
          joinedAt: chatMembers.joinedAt,
        })
        .from(chatMembers)
        .where(eq(chatMembers.chatId, chatId));

    await run(addC2bMember(opened.id, BOB));
    const joined = await membersOf(opened.id);
    expect(joined.find((m) => m.profileId === BOB)).toEqual({
      profileId: BOB,
      role: "member",
      joinedAt: new Date(openedAt.getTime() + 1000),
    });

    await run(addC2bMember(opened.id, BOB));
    expect(await membersOf(opened.id)).toEqual(joined);
    expect(joined).toHaveLength(2);

    const c2c = await run(createChat({ type: "group", title: "Private" }, ALICE));
    const refused = await run(Effect.flip(addC2bMember(c2c.id, BOB)));
    expect(refused._tag).toBe("NotC2bChat");
    expect((await membersOf(c2c.id)).map((m) => m.profileId)).toEqual([ALICE]);

    const missing = await run(Effect.flip(addC2bMember("chat_nonexistent", BOB)));
    expect(missing._tag).toBe("ChatNotFound");
  });

  it("sendC2bMessage stores a key once, and answers a repeat with the stored message, over async D1", async () => {
    const { id: chatId } = await run(
      provisionC2bChat({ memberProfileIds: [ALICE], createdByProfileId: ALICE }),
    );
    const message = { body: "Hello", side: "consumer", key: "draft_1" };
    const first = await run(sendC2bMessage(chatId, ALICE, message));
    const updatedAt = new Date("2026-01-01T00:00:00Z");
    await rawDb.update(chats).set({ updatedAt }).where(eq(chats.id, chatId));

    expect(await run(sendC2bMessage(chatId, ALICE, message))).toEqual(first);
    expect((await rawDb.select().from(messages)).map((m) => m.id)).toEqual([first.id]);
    expect((await rawDb.select().from(chats)).map((chat) => chat.updatedAt)).toEqual([updatedAt]);
  });

  it("createChat writes a chat of exactly MAX_CHAT_MEMBERS over async D1", async () => {
    setConsentGate(() => Promise.resolve(true));
    const others = Array.from({ length: MAX_CHAT_MEMBERS - 1 }, (_, i) => `usr_other_${i}`);
    const chat = await run(createChat({ type: "group", memberProfileIds: others }, ALICE));
    const members = await rawDb
      .select({ profileId: chatMembers.profileId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chat.id));
    expect(members).toHaveLength(MAX_CHAT_MEMBERS);
  });

  it("erases an account in one batch on D1's foreign keys", async () => {
    const now = new Date();
    await rawDb.insert(chats).values([
      {
        id: "chat_alone",
        type: "group",
        class: "c2c",
        createdByProfileId: "usr_gone",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat_shared",
        type: "dm",
        class: "c2c",
        createdByProfileId: "usr_gone",
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await rawDb.insert(chatMembers).values([
      { id: "cmem_1", chatId: "chat_alone", profileId: "usr_gone", role: "admin", joinedAt: now },
      { id: "cmem_2", chatId: "chat_shared", profileId: "usr_gone", role: "member", joinedAt: now },
      {
        id: "cmem_3",
        chatId: "chat_shared",
        profileId: "usr_stays",
        role: "member",
        joinedAt: now,
      },
    ]);
    await rawDb.insert(messages).values([
      {
        id: "msg_1",
        chatId: "chat_alone",
        senderProfileId: "usr_gone",
        ciphertext: "a",
        nonce: "n",
        createdAt: now,
      },
      {
        id: "msg_2",
        chatId: "chat_shared",
        senderProfileId: "usr_gone",
        ciphertext: "b",
        nonce: "n",
        createdAt: now,
      },
    ]);

    const result = await run(purgeAccount("acc_gone", ["usr_gone"]));

    expect(result.kept).toHaveLength(1);
    expect((await rawDb.select({ id: chats.id }).from(chats)).map((c) => c.id)).toEqual([
      "chat_shared",
    ]);
    expect(
      await rawDb.select({ id: messages.id, sender: messages.senderProfileId }).from(messages),
    ).toEqual([{ id: "msg_2", sender: DELETED_SENDER }]);
    expect((await run(purgeAccount("acc_gone", ["usr_gone"]))).alreadyProcessed).toBe(true);
  });
});

describe("zap-api's Worker entry and its deletion records", () => {
  it("records osn-api's erasure in the bucket bound as DELETION_RECORDS", async () => {
    const osn = await osnArc();
    try {
      const bucket = (await mf.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
      const env: Env = {
        DB: entryD1,
        DELETION_RECORDS: bucket,
        OSN_ISSUER_URL: OSN_ISSUER,
        OSN_JWKS_URL: `${OSN_ISSUER}/.well-known/jwks.json`,
      };
      const res = await worker.fetch(
        new Request("http://localhost/internal/account-deleted", {
          method: "POST",
          headers: {
            authorization: await osn.token("account:erase"),
            "content-type": "application/json",
          },
          body: JSON.stringify({ accountId: "acc_entry", profileIds: ["usr_entry"], choices: {} }),
        }),
        env,
      );
      expect(res.status).toBe(200);
      const listed = await bucket.list({ prefix: "records/" });
      expect(listed.objects).toHaveLength(1);
      const stored = await bucket.get(listed.objects[0]!.key);
      expect(JSON.parse((await stored?.text()) ?? "null")).toEqual({
        v: 1,
        kind: "account_erased",
        at: expect.any(Number),
        accountId: "acc_entry",
        profileIds: ["usr_entry"],
      });
    } finally {
      osn.restore();
    }
  });

  it("replays a recorded erasure on restored rows through its own fetch, leaving the bystander's chat", async () => {
    const bucket = (await mf.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
    const mine = await run(createChat({ type: "group", title: "Mine" }, "usr_replayed"));
    const theirs = await run(createChat({ type: "group", title: "Theirs" }, BOB));
    const since = Date.now() - 5_000;
    await bucket.put(
      `records/${String(since + 1)}-account_erased-${"e".repeat(32)}.json`,
      JSON.stringify({
        v: 1,
        kind: "account_erased",
        at: since + 1,
        accountId: "acc_replayed",
        profileIds: ["usr_replayed"],
      }),
    );
    const env: Env = {
      DB: entryD1,
      DELETION_RECORDS: bucket,
      OSN_ISSUER_URL: OSN_ISSUER,
      OSN_JWKS_URL: `${OSN_ISSUER}/.well-known/jwks.json`,
    };
    const secret = "zap-replay-secret-for-d1-tests-0123456789abcdef";
    process.env.ZAP_DELETION_REPLAY_SECRET = secret;
    try {
      const res = await worker.fetch(
        new Request("http://localhost/internal/deletion-records/replay", {
          method: "POST",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ since, restoredAt: Date.now(), run: Date.now(), dryRun: false }),
        }),
        env,
      );
      expect(res.status).toBe(200);
      const answer = (await res.json()) as {
        done: boolean;
        counts: { account_erased: { applied: number } };
      };
      expect(answer.done).toBe(true);
      expect(answer.counts.account_erased.applied).toBeGreaterThanOrEqual(1);
    } finally {
      delete process.env.ZAP_DELETION_REPLAY_SECRET;
    }
    expect(await rawDb.select().from(chats).where(eq(chats.id, mine.id))).toEqual([]);
    expect(
      await rawDb.select().from(chatMembers).where(eq(chatMembers.chatId, theirs.id)),
    ).toHaveLength(1);
    expect(
      await rawDb
        .select()
        .from(zapAccountPurges)
        .where(eq(zapAccountPurges.accountId, "acc_replayed")),
    ).toHaveLength(1);
  });

  it("persists and revokes inbound ARC service keys across isolates over async D1", async () => {
    const pair = await generateArcKeyPair();
    const publicKeyJwk = await exportKeyToJwk(pair.publicKey);
    const secret = "zap-d1-internal-service-secret-0123456789";
    const kid = "d1-cire-kid";
    const env: Env = {
      DB: entryD1,
      OSN_ISSUER_URL: OSN_ISSUER,
      OSN_JWKS_URL: `${OSN_ISSUER}/.well-known/jwks.json`,
    };
    const prevSecret = process.env.INTERNAL_SERVICE_SECRET;
    process.env.INTERNAL_SERVICE_SECRET = secret;
    try {
      const reg = await worker.fetch(
        new Request("http://localhost/internal/register-service", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.9",
            authorization: `Bearer ${secret}`,
          },
          body: JSON.stringify({
            serviceId: "cire-api",
            keyId: kid,
            publicKeyJwk,
            allowedScopes: "chat:c2b",
          }),
        }),
        env,
      );
      expect(reg.status).toBe(200);

      _resetServiceKeyCacheForTests();
      const token = await signArcToken(pair.privateKey, {
        iss: "cire-api",
        aud: "zap-api",
        scope: "chat:c2b",
        kid,
      });
      const prov = await worker.fetch(
        new Request("http://localhost/internal/chats", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `ARC ${token}`,
          },
          body: JSON.stringify({
            memberProfileIds: [ALICE, BOB],
            createdByProfileId: ALICE,
          }),
        }),
        env,
      );
      expect(prov.status).toBe(201);

      const rev = await worker.fetch(
        new Request(`http://localhost/internal/service-keys/${kid}`, {
          method: "DELETE",
          headers: {
            "cf-connecting-ip": "203.0.113.9",
            authorization: `Bearer ${secret}`,
          },
        }),
        env,
      );
      expect(rev.status).toBe(200);

      _resetServiceKeyCacheForTests();
      const afterRevoke = await worker.fetch(
        new Request("http://localhost/internal/chats", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `ARC ${token}`,
          },
          body: JSON.stringify({
            memberProfileIds: [ALICE, BOB],
            createdByProfileId: ALICE,
          }),
        }),
        env,
      );
      expect(afterRevoke.status).toBe(401);
    } finally {
      if (prevSecret === undefined) delete process.env.INTERNAL_SERVICE_SECRET;
      else process.env.INTERNAL_SERVICE_SECRET = prevSecret;
    }
  });
});

describe("zap-api's Worker entry and a kid secret too short to key a MAC", () => {
  const WARNING =
    "osn-api's ARC key ids are not checked: OSN_ARC_KID_SECRET is shorter than 32 characters";
  const SHORT = "x".repeat(31);

  const logsFor = async (kidSecret: string | undefined): Promise<string> => {
    const fresh = {
      prepare: (query: string) => entryD1.prepare(query),
      batch: (statements: Parameters<DrizzleD1["batch"]>[0]) => entryD1.batch(statements),
    } as unknown as DrizzleD1;
    const env: Env = {
      DB: fresh,
      OSN_ISSUER_URL: OSN_ISSUER,
      OSN_JWKS_URL: `${OSN_ISSUER}/.well-known/jwks.json`,
      ...(kidSecret === undefined ? {} : { OSN_ARC_KID_SECRET: kidSecret }),
    };
    const lines: string[] = [];
    const sink = (...args: unknown[]): void => {
      lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };
    const c = (globalThis as typeof globalThis & { console: Console }).console;
    const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
    Object.assign(c, { log: sink, info: sink, warn: sink, error: sink, debug: sink });
    try {
      for (let i = 0; i < 2; i++) {
        await worker.fetch(new Request("http://localhost/no-such-route"), env);
      }
    } finally {
      Object.assign(c, original);
    }
    return lines.join("\n");
  };

  it("says so once per build, never with the value", async () => {
    const logs = await logsFor(SHORT);
    expect(logs.split(WARNING).length - 1).toBe(1);
    expect(logs).not.toContain(SHORT);
  });

  it.each([
    ["holds one of 32 characters", "y".repeat(32)],
    ["holds none", undefined],
  ])("says nothing when it %s", async (_label, kidSecret) => {
    expect(await logsFor(kidSecret)).not.toContain(WARNING);
  });
});
