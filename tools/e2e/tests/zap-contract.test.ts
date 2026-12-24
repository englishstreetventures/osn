import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createZapChatClient,
  MAX_MESSAGE_LENGTH,
  type ZapChatClient,
} from "@cire/api/src/services/zap-bridge";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { createApp } from "@zap/api/app";
import { applySchema } from "@zap/db/testing";

import { startZapServer, type ZapServer } from "../src/zap";

type Sending = Parameters<ZapChatClient["sendC2bMessage"]>[1];

const COUPLE = "usr_contract_couple";
const COLLEAGUE = "usr_contract_colleague";
const KEY_ID = "kid_contract";
const SECRET = "contract-register-secret-32-chars!";
const ENV = ["ZAP_DATABASE_URL", "INTERNAL_SERVICE_SECRET"] as const;

const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
const dir = mkdtempSync(join(tmpdir(), "zap-contract-"));

let standIn: ZapServer;
const clients: Record<string, ZapChatClient> = {};

beforeAll(async () => {
  const file = join(dir, "zap.db");
  const sqlite = new Database(file, { create: true });
  applySchema(sqlite);
  sqlite.close();
  process.env["ZAP_DATABASE_URL"] = file;
  process.env["INTERNAL_SERVICE_SECRET"] = SECRET;

  const { privateKey, publicKey } = await generateArcKeyPair();
  const zapApi = createApp();
  const registered = await zapApi.handle(
    new Request("http://zap.test/internal/register-service", {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "cf-connecting-ip": "203.0.113.7",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        serviceId: "cire-api",
        keyId: KEY_ID,
        publicKeyJwk: await exportKeyToJwk(publicKey),
        allowedScopes: "chat:c2b",
      }),
    }),
  );
  expect(registered.status).toBe(200);

  standIn = startZapServer(0, () => Date.now(), Date.now());
  const clientFor = (zapApiUrl: string, fetchImpl: (request: Request) => Promise<Response>) =>
    createZapChatClient({
      zapApiUrl,
      arcPrivateKey: privateKey,
      arcKeyId: KEY_ID,
      fetchImpl: ((url: string, init?: RequestInit) =>
        fetchImpl(new Request(url, init))) as unknown as typeof fetch,
    });
  clients["the stand-in"] = clientFor(`http://127.0.0.1:${standIn.port}`, (request) =>
    fetch(request),
  );
  clients["zap-api"] = clientFor("http://zap.test", async (request) => zapApi.handle(request));
});

afterAll(async () => {
  await standIn?.stop();
  for (const name of ENV) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

const refusal = (call: Promise<unknown>) =>
  call.then(
    () => "answered",
    (error: unknown) =>
      error instanceof Error
        ? { name: error.name, status: (error as { status?: number }).status }
        : error,
  );

describe("the chat calls cire-api makes", () => {
  test.each(["the stand-in", "zap-api"])("get the same answers from %s", async (server) => {
    const zap = clients[server]!;
    const startedAt = Date.now();
    const { chatId } = await zap.provisionC2bChat({
      memberProfileIds: [COUPLE],
      createdByProfileId: COUPLE,
      title: "Contract",
    });
    expect(chatId).toStartWith("chat_");

    const opened = await zap.sendC2bMessage(chatId, {
      senderProfileId: COUPLE,
      body: "1 from the couple",
      side: "consumer",
    });
    expect(opened.messageId).toStartWith("msg_");
    expect(Math.abs(opened.createdAt - startedAt)).toBeLessThan(5_000);

    const reply: Sending = {
      senderProfileId: COLLEAGUE,
      body: "2 from the vendor",
      side: "business",
    };
    const send = (input: Sending, chat = chatId) => zap.sendC2bMessage(chat, input);
    expect(await refusal(send(reply))).toEqual({ name: "ZapChatRejected", status: 403 });
    expect(await zap.addC2bMember(chatId, COLLEAGUE)).toBeUndefined();
    expect(await zap.addC2bMember(chatId, COLLEAGUE)).toBeUndefined();
    await send(reply);
    await zap.addC2bMember(chatId, COUPLE);
    await send({ senderProfileId: COUPLE, body: "3 the couple as the vendor", side: "business" });

    const { messages } = await zap.listC2bMessages(chatId, { limit: 50 });
    expect(
      messages
        .map((m) => [m.body, m.senderProfileId, m.side])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
    ).toEqual([
      ["1 from the couple", COUPLE, "consumer"],
      ["2 from the vendor", COLLEAGUE, "business"],
      ["3 the couple as the vendor", COUPLE, "business"],
    ]);
    const times = messages.map((m) => m.createdAt);
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    expect((await zap.listC2bMessages(chatId, { limit: 1 })).messages).toHaveLength(1);

    const keyed = await send({ ...reply, body: "4 sent once", key: "draft_1-A" });
    expect(await send({ ...reply, body: "4 sent once", key: "draft_1-A" })).toEqual(keyed);
    expect(await send({ ...reply, body: "4 in other words", key: "draft_1-A" })).toEqual(keyed);
    expect(keyed.body).toBe("4 sent once");
    const unlike = await send({
      ...reply,
      senderProfileId: COUPLE,
      body: "5 the couple's own key",
      key: "draft_1-A",
    });
    expect(unlike.messageId).not.toBe(keyed.messageId);
    expect((await zap.listC2bMessages(chatId)).messages.map((m) => m.body).toSorted()).toEqual([
      "1 from the couple",
      "2 from the vendor",
      "3 the couple as the vendor",
      "4 sent once",
      "5 the couple's own key",
    ]);
    for (const key of ["", "a".repeat(65), "a b", "a\n"]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await refusal(send({ ...reply, key }))).toEqual({
        name: "ZapCallFailed",
        status: 422,
      });
    }

    const long = (length: number) => send({ ...reply, body: "a".repeat(length) });
    expect((await long(MAX_MESSAGE_LENGTH)).messageId).toStartWith("msg_");
    expect(await refusal(long(MAX_MESSAGE_LENGTH + 1))).toEqual({
      name: "ZapCallFailed",
      status: 400,
    });

    const gone = { name: "ZapChatRejected", status: 404 };
    expect(await refusal(zap.listC2bMessages("chat_missing"))).toEqual(gone);
    expect(await refusal(send(reply, "chat_missing"))).toEqual(gone);
    expect(await refusal(zap.addC2bMember("chat_missing", COLLEAGUE))).toEqual(gone);

    expect(
      await refusal(zap.provisionC2bChat({ memberProfileIds: [], createdByProfileId: COUPLE })),
    ).toMatchObject({ status: 422 });
    expect(await refusal(zap.addC2bMember(chatId, ""))).toMatchObject({ status: 422 });
  });
});
