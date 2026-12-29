import { afterEach, describe, it, expect, spyOn } from "bun:test";

import { Temporal } from "@shared/temporal";
import { generateKeyPair } from "jose";

import {
  createZapChatClient,
  ZapCallFailed,
  type ZapChatClient,
  ZapChatRejected,
} from "../../src/services/zap-bridge";

async function testKey() {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  return privateKey;
}

function fakeFetch(status: number, json: unknown) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(json), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("zap-bridge createZapChatClient", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("with no fetchImpl, calls the global fetch as it is when the call is made", async () => {
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
    });
    const { impl, calls } = fakeFetch(201, { chatId: "cht_global" });
    globalThis.fetch = impl;

    const res = await client.provisionC2bChat({
      memberProfileIds: ["usr_a", "usr_b"],
      createdByProfileId: "usr_a",
      title: "Vendor ↔ Wedding",
    });

    expect(res.chatId).toBe("cht_global");
    expect(calls[0]?.url).toBe("https://zap.example/internal/chats");
  });

  it("provisionC2bChat POSTs to /internal/chats with an ARC header + returns chatId", async () => {
    const { impl, calls } = fakeFetch(201, { chatId: "cht_123" });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example/",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    const res = await client.provisionC2bChat({
      memberProfileIds: ["usr_a", "usr_b"],
      createdByProfileId: "usr_a",
      title: "Vendor ↔ Wedding",
    });
    expect(res.chatId).toBe("cht_123");
    expect(calls[0].url).toBe("https://zap.example/internal/chats");
    const auth = new Headers(calls[0].init?.headers).get("authorization") ?? "";
    expect(auth.startsWith("ARC ")).toBe(true);
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toEqual({
      class: "c2b",
      memberProfileIds: ["usr_a", "usr_b"],
      createdByProfileId: "usr_a",
      title: "Vendor ↔ Wedding",
    });
  });

  it("sendC2bMessage POSTs the body + normalizes zap's ISO createdAt to epoch ms", async () => {
    const iso = "2026-07-21T04:05:06.000Z";
    const { impl, calls } = fakeFetch(201, { messageId: "msg_9", createdAt: iso });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    const res = await client.sendC2bMessage("cht_123", {
      senderProfileId: "usr_a",
      body: "hi",
      side: "consumer",
    });
    expect(res).toEqual({
      messageId: "msg_9",
      createdAt: Temporal.Instant.from(iso).epochMilliseconds,
    });
    expect(typeof res.createdAt).toBe("number");
    expect(calls[0].url).toBe("https://zap.example/internal/chats/cht_123/messages");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      senderProfileId: "usr_a",
      body: "hi",
      side: "consumer",
    });
  });

  it("sendC2bMessage passes a key on, and gives back the body zap stored under it", async () => {
    const { impl, calls } = fakeFetch(201, {
      messageId: "msg_9",
      createdAt: 1700,
      body: "as first sent",
    });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    const input = { senderProfileId: "usr_a", body: "hi", side: "consumer", key: "k-1" } as const;
    expect(await client.sendC2bMessage("cht_123", input)).toEqual({
      messageId: "msg_9",
      createdAt: 1700,
      body: "as first sent",
    });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(input);
  });

  it("sendC2bMessage passes an already-numeric createdAt through unchanged", async () => {
    const { impl } = fakeFetch(201, { messageId: "msg_9", createdAt: 1700 });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    const res = await client.sendC2bMessage("cht_123", {
      senderProfileId: "usr_a",
      body: "hi",
      side: "business",
    });
    expect(res).toEqual({ messageId: "msg_9", createdAt: 1700 });
  });

  it("listC2bMessages GETs with limit/before query + normalizes ISO createdAt to epoch ms", async () => {
    const iso = "2026-07-21T04:05:06.000Z";
    const { impl, calls } = fakeFetch(200, {
      messages: [{ id: "m1", senderProfileId: "usr_a", body: "hi", createdAt: iso }],
    });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    const res = await client.listC2bMessages("cht_123", { limit: 20, before: 999 });
    expect(res.messages).toHaveLength(1);
    expect(res.messages[0]!.createdAt).toBe(Temporal.Instant.from(iso).epochMilliseconds);
    expect(typeof res.messages[0]!.createdAt).toBe("number");
    expect(calls[0].url).toBe(
      "https://zap.example/internal/chats/cht_123/messages?limit=20&before=999",
    );
  });

  it("throws on a non-2xx zap response", async () => {
    const { impl } = fakeFetch(500, { error: "boom" });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    await expect(
      client.provisionC2bChat({ memberProfileIds: ["a", "b"], createdByProfileId: "a" }),
    ).rejects.toThrow();
  });

  it("marks a chat zap refuses for good as ZapChatRejected, and nothing else", async () => {
    const client = async (status: number) =>
      createZapChatClient({
        zapApiUrl: "https://zap.example",
        arcPrivateKey: await testKey(),
        arcKeyId: "kid_test",
        fetchImpl: fakeFetch(status, { error: status === 404 ? "Chat not found" : "x" }).impl,
      });
    for (const status of [403, 404, 409, 410]) {
      const c = await client(status);
      await expect(c.listC2bMessages("cht_1", { limit: 1 })).rejects.toBeInstanceOf(
        ZapChatRejected,
      );
      await expect(
        c.sendC2bMessage("cht_1", { senderProfileId: "a", body: "hi", side: "consumer" }),
      ).rejects.toBeInstanceOf(ZapChatRejected);
    }
    const down = await client(503);
    const err = await down.listC2bMessages("cht_1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ZapChatRejected);
    const prov = await (
      await client(404)
    )
      .provisionC2bChat({ memberProfileIds: ["a", "b"], createdByProfileId: "a" })
      .catch((e: unknown) => e);
    expect(prov).not.toBeInstanceOf(ZapChatRejected);
  });

  it("addC2bMember POSTs the profile to the chat's members with an ARC header", async () => {
    const { impl, calls } = fakeFetch(200, { member: true });
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example/",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: impl,
    });
    await client.addC2bMember("cht/1", "usr_b");
    expect(calls.map((c) => [c.url, c.init?.method])).toEqual([
      ["https://zap.example/internal/chats/cht%2F1/members", "POST"],
    ]);
    expect(new Headers(calls[0].init?.headers).get("authorization")).toStartWith("ARC ");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ profileId: "usr_b" });
  });

  it("reads a message's side, and null where zap sent none or one it does not know", async () => {
    const message = { senderProfileId: "usr_a", body: "hi", createdAt: 1 };
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: fakeFetch(200, {
        messages: [
          { ...message, id: "m1", side: "consumer" },
          { ...message, id: "m2", side: "business" },
          { ...message, id: "m3" },
          { ...message, id: "m4", side: null },
          { ...message, id: "m5", side: "vendor" },
        ],
      }).impl,
    });
    const { messages } = await client.listC2bMessages("cht_1");
    expect(messages.map((m) => m.side)).toEqual(["consumer", "business", null, null, null]);
  });

  const joinRefusedWith = async (status: number, body: BodyInit) =>
    createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: await testKey(),
      arcKeyId: "kid_test",
      fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch,
    })
      .addC2bMember("cht_1", "usr_b")
      .then(
        () => undefined,
        (e: unknown) => e,
      );

  it("marks a join refused for good only when zap names the chat as the reason", async () => {
    for (const [status, error] of [
      [404, "Chat not found"],
      [409, "Not a c2b chat"],
      [410, "Gone"],
    ] as const) {
      const refused = await joinRefusedWith(status, JSON.stringify({ error }));
      expect(refused).toBeInstanceOf(ZapChatRejected);
      expect(refused).toMatchObject({ status });
    }
  });

  it.each([
    ["a zap-api with no member route", 404, "NOT_FOUND"],
    ["a zap-api whose 404 names something else", 404, JSON.stringify({ error: "Not found" })],
    ["a full chat", 422, JSON.stringify({ error: "Chat is full" })],
    ["a refused token", 401, JSON.stringify({ error: "Unauthorized" })],
    ["an outage", 503, "down"],
  ])("a join refused by %s is a failed call that carries its status", async (_, status, body) => {
    const failed = await joinRefusedWith(status, body);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).not.toBeInstanceOf(ZapChatRejected);
    expect(failed).toMatchObject({ status });
  });

  const calls: Array<[string, (client: ZapChatClient) => Promise<unknown>]> = [
    ["a join", (c) => c.addC2bMember("cht_1", "usr_b")],
    [
      "a send",
      (c) => c.sendC2bMessage("cht_1", { senderProfileId: "a", body: "hi", side: "consumer" }),
    ],
    ["a list", (c) => c.listC2bMessages("cht_1")],
  ];
  it.each(calls)("%s answered 404 loses the chat only when zap says so", async (_, call) => {
    const answered = async (body: string) =>
      call(
        createZapChatClient({
          zapApiUrl: "https://zap.example",
          arcPrivateKey: await testKey(),
          arcKeyId: "kid_test",
          fetchImpl: (async () => new Response(body, { status: 404 })) as unknown as typeof fetch,
        }),
      ).then(
        () => undefined,
        (e: unknown) => e,
      );
    const gone = await answered(JSON.stringify({ error: "Chat not found" }));
    expect(gone).toBeInstanceOf(ZapChatRejected);
    for (const body of ["NOT_FOUND", "", "null", JSON.stringify({ error: "Not found" })]) {
      // eslint-disable-next-line no-await-in-loop
      const failed = await answered(body);
      expect(failed).toBeInstanceOf(ZapCallFailed);
      expect(failed).not.toBeInstanceOf(ZapChatRejected);
      expect(failed).toMatchObject({ status: 404 });
    }
  });

  it("gives up on every call after 5 seconds", async () => {
    const waits: number[] = [];
    let current = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      waits.push(ms);
      current = new AbortController();
      return current.signal;
    });
    try {
      let reached = Promise.withResolvers<void>();
      const client = createZapChatClient({
        zapApiUrl: "https://zap.example",
        arcPrivateKey: await testKey(),
        arcKeyId: "kid_test",
        fetchImpl: ((_url: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
            reached.resolve();
          })) as unknown as typeof fetch,
      });
      const slow = [
        () => client.provisionC2bChat({ memberProfileIds: ["a"], createdByProfileId: "a" }),
        () => client.addC2bMember("cht_1", "b"),
        () =>
          client.sendC2bMessage("cht_1", { senderProfileId: "a", body: "hi", side: "consumer" }),
        () => client.listC2bMessages("cht_1"),
      ];
      for (const call of slow) {
        reached = Promise.withResolvers<void>();
        const outcome = call().then(
          () => "answered",
          (e: unknown) => e,
        );
        // eslint-disable-next-line no-await-in-loop
        await reached.promise;
        expect(waits.splice(0)).toEqual([5_000]);
        const reason = new DOMException("The operation timed out.", "TimeoutError");
        current.abort(reason);
        // eslint-disable-next-line no-await-in-loop
        expect(await outcome).toBe(reason);
      }
    } finally {
      timeout.mockRestore();
    }
  });
});
