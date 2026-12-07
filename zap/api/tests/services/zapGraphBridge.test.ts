import { Effect } from "effect";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock @shared/crypto so key generation never hits the real Web Crypto API
// (generateArcKeyPair is slow in the test env). Mirrors the pulse graphBridge
// test setup.
vi.mock("@shared/crypto", () => ({
  generateArcKeyPair: vi.fn().mockResolvedValue({
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  }),
  exportKeyToJwk: vi.fn().mockResolvedValue('{"kty":"EC","crv":"P-256","x":"stub","y":"stub"}'),
  getOrCreateArcToken: vi.fn().mockResolvedValue("test-arc-token"),
}));

import { generateArcKeyPair } from "@shared/crypto";

import {
  areConnected,
  GraphBridgeError,
  registerWithOsnApi,
} from "../../src/services/zapGraphBridge";

function mockFetch(response: unknown, status = 200) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(JSON.stringify(response), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

// The tier vars, NODE_ENV and the stable-key pair decide what the bridge
// refuses and whether it registers, so the shell's own decide nothing here:
// each test starts local, with NODE_ENV=test and no stable key.
beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ZAP_ENV", undefined);
  vi.stubEnv("OSN_ENV", undefined);
  vi.stubEnv("ZAP_API_ARC_PRIVATE_KEY", undefined);
  vi.stubEnv("ZAP_API_ARC_KEY_ID", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("areConnected", () => {
  it("returns true without a network call for a self-pair", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const result = await Effect.runPromise(areConnected("usr_alice", "usr_alice"));
    expect(result).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns true when the graph reports status connected", async () => {
    mockFetch({ status: "connected" });
    const result = await Effect.runPromise(areConnected("usr_alice", "usr_bob"));
    expect(result).toBe(true);
  });

  it("returns false for any non-connected status", async () => {
    mockFetch({ status: "pending_sent" });
    const result = await Effect.runPromise(areConnected("usr_alice", "usr_bob"));
    expect(result).toBe(false);
  });

  it("calls /graph/internal/connection-status with viewerId + targetId and an ARC header", async () => {
    const spy = mockFetch({ status: "none" });
    await Effect.runPromise(areConnected("usr_alice", "usr_bob"));
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toContain("/graph/internal/connection-status");
    const search = new URLSearchParams((url as string).split("?")[1]);
    expect(search.get("viewerId")).toBe("usr_alice");
    expect(search.get("targetId")).toBe("usr_bob");
    const headers = init?.headers as Record<string, string>;
    expect(headers["authorization"]).toMatch(/^ARC /);
  });

  it("fails with GraphBridgeError on HTTP error (callers fail closed)", async () => {
    mockFetch({ error: "Unauthorized" }, 401);
    const err = await Effect.runPromise(Effect.flip(areConnected("usr_alice", "usr_bob")));
    expect(err).toBeInstanceOf(GraphBridgeError);
  });
});

// ── osn-api's origin ────────────────────────────────────────────────────────

// Each names a deployed tier. A tier var alone is how the Bun host knows one;
// NODE_ENV=production alone is how a deployed Worker does, since its bundle
// compiles it in.
const DEPLOYED_TIERS = [
  ["OSN_ENV=dev, with NODE_ENV unset", { NODE_ENV: undefined, OSN_ENV: "dev" }],
  ["ZAP_ENV=staging, with NODE_ENV unset", { NODE_ENV: undefined, ZAP_ENV: "staging" }],
  [
    "ZAP_ENV=staging over OSN_ENV=local, with NODE_ENV unset",
    { NODE_ENV: undefined, ZAP_ENV: "staging", OSN_ENV: "local" },
  ],
  ["NODE_ENV=production, with no tier var", { NODE_ENV: "production" }],
] as const satisfies readonly (readonly [string, Readonly<Record<string, string | undefined>>])[];

function stubEnvs(vars: Readonly<Record<string, string | undefined>>): void {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
}

describe("osn-api origin", () => {
  it.each(DEPLOYED_TIERS)(
    "refuses a plaintext origin and sends nothing, under %s",
    async (_, tier) => {
      stubEnvs(tier);
      vi.stubEnv("OSN_API_URL", "http://osn.plaintext.test");
      const spy = vi.spyOn(globalThis, "fetch");
      const err = await Effect.runPromise(Effect.flip(areConnected("usr_alice", "usr_bob")));
      expect(err).toBeInstanceOf(GraphBridgeError);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each(DEPLOYED_TIERS)(
    "refuses to register over a plaintext origin, so the service secret never leaves, under %s",
    async (_, tier) => {
      stubEnvs(tier);
      vi.stubEnv("OSN_API_URL", "http://osn.plaintext.test");
      vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
      vi.mocked(generateArcKeyPair).mockClear();
      const spy = vi.spyOn(globalThis, "fetch");
      await expect(registerWithOsnApi()).rejects.toThrow("must use https://");
      expect(spy).not.toHaveBeenCalled();
      expect(generateArcKeyPair).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no tier var", {}],
    ["OSN_ENV=local", { OSN_ENV: "local" }],
    ["ZAP_ENV=local", { ZAP_ENV: "local" }],
  ] as const)("allows a plaintext origin with %s and NODE_ENV unset", async (_, tier) => {
    stubEnvs({ NODE_ENV: undefined, ...tier });
    vi.stubEnv("OSN_API_URL", "http://localhost:4000");
    const spy = mockFetch({ status: "connected" });
    expect(await Effect.runPromise(areConnected("usr_alice", "usr_bob"))).toBe(true);
    expect(spy.mock.calls[0]![0]).toBe(
      "http://localhost:4000/graph/internal/connection-status?viewerId=usr_alice&targetId=usr_bob",
    );
  });

  // workerd fills `process.env` only inside a handler, so the origin is read
  // at each call: this sets it after the module has loaded.
  it("calls the https origin set after the module loaded, on a deployed tier", async () => {
    stubEnvs({ NODE_ENV: "production", OSN_ENV: "dev" });
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    const spy = mockFetch({ status: "connected" });
    expect(await Effect.runPromise(areConnected("usr_alice", "usr_bob"))).toBe(true);
    expect(spy.mock.calls[0]![0]).toBe(
      "https://osn.deployed.test/graph/internal/connection-status?viewerId=usr_alice&targetId=usr_bob",
    );
  });
});

// ── redirects ───────────────────────────────────────────────────────────────

// The credential goes to the configured origin and nowhere else: a redirect,
// to `http://` or anywhere, comes back as its 3xx status and fails the call.
describe("a redirect from osn-api", () => {
  function redirectOnce() {
    return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://osn.plaintext.test/elsewhere" },
      }),
    );
  }

  it("is not followed by areConnected, which fails closed", async () => {
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    const spy = redirectOnce();
    const err = await Effect.runPromise(Effect.flip(areConnected("usr_alice", "usr_bob")));
    expect(err).toBeInstanceOf(GraphBridgeError);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("is not followed by registerWithOsnApi, which throws", async () => {
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
    const spy = redirectOnce();
    await expect(registerWithOsnApi()).rejects.toThrow("HTTP 302");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  });
});

// ── registration without the service secret ────────────────────────────────

describe("registerWithOsnApi with INTERNAL_SERVICE_SECRET unset", () => {
  it.each(DEPLOYED_TIERS)("throws and sends nothing, under %s", async (_, tier) => {
    stubEnvs(tier);
    vi.stubEnv("INTERNAL_SERVICE_SECRET", undefined);
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(registerWithOsnApi()).rejects.toThrow("INTERNAL_SERVICE_SECRET must be set");
    expect(spy).not.toHaveBeenCalled();
  });

  it("skips registration in local development", async () => {
    vi.stubEnv("NODE_ENV", undefined);
    vi.stubEnv("INTERNAL_SERVICE_SECRET", undefined);
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await registerWithOsnApi()).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});
