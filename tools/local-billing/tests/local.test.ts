import { describe, expect, test } from "bun:test";

import { createLocalRoutes, SECRET_HEADER } from "../src/local";

const SECRET = "a".repeat(64);

const routes = (ready = true) =>
  createLocalRoutes({
    secret: SECRET,
    ready: () => ready,
    eventsUrl: null,
    scheduled: async () => "ok",
    stripe: {
      completeSession: async () => ({ ok: false, error: "no_such_session" }),
      expireSession: async () => ({ ok: false, error: "no_such_session" }),
      expireSessionQuietly: () => ({ ok: false, error: "no_such_session" }),
      returnsOf: () => ({ successUrl: "https://cire.test/paid", cancelUrl: "https://cire.test/" }),
      cancelSubscription: async () => ({ ok: false, error: "no_such_subscription" }),
    },
  });

const call = { method: "check", ref: "https://id.example.test:org_1", feature: "vendor_pro" };

describe("the Node side refuses any request without the boot's secret", () => {
  test.each([
    ["no secret", {}],
    ["a wrong secret", { [SECRET_HEADER]: "b".repeat(64) }],
    ["a short secret", { [SECRET_HEADER]: "a" }],
  ])("%s: 403 on every route, and nothing is recorded", async (_name, headers) => {
    const local = routes();
    for (const [method, path, body] of [
      ["GET", "/__local/calls", undefined],
      ["GET", "/__local/events", undefined],
      ["POST", "/__local/scheduled", undefined],
      ["POST", "/__local/stripe/sessions/cs_1/complete", undefined],
      ["GET", "/__local/stripe/sessions/cs_1", undefined],
      ["POST", "/internal/calls", JSON.stringify(call)],
      ["POST", "/internal/outbox", JSON.stringify({ id: "m1", attempt: 1, body: {} })],
    ] as const) {
      const answer = await local.handle(
        new Request(`http://local${path}`, { method, headers, body }),
      );
      expect(answer.status).toBe(403);
    }
    expect(local.calls).toEqual([]);
    expect(local.events).toEqual([]);
  });

  test("with it, every admin route answers 503 until the Worker's database is migrated", async () => {
    const local = routes(false);
    const headers = { [SECRET_HEADER]: SECRET };
    for (const [method, path] of [
      ["GET", "/__local/calls"],
      ["GET", "/__local/events"],
      ["POST", "/__local/scheduled"],
      ["POST", "/__local/stripe/sessions/cs_1/complete"],
    ] as const) {
      const answer = await local.handle(new Request(`http://local${path}`, { method, headers }));
      expect(answer.status, path).toBe(503);
    }
  });

  test("with it, a call is recorded and read back", async () => {
    const local = routes();
    const headers = { [SECRET_HEADER]: SECRET, "content-type": "application/json" };
    const recorded = await local.handle(
      new Request("http://local/internal/calls", {
        method: "POST",
        headers,
        body: JSON.stringify(call),
      }),
    );
    expect(recorded.status).toBe(204);
    const read = await local.handle(new Request("http://local/__local/calls", { headers }));
    expect(await read.json()).toEqual([call]);
  });
});
