import { it, expect } from "@effect/vitest";
import { epochMilliseconds } from "@shared/temporal/now";
import { Effect, Layer } from "effect";
import { afterEach, vi } from "vitest";

import { OsnAuth, createOsnAuthLive } from "../src/service";
import { createEphemeralStorage } from "../src/storage";

const config = { issuerUrl: "https://osn.example.com" };

afterEach(() => {
  vi.unstubAllGlobals();
});

function createTestLayer() {
  return createOsnAuthLive(config).pipe(Layer.provide(createEphemeralStorage()));
}

function fakeJwt(sub: string): string {
  const header = btoa(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub, aud: "osn-recovery" }));
  return `${header}.${payload}.fake_signature`;
}

const RECOVERY_TOKEN = fakeJwt("usr_recovering");

function mockResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubTokenEndpoint(respond: () => Response) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchMock = vi
    .fn<(...args: Parameters<typeof fetch>) => Promise<Response>>()
    .mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : ((input as Request).url ?? "");
      calls.push({ url, init });
      if (url.endsWith("/token")) return Promise.resolve(respond());
      return Promise.resolve(mockResponse(404));
    });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

it.effect("redeems the refresh cookie and returns the new token set", () =>
  Effect.gen(function* () {
    const calls = stubTokenEndpoint(() =>
      mockResponse(200, {
        access_token: RECOVERY_TOKEN,
        token_type: "Bearer",
        expires_in: 90,
        scope: "openid profile",
      }),
    );

    const auth = yield* OsnAuth;
    const { session } = yield* auth.refreshHeldSession();

    expect(session.accessToken).toBe(RECOVERY_TOKEN);
    expect(session.expiresAt).toBeGreaterThan(epochMilliseconds());
    expect(session.expiresAt).toBeLessThanOrEqual(epochMilliseconds() + 90_000);

    const grant = calls.find((c) => c.url.endsWith("/token"));
    expect(grant).toBeDefined();
    expect(grant?.init?.method).toBe("POST");
    expect(String(grant?.init?.body)).toContain("grant_type=refresh_token");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("sends credentials, so the rotated cookie survives the cross-origin hop", () =>
  Effect.gen(function* () {
    const calls = stubTokenEndpoint(() =>
      mockResponse(200, {
        access_token: RECOVERY_TOKEN,
        token_type: "Bearer",
        expires_in: 300,
      }),
    );

    const auth = yield* OsnAuth;
    yield* auth.refreshHeldSession();

    const grant = calls.find((c) => c.url.endsWith("/token"));
    expect(grant?.init?.credentials).toBe("include");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("does not adopt the session it returns", () =>
  Effect.gen(function* () {
    stubTokenEndpoint(() =>
      mockResponse(200, {
        access_token: RECOVERY_TOKEN,
        token_type: "Bearer",
        expires_in: 300,
      }),
    );

    const auth = yield* OsnAuth;
    const before = yield* auth.getSession();
    expect(before).toBeNull();

    const { session } = yield* auth.refreshHeldSession();
    expect(session.accessToken).not.toBe("");

    expect(yield* auth.getSession()).toBeNull();
    expect(yield* auth.getActiveProfile()).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("fails when the issuer refuses the grant", () =>
  Effect.gen(function* () {
    const calls = stubTokenEndpoint(() => mockResponse(400, { error: "invalid_grant" }));

    const auth = yield* OsnAuth;
    const result = yield* Effect.result(auth.refreshHeldSession());

    expect(result._tag).toBe("Failure");
    expect(result._tag === "Failure" && result.failure.refused).toBe(true);
    expect(calls.filter((call) => call.url.endsWith("/token"))).toHaveLength(1);
    expect(yield* auth.getSession()).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);
