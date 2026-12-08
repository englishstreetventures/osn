import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

// Key generation is slow under the test runner and beside the point here.
vi.mock("@shared/crypto", () => ({
  generateArcKeyPair: vi.fn().mockResolvedValue({
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  }),
  exportKeyToJwk: vi.fn().mockResolvedValue('{"kty":"EC","crv":"P-256","x":"stub","y":"stub"}'),
  getOrCreateArcToken: vi.fn().mockResolvedValue("test-arc-token"),
}));

import { notifyAppJoined, notifyAppLeft, verifyStepUp } from "../../src/lib/osn-bridge";

// workerd fills `process.env` only inside a handler, so osn-api's origin is
// read at each call: these set it after the module has loaded.
describe("osn-bridge calls the OSN_API_URL set after the module loaded", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    [
      "verifyStepUp",
      () => Effect.runPromise(verifyStepUp("tok", "pulse_app_delete", "usr_alice")),
      "/internal/step-up/verify",
      { ok: false },
    ],
    [
      "notifyAppLeft",
      () => Effect.runPromise(notifyAppLeft("acc_alice")),
      "/internal/app-enrollment/leave",
      { closed: true },
    ],
    [
      "notifyAppJoined",
      () => Effect.runPromise(notifyAppJoined("acc_alice")),
      "/internal/app-enrollment/join",
      { enrolled: true },
    ],
  ] as const)("%s", async (_, call, path, answer) => {
    vi.stubEnv("OSN_API_URL", "https://osn.after-load.test");
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(answer), { status: 200 }));
    await call();
    expect(spy.mock.calls[0]![0]).toBe(`https://osn.after-load.test${path}`);
  });
});

describe("osn-bridge refuses a plain-http OSN_API_URL on a deployed tier", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("fails verifyStepUp before any request leaves", async () => {
    vi.stubEnv("NODE_ENV", undefined);
    vi.stubEnv("OSN_ENV", "production");
    vi.stubEnv("OSN_API_URL", "http://osn.plain.test");
    const spy = vi.spyOn(globalThis, "fetch");
    const exit = await Effect.runPromiseExit(verifyStepUp("tok", "pulse_app_delete", "usr_alice"));
    expect(exit._tag).toBe("Failure");
    expect(spy).not.toHaveBeenCalled();
  });
});

// The ARC token goes to osn-api's configured origin and nowhere else: a
// redirect, to `http://` or anywhere, comes back as its 3xx status and fails
// the call.
describe("osn-bridge does not follow a redirect from osn-api", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each<readonly [string, () => Effect.Effect<unknown, unknown>]>([
    ["verifyStepUp", () => verifyStepUp("tok", "pulse_app_delete", "usr_alice")],
    ["notifyAppLeft", () => notifyAppLeft("acc_alice")],
    ["notifyAppJoined", () => notifyAppJoined("acc_alice")],
  ])("%s fails on a 302 and sends nothing further", async (_, call) => {
    vi.stubEnv("OSN_API_URL", "https://osn.deployed.test");
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
      );
    const exit = await Effect.runPromiseExit(call());
    expect(exit._tag).toBe("Failure");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  });
});

// A timed-out enrolment call must not land later: interrupting it aborts the
// request it sent.
describe("osn-bridge aborts an interrupted enrolment call", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each<readonly [string, () => Effect.Effect<unknown, unknown>]>([
    ["notifyAppLeft", () => notifyAppLeft("acc_alice")],
    ["notifyAppJoined", () => notifyAppJoined("acc_alice")],
  ])("%s", async (_, call) => {
    vi.stubEnv("OSN_API_URL", "https://osn.slow.test");
    const signals: AbortSignal[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      const signal = init?.signal;
      if (signal) signals.push(signal);
      return new Promise<Response>((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason)),
      );
    });
    const answer = await Effect.runPromise(call().pipe(Effect.timeoutOption("20 millis")));
    expect(answer._tag).toBe("None");
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(true);
  });
});
