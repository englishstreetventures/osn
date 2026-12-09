import { describe, it, expect, beforeAll } from "bun:test";

import { createRateLimiter } from "@shared/rate-limit";
import { Elysia } from "elysia";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { originGuard } from "../../src/lib/origin-guard";
import { jsonBody } from "../test-helpers";

const db = createDb(":memory:");
const app = createApp(db, {
  webOrigin: "http://localhost:4321",
  allowedOrigins: ["http://localhost:4321", "http://localhost:4322"],
  claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
});

beforeAll(() => seedDb(db));

const CF = "203.0.113.7";

function send(path: string, method: string, origin: string | null) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "cf-connecting-ip": CF,
  };
  if (origin !== null) headers["Origin"] = origin;
  return app.fetch(
    new Request(`http://localhost${path}`, { method, headers, body: JSON.stringify({}) }),
  );
}

describe("origin guard", () => {
  it("403s a state-changing POST with a missing Origin", async () => {
    const res = await send("/api/claim", "POST", null);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden", message: "Missing Origin header" });
  });

  it("403s a state-changing POST with a mismatched Origin", async () => {
    const res = await send("/api/claim", "POST", "http://evil.example");
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden", message: "Origin not allowed" });
  });

  it("lets a state-changing POST with an allowlisted Origin through to the handler", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": CF,
          Origin: "http://localhost:4322",
        },
        body: JSON.stringify({ publicId: "FAKE-XYZ-9999" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  const organiserWrites = [
    ["PATCH", "/api/organiser/weddings/w1/tasks/reorder"],
    ["PATCH", "/api/organiser/weddings/w1/tasks/t1"],
    ["PUT", "/api/organiser/weddings/w1/tasks/t1/assignees/h1"],
    ["DELETE", "/api/organiser/weddings/w1/tasks/t1/assignees/h1"],
    ["DELETE", "/api/organiser/weddings/w1/tasks/t1"],
    ["PUT", "/api/organiser/weddings/w1/settings"],
    ["PUT", "/api/organiser/weddings/w1/hosts/p1/run-sheet-scope"],
  ] as const;

  it.each(organiserWrites)("403s a %s to %s with a mismatched Origin", async (method, path) => {
    const res = await send(path, method, "http://evil.example");
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden", message: "Origin not allowed" });
  });

  it.each(organiserWrites)("403s a %s to %s with a missing Origin", async (method, path) => {
    const res = await send(path, method, null);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden", message: "Missing Origin header" });
  });

  it.each(organiserWrites)(
    "lets a %s to %s with an allowlisted Origin past the guard",
    async (method, path) => {
      const res = await send(path, method, "http://localhost:4322");
      expect(res.status).toBe(401);
    },
  );

  it("does NOT gate GET (non-state-changing) — no Origin required", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/invite/no-such", {
        method: "GET",
        headers: { "cf-connecting-ip": CF },
      }),
    );
    expect(res.status).not.toBe(403);
  });
});

describe("the Stripe webhook is exempt by exact path", () => {
  const webhookDb = createDb(":memory:");
  const SECRET = "whsec_test";
  const webhookApp = createApp(webhookDb, {
    webOrigin: "http://localhost:4321",
    allowedOrigins: ["http://localhost:4321"],
    stripeWebhookSecret: SECRET,
  });

  beforeAll(() => seedDb(webhookDb));

  async function hmacHex(secret: string, payload: string): Promise<string> {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function deliver(headers: Record<string, string>, body: string) {
    return webhookApp.fetch(
      new Request("http://localhost/api/stripe/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      }),
    );
  }

  it("accepts a signed delivery that carries no Origin", async () => {
    const at = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: "evt_1", type: "invoice.paid", created: at, data: {} });
    const res = await deliver(
      { "stripe-signature": `t=${at},v1=${await hmacHex(SECRET, `${at}.${body}`)}` },
      body,
    );
    expect(res.status).toBe(200);
  });

  it("leaves an unsigned delivery to the handler, which refuses it as unsigned", async () => {
    const res = await deliver({}, JSON.stringify({ id: "evt_2" }));
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_signature", reason: "malformed" });
  });

  it("matches the exempt path past a query string", async () => {
    const at = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: "evt_3", type: "invoice.paid", created: at, data: {} });
    const res = await webhookApp.fetch(
      new Request("http://localhost/api/stripe/webhook?redelivery=1", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${at},v1=${await hmacHex(SECRET, `${at}.${body}`)}`,
        },
        body,
      }),
    );
    expect(res.status).toBe(200);
  });

  it("still gates an Origin-less POST to an ordinary route", async () => {
    const res = await webhookApp.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": CF },
        body: "{}",
      }),
    );
    expect(res.status).toBe(403);
  });

  it("exempts the platform webhook path", async () => {
    const guarded = new Elysia()
      .use(originGuard(["http://localhost:4321"]))
      .post("/api/stripe/platform-webhook", () => ({ reached: true }))
      .post("/api/stripe/not-exempt", () => ({ reached: true }));

    const res = await guarded.fetch(
      new Request("http://localhost/api/stripe/platform-webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ reached: true });
  });

  it("does not widen the exemption to a neighbouring stripe path", async () => {
    const guarded = new Elysia()
      .use(originGuard(["http://localhost:4321"]))
      .post("/api/stripe/not-exempt", () => ({ reached: true }));

    const res = await guarded.fetch(
      new Request("http://localhost/api/stripe/not-exempt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(403);
  });
});
