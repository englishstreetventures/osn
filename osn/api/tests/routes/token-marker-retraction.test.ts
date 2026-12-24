import { Effect, Layer, ManagedRuntime } from "effect";
import { describe, expect, it } from "vitest";

import { now } from "../../src/lib/clock";
import type { CookieSessionConfig } from "../../src/lib/cookie-session";
import { ROTATION_RACE_MESSAGE } from "../../src/lib/grant-failure";
import type { AuthRouteContext } from "../../src/routes/auth/context";
import { createTokenRoutes } from "../../src/routes/auth/tokens";
import { AuthError, DatabaseError } from "../../src/services/auth/errors";
import { hashSessionToken } from "../../src/services/auth/helpers";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { registeredResponse } from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";

const cookieConfig: CookieSessionConfig = { secure: false };
const runtime = ManagedRuntime.make(Layer.empty);

const allowAllRateLimit = async () => null;
const loopbackIp = () => "127.0.0.1";
const stubLimiters = {
  tokenRefresh: { check: async () => true },
  logout: { check: async () => true },
};

function appFailingWith(failure: unknown) {
  const ctx = {
    auth: { refreshTokens: () => Effect.fail(failure) },
    run: (effect: Effect.Effect<unknown, unknown>) => runtime.runPromise(effect),
    cookieConfig,
    rateLimit: allowAllRateLimit,
    socketIpOf: loopbackIp,
    rl: stubLimiters,
  } as unknown as AuthRouteContext;
  return createTokenRoutes(ctx);
}

function grant(app: ReturnType<typeof createTokenRoutes>) {
  return app.handle(
    new Request("http://localhost/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: "osn_session=ses_live" },
      body: JSON.stringify({ grant_type: "refresh_token" }),
    }),
  );
}

describe("POST /token marker retraction", () => {
  it("keeps the marker when the database failed", async () => {
    const res = await grant(appFailingWith(new DatabaseError({ cause: "down" })));

    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await res.json()).toEqual({
      error: "invalid_grant",
      message: "DatabaseError",
    });
  });

  it("keeps the marker on the benign concurrent-rotation race", async () => {
    const res = await grant(appFailingWith(new AuthError({ message: ROTATION_RACE_MESSAGE })));

    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await res.json()).toEqual({
      error: "invalid_grant",
      message: `AuthError: ${ROTATION_RACE_MESSAGE}`,
    });
  });

  it("retracts the marker when the token genuinely did not verify", async () => {
    const res = await grant(
      appFailingWith(new AuthError({ message: "Invalid or expired session" })),
    );

    expect(res.status).toBe(400);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("osn_session="))).toBe(false);
    expect(await res.json()).toEqual({
      error: "invalid_grant",
      message: "AuthError: Invalid or expired session",
    });
  });

  it("retracts on an unrecognised failure — the predicate fails toward retraction", async () => {
    const res = await grant(appFailingWith(new Error("boom")));

    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
  });

  it("keeps the marker when the real service fails to record the rotation", async () => {
    const { layer, sqlite, email } = createTestLayerWithSqlite();
    const app = createAuthRoutes(await makeTestAuthConfig(), layer);
    const registerEmail = "rotation-write@example.com";
    const completed = await registeredResponse(
      app,
      () => email.recorded(),
      registerEmail,
      "rotwrite",
    );
    const sessionToken = completed.headers.get("set-cookie")?.match(/osn_session=([^;]+)/)?.[1];
    expect(sessionToken).toBeTruthy();
    sqlite.run(
      `INSERT INTO rotated_sessions (token_hash, family_id, account_id, rotated_at, expires_at)
       SELECT ?, 'sfam_other', account_id, 0, ? FROM sessions LIMIT 1`,
      [hashSessionToken(sessionToken!), now().epochMilliseconds + 60_000],
    );

    const res = await app.handle(
      new Request("http://localhost/token", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `osn_session=${sessionToken}` },
        body: JSON.stringify({ grant_type: "refresh_token" }),
      }),
    );

    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("POST /logout", () => {
  function logoutApp(invalidate: (token: string) => Effect.Effect<unknown, unknown>) {
    const seen: string[] = [];
    const ctx = {
      auth: {
        invalidateSession: (token: string) => {
          seen.push(token);
          return invalidate(token);
        },
      },
      run: (effect: Effect.Effect<unknown, unknown>) => runtime.runPromise(effect),
      cookieConfig,
      rateLimit: allowAllRateLimit,
      socketIpOf: loopbackIp,
      rl: stubLimiters,
    } as unknown as AuthRouteContext;
    return { app: createTokenRoutes(ctx), seen };
  }

  const call = (app: ReturnType<typeof createTokenRoutes>, cookie?: string) =>
    app.handle(
      new Request("http://localhost/logout", {
        method: "POST",
        headers: cookie ? { cookie } : {},
      }),
    );

  it("destroys the session and clears both cookies", async () => {
    const { app, seen } = logoutApp(() => Effect.succeed(undefined));

    const res = await call(app, "osn_session=ses_live");

    expect(res.status).toBe(200);
    expect(seen).toEqual(["ses_live"]);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("osn_session=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
    expect(cookies.every((c) => c.includes("Max-Age=0"))).toBe(true);
  });

  it("still clears both cookies when the session was already gone", async () => {
    const { app } = logoutApp(() => Effect.fail(new AuthError({ message: "no such session" })));

    const res = await call(app, "osn_session=ses_dead");

    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("osn_session=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
    expect(cookies.every((c) => c.includes("Max-Age=0"))).toBe(true);
  });

  it("clears both cookies with no session cookie sent at all", async () => {
    const { app, seen } = logoutApp(() => Effect.succeed(undefined));

    const res = await call(app);

    expect(res.status).toBe(200);
    expect(seen).toEqual([]);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("osn_session=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
    expect(cookies.every((c) => c.includes("Max-Age=0"))).toBe(true);
  });
});
