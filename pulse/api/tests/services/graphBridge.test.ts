import { Effect } from "effect";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock @shared/crypto so key generation never hits the real Web Crypto API.
// generateArcKeyPair is slow (> 5 s) in the test environment; mocking it
// keeps all graphBridge tests under the default 5000 ms timeout.
vi.mock("@shared/crypto", () => ({
  generateArcKeyPair: vi.fn().mockResolvedValue({
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  }),
  exportKeyToJwk: vi.fn().mockResolvedValue('{"kty":"EC","crv":"P-256","x":"stub","y":"stub"}'),
  importKeyFromJwk: vi.fn().mockResolvedValue({} as CryptoKey),
  getOrCreateArcToken: vi.fn().mockResolvedValue("test-arc-token"),
}));

import { getOrCreateArcToken } from "@shared/crypto";

import { MAX_EVENT_GUESTS } from "../../src/lib/limits";
import {
  getAccountIdForProfile,
  getConnectionIds,
  getProfileDisplays,
  registerNewGraphKey,
  startKeyRotation,
} from "../../src/services/graphBridge";

// graphBridge is the single seam between Pulse and the OSN social graph.
// It makes ARC-authenticated HTTP calls to osn/api; this test suite mocks
// fetch so we can verify the request/response mapping without a live server.

function mockFetch(response: unknown, status = 200) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(JSON.stringify(response), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

// ── getConnectionIds ─────────────────────────────────────────────────────────

describe("getConnectionIds", () => {
  it("returns a Set of connection IDs from the API response", async () => {
    mockFetch({ connectionIds: ["usr_bob", "usr_carol"] });
    const result = await Effect.runPromise(getConnectionIds("usr_alice"));
    expect(result).toBeInstanceOf(Set);
    expect(result.size).toBe(2);
    expect(result.has("usr_bob")).toBe(true);
    expect(result.has("usr_carol")).toBe(true);
  });

  it("calls the correct endpoint with profileId and limit encoded", async () => {
    const spy = mockFetch({ connectionIds: [] });
    await Effect.runPromise(getConnectionIds("usr_alice"));
    const url = (spy.mock.calls[0]![0] as string).split("?")[0];
    expect(url).toContain("/graph/internal/connections");
    const search = new URLSearchParams((spy.mock.calls[0]![0] as string).split("?")[1]);
    expect(search.get("profileId")).toBe("usr_alice");
    expect(search.get("limit")).toBe(String(MAX_EVENT_GUESTS));
  });

  it("sends ARC Authorization header on GET requests", async () => {
    const spy = mockFetch({ connectionIds: [] });
    await Effect.runPromise(getConnectionIds("usr_alice"));
    const headers = spy.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers["authorization"]).toMatch(/^ARC /);
  });

  it("mints its token with the minimal graph:read scope (the arcAuthHeader default)", async () => {
    vi.mocked(getOrCreateArcToken).mockClear();
    mockFetch({ connectionIds: [] });
    await Effect.runPromise(getConnectionIds("usr_alice"));
    const claims = vi.mocked(getOrCreateArcToken).mock.calls.at(-1)![1];
    expect(claims.scope).toBe("graph:read");
  });

  it("fails with GraphBridgeError on HTTP error", async () => {
    mockFetch({ error: "Unauthorized" }, 401);
    const err = await Effect.runPromise(Effect.flip(getConnectionIds("usr_alice")));
    expect(err._tag).toBe("GraphBridgeError");
  });
});

// ── getProfileDisplays ──────────────────────────────────────────────────────

describe("getProfileDisplays", () => {
  it("short-circuits with empty Map when profileIds is empty (no HTTP call)", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const result = await Effect.runPromise(getProfileDisplays([]));
    expect(result.size).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns a Map keyed by profile ID", async () => {
    mockFetch({
      profiles: [
        { id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null },
        { id: "usr_bob", handle: "bob", displayName: "Bob Smith", avatarUrl: null },
      ],
    });
    const result = await Effect.runPromise(getProfileDisplays(["usr_alice", "usr_bob"]));
    expect(result.size).toBe(2);
    expect(result.get("usr_alice")?.displayName).toBe("Alice");
    expect(result.get("usr_bob")?.handle).toBe("bob");
  });

  it("omits IDs that the API doesn't return (unknown profiles)", async () => {
    mockFetch({
      profiles: [{ id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null }],
    });
    const result = await Effect.runPromise(getProfileDisplays(["usr_alice", "usr_ghost"]));
    expect(result.size).toBe(1);
    expect(result.has("usr_alice")).toBe(true);
    expect(result.has("usr_ghost")).toBe(false);
  });

  it("fails with GraphBridgeError on HTTP error", async () => {
    mockFetch({ error: "Unauthorized" }, 401);
    const err = await Effect.runPromise(Effect.flip(getProfileDisplays(["usr_alice"])));
    expect(err._tag).toBe("GraphBridgeError");
  });

  it("drops an entry that is not a profile display, and keeps the rest", async () => {
    mockFetch({
      profiles: [
        { id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null },
        { id: "usr_nohandle", displayName: "No Handle", avatarUrl: null },
        { id: "usr_badname", handle: "bad", displayName: 7, avatarUrl: null },
        { id: 42, handle: "numeric" },
        "not an object",
        { id: "usr_bare", handle: "bare" },
      ],
    });
    const result = await Effect.runPromise(
      getProfileDisplays(["usr_alice", "usr_nohandle", "usr_badname", "usr_bare"]),
    );
    expect([...result.keys()]).toEqual(["usr_alice", "usr_bare"]);
    expect(result.get("usr_bare")).toEqual({
      id: "usr_bare",
      handle: "bare",
      displayName: null,
      avatarUrl: null,
    });
  });

  it("answers an empty map when the body carries no profiles list", async () => {
    mockFetch({ profiles: "nope" });
    const result = await Effect.runPromise(getProfileDisplays(["usr_alice"]));
    expect(result.size).toBe(0);
  });

  it("aborts the request when the lookup is interrupted", async () => {
    let signal: AbortSignal | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    await Effect.runPromise(
      getProfileDisplays(["usr_alice"]).pipe(
        Effect.timeoutOrElse({ duration: "10 millis", orElse: () => Effect.succeed(new Map()) }),
      ),
    );
    expect(signal?.aborted).toBe(true);
  });
});

// ── osn-api's origin ────────────────────────────────────────────────────────

// workerd fills `process.env` only inside a handler, so the origin is read at
// each call: these set it after the module has loaded.
describe("osn-api origin", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("calls the OSN_API_URL set after the module loaded", async () => {
    vi.stubEnv("OSN_API_URL", "https://osn.after-load.test");
    const spy = mockFetch({ profiles: [] });
    await Effect.runPromise(getProfileDisplays(["usr_alice"]));
    expect(spy.mock.calls[0]![0]).toBe(
      "https://osn.after-load.test/graph/internal/profile-displays",
    );
  });

  it.each([
    ["NODE_ENV=production, as a Worker bundle compiles in", "NODE_ENV", "production"],
    ["a deployed OSN_ENV, with NODE_ENV unset as on the Bun host", "OSN_ENV", "production"],
  ])("refuses a plaintext origin under %s and sends nothing", async (_, name, value) => {
    vi.stubEnv("NODE_ENV", undefined);
    vi.stubEnv(name, value);
    vi.stubEnv("OSN_API_URL", "http://osn.plaintext.test");
    const spy = vi.spyOn(globalThis, "fetch");
    const err = await Effect.runPromise(Effect.flip(getProfileDisplays(["usr_alice"])));
    expect(err._tag).toBe("GraphBridgeError");
    expect(spy).not.toHaveBeenCalled();
  });

  it("allows a plaintext origin when OSN_ENV is local", async () => {
    vi.stubEnv("NODE_ENV", undefined);
    vi.stubEnv("OSN_ENV", "local");
    vi.stubEnv("OSN_API_URL", "http://localhost:4000");
    const spy = mockFetch({ profiles: [] });
    await Effect.runPromise(getProfileDisplays(["usr_alice"]));
    expect(spy.mock.calls[0]![0]).toBe("http://localhost:4000/graph/internal/profile-displays");
  });
});

// ── getAccountIdForProfile ──────────────────────────────────────────────────

describe("getAccountIdForProfile", () => {
  it("returns the accountId from the API response", async () => {
    mockFetch({ accountId: "acc_alice" });
    const result = await Effect.runPromise(getAccountIdForProfile("usr_alice"));
    expect(result).toBe("acc_alice");
  });

  it("URI-encodes the profileId in the query string (defends against reserved chars)", async () => {
    const spy = mockFetch({ accountId: "acc_x" });
    await Effect.runPromise(getAccountIdForProfile("usr/with&special?chars"));
    const url = spy.mock.calls[0]![0] as string;
    expect(url).toContain("profileId=usr%2Fwith%26special%3Fchars");
  });

  it("mints its token with the dedicated graph:resolve-account scope", async () => {
    // osn-api's /profile-account rejects plain graph:read — a silent
    // regression to the default scope would only surface as production 401s.
    vi.mocked(getOrCreateArcToken).mockClear();
    mockFetch({ accountId: "acc_alice" });
    await Effect.runPromise(getAccountIdForProfile("usr_alice"));
    const claims = vi.mocked(getOrCreateArcToken).mock.calls.at(-1)![1];
    expect(claims.scope).toBe("graph:resolve-account");
  });

  it("fails with ProfileNotFoundError on 404 (distinct from infra failures)", async () => {
    mockFetch({ error: "Profile not found" }, 404);
    const err = await Effect.runPromise(Effect.flip(getAccountIdForProfile("usr_ghost")));
    expect(err._tag).toBe("ProfileNotFoundError");
  });

  it("fails with GraphBridgeError on 5xx (preserves the infra-failure signal)", async () => {
    mockFetch({ error: "Internal" }, 500);
    const err = await Effect.runPromise(Effect.flip(getAccountIdForProfile("usr_alice")));
    expect(err._tag).toBe("GraphBridgeError");
  });

  it("fails with GraphBridgeError on 401 (treats auth failure as infra)", async () => {
    mockFetch({ error: "Unauthorized" }, 401);
    const err = await Effect.runPromise(Effect.flip(getAccountIdForProfile("usr_alice")));
    expect(err._tag).toBe("GraphBridgeError");
  });
});

// ── startKeyRotation ─────────────────────────────────────────────────────────

describe("startKeyRotation", () => {
  const SECRET = "test-internal-secret";

  beforeEach(() => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", SECRET);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  // "Unset" is simulated with an explicit empty-string stub (the code
  // treats `!secret` as unset) rather than vi.unstubAllEnvs() alone —
  // unstubbing only removes stubs, so a developer's pulse/api/.env
  // (auto-loaded by `bun run`) would leak its real secret into these
  // tests and make them fail locally while CI stays green.
  it("throws when INTERNAL_SERVICE_SECRET is unset in a non-local environment", async () => {
    vi.unstubAllEnvs(); // undo beforeEach stub
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    vi.stubEnv("OSN_ENV", "production");
    await expect(startKeyRotation()).rejects.toThrow("INTERNAL_SERVICE_SECRET must be set");
  });

  it("returns skipped-secret-unset (and makes no HTTP call) when the secret is unset in local dev", async () => {
    vi.unstubAllEnvs(); // remove the SECRET stub
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    // OSN_ENV unset → treated as local
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(startKeyRotation()).resolves.toBe("skipped-secret-unset");
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns skipped-secret-unset when OSN_ENV=local and the secret is unset", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    vi.stubEnv("OSN_ENV", "local");
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(startKeyRotation()).resolves.toBe("skipped-secret-unset");
    expect(spy).not.toHaveBeenCalled();
  });

  it("makes a POST to /graph/internal/register-service with correct shape", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(startKeyRotation()).resolves.toBe("registered");

    expect(spy).toHaveBeenCalledOnce();
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toContain("/graph/internal/register-service");
    expect(init?.method).toBe("POST");
    const body = JSON.parse(init?.body as string) as Record<string, unknown>;
    expect(body.serviceId).toBe("pulse-api");
    // The FULL pulse-api scope union — must match outbound-arc's registration
    // (service-level allowedScopes, last-write-wins upsert).
    expect(body.allowedScopes).toBe(
      "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write",
    );
    expect(typeof body.keyId).toBe("string");
    expect(typeof body.publicKeyJwk).toBe("string");
  });

  it("throws when the registration endpoint returns non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(startKeyRotation()).rejects.toThrow("failed to register");
  });

  it("returns pending-retry and schedules a background retry when osn/api is unreachable in local dev", async () => {
    // Simulate a Bun ConnectionRefused: fetch() throws an Error with a `code` field.
    const netErr = Object.assign(new Error("Unable to connect"), { code: "ConnectionRefused" });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(netErr)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    await expect(startKeyRotation()).resolves.toBe("pending-retry");
    expect(fetchSpy).toHaveBeenCalledOnce();

    // Advance past the retry delay (base 5s + up to 1s jitter).
    await vi.advanceTimersByTimeAsync(6_500);

    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Successful retry must not schedule another registration attempt.
    // Advancing a further minute should not invoke fetch again — the
    // next timer queued is the long-lived rotation timer (~22h out).
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("rethrows a network error in non-local environments (no background retry)", async () => {
    vi.stubEnv("OSN_ENV", "production");
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    const netErr = Object.assign(new Error("Unable to connect"), { code: "ConnectionRefused" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(netErr);

    await expect(startKeyRotation()).rejects.toThrow("Unable to connect");
    expect(fetchSpy).toHaveBeenCalledOnce();

    // No retry scheduled: advancing time must not trigger more fetches.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("does NOT schedule a retry for errors with a non-network code", async () => {
    // An Error with a `code` field that isn't in the network-error allowlist
    // (e.g. a schema/parse error) must surface as a throw, not silently retry.
    const otherErr = Object.assign(new Error("bad parse"), { code: "ERR_INVALID_JSON" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(otherErr);

    await expect(startKeyRotation()).rejects.toThrow("bad parse");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("uses exponential backoff across successive retry failures", async () => {
    // Pin jitter to 0 so retry firing times are exact. With jitter ∈ [-1s, +1s]
    // attempt 1 fires in [4s, 6s] and attempt 2 schedules 10s±1s later, so
    // attempt 2's firing window would be [13s, 17s] — overlapping the t=15.5s
    // probe.
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    const netErr = Object.assign(new Error("Unable to connect"), { code: "ConnectionRefused" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(netErr);

    await expect(startKeyRotation()).resolves.toBe("pending-retry");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Attempt 1: schedules at exactly 5s (jitter pinned to 0).
    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Attempt 2: 10s after attempt 1 fires → absolute t=15s. Stop just short.
    await vi.advanceTimersByTimeAsync(9_997);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Cross the threshold.
    await vi.advanceTimersByTimeAsync(2);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});

// ── redirects ───────────────────────────────────────────────────────────────

// The ARC token or the service secret goes to osn-api's configured origin and
// nowhere else: a redirect, to `http://` or anywhere, comes back as its 3xx
// status and fails the call.
function redirectOnce() {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
    );
}

describe("a redirect from osn-api", () => {
  beforeEach(() => {
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each<readonly [string, () => Effect.Effect<unknown, { readonly _tag: string }>]>([
    ["getConnectionIds", () => getConnectionIds("usr_alice")],
    ["getProfileDisplays", () => getProfileDisplays(["usr_alice"])],
    ["getAccountIdForProfile", () => getAccountIdForProfile("usr_alice")],
  ])("is not followed by %s, which fails", async (_, call) => {
    const spy = redirectOnce();
    const err = await Effect.runPromise(Effect.flip(call()));
    expect(err._tag).toBe("GraphBridgeError");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("is not followed by the key registration, which throws", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
    const spy = redirectOnce();
    await expect(startKeyRotation()).rejects.toThrow("HTTP 302");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("is not followed by the key rotation", async () => {
    vi.useFakeTimers();
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no further request expected"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
      );
    await expect(startKeyRotation()).resolves.toBe("registered");
    // The rotation fires two hours before the 24-hour key expires; a failed
    // rotation tries again five minutes later, past this window.
    await vi.advanceTimersByTimeAsync(22 * 3600 * 1000 + 60_000);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]![0]).toBe("https://osn.deployed.test/graph/internal/register-service");
    expect(spy.mock.calls[1]![1]?.redirect).toBe("manual");
  });
});

// ── registerNewGraphKey ──────────────────────────────────────────────────────

// Last in the file: these leave the module's signing key with the lives and
// the clock they set, and the tests above register and rotate whatever key the
// module holds.
describe("registerNewGraphKey", () => {
  const HOUR = 3_600_000;
  const MINUTE = 60_000;

  beforeEach(() => {
    // Every variable it reads, so a developer's pulse/api/.env cannot reach these tests.
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
    vi.stubEnv("OSN_ENV", "local");
    vi.stubEnv("OSN_API_URL", "https://osn.test");
    vi.stubEnv("KEY_TTL_HOURS", "");
    vi.stubEnv("KEY_ROTATION_BUFFER_HOURS", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** osn-api's answer to the next registration. */
  const answerRegistration = (status: number) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status }));

  const sentKid = (spy: ReturnType<typeof answerRegistration>, n: number): string =>
    (JSON.parse(String(spy.mock.calls[n]![1]?.body)) as { keyId: string }).keyId;

  /** The kid the next graph call signs with. */
  async function signingKid(): Promise<string> {
    vi.mocked(getOrCreateArcToken).mockClear();
    mockFetch({ connectionIds: [] });
    await Effect.runPromise(getConnectionIds("usr_alice"));
    return vi.mocked(getOrCreateArcToken).mock.calls.at(-1)![1].kid!;
  }

  it("refuses, and sends nothing, in a deployed bundle with INTERNAL_SERVICE_SECRET unset", async () => {
    // A Worker bundle is deployed by NODE_ENV alone, with OSN_ENV unset.
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    vi.stubEnv("OSN_ENV", "");
    vi.stubEnv("NODE_ENV", "production");
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(registerNewGraphKey()).rejects.toThrow("INTERNAL_SERVICE_SECRET must be set");
    expect(spy).not.toHaveBeenCalled();
  });

  it("gives up on a registration osn-api never answers after 10 seconds", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    let outcome: unknown = "pending";
    const settled = registerNewGraphKey().then(
      () => "accepted",
      (err: unknown) => err,
    );
    void settled.then((value) => (outcome = value));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(outcome).toBe("pending");
    await vi.advanceTimersByTimeAsync(2);
    expect(await settled).toBeInstanceOf(Error);
  });

  it("leaves the key osn-api accepted signing when the next registration is refused", async () => {
    const spy = answerRegistration(200);
    await registerNewGraphKey();
    answerRegistration(503);
    await expect(registerNewGraphKey()).rejects.toThrow("HTTP 503");
    expect(sentKid(spy, 1)).not.toBe(sentKid(spy, 0));
    expect(await signingKid()).toBe(sentKid(spy, 0));
  });

  it("leaves the key osn-api accepted signing while the next registration waits for an answer", async () => {
    const spy = answerRegistration(200);
    await registerNewGraphKey();
    const sent = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Response>();
    spy.mockImplementationOnce(() => {
      sent.resolve();
      return answer.promise;
    });
    const next = registerNewGraphKey();
    await sent.promise;
    expect(await signingKid()).toBe(sentKid(spy, 0));

    answer.resolve(new Response("{}", { status: 503 }));
    await expect(next).rejects.toThrow("HTTP 503");
  });

  it("reads KEY_TTL_HOURS and KEY_ROTATION_BUFFER_HOURS when it makes the key, and replaces it no later than an ARC token's life before its end", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.stubEnv("KEY_TTL_HOURS", "2");
    vi.stubEnv("KEY_ROTATION_BUFFER_HOURS", "0.0001");
    answerRegistration(200);
    await expect(registerNewGraphKey()).resolves.toEqual({
      expiresAt: 2 * HOUR,
      rotateAt: 2 * HOUR - 5 * MINUTE,
    });
  });

  it("replaces a key no earlier than half way through its life", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.stubEnv("KEY_TTL_HOURS", "24");
    vi.stubEnv("KEY_ROTATION_BUFFER_HOURS", "20");
    answerRegistration(200);
    await expect(registerNewGraphKey()).resolves.toEqual({
      expiresAt: 24 * HOUR,
      rotateAt: 12 * HOUR,
    });
  });
});
