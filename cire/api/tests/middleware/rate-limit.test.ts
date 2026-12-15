import { describe, it, expect } from "bun:test";

import { createRateLimiter } from "@shared/rate-limit";
import { Elysia } from "elysia";

import {
  RateLimiterUnbound,
  rateLimitMiddleware,
  rateLimitMiddlewareByUser,
} from "../../src/middleware/rate-limit";
import { appRequest, jsonBody } from "../test-helpers";

function createTestApp(maxRequests: number) {
  const limiter = createRateLimiter({ maxRequests, windowMs: 60_000 });
  return new Elysia({ aot: false })
    .use(rateLimitMiddleware(limiter))
    .post("/test", () => ({ ok: true }));
}

describe("rateLimitMiddleware", () => {
  it("passes through when under limit", async () => {
    const app = createTestApp(5);
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });

  it("returns 429 when over limit", async () => {
    const app = createTestApp(2);
    await appRequest(app, "/test", { method: "POST" });
    await appRequest(app, "/test", { method: "POST" });
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: "Too many requests" });
  });

  it("includes Retry-After header on 429", async () => {
    const app = createTestApp(1);
    await appRequest(app, "/test", { method: "POST" });
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("returns 429 when no cf-connecting-ip is present (fail closed)", async () => {
    const app = createTestApp(5);
    const res = await app.fetch(new Request("http://localhost/test", { method: "POST" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("returns 429 on a malformed cf-connecting-ip (fail closed)", async () => {
    const app = createTestApp(5);
    const res = await app.fetch(
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "cf-connecting-ip": "garbage" },
      }),
    );
    expect(res.status).toBe(429);
  });

  it("answers with the route's own refusal, at the same status and Retry-After", async () => {
    const limiter = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const app = new Elysia({ aot: false })
      .use(
        rateLimitMiddleware(
          limiter,
          () =>
            new Response("<p>Wait</p>", { status: 429, headers: { "Content-Type": "text/html" } }),
        ),
      )
      .post("/test", () => ({ ok: true }));
    const unresolved = await app.fetch(new Request("http://localhost/test", { method: "POST" }));
    expect((await appRequest(app, "/test", { method: "POST" })).status).toBe(200);
    for (const res of [unresolved, await appRequest(app, "/test", { method: "POST" })]) {
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.headers.get("content-type")).toBe("text/html");
      expect(await res.text()).toBe("<p>Wait</p>");
    }
  });
});

describe("rateLimitMiddlewareByUser with a limiter that throws", () => {
  function appWith(check: () => Promise<boolean>) {
    return new Elysia({ aot: false })
      .resolve({ as: "scoped" }, () => ({ osnProfileId: "usr_a" }))
      .use(rateLimitMiddlewareByUser({ check }))
      .post("/test", () => ({ ok: true }));
  }

  it("answers 503 when the limiter has no binding to count with", async () => {
    const app = appWith(() =>
      Promise.reject(new RateLimiterUnbound("REGISTRY_THUMB_RATE_LIMITER")),
    );
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "rate_limiter_unavailable" });
  });

  it("never lets the request through on any other throw", async () => {
    const app = appWith(() => Promise.reject(new Error("boom")));
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(500);
  });
});

describe("rateLimitMiddlewareByUser with no profile on the context", () => {
  it("refuses 401 without consulting the limiter", async () => {
    const keys: string[] = [];
    const app = new Elysia({ aot: false })
      .use(
        rateLimitMiddlewareByUser({
          check: (key) => {
            keys.push(key);
            return true;
          },
        }),
      )
      .post("/test", () => ({ ok: true }));
    const res = await appRequest(app, "/test", { method: "POST" });
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(keys).toEqual([]);
  });
});
