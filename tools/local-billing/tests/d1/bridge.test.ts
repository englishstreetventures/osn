import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { connect } from "node:net";

import type { OutboxEntry } from "../../src/local";
import type { LocalBilling } from "../../src/runner";
import { bootLocalBilling, HOST_ORIGIN, removeStateDirs } from "./support/boot";

setDefaultTimeout(60_000);

let billing: LocalBilling;
let port: number;

beforeAll(async () => {
  billing = await bootLocalBilling();
  port = Number(new URL(billing.url).port);
});

afterAll(async () => {
  await billing?.stop();
  removeStateDirs();
});

interface Sent {
  readonly method?: string;
  readonly path: string;
  readonly host?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

const sendRaw = (sent: Sent): Promise<number> =>
  new Promise((resolve, reject) => {
    const body = sent.body ?? "";
    const head = [
      `${sent.method ?? "POST"} ${sent.path} HTTP/1.1`,
      `Host: ${sent.host ?? `127.0.0.1:${port}`}`,
      "Connection: close",
      `Content-Length: ${Buffer.byteLength(body)}`,
      ...Object.entries(sent.headers ?? {}).map(([name, value]) => `${name}: ${value}`),
    ];
    const socket = connect(port, "127.0.0.1");
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      answer += chunk;
      const status = /^HTTP\/1\.1 (\d{3}) /.exec(answer);
      if (status !== null) {
        resolve(Number(status[1]));
        socket.destroy();
      }
    });
    socket.on("error", reject);
    socket.on("close", () => {
      reject(new Error(`no status line in ${JSON.stringify(answer)}`));
    });
    socket.write(`${head.join("\r\n")}\r\n\r\n${body}`);
  });

const json = { "content-type": "application/json" };
const CHECK = JSON.stringify(["not a ref", "vendor_pro"]);

const calls = async () =>
  (await (await fetch(`${billing.url}/__local/calls`)).json()) as readonly unknown[];

describe("the bridge refuses", () => {
  test.each([
    [
      "a Host that is not loopback",
      { path: "/check", host: "evil.test", headers: json, body: CHECK },
    ],
    [
      "a Host that only starts with a loopback name",
      { path: "/check", host: "127.0.0.1.evil.test", headers: json, body: CHECK },
    ],
    [
      "a forged Host with a rewritten URL",
      {
        path: "/check",
        host: "evil.test",
        headers: { ...json, "MF-Original-URL": "http://127.0.0.1/check" },
        body: CHECK,
      },
    ],
    [
      "an Origin header, on a loopback Host",
      { path: "/check", headers: { ...json, Origin: "https://evil.test" }, body: CHECK },
    ],
    [
      "an Origin header on the admin routes",
      { path: "/__local/calls", method: "GET", headers: { Origin: "http://127.0.0.1" } },
    ],
    [
      "an Origin header on the webhook",
      { path: "/webhook", headers: { ...json, Origin: "https://evil.test" }, body: "{}" },
    ],
    [
      "a call a proxy passed on for another machine",
      { path: "/forget", headers: { ...json, "X-Forwarded-For": "192.168.1.20" }, body: CHECK },
    ],
    [
      "a call from another machine that claims a loopback address first",
      {
        path: "/check",
        headers: { ...json, "X-Forwarded-For": "127.0.0.1, 192.168.1.20" },
        body: CHECK,
      },
    ],
    [
      "a forwarded address that only starts like loopback",
      {
        path: "/check",
        headers: { ...json, "X-Forwarded-For": "127.0.0.1.evil.test" },
        body: CHECK,
      },
    ],
    [
      "another machine on the admin routes",
      { path: "/__local/calls", method: "GET", headers: { "X-Forwarded-For": "203.0.113.7" } },
    ],
    [
      "a call a proxy took on a name that is not local",
      {
        path: "/check",
        headers: {
          ...json,
          "X-Forwarded-For": "127.0.0.1",
          "X-Forwarded-Host": "billing.cire.local",
        },
        body: CHECK,
      },
    ],
  ] as const)("%s with 403", async (_name, sent) => {
    expect(await sendRaw(sent)).toBe(403);
  });

  test("a call without application/json with 415", async () => {
    expect(
      await sendRaw({ path: "/check", headers: { "content-type": "text/plain" }, body: CHECK }),
    ).toBe(415);
    expect(await sendRaw({ path: "/forget", body: JSON.stringify(["not a ref"]) })).toBe(415);
  });

  test.each([
    ["an object", JSON.stringify({ ref: "not a ref" })],
    ["a string", JSON.stringify("not a ref")],
    ["no JSON at all", "not a ref"],
  ])("a body that is %s with 400", async (_name, body) => {
    expect(await sendRaw({ path: "/check", headers: json, body })).toBe(400);
  });

  test.each([
    "/constructor",
    "/__proto__",
    "/fetch",
    "/handler",
    "/toString",
    "/connect",
    "/scheduled",
    "/queue",
    "/internal/calls",
    "/internal/outbox",
    "/check/again",
  ])("POST %s with 404", async (path) => {
    expect(await sendRaw({ path, headers: json, body: "[]" })).toBe(404);
  });

  test.each(["GET", "PUT", "DELETE"])("%s /check with 404", async (method) => {
    expect(await sendRaw({ method, path: "/check", headers: json, body: CHECK })).toBe(404);
  });

  test.each(["same-origin", "same-site", "cross-site"])(
    "the admin routes from a browser page, Sec-Fetch-Site: %s, with 403",
    async (site) => {
      expect(
        await sendRaw({
          path: "/__local/calls",
          method: "GET",
          headers: { "Sec-Fetch-Site": site },
        }),
      ).toBe(403);
      expect(
        await sendRaw({
          path: "/__local/scheduled",
          method: "POST",
          host: `billing.cire.localhost:${port}`,
          headers: { "Sec-Fetch-Site": site },
        }),
      ).toBe(403);
    },
  );

  test("and records none of the refused calls", async () => {
    expect(await calls()).toEqual([]);
  });
});

describe("the bridge serves", () => {
  test("a call from a loopback or *.localhost Host, records it, and answers what the Worker answers", async () => {
    expect(
      await sendRaw({
        path: "/check",
        host: `billing.cire.localhost:${port}`,
        headers: json,
        body: CHECK,
      }),
    ).toBe(200);
    for (const from of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "127.0.0.1, ::1"]) {
      expect(
        await sendRaw({
          path: "/__local/calls",
          method: "GET",
          host: `billing.cire.localhost:${port}`,
          headers: { "X-Forwarded-For": from, "X-Forwarded-Host": "billing.cire.localhost:1355" },
        }),
        from,
      ).toBe(200);
    }
    const answer = await fetch(`${billing.url}/check`, {
      method: "POST",
      headers: json,
      body: CHECK,
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ ok: false, error: "invalid_ref" });
    const forget = await fetch(`${billing.url}/forget`, {
      method: "POST",
      headers: json,
      body: JSON.stringify(["not a ref"]),
    });
    expect(await forget.json()).toEqual({ ok: false, error: "invalid_ref" });
    expect(await calls()).toEqual([
      { method: "check", ref: "not a ref", feature: "vendor_pro" },
      { method: "check", ref: "not a ref", feature: "vendor_pro" },
      { method: "forget", ref: "not a ref", feature: "" },
    ]);
  });

  test("the admin routes to a typed URL, Sec-Fetch-Site: none, or to a client that sends none", async () => {
    expect(
      await sendRaw({
        path: "/__local/calls",
        method: "GET",
        headers: { "Sec-Fetch-Site": "none" },
      }),
    ).toBe(200);
    expect(await sendRaw({ path: "/__local/calls", method: "GET" })).toBe(200);
  });

  test("the webhook, which refuses an unsigned event as the deployed Worker does", async () => {
    const answer = await fetch(`${billing.url}/webhook`, {
      method: "POST",
      headers: json,
      body: "{}",
    });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ outcome: "invalid_signature" });
  });
});

const hmacHex = async (secret: string, payload: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return Buffer.from(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  ).toString("hex");
};

let forgedCount = 0;

describe("a webhook event signed under any secret but the boot's own", () => {
  const routes: readonly (readonly [string, Pick<Sent, "host" | "headers">])[] = [
    [
      "past the bridge with MF-Route-Override and a forged Host",
      { host: "evil.test", headers: { "MF-Route-Override": "billing" } },
    ],
    [
      "past the bridge with MF-Route-Override on a loopback Host",
      { headers: { "MF-Route-Override": "billing" } },
    ],
    [
      "past the bridge with MF-Route-Override and MF-Original-URL",
      {
        host: "evil.test",
        headers: { "MF-Route-Override": "billing", "MF-Original-URL": "http://127.0.0.1/webhook" },
      },
    ],
    ["through the bridge", {}],
  ];

  test.each(routes)("is refused %s, and the purchase it names stays open", async (_name, sent) => {
    forgedCount += 1;
    const reference = `upg_forged_${forgedCount}`;
    const started = await fetch(`${billing.url}/purchase`, {
      method: "POST",
      headers: json,
      body: JSON.stringify([
        {
          reference,
          product: "wedding_gold",
          successUrl: `${HOST_ORIGIN}/upgrade/done`,
          cancelUrl: `${HOST_ORIGIN}/upgrade`,
        },
      ]),
    });
    const { url } = (await started.json()) as { url: string };
    const session = url.split("/").at(-1) ?? "";
    expect(session).toMatch(/^cs_local_/);
    const body = JSON.stringify({
      id: `evt_forged_${reference}`,
      object: "event",
      api_version: "2025-03-31.basil",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      type: "checkout.session.expired",
      data: {
        object: {
          id: session,
          object: "checkout.session",
          status: "expired",
          url: null,
          mode: "payment",
          customer: null,
          subscription: null,
        },
      },
    });
    const t = Math.floor(Date.now() / 1000);
    const forged = `t=${t},v1=${await hmacHex("whsec_local_billing", `${t}.${body}`)}`;
    const status = await sendRaw({
      path: "/webhook",
      host: sent.host,
      headers: { ...json, "stripe-signature": forged, ...sent.headers },
      body,
    });
    expect([400, 403]).toContain(status);
    const read = await fetch(`${billing.url}/purchaseStatus`, {
      method: "POST",
      headers: json,
      body: JSON.stringify([{ reference }]),
    });
    expect(await read.json()).toMatchObject({ ok: true, status: "open" });
    const outbox = (await (await fetch(`${billing.url}/__local/events`)).json()) as OutboxEntry[];
    expect(outbox.filter((entry) => entry.reference === reference)).toEqual([]);
  });
});
