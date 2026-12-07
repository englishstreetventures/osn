import { afterEach, expect, it, vi } from "vitest";

// Key generation is slow under the test runner and beside the point here.
vi.mock("@shared/crypto", () => ({
  generateArcKeyPair: vi.fn().mockResolvedValue({
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  }),
  exportKeyToJwk: vi.fn().mockResolvedValue('{"kty":"EC","crv":"P-256","x":"stub","y":"stub"}'),
  getOrCreateArcToken: vi.fn().mockResolvedValue("test-arc-token"),
}));

import { registerLeaveAppKeyWithOsnApi } from "../../src/lib/outbound-arc";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// workerd fills `process.env` only inside a handler, so osn-api's origin is
// read at each call: this sets it after the module has loaded.
it("registers the leave-app key with the OSN_API_URL set after the module loaded", async () => {
  vi.stubEnv("OSN_API_URL", "https://osn.after-load.test");
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  expect(await registerLeaveAppKeyWithOsnApi()).toBe(true);
  expect(spy.mock.calls[0]![0]).toBe("https://osn.after-load.test/graph/internal/register-service");
});

it("refuses a plain-http OSN_API_URL on a deployed tier before any request leaves", async () => {
  vi.stubEnv("NODE_ENV", undefined);
  vi.stubEnv("OSN_ENV", "production");
  vi.stubEnv("OSN_API_URL", "http://osn.plain.test");
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
  const spy = vi.spyOn(globalThis, "fetch");
  await expect(registerLeaveAppKeyWithOsnApi()).rejects.toThrow("must use https://");
  expect(spy).not.toHaveBeenCalled();
});

// The service secret goes to osn-api's configured origin and nowhere else: a
// redirect, to `http://` or anywhere, comes back as its 3xx status.
it("does not follow a redirect when it registers the leave-app key", async () => {
  vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
    );
  await expect(registerLeaveAppKeyWithOsnApi()).rejects.toThrow("HTTP 302");
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
});
