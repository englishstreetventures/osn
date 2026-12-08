import { afterEach, describe, expect, it, vi } from "vitest";

import { osnFetch } from "../../src/lib/osn-api-url";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// The service secret and ARC tokens cross in the clear only to this machine.
describe("a plain-http origin", () => {
  it.each(["http://osn.plain.test", "http://10.0.0.5:4000", "http://localhost.osn.test:4000"])(
    "is refused in local development too, before any request leaves: %s",
    async (origin) => {
      vi.stubEnv("OSN_ENV", "local");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("OSN_API_URL", origin);
      const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no request expected"));
      await expect(osnFetch("/graph/internal/register-service")).rejects.toThrow("OSN_API_URL");
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each(["http://localhost:4000", "http://127.0.0.1:4000", "http://[::1]:4000"])(
    "to a loopback host is allowed in local development: %s",
    async (origin) => {
      vi.stubEnv("OSN_ENV", "local");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("OSN_API_URL", origin);
      const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}"));
      await osnFetch("/graph/internal/register-service");
      expect(spy.mock.calls[0]![0]).toBe(`${origin}/graph/internal/register-service`);
    },
  );
});

// A request to osn-api carries an ARC token or the service secret, so it goes
// to the configured origin alone, whatever the caller's init says.
it("does not follow a redirect even when the caller's init asks it to", async () => {
  vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
    );
  const init: RequestInit = { method: "POST", redirect: "follow" };
  const res = await osnFetch("/graph/internal/register-service", init);
  expect(res.status).toBe(302);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]![0]).toBe("https://osn.deployed.test/graph/internal/register-service");
  expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  expect(spy.mock.calls[0]![1]?.method).toBe("POST");
});
