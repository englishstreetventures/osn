import { afterEach, expect, it, vi } from "vitest";

import { osnFetch } from "../../src/lib/osn-api-url";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
