import { it, expect } from "@effect/vitest";
import { epochMilliseconds } from "@shared/temporal/now";
import { Effect, Layer } from "effect";
import { afterEach, vi } from "vitest";

import { ACCOUNT_SESSION_KEY, OsnAuth, createOsnAuthLive } from "../src/service";
import { Storage, createEphemeralStorage } from "../src/storage";
import { fakeSleeps, untilSettled } from "./helpers/fake-sleeps";

const config = { issuerUrl: "https://osn.example.com" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function createTestLayer() {
  return createOsnAuthLive(config).pipe(Layer.provide(createEphemeralStorage()));
}

function fakeJwt(sub: string): string {
  const header = btoa(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub, iat: epochMilliseconds() }));
  return `${header}.${payload}.fake_signature`;
}

function mockResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

it.effect(
  "loadSession bootstraps a session from the /token cookie when there is no stored account",
  () =>
    Effect.gen(function* () {
      const profileId = "usr_coldstart01";
      let tokenCallInit: RequestInit | undefined;
      const fetchMock = vi
        .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
        .mockImplementation((input, init) => {
          const url = typeof input === "string" ? input : ((input as Request).url ?? "");
          if (url.endsWith("/token")) {
            tokenCallInit = init;
            return Promise.resolve(
              mockResponse(200, {
                access_token: fakeJwt(profileId),
                token_type: "Bearer",
                expires_in: 300,
                scope: "openid profile",
              }),
            );
          }
          return Promise.resolve(mockResponse(404));
        });
      vi.stubGlobal("fetch", fetchMock);

      const auth = yield* OsnAuth;

      const session = yield* auth.loadSession();

      expect(session).not.toBeNull();
      expect(session?.scopes).toEqual(["openid", "profile"]);

      const tokenCall = fetchMock.mock.calls.find(([input]) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        return url.endsWith("/token");
      });
      expect(tokenCall).toBeDefined();
      expect(tokenCallInit?.credentials).toBe("include");
      expect(tokenCallInit?.method).toBe("POST");

      const persisted = yield* auth.getSession();
      expect(persisted).not.toBeNull();
      expect(persisted?.accessToken).toBe(session?.accessToken);

      const active = yield* auth.getActiveProfile();
      expect(active).toBe(profileId);
    }).pipe(Effect.provide(createTestLayer())),
);

it.effect("loadSession rehydrates from the cookie when the stored access token has expired", () =>
  Effect.gen(function* () {
    const profileId = "usr_reload000001";
    let tokenCalls = 0;
    const freshToken = fakeJwt(profileId);
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return Promise.resolve(
            mockResponse(200, {
              access_token: freshToken,
              token_type: "Bearer",
              expires_in: 300,
              scope: "openid profile",
            }),
          );
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;

    yield* auth.setSession({
      accessToken: fakeJwt(profileId),
      idToken: null,
      expiresAt: epochMilliseconds() - 1_000,
      scopes: ["openid", "profile"],
    });

    const session = yield* auth.loadSession();

    expect(session).not.toBeNull();
    expect(session?.accessToken).toBe(freshToken);
    expect(tokenCalls).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("loadSession does NOT call /token when the stored access token is still valid", () =>
  Effect.gen(function* () {
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) tokenCalls += 1;
        return Promise.resolve(mockResponse(200, {}));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;
    yield* auth.setSession({
      accessToken: fakeJwt("usr_stillvalid01"),
      idToken: null,
      expiresAt: epochMilliseconds() + 120_000,
      scopes: ["openid", "profile"],
    });

    const session = yield* auth.loadSession();
    expect(session).not.toBeNull();
    expect(tokenCalls).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("fetchTokenGrant does NOT retry a terminal 401 invalid_grant", () =>
  Effect.gen(function* () {
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return Promise.resolve(mockResponse(401, { error: "invalid_grant" }));
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;
    const session = yield* auth.loadSession();

    expect(session).toBeNull();
    expect(tokenCalls).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("loadSession single-flights — concurrent cold-start loads fire ONE /token", () =>
  Effect.gen(function* () {
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return new Promise((resolve) =>
            setTimeout(() => {
              resolve(
                mockResponse(200, {
                  access_token: fakeJwt("usr_concurrent01"),
                  token_type: "Bearer",
                  expires_in: 300,
                  scope: "openid profile",
                }),
              );
            }, 10),
          );
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;

    const [s1, s2, s3] = yield* Effect.all(
      [auth.loadSession(), auth.loadSession(), auth.loadSession()],
      { concurrency: "unbounded" },
    );

    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    expect(s3).not.toBeNull();
    expect(tokenCalls).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("loadSession bootstrap racing refreshSession fires exactly ONE /token", () =>
  Effect.gen(function* () {
    const profileId = "usr_sharedgrant01";
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return Promise.resolve().then(() =>
            mockResponse(200, {
              access_token: fakeJwt(profileId),
              token_type: "Bearer",
              expires_in: 300,
              scope: "openid profile",
            }),
          );
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;

    yield* auth.setSession({
      accessToken: fakeJwt(profileId),
      idToken: null,
      expiresAt: epochMilliseconds() - 1000,
      scopes: ["openid", "profile"],
    });

    const [loaded, refreshed] = yield* Effect.all([auth.loadSession(), auth.refreshSession()], {
      concurrency: "unbounded",
    });

    expect(loaded).not.toBeNull();
    expect(refreshed.accessToken).toBeTruthy();
    expect(tokenCalls).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

function countingTokenFetch(profileId: string) {
  let tokenCalls = 0;
  const fetchMock = vi
    .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
    .mockImplementation((input) => {
      const url = typeof input === "string" ? input : ((input as Request).url ?? "");
      if (url.endsWith("/token")) {
        tokenCalls += 1;
        return Promise.resolve(
          mockResponse(200, {
            access_token: fakeJwt(profileId),
            token_type: "Bearer",
            expires_in: 300,
            scope: "openid profile",
          }),
        );
      }
      return Promise.resolve(mockResponse(404));
    });
  return { fetchMock, calls: () => tokenCalls };
}

it.effect("loadSession fires ZERO /token calls when the browser holds no marker", () =>
  Effect.gen(function* () {
    const { fetchMock, calls } = countingTokenFetch("usr_nomarker001");
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", { cookie: "theme=dark; locale=en-AU" });

    const auth = yield* OsnAuth;
    const session = yield* auth.loadSession();

    expect(session).toBeNull();
    expect(calls()).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("loadSession still bootstraps from the cookie when the marker is present", () =>
  Effect.gen(function* () {
    const { fetchMock, calls } = countingTokenFetch("usr_marker001");
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", { cookie: "theme=dark; osn_has_session=1" });

    const auth = yield* OsnAuth;
    const session = yield* auth.loadSession();

    expect(session).not.toBeNull();
    expect(calls()).toBe(1);
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("a CORS/network TypeError is attempted twice, not three times", () =>
  Effect.gen(function* () {
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;
    fakeSleeps();
    const loading = Effect.runPromise(auth.loadSession());
    const session = yield* Effect.promise(() => untilSettled(loading));

    expect(session).toBeNull();
    expect(tokenCalls).toBe(2);
  }).pipe(Effect.provide(createTestLayer())),
);

function fakeJwtFor(sub: string, aud: string): string {
  const header = btoa(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub, aud, iat: epochMilliseconds() }));
  return `${header}.${payload}.fake_signature`;
}

it.effect("loadSession publishes no session when the cookie's grant is a restricted one", () =>
  Effect.gen(function* () {
    let tokenCalls = 0;
    const fetchMock = vi
      .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
      .mockImplementation((input) => {
        const url = typeof input === "string" ? input : ((input as Request).url ?? "");
        if (url.endsWith("/token")) {
          tokenCalls += 1;
          return Promise.resolve(
            mockResponse(200, {
              access_token: fakeJwtFor("usr_restricted01", "osn-recovery"),
              token_type: "Bearer",
              expires_in: 300,
              scope: "openid profile",
            }),
          );
        }
        return Promise.resolve(mockResponse(404));
      });
    vi.stubGlobal("fetch", fetchMock);

    const auth = yield* OsnAuth;
    const session = yield* auth.loadSession();

    expect(session).toBeNull();
    expect(tokenCalls).toBe(1);
    expect(yield* auth.getSession()).toBeNull();
    expect(yield* auth.getActiveProfile()).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);

function tokenAnswering(accessToken: string) {
  return vi
    .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
    .mockImplementation((input) => {
      const url = typeof input === "string" ? input : ((input as Request).url ?? "");
      return Promise.resolve(
        url.endsWith("/token")
          ? mockResponse(200, {
              access_token: accessToken,
              token_type: "Bearer",
              expires_in: 300,
              scope: "openid profile",
            })
          : mockResponse(404),
      );
    });
}

function createStoredTestLayer() {
  return createOsnAuthLive(config).pipe(Layer.provideMerge(createEphemeralStorage()));
}

it.effect("a reload whose cookie now renews restricted forgets the stored account", () =>
  Effect.gen(function* () {
    vi.stubGlobal("fetch", tokenAnswering(fakeJwtFor("usr_b", "osn-recovery")));

    const auth = yield* OsnAuth;
    const storage = yield* Storage;
    yield* auth.setSession({
      accessToken: fakeJwt("usr_a"),
      idToken: null,
      expiresAt: epochMilliseconds() - 1_000,
      scopes: ["openid", "profile"],
    });
    expect(yield* storage.get(ACCOUNT_SESSION_KEY)).not.toBeNull();

    const session = yield* auth.loadSession();

    expect(session).toBeNull();
    expect(yield* auth.getSession()).toBeNull();
    expect(yield* storage.get(ACCOUNT_SESSION_KEY)).toBeNull();
  }).pipe(Effect.provide(createStoredTestLayer())),
);

it.effect("loadSession treats a restricted audience listed in an array as restricted", () =>
  Effect.gen(function* () {
    const header = btoa(JSON.stringify({ alg: "ES256", typ: "JWT" }));
    const payload = btoa(
      JSON.stringify({ sub: "usr_b", aud: ["osn-recovery"], iat: epochMilliseconds() }),
    );
    vi.stubGlobal("fetch", tokenAnswering(`${header}.${payload}.fake_signature`));

    const auth = yield* OsnAuth;
    const session = yield* auth.loadSession();

    expect(session).toBeNull();
    expect(yield* auth.getSession()).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);
