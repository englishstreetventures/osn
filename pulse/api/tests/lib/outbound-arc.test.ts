import { Logger, References } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Key generation is slow under the test runner and beside the point in most
// tests, so `@shared/crypto` is mocked. The mocks are made once, outside the
// factory: each test loads a fresh copy of the module under test, which runs
// the factory again, and every copy must share these same functions. The
// token names the kid it was signed for, so a header shows which key signed.
const crypto = vi.hoisted(() => ({
  generateArcKeyPair: vi.fn(),
  exportKeyToJwk: vi.fn(),
  getOrCreateArcToken: vi.fn(),
}));
vi.mock("@shared/crypto", () => crypto);

const HOUR = 3_600_000;
const MINUTE = 60_000;
const SCOPES = "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write";
const MAX_TIMER_MS = 2 ** 31 - 1;

interface Registration {
  serviceId: string;
  keyId: string;
  publicKeyJwk: string;
  allowedScopes: string;
  expiresAt: number;
  /** The fake clock when the request left. */
  sentAt: number;
}

type Answer = number | Error | "hang" | Promise<Response>;

/**
 * Stands in for osn-api's `/graph/internal/register-service`: records each
 * registration and answers the n-th one (from 0) with `answer(n)` — a status,
 * a thrown network error, a pending promise, or no answer until aborted.
 */
function osnApi(answer: (n: number) => Answer) {
  const sent: Registration[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    const n = sent.length;
    sent.push({ ...(JSON.parse(String(init?.body)) as Registration), sentAt: Date.now() });
    const a = answer(n);
    if (a instanceof Error) throw a;
    if (typeof a === "number") return new Response("{}", { status: a });
    if (a === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    }
    return a;
  });
  return { sent, spy };
}

const networkError = () =>
  Object.assign(new Error("Unable to connect"), { code: "ConnectionRefused" });

interface LogLine {
  level: string;
  text: string;
  annotations: Record<string, unknown>;
}

/** The lines the lifecycle writes, read back as text with their annotations. */
function captureLogs() {
  const lines: LogLine[] = [];
  const layer = Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      lines.push({
        level: logLevel,
        text: (Array.isArray(message) ? message : [message]).map(String).join(" "),
        annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
      });
    }),
  ]);
  const warnings = (): LogLine[] => lines.filter((line) => line.level === "Warn");
  return { lines, warnings, layer };
}

const silent = Logger.layer([]);

// Each test loads its own copy: the signing key, the lifecycle timer and the
// attempt count are module state.
async function load() {
  vi.resetModules();
  return import("../../src/lib/outbound-arc");
}

type Arc = Awaited<ReturnType<typeof load>>;

async function signingKid(arc: Arc): Promise<string> {
  const header = await arc.arcAuthHeader("osn-api", "step-up:verify");
  return header.replace(/^ARC token-for-/, "");
}

beforeEach(() => {
  vi.useFakeTimers();
  crypto.generateArcKeyPair.mockResolvedValue({
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  });
  crypto.exportKeyToJwk.mockResolvedValue('{"kty":"EC","crv":"P-256","x":"stub","y":"stub"}');
  crypto.getOrCreateArcToken.mockImplementation(
    async (_key: CryptoKey, claims: { kid: string }) => `token-for-${claims.kid}`,
  );
  // Set every variable the module reads, so a developer's pulse/api/.env
  // (loaded by `bun run`) cannot reach these tests.
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "s".repeat(32));
  vi.stubEnv("OSN_ENV", "local");
  vi.stubEnv("OSN_API_URL", "https://osn.test");
  vi.stubEnv("PULSE_LEAVE_ARC_KEY_TTL_HOURS", "");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// workerd fills `process.env` only inside a handler, so osn-api's origin is
// read at each call: this sets it after the module has loaded.
it("registers the leave-app key with the OSN_API_URL set after the module loaded", async () => {
  const arc = await load();
  vi.stubEnv("OSN_API_URL", "https://osn.after-load.test");
  const { spy } = osnApi(() => 200);
  expect(await arc.registerLeaveAppKeyWithOsnApi(silent)).toBe("registered");
  expect(spy.mock.calls[0]![0]).toBe("https://osn.after-load.test/graph/internal/register-service");
});

it("refuses a plain-http OSN_API_URL on a deployed tier before any request leaves", async () => {
  vi.stubEnv("NODE_ENV", undefined);
  vi.stubEnv("OSN_ENV", "production");
  vi.stubEnv("OSN_API_URL", "http://osn.plain.test");
  const arc = await load();
  const { spy } = osnApi(() => 200);
  const { warnings, layer } = captureLogs();
  expect(await arc.registerLeaveAppKeyWithOsnApi(layer)).toBe("pending-retry");
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(spy).not.toHaveBeenCalled();
  expect(warnings()[0]!.text).toContain("must use https://");
});

// The service secret goes to osn-api's configured origin and nowhere else: a
// redirect, to `http://` or anywhere, comes back as its 3xx status.
it("does not follow a redirect when it registers the leave-app key", async () => {
  const arc = await load();
  const { spy } = osnApi((n) =>
    n === 0
      ? Promise.resolve(
          new Response(null, { status: 302, headers: { location: "http://osn.plaintext.test/x" } }),
        )
      : 200,
  );
  const { warnings, layer } = captureLogs();
  expect(await arc.registerLeaveAppKeyWithOsnApi(layer)).toBe("pending-retry");
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]![1]?.redirect).toBe("manual");
  expect(warnings()[0]!.text).toContain("HTTP 302");
});

describe("rotation", () => {
  it("signs with a new key once the clock passes the rotation point, after registering it", async () => {
    const arc = await load();
    const { sent } = osnApi(() => 200);
    const { lines, layer } = captureLogs();
    expect(await arc.registerLeaveAppKeyWithOsnApi(layer)).toBe("registered");
    const first = await signingKid(arc);
    expect(sent.map((r) => r.keyId)).toEqual([first]);

    // A 24-hour key rotates two hours before it ends.
    await vi.advanceTimersByTimeAsync(22 * HOUR - 1_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toHaveLength(2);

    const second = await signingKid(arc);
    expect(second).not.toBe(first);
    expect(sent[1]).toMatchObject({ serviceId: "pulse-api", keyId: second, allowedScopes: SCOPES });
    expect(sent[1]!.expiresAt).toBe(Math.floor((sent[1]!.sentAt + 24 * HOUR) / 1_000));
    expect(lines).toEqual([
      {
        level: "Info",
        text: "pulse-api: leave-app ARC key rotated",
        annotations: {
          service: "pulse-api",
          expires_at: new Date(sent[1]!.sentAt + 24 * HOUR).toISOString(),
        },
      },
    ]);
  });

  it("keeps signing with the old key until osn-api accepts the new one", async () => {
    const arc = await load();
    let accept!: (res: Response) => void;
    const answer = new Promise<Response>((resolve) => {
      accept = resolve;
    });
    const { sent } = osnApi((n) => (n === 1 ? answer : 200));
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    const first = await signingKid(arc);

    await vi.advanceTimersByTimeAsync(22 * HOUR + 1_000);
    expect(sent).toHaveLength(2);
    expect(await signingKid(arc)).toBe(first);

    accept(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await signingKid(arc)).toBe(sent[1]!.keyId);
  });

  it("keeps the old key after a failed rotation and retries with another new key", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const arc = await load();
    const { sent } = osnApi((n) => (n === 1 ? 503 : 200));
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    const first = await signingKid(arc);

    await vi.advanceTimersByTimeAsync(22 * HOUR);
    expect(sent).toHaveLength(2);
    expect(await signingKid(arc)).toBe(first);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.keyId).not.toBe(sent[1]!.keyId);
    expect(sent[2]!.keyId).not.toBe(first);
    expect(sent[2]!.allowedScopes).toBe(SCOPES);
    expect(await signingKid(arc)).toBe(sent[2]!.keyId);
  });
});

describe("a failed registration", () => {
  it("at boot on a deployed tier is retried, not dropped", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    vi.stubEnv("OSN_ENV", "production");
    const arc = await load();
    const { sent } = osnApi((n) => (n === 0 ? networkError() : 200));
    const { warnings, layer } = captureLogs();

    expect(await arc.registerLeaveAppKeyWithOsnApi(layer)).toBe("pending-retry");
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]!.text).toContain("Unable to connect");
    expect(warnings()[0]!.annotations).toEqual({
      service: "pulse-api",
      attempt: 1,
      retry_in_ms: 5_000,
    });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.keyId).not.toBe(sent[0]!.keyId);
    expect(await signingKid(arc)).toBe(sent[1]!.keyId);

    // One rotation chain follows the retry: the next registration is that
    // key's rotation, 22 hours after it.
    await vi.advanceTimersByTimeAsync(22 * HOUR - 1_000);
    expect(sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(sent).toHaveLength(3);
  });

  it("is retried with backoff that doubles from 5 seconds up to 5 minutes", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const arc = await load();
    const { sent } = osnApi(() => 503);
    expect(await arc.registerLeaveAppKeyWithOsnApi(silent)).toBe("pending-retry");

    await vi.advanceTimersByTimeAsync(HOUR);
    const gaps = sent.slice(1).map((r, i) => r.sentAt - sent[i]!.sentAt);
    expect(gaps.slice(0, 8)).toEqual([
      5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000,
    ]);
    expect(Math.max(...gaps)).toBe(300_000);
  });

  it("after a success, backs off from 5 seconds again", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const arc = await load();
    const { sent } = osnApi((n) => (n < 2 || n === 3 ? 503 : 200));
    const { warnings, layer } = captureLogs();
    expect(await arc.registerLeaveAppKeyWithOsnApi(layer)).toBe("pending-retry");

    // Fails at 0 s and 5 s; the third try, 10 s later, is accepted.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sent).toHaveLength(3);
    expect(await signingKid(arc)).toBe(sent[2]!.keyId);

    // That key's rotation fails, and is tried again 5 s later as attempt 1.
    await vi.advanceTimersByTimeAsync(22 * HOUR);
    expect(sent).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(5);
    expect(sent[4]!.sentAt - sent[3]!.sentAt).toBe(5_000);
    expect(warnings().at(-1)!.annotations).toMatchObject({ attempt: 1, retry_in_ms: 5_000 });
  });

  // Hosts that fail together would otherwise retry together.
  it("spreads each wait by up to a second either way", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.9995);
    const arc = await load();
    const { sent } = osnApi((n) => (n < 2 ? 503 : 200));
    await arc.registerLeaveAppKeyWithOsnApi(silent);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent.slice(1).map((r, i) => r.sentAt - sent[i]!.sentAt)).toEqual([4_000, 10_999]);
  });

  it("sends nothing more once INTERNAL_SERVICE_SECRET is unset", async () => {
    const arc = await load();
    const { sent } = osnApi((n) => (n === 0 ? 200 : 503));
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");

    await vi.advanceTimersByTimeAsync(48 * HOUR);
    expect(sent).toHaveLength(1);
  });

  it("is abandoned after 10 seconds without an answer, then retried", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const arc = await load();
    const { sent } = osnApi((n) => (n === 0 ? "hang" : 200));
    const { warnings, layer } = captureLogs();

    const status = arc.registerLeaveAppKeyWithOsnApi(layer);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(warnings()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(await status).toBe("pending-retry");
    expect(warnings()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(2);
    expect(await signingKid(arc)).toBe(sent[1]!.keyId);
  });
});

describe("with INTERNAL_SERVICE_SECRET unset", () => {
  it("sends nothing, then or later, in local development", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    const arc = await load();
    const { spy } = osnApi(() => 200);
    expect(await arc.registerLeaveAppKeyWithOsnApi(silent)).toBe("skipped-secret-unset");
    await vi.advanceTimersByTimeAsync(48 * HOUR);
    expect(spy).not.toHaveBeenCalled();
  });

  it("throws on a deployed tier and sends nothing later", async () => {
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    vi.stubEnv("OSN_ENV", "production");
    const arc = await load();
    const { spy } = osnApi(() => 200);
    await expect(arc.registerLeaveAppKeyWithOsnApi(silent)).rejects.toThrow(
      "INTERNAL_SERVICE_SECRET must be set",
    );
    await vi.advanceTimersByTimeAsync(48 * HOUR);
    expect(spy).not.toHaveBeenCalled();
  });

  it("is refused by the Worker's registration in a deployed bundle, which sends nothing", async () => {
    // A Worker bundle is deployed by NODE_ENV alone, with OSN_ENV unset.
    vi.stubEnv("INTERNAL_SERVICE_SECRET", "");
    vi.stubEnv("OSN_ENV", "");
    vi.stubEnv("NODE_ENV", "production");
    const arc = await load();
    const { spy } = osnApi(() => 200);
    await expect(arc.registerNewLeaveAppKey()).rejects.toThrow(
      "INTERNAL_SERVICE_SECRET must be set",
    );
    expect(spy).not.toHaveBeenCalled();
  });
});

// The Worker replaces the key from its requests (`lib/worker-arc-keys.ts`); a
// new key signs only once osn-api has accepted it.
describe("the Worker's registration", () => {
  it("leaves the key osn-api accepted signing when the next registration is refused", async () => {
    const arc = await load();
    const { sent } = osnApi((n) => (n === 0 ? 200 : 503));
    await arc.registerNewLeaveAppKey();
    await expect(arc.registerNewLeaveAppKey()).rejects.toThrow("HTTP 503");
    expect(sent).toHaveLength(2);
    expect(await signingKid(arc)).toBe(sent[0]!.keyId);
  });

  it("leaves the key osn-api accepted signing while the next registration waits for an answer", async () => {
    const arc = await load();
    const { sent } = osnApi((n) => (n === 0 ? 200 : "hang"));
    await arc.registerNewLeaveAppKey();
    const next = arc.registerNewLeaveAppKey().then(
      () => "accepted",
      (err: unknown) => err,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
    expect(await signingKid(arc)).toBe(sent[0]!.keyId);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(await next).toBeInstanceOf(Error);
    expect(await signingKid(arc)).toBe(sent[0]!.keyId);
  });
});

// PULSE_LEAVE_ARC_KEY_TTL_HOURS is read when each key is made, so each test
// sets it after the module has loaded.
describe("the key's lifetime", () => {
  it("is at least 2 hours, rotating 1 hour in", async () => {
    const arc = await load();
    vi.stubEnv("PULSE_LEAVE_ARC_KEY_TTL_HOURS", "0.001");
    const { sent } = osnApi(() => 200);
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    expect(sent[0]!.expiresAt).toBe(Math.floor((sent[0]!.sentAt + 2 * HOUR) / 1_000));

    await vi.advanceTimersByTimeAsync(HOUR - 1_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toHaveLength(2);
  });

  // A timer longer than 2^31-1 ms fires at once, so a longer key would rotate
  // in a loop.
  it("is at most the longest timer, and such a key does not rotate at once", async () => {
    const arc = await load();
    vi.stubEnv("PULSE_LEAVE_ARC_KEY_TTL_HOURS", "1000");
    const { sent } = osnApi(() => 200);
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    expect(sent[0]!.expiresAt).toBe(Math.floor((sent[0]!.sentAt + MAX_TIMER_MS) / 1_000));

    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(sent).toHaveLength(1);
  });

  it.each(["abc", "0", "-3", "Infinity"])("is 24 hours when the setting is %j", async (setting) => {
    const arc = await load();
    vi.stubEnv("PULSE_LEAVE_ARC_KEY_TTL_HOURS", setting);
    const { sent } = osnApi(() => 200);
    await arc.registerLeaveAppKeyWithOsnApi(silent);
    expect(sent[0]!.expiresAt).toBe(Math.floor((sent[0]!.sentAt + 24 * HOUR) / 1_000));

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sent).toHaveLength(1);
  });
});

// The mocks above cannot tell whether the key that signs is the one whose
// public half was registered. This test runs the real crypto.
it("after a rotation, signs with the private half of the key registered under the new kid", async () => {
  const real = await vi.importActual<typeof import("@shared/crypto")>("@shared/crypto");
  crypto.generateArcKeyPair.mockImplementation(real.generateArcKeyPair);
  crypto.exportKeyToJwk.mockImplementation(real.exportKeyToJwk);
  crypto.getOrCreateArcToken.mockImplementation(real.getOrCreateArcToken);
  const arc = await load();
  const { sent } = osnApi(() => 200);
  await arc.registerLeaveAppKeyWithOsnApi(silent);

  await vi.advanceTimersByTimeAsync(22 * HOUR + 1_000);
  expect(sent).toHaveLength(2);
  const rotated = sent[1]!;

  const token = (await arc.arcAuthHeader("osn-api", "step-up:verify")).replace(/^ARC /, "");
  const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()) as {
    kid: string;
  };
  expect(header.kid).toBe(rotated.keyId);
  const publicKey = await real.importKeyFromJwk(rotated.publicKeyJwk);
  const payload = await real.verifyArcToken(
    token,
    publicKey,
    "osn-api",
    "step-up:verify",
    "pulse-api",
  );
  expect(payload.iss).toBe("pulse-api");
});
