import { it, expect } from "@effect/vitest";
import { epochMilliseconds } from "@shared/temporal/now";
import { Effect, Layer } from "effect";
import { afterEach, describe, vi } from "vitest";

import { OsnAuth, createOsnAuthLive } from "../src/service";
import { setSessionFetch, type SessionFetch } from "../src/session-fetch";
import { createEphemeralStorage } from "../src/storage";

const config = { issuerUrl: "https://osn.example.com" };

function createTestLayer() {
  return createOsnAuthLive(config).pipe(Layer.provide(createEphemeralStorage()));
}

const accessToken = (n: number) => {
  const enc = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  return `${enc({ alg: "none" })}.${enc({ sub: "usr_native000001", n })}.sig`;
};

function createFakeNativeTransport() {
  let jar: string | null = null;
  let live: string | null = null;
  let revoked = false;
  let issued = 0;
  const grantCookies: (string | null)[] = [];

  const rotate = () => {
    issued += 1;
    live = `session_${issued}`;
    return live;
  };

  const grantBody = () =>
    JSON.stringify({
      access_token: accessToken(issued),
      token_type: "Bearer",
      expires_in: 900,
      scope: "openid profile",
    });

  const transport: SessionFetch = async (input) => {
    const path = new URL(input, config.issuerUrl).pathname;

    if (path === "/login/passkey/complete") {
      jar = rotate();
      return new Response(grantBody(), { status: 200 });
    }

    if (path === "/token") {
      const sent = jar;
      grantCookies.push(sent);
      if (revoked || sent === null) return new Response("{}", { status: 401 });
      if (sent !== live) {
        revoked = true;
        live = null;
        jar = null;
        return new Response("{}", { status: 401 });
      }
      jar = rotate();
      return new Response(grantBody(), { status: 200 });
    }

    if (path === "/logout") {
      jar = null;
      live = null;
      return new Response("{}", { status: 200 });
    }

    return new Response("{}", { status: 404 });
  };

  return {
    transport,
    grantCookies,
    get jar() {
      return jar;
    },
    get revoked() {
      return revoked;
    },
    signIn: () => transport(`${config.issuerUrl}/login/passkey/complete`, { method: "POST" }),
    rewind(value: string) {
      jar = value;
    },
  };
}

const cachedSession = () => ({
  accessToken: accessToken(1),
  idToken: null,
  expiresAt: epochMilliseconds() + 60_000,
  scopes: ["openid", "profile"],
});

describe("native session transport", () => {
  afterEach(() => {
    setSessionFetch(null);
    vi.unstubAllGlobals();
  });

  it.effect("a refresh cycle survives two consecutive rotations", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);
      expect(server.jar).toBe("session_1");

      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());

      const first = yield* auth.refreshSession();
      expect(first.accessToken).toBe(accessToken(2));
      expect(server.jar).toBe("session_2");

      const second = yield* auth.refreshSession();
      expect(second.accessToken).toBe(accessToken(3));
      expect(server.jar).toBe("session_3");

      expect(server.revoked).toBe(false);
      expect(server.grantCookies).toEqual(["session_1", "session_2"]);

      const stored = yield* auth.getSession();
      expect(stored?.accessToken).toBe(accessToken(3));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a replayed cookie trips reuse detection and the refresh fails", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);

      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());
      yield* auth.refreshSession();

      server.rewind("session_1");

      const error = yield* Effect.flip(auth.refreshSession());
      expect(error._tag).toBe("TokenRefreshError");
      expect(server.revoked).toBe(true);
      expect(yield* auth.getSession()).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("concurrent refreshes share one grant, so rotation is not replayed", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);

      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());

      const [a, b, c] = yield* Effect.all(
        [auth.refreshSession(), auth.refreshSession(), auth.refreshSession()],
        { concurrency: "unbounded" },
      );

      expect(a.accessToken).toBe(b.accessToken);
      expect(b.accessToken).toBe(c.accessToken);
      expect(server.revoked).toBe(false);
      expect(server.grantCookies).toEqual(["session_1"]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("logout clears the transport's cookie", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);

      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());
      yield* auth.logout();

      expect(server.jar).toBeNull();
      expect(yield* auth.getSession()).toBeNull();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("logout reports that osn-api cleared the session", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);
      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());
      expect(yield* auth.logout()).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );

  const logoutAnswered = (answer: SessionFetch) =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);
      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());
      const logoutCalls = vi.fn(answer);
      setSessionFetch(logoutCalls);
      const cleared = yield* auth.logout();
      return { cleared, calls: logoutCalls.mock.calls.length, session: yield* auth.getSession() };
    });

  it.effect(
    "logout reports false when osn-api could not be reached, and still forgets the session",
    () =>
      Effect.gen(function* () {
        const after = yield* logoutAnswered(() => Promise.reject(new TypeError("Failed to fetch")));
        expect(after).toEqual({ cleared: false, calls: 1, session: null });
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("logout reports false when osn-api failed, and still forgets the session", () =>
    Effect.gen(function* () {
      const after = yield* logoutAnswered(() =>
        Promise.resolve(new Response("{}", { status: 503 })),
      );
      expect(after).toEqual({ cleared: false, calls: 1, session: null });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("setSessionFetch(null) puts plain fetch back", () =>
    Effect.gen(function* () {
      const server = createFakeNativeTransport();
      setSessionFetch(server.transport);
      yield* Effect.promise(server.signIn);
      setSessionFetch(null);

      const plain = vi.fn().mockResolvedValue(new Response("{}", { status: 401 }));
      vi.stubGlobal("fetch", plain);

      const auth = yield* OsnAuth;
      yield* auth.setSession(cachedSession());
      yield* Effect.flip(auth.refreshSession());

      expect(plain).toHaveBeenCalled();
      expect(server.grantCookies).toEqual([]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
