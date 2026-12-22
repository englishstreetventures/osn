import { epochMilliseconds } from "@shared/temporal/now";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isAuthExpiredError } from "../src/errors";
import { createOsnAuthRuntime, type OsnAuthRuntime, type SessionChange } from "../src/runtime";
import { OsnAuth } from "../src/service";
import { Storage, createEphemeralStorage } from "../src/storage";
import { extractJwtSub, type ProfileToken } from "../src/tokens";
import { fakeSleeps, untilSettled } from "./helpers/fake-sleeps";

const ISSUER = "https://osn.example.com";
const API = `${ISSUER}/thing`;
const KEY = "@osn/client:account_session";
const DEFAULT = "usr_default00001";
const OTHER = "usr_other0000001";
const THIRD = "usr_third0000001";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function advanceClock(ms: number) {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(epochMilliseconds() + ms);
}

const nowSec = () => Math.floor(epochMilliseconds() / 1000);

function jwt(claims: { sub: string; iat?: number; exp?: number; n?: number }): string {
  const enc = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${enc({ alg: "none" })}.${enc(claims)}.sig`;
}

function token(sub: string, ms: number, n = 0): ProfileToken {
  const exp = nowSec() + Math.round(ms / 1000);
  return { accessToken: jwt({ sub, iat: exp - 300, exp, n }), expiresAt: epochMilliseconds() + ms };
}

interface Seed {
  readonly active: string;
  readonly token?: ProfileToken;
}

interface StoredAccount {
  readonly hasSession: boolean;
  readonly activeProfileId: string;
  readonly signInId?: string;
  readonly sessionEpoch?: string;
}

const storedFor = (active: string) => ({
  hasSession: true,
  activeProfileId: active,
  signInId: expect.any(String),
  sessionEpoch: expect.any(String),
});

function json(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Call {
  url: string;
  init: RequestInit;
}

const namedProfile = (call: Call | undefined) =>
  call ? new URLSearchParams(String(call.init.body)).get("profile_id") : null;

let grants = 0;
function grant(call?: Call, claims?: { sub?: string }): Response {
  grants += 1;
  const sub = claims ? claims.sub : (namedProfile(call) ?? DEFAULT);
  return json(200, {
    access_token: jwt({
      ...(sub === undefined ? {} : { sub }),
      iat: nowSec(),
      exp: nowSec() + 300,
      n: grants,
    } as { sub: string }),
    token_type: "Bearer",
    expires_in: 300,
    scope: "openid profile",
  });
}

type Route = (call: Call) => Response | Promise<Response>;

function stubFetch(routes: { token?: Route; api?: Route }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: String(input), init: init ?? {} };
      calls.push(call);
      if (call.url === `${ISSUER}/token`) return (routes.token ?? grant)(call);
      return (routes.api ?? (() => json(200, { ok: true })))(call);
    }),
  );
  return {
    calls,
    to: (path: string) => calls.filter((c) => c.url === `${ISSUER}${path}`),
    api: () => calls.filter((c) => c.url === API),
  };
}

const bearer = (call: Call | undefined) =>
  call ? new Headers(call.init.headers).get("authorization") : null;

const bearerSub = (call: Call | undefined) =>
  extractJwtSub(bearer(call)?.slice("Bearer ".length) ?? "");

interface Harness {
  runtime: OsnAuthRuntime;
  changes: SessionChange[];
  stored: () => StoredAccount | null;
}

async function harness(
  seed?: Seed,
  storage = createEphemeralStorage(),
  before?: (runtime: OsnAuthRuntime) => void,
): Promise<Harness> {
  if (seed) write(storage, { hasSession: true, activeProfileId: seed.active });
  const runtime = createOsnAuthRuntime({ issuerUrl: ISSUER }, { storage });
  const held = seed?.token;
  if (held) {
    await runtime.run(
      Effect.flatMap(OsnAuth, (auth) =>
        auth.setSession({
          accessToken: held.accessToken,
          idToken: null,
          expiresAt: held.expiresAt,
          scopes: [],
        }),
      ),
    );
  }
  before?.(runtime);
  const changes: SessionChange[] = [];
  runtime.onSessionChange((change) => changes.push(change));
  return { runtime, changes, stored: () => read(storage) };
}

function write(storage: Layer.Layer<Storage>, value: StoredAccount) {
  Effect.runSync(
    Effect.flatMap(Storage, (s) => s.set(KEY, JSON.stringify(value))).pipe(Effect.provide(storage)),
  );
}

function read(storage: Layer.Layer<Storage>): StoredAccount | null {
  const raw = Effect.runSync(
    Effect.flatMap(Storage, (s) => s.get(KEY)).pipe(Effect.provide(storage)),
  );
  return raw ? (JSON.parse(raw) as StoredAccount) : null;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

const tagOf = (err: unknown) => (err as { _tag?: string })._tag;

const STRANGER = "usr_stranger0001";

const refused = () =>
  json(400, { error: "invalid_grant", message: "AuthError: Invalid or expired session" });

const strangersCookie: Route = (call) => {
  const named = namedProfile(call);
  return named === null || named === STRANGER ? grant(call, { sub: STRANGER }) : refused();
};

const deleteAnswer =
  (body: object = { deleted: true, default_profile_id: DEFAULT }): Route =>
  (call) =>
    call.url === `${ISSUER}/profiles/delete` ? json(200, body) : json(200, { ok: true });

const deleteProfile = (runtime: OsnAuthRuntime, profileId: string) =>
  runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.deleteProfile(profileId)));

describe("authFetch on the page's runtime", () => {
  it("F1: a retry that is refused again ends the session and tells the listeners", async () => {
    const fetches = stubFetch({ api: () => json(401) });
    const { runtime, changes, stored } = await harness({
      active: DEFAULT,
      token: token(DEFAULT, 120_000),
    });

    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.api()).toHaveLength(2);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(stored()).toBeNull();
  });

  it("F2: a 403 step-up refusal is returned as-is, with no refresh and the session kept", async () => {
    const fetches = stubFetch({ api: () => json(403, { error: "step_up_required" }) });
    const { runtime, changes, stored } = await harness({
      active: DEFAULT,
      token: token(DEFAULT, 120_000),
    });

    const res = await runtime.authFetch(API, { method: "POST" });

    expect(res.status).toBe(403);
    expect(fetches.to("/token")).toHaveLength(0);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  it("F3: a caller-supplied Authorization header is replaced by the account's token", async () => {
    const fetches = stubFetch({});
    const live = token(DEFAULT, 120_000);
    const { runtime } = await harness({ active: DEFAULT, token: live });

    await runtime.authFetch(API, {
      headers: { Authorization: "Bearer someone-elses", "X-Step-Up-Token": "su" },
    });

    const sent = new Headers(fetches.api()[0]!.init.headers);
    expect(sent.get("authorization")).toBe(`Bearer ${live.accessToken}`);
    expect(sent.get("x-step-up-token")).toBe("su");
  });

  it("F4: renewing a non-default profile names it in the grant and sends one request", async () => {
    const fetches = stubFetch({});
    const { runtime, changes, stored } = await harness({ active: OTHER });

    const res = await runtime.authFetch(API);

    expect(res.status).toBe(200);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(namedProfile(fetches.to("/token")[0])).toBe(OTHER);
    expect(fetches.to("/profiles/switch")).toHaveLength(0);
    expect(fetches.api()).toHaveLength(1);
    expect(bearerSub(fetches.api()[0])).toBe(OTHER);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(OTHER);
  });

  it("F5: a grant for the default profile when another was named resets to it and sends nothing", async () => {
    const fetches = stubFetch({ token: (call) => grant(call, { sub: DEFAULT }) });
    const { runtime, changes, stored } = await harness({ active: OTHER });

    const err = await rejection(runtime.authFetch(API));

    expect(tagOf(err)).toBe("ActiveProfileResetError");
    expect(isAuthExpiredError(err)).toBe(false);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([{ kind: "profile-reset", profileId: DEFAULT }]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  async function renewalAcrossASwitch(answer: (call: Call) => Response) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let apiCalls = 0;
    const fetches = stubFetch({
      token: async (call) => {
        await released;
        return answer(call);
      },
      api: (call) => {
        if (call.url === `${ISSUER}/profiles/switch`) {
          return json(200, {
            access_token: jwt({ sub: THIRD, iat: nowSec(), exp: nowSec() + 300 }),
            expires_in: 300,
            profile: {
              id: THIRD,
              handle: "third",
              email: "third@example.com",
              displayName: null,
              avatarUrl: null,
            },
          });
        }
        apiCalls += 1;
        return apiCalls === 1 ? json(401) : json(200, { ok: true });
      },
    });
    const h = await harness({ active: OTHER, token: token(OTHER, 120_000) });

    const pending = h.runtime.authFetch(API).then(
      (res) => ({ res }),
      (err: unknown) => ({ err }),
    );
    await vi.waitFor(() => expect(fetches.to("/token")).toHaveLength(1));
    await h.runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.switchProfile(THIRD)));
    release();
    return { ...h, fetches, outcome: await pending };
  }

  it("F37: a renewal that resolves after a profile switch keeps the switch", async () => {
    const { fetches, outcome, changes, stored } = await renewalAcrossASwitch(grant);

    expect(namedProfile(fetches.to("/token")[0])).toBe(OTHER);
    expect("res" in outcome && outcome.res.status).toBe(200);
    expect(bearerSub(fetches.api()[1])).toBe(OTHER);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(THIRD);
  });

  it("F37b: a renewal for a gone profile, resolving after a switch, resets nothing", async () => {
    const { fetches, outcome, changes, stored } = await renewalAcrossASwitch((call) =>
      grant(call, { sub: DEFAULT }),
    );

    expect("err" in outcome && tagOf(outcome.err)).toBe("ActiveProfileResetError");
    expect(fetches.api()).toHaveLength(1);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(THIRD);
  });

  it("F7: concurrent calls with an expired token share one grant", async () => {
    const fetches = stubFetch({
      token: () => new Promise((resolve) => setTimeout(() => resolve(grant()), 10)),
    });
    const { runtime } = await harness({ active: DEFAULT });

    const results = await Promise.all([
      runtime.authFetch(API),
      runtime.authFetch(API),
      runtime.authFetch(API),
    ]);

    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(new Set(fetches.api().map(bearer)).size).toBe(1);
  });

  it("F7b: a grant for another profile is not joined; it waits for the one in flight", async () => {
    const fetches = stubFetch({
      token: (call) => new Promise((resolve) => setTimeout(() => resolve(grant(call)), 10)),
    });
    const { runtime, changes } = await harness({ active: OTHER });

    const held = runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.refreshHeldSession()));
    const res = await runtime.authFetch(API);
    await held;

    expect(res.status).toBe(200);
    expect(fetches.to("/token").map(namedProfile)).toEqual([null, OTHER]);
    expect(bearerSub(fetches.api()[0])).toBe(OTHER);
    expect(changes).toEqual([]);
  });

  it.each([
    {
      name: "the rotation race",
      message: "AuthError: Session rotated by a concurrent grant",
    },
    { name: "a DatabaseError", message: "DatabaseError: An error has occurred" },
  ])(
    "F8: a refusal that leaves the session's status unknown ($name) is retried once",
    async (c) => {
      let tokenCalls = 0;
      const fetches = stubFetch({
        token: (call) =>
          ++tokenCalls === 1
            ? json(400, { error: "invalid_grant", message: c.message })
            : grant(call),
      });
      const { runtime, changes, stored } = await harness({ active: DEFAULT });
      fakeSleeps();

      const res = await untilSettled(runtime.authFetch(API));

      expect(res.status).toBe(200);
      expect(fetches.to("/token")).toHaveLength(2);
      expect(changes).toEqual([]);
      expect(stored()?.activeProfileId).toBe(DEFAULT);
    },
  );

  it("F8b: a second 'status unknown' refusal fails the call, keeps the session and stops", async () => {
    const fetches = stubFetch({
      token: () =>
        json(400, {
          error: "invalid_grant",
          message: "AuthError: Session rotated by a concurrent grant",
        }),
    });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });
    fakeSleeps();

    const err = await untilSettled(rejection(runtime.authFetch(API)));

    expect(tagOf(err)).toBe("TokenRefreshError");
    expect(isAuthExpiredError(err)).toBe(false);
    expect(fetches.to("/token")).toHaveLength(2);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  it("F9b: a refusal whose body says nothing ends the session, whatever the marker cookie says", async () => {
    vi.stubGlobal("document", { cookie: "osn_has_session=1" });
    const fetches = stubFetch({
      token: () => json(400, { error: "invalid_grant", message: "AuthError: something else" }),
    });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });

    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(stored()).toBeNull();
  });

  it("F9: a refusal that clears the session marker ends the session without a retry", async () => {
    const jar = { cookie: "osn_has_session=1" };
    vi.stubGlobal("document", jar);
    const fetches = stubFetch({
      token: () => {
        jar.cookie = "";
        return json(400, {
          error: "invalid_grant",
          message: "AuthError: Invalid or expired session",
        });
      },
    });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });

    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(stored()).toBeNull();
  });

  it("F10: a grant that keeps answering 503 fails the call and keeps the session", async () => {
    const fetches = stubFetch({ token: () => json(503, { error: "upstream" }) });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });
    fakeSleeps();

    const err = await untilSettled(rejection(runtime.authFetch(API)));

    expect(tagOf(err)).toBe("TokenRefreshError");
    expect(isAuthExpiredError(err)).toBe(false);
    expect(fetches.to("/token")).toHaveLength(3);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  it("F11: a grant that cannot reach the issuer fails the call and keeps the session", async () => {
    stubFetch({
      token: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });
    fakeSleeps();

    const err = await untilSettled(rejection(runtime.authFetch(API)));

    expect(tagOf(err)).toBe("TokenRefreshError");
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  it("F13: a transport failure of the request reaches the caller unchanged", async () => {
    const failure = new TypeError("Failed to fetch");
    stubFetch({
      api: () => {
        throw failure;
      },
    });
    const { runtime, changes, stored } = await harness({
      active: DEFAULT,
      token: token(DEFAULT, 120_000),
    });

    const err = await rejection(runtime.authFetch(API));

    expect(err).toBe(failure);
    expect(changes).toEqual([]);
    expect(stored()?.activeProfileId).toBe(DEFAULT);
  });

  it("the retry after a 401 sends with the caller's signal, so an abort ends it too", async () => {
    let retry: Call | undefined;
    const fetches = stubFetch({
      api: (call) => {
        if (fetches.api().length === 1) return json(401);
        retry = call;
        return new Promise<Response>((_, reject) => {
          call.init.signal?.addEventListener("abort", () => reject(call.init.signal?.reason), {
            once: true,
          });
        });
      },
    });
    const { runtime } = await harness({ active: DEFAULT, token: token(DEFAULT, 120_000) });
    const caller = new AbortController();

    const pending = rejection(runtime.authFetch(API, { signal: caller.signal }));
    await vi.waitFor(() => expect(retry).toBeDefined());
    caller.abort(new DOMException("The deadline passed", "AbortError"));

    expect(fetches.to("/token")).toHaveLength(1);
    expect(retry?.init.signal?.aborted).toBe(true);
    await pending;
  });

  it("F43: a second runtime on the same storage never sends the first one's token", async () => {
    const fetches = stubFetch({});
    const storage = createEphemeralStorage();
    const first = await harness({ active: DEFAULT, token: token(DEFAULT, 10_000) }, storage);
    const second = await harness(undefined, storage);

    await first.runtime.authFetch(API);
    await second.runtime.authFetch(API);

    expect(fetches.to("/token")).toHaveLength(2);
    expect(bearerSub(fetches.api()[1])).toBe(DEFAULT);
    expect(bearer(fetches.api()[1])).not.toBe(bearer(fetches.api()[0]));
    expect(second.stored()).toEqual(storedFor(DEFAULT));
  });

  it("F16: the stored account removed by another runtime ends this one's session with no request", async () => {
    const fetches = stubFetch({});
    const storage = createEphemeralStorage();
    const { runtime, changes } = await harness(
      { active: DEFAULT, token: token(DEFAULT, 120_000) },
      storage,
    );
    await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.getSession()));

    Effect.runSync(Effect.flatMap(Storage, (s) => s.remove(KEY)).pipe(Effect.provide(storage)));
    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.calls).toHaveLength(0);
    expect(changes).toEqual([{ kind: "ended" }]);
  });

  it("F17: a short-lived token is renewed at half its lifetime, not 30 s before expiry", async () => {
    const fetches = stubFetch({});
    const exp = nowSec() + 12;
    const short = {
      accessToken: jwt({ sub: DEFAULT, iat: exp - 20, exp }),
      expiresAt: epochMilliseconds() + 12_000,
    };
    const { runtime } = await harness({ active: DEFAULT, token: short });

    await runtime.authFetch(API);

    expect(fetches.to("/token")).toHaveLength(0);
    expect(bearer(fetches.api()[0])).toBe(`Bearer ${short.accessToken}`);
  });

  it("F18: a stored account that names no profile renews naming the empty id, which is refused", async () => {
    const fetches = stubFetch({
      token: (call) => (namedProfile(call) === "" ? refused() : grant(call)),
    });
    const { runtime, changes, stored } = await harness({ active: "" });

    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.to("/token").map(namedProfile)).toEqual([""]);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(stored()).toBeNull();
  });

  it("F18b: ... and so does its reload, which loads no session and forgets the stored account", async () => {
    const fetches = stubFetch({
      token: (call) => (namedProfile(call) === "" ? refused() : grant(call)),
    });
    const { runtime, stored } = await harness({ active: "" });

    const session = await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.loadSession()));

    expect(session).toBeNull();
    expect(fetches.to("/token").map(namedProfile)).toEqual([""]);
    expect(stored()).toBeNull();
  });

  it("F19: a listener that unsubscribed is not called", async () => {
    stubFetch({ api: () => json(401) });
    const { runtime, changes } = await harness({ active: DEFAULT, token: token(DEFAULT, 120_000) });
    const gone: SessionChange[] = [];
    const unsubscribe = runtime.onSessionChange((change) => gone.push(change));
    unsubscribe();

    await rejection(runtime.authFetch(API));

    expect(changes).toEqual([{ kind: "ended" }]);
    expect(gone).toEqual([]);
  });

  it("F24: a granted token that names no profile fails the call and is not stored", async () => {
    const fetches = stubFetch({ token: (call) => grant(call, {}) });
    const { runtime, changes, stored } = await harness({ active: DEFAULT });

    const err = await rejection(runtime.authFetch(API));

    expect(tagOf(err)).toBe("TokenRefreshError");
    expect(isAuthExpiredError(err)).toBe(false);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([]);
    expect(stored()).toEqual(storedFor(DEFAULT));
  });

  it.each([
    ["another origin", "https://elsewhere.example.com/thing"],
    ["a look-alike host", "https://osn.example.com.evil.example/thing"],
    ["a relative URL", "/thing"],
  ])("F25: a URL on %s is refused with a TypeError and nothing is sent", async (_n, url) => {
    const fetches = stubFetch({});
    const { runtime, changes } = await harness({ active: DEFAULT });

    const err = await rejection(runtime.authFetch(url));

    expect(err).toBeInstanceOf(TypeError);
    expect(fetches.calls).toHaveLength(0);
    expect(changes).toEqual([]);
  });

  it("F26: after a renewal fails, calls inside the pause send no grant, and the pause doubles", async () => {
    let answer: "limited" | "ok" = "limited";
    const fetches = stubFetch({
      token: (call) => (answer === "limited" ? json(429, { error: "rate_limited" }) : grant(call)),
    });
    const { runtime, changes } = await harness({ active: DEFAULT });

    expect(tagOf(await rejection(runtime.authFetch(API)))).toBe("TokenRefreshError");
    expect(fetches.to("/token")).toHaveLength(1);
    expect(tagOf(await rejection(runtime.authFetch(API)))).toBe("TokenRefreshError");
    expect(fetches.to("/token")).toHaveLength(1);

    advanceClock(2_001);
    expect(tagOf(await rejection(runtime.authFetch(API)))).toBe("TokenRefreshError");
    expect(fetches.to("/token")).toHaveLength(2);
    advanceClock(3_000);
    await rejection(runtime.authFetch(API));
    expect(fetches.to("/token")).toHaveLength(2);

    answer = "ok";
    advanceClock(1_001);
    expect((await runtime.authFetch(API)).status).toBe(200);
    expect(fetches.to("/token")).toHaveLength(3);
    expect(fetches.api()).toHaveLength(1);
    expect(changes).toEqual([]);
  });

  it("F27: a 429 is not retried, and its Retry-After sets the pause", async () => {
    const fetches = stubFetch({
      token: () =>
        new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "7" },
        }),
    });
    const { runtime } = await harness({ active: DEFAULT });

    const err = await rejection(runtime.authFetch(API));

    expect(tagOf(err)).toBe("TokenRefreshError");
    expect(fetches.to("/token")).toHaveLength(1);
    advanceClock(6_000);
    await rejection(runtime.authFetch(API));
    expect(fetches.to("/token")).toHaveLength(1);
    advanceClock(1_001);
    await rejection(runtime.authFetch(API));
    expect(fetches.to("/token")).toHaveLength(2);
  });

  it("F28: a renewal that fails without a refusal sends the token in hand while it is valid", async () => {
    const fetches = stubFetch({ token: () => json(429, { error: "rate_limited" }) });
    const live = token(DEFAULT, 10_000);
    const { runtime, changes } = await harness({ active: DEFAULT, token: live });

    const res = await runtime.authFetch(API);

    expect(res.status).toBe(200);
    expect(fetches.to("/token")).toHaveLength(1);
    expect(bearer(fetches.api()[0])).toBe(`Bearer ${live.accessToken}`);
    expect(changes).toEqual([]);
  });

  it.each([
    {
      name: "a 300 s token with 20 s left",
      stored: () => token(DEFAULT, 20_000),
    },
    {
      name: "a 20 s token with 9 s left (lead 10 s)",
      stored: () => {
        const exp = nowSec() + 9;
        return {
          accessToken: jwt({ sub: DEFAULT, iat: exp - 20, exp }),
          expiresAt: epochMilliseconds() + 9_000,
        };
      },
    },
    {
      name: "a token with no iat or exp and 20 s left (lead 30 s)",
      stored: () => ({
        accessToken: jwt({ sub: DEFAULT }),
        expiresAt: epochMilliseconds() + 20_000,
      }),
    },
  ])("F29: $name is renewed before it is sent", async (c) => {
    const fetches = stubFetch({});
    const held = c.stored();
    const { runtime } = await harness({ active: DEFAULT, token: held });

    await runtime.authFetch(API);

    expect(fetches.to("/token")).toHaveLength(1);
    expect(bearer(fetches.api()[0])).not.toBe(`Bearer ${held.accessToken}`);
    expect(bearerSub(fetches.api()[0])).toBe(DEFAULT);
  });

  it("F30: a sync never takes another tab's active profile, and a switch there ends nothing here", async () => {
    const fetches = stubFetch({});
    const storage = createEphemeralStorage();
    const ours = token(DEFAULT, 120_000);
    const { runtime } = await harness({ active: DEFAULT, token: ours }, storage);
    await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.getSession()));

    write(storage, { ...read(storage)!, activeProfileId: OTHER });
    await runtime.authFetch(API);

    expect(bearerSub(fetches.api()[0])).toBe(DEFAULT);
    expect(bearer(fetches.api()[0])).toBe(`Bearer ${ours.accessToken}`);
    expect(fetches.to("/token")).toHaveLength(0);
    expect(fetches.to("/profiles/switch")).toHaveLength(0);
  });

  it("F44: another tab's sign-out and new sign-in end this tab's session before it sends", async () => {
    const fetches = stubFetch({});
    const storage = createEphemeralStorage();
    const { runtime, changes } = await harness(
      { active: DEFAULT, token: token(DEFAULT, 120_000) },
      storage,
    );
    const other = await harness(undefined, storage);

    await other.runtime.run(
      Effect.flatMap(OsnAuth, (auth) => auth.logout()).pipe(Effect.catch(() => Effect.void)),
    );
    await other.runtime.run(
      Effect.flatMap(OsnAuth, (auth) =>
        auth.setSession({
          accessToken: token(OTHER, 120_000).accessToken,
          idToken: null,
          expiresAt: epochMilliseconds() + 120_000,
          scopes: [],
        }),
      ),
    );
    const theirs = read(storage);
    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.api()).toHaveLength(0);
    expect(fetches.to("/token")).toHaveLength(0);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(read(storage)).toEqual(theirs);
    expect(theirs?.activeProfileId).toBe(OTHER);
  });

  it("F44b: a storage event for the account ends the session at once when another tab signed in", async () => {
    let onStorage: ((event: { key: string | null }) => void) | undefined;
    vi.stubGlobal("window", {
      addEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
        if (type === "storage") onStorage = listener;
      },
    });
    stubFetch({});
    const storage = createEphemeralStorage();
    const { runtime, changes } = await harness(
      { active: DEFAULT, token: token(DEFAULT, 120_000) },
      storage,
    );
    await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.getSession()));
    write(storage, { hasSession: true, activeProfileId: OTHER, signInId: "another-sign-in" });

    onStorage?.({ key: "osn-theme" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(changes).toEqual([]);
    onStorage?.({ key: KEY });

    await vi.waitFor(() => expect(changes).toEqual([{ kind: "ended" }]));
    expect(read(storage)?.signInId).toBe("another-sign-in");
  });

  it("F45: after the active profile is deleted, with no other token held, the next grant names the default profile", async () => {
    const fetches = stubFetch({ api: deleteAnswer() });
    const { runtime, changes, stored } = await harness({
      active: OTHER,
      token: token(OTHER, 120_000),
    });

    await deleteProfile(runtime, OTHER);
    const res = await runtime.authFetch(API);

    expect(res.status).toBe(200);
    expect(fetches.to("/token").map(namedProfile)).toEqual([DEFAULT]);
    expect(bearerSub(fetches.api()[0])).toBe(DEFAULT);
    expect(changes).toEqual([]);
    expect(stored()).toEqual(storedFor(DEFAULT));
  });

  it("F45b: ... and while the cookie is another account's, that grant is refused and nothing goes out as that account", async () => {
    const fetches = stubFetch({ token: strangersCookie, api: deleteAnswer() });
    const { runtime, changes, stored } = await harness({
      active: OTHER,
      token: token(OTHER, 120_000),
    });

    await deleteProfile(runtime, OTHER);
    const err = await rejection(runtime.authFetch(API));

    expect(isAuthExpiredError(err)).toBe(true);
    expect(fetches.to("/token").map(namedProfile)).toEqual([DEFAULT]);
    expect(fetches.api()).toHaveLength(0);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(stored()).toBeNull();
  });

  it("F45c: the session load the provider runs after a delete names the default profile, and gets no session from another account's cookie", async () => {
    const fetches = stubFetch({ token: strangersCookie, api: deleteAnswer() });
    const { runtime, stored } = await harness({ active: OTHER, token: token(OTHER, 120_000) });

    await deleteProfile(runtime, OTHER);
    const session = await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.loadSession()));

    expect(session).toBeNull();
    expect(fetches.to("/token").map(namedProfile)).toEqual([DEFAULT]);
    expect(stored()).toBeNull();
  });

  it.each([
    ["names no default profile", { deleted: true }],
    ["names an empty one", { deleted: true, default_profile_id: "" }],
  ])(
    "F46: a delete answer that %s drops the deleted profile's token, and its next grant names it and is refused",
    async (_name, body) => {
      const fetches = stubFetch({
        token: (call) => (namedProfile(call) === OTHER ? refused() : grant(call)),
        api: deleteAnswer(body),
      });
      const { runtime, changes, stored } = await harness({
        active: OTHER,
        token: token(OTHER, 120_000),
      });

      await deleteProfile(runtime, OTHER);
      const err = await rejection(runtime.authFetch(API));

      expect(isAuthExpiredError(err)).toBe(true);
      expect(fetches.to("/token").map(namedProfile)).toEqual([OTHER]);
      expect(fetches.api()).toHaveLength(0);
      expect(changes).toEqual([{ kind: "ended" }]);
      expect(stored()).toBeNull();
    },
  );

  it("F47: a renewal for a profile deleted while it was out keeps no token for it, and its request is not sent", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const defaults = [THIRD, DEFAULT];
    let apiCalls = 0;
    const fetches = stubFetch({
      token: async (call) => {
        await released;
        return grant(call);
      },
      api: (call) => {
        if (call.url === `${ISSUER}/profiles/delete`) {
          return json(200, { deleted: true, default_profile_id: defaults.shift() });
        }
        apiCalls += 1;
        return apiCalls === 1 ? json(401) : json(200, { ok: true });
      },
    });
    const { runtime } = await harness({ active: OTHER, token: token(OTHER, 120_000) });

    const pending = rejection(runtime.authFetch(API));
    await vi.waitFor(() => expect(fetches.to("/token")).toHaveLength(1));
    await deleteProfile(runtime, OTHER);
    release();
    const err = await pending;

    expect(tagOf(err)).toBe("ActiveProfileResetError");
    expect(fetches.api()).toHaveLength(1);
    await deleteProfile(runtime, THIRD);
    expect(await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.getActiveProfile()))).toBe(
      DEFAULT,
    );
  });

  it("F48: a switch to a profile deleted while the switch was out keeps no token for it and changes nothing", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const fetches = stubFetch({
      api: async (call) => {
        if (call.url === `${ISSUER}/profiles/switch`) {
          await released;
          return json(200, {
            access_token: jwt({ sub: OTHER, iat: nowSec(), exp: nowSec() + 300 }),
            expires_in: 300,
            profile: {
              id: OTHER,
              handle: "other",
              email: "other@example.com",
              displayName: null,
              avatarUrl: null,
            },
          });
        }
        if (call.url === `${ISSUER}/profiles/delete`) {
          return json(200, { deleted: true, default_profile_id: DEFAULT });
        }
        return json(200, { ok: true });
      },
    });
    const { runtime } = await harness({ active: DEFAULT, token: token(DEFAULT, 120_000) });

    const switching = rejection(
      runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.switchProfile(OTHER))),
    );
    await vi.waitFor(() => expect(fetches.to("/profiles/switch")).toHaveLength(1));
    await deleteProfile(runtime, OTHER);
    release();

    expect(tagOf(await switching)).toBe("ProfileManagementError");
    expect(await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.getActiveProfile()))).toBe(
      DEFAULT,
    );
    await runtime.authFetch(API);
    expect(bearerSub(fetches.api()[0])).toBe(DEFAULT);
  });

  it("F31: concurrent refusals end the session once, and a throwing listener stops no other", async () => {
    const thrown: unknown[] = [];
    const realQueue = globalThis.queueMicrotask;
    vi.stubGlobal("queueMicrotask", (task: () => void) =>
      realQueue(() => {
        try {
          task();
        } catch (err) {
          thrown.push(err);
        }
      }),
    );
    stubFetch({
      api: () => json(401),
      token: () => json(400, { error: "invalid_grant", message: "AuthError: Invalid session" }),
    });
    const fault = new Error("listener fault");
    const { runtime, changes } = await harness(
      { active: DEFAULT, token: token(DEFAULT, 120_000) },
      undefined,
      (rt) =>
        rt.onSessionChange(() => {
          throw fault;
        }),
    );

    const errs = await Promise.all([
      rejection(runtime.authFetch(API)),
      rejection(runtime.authFetch(API)),
      rejection(runtime.authFetch(API)),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errs.every(isAuthExpiredError)).toBe(true);
    expect(changes).toEqual([{ kind: "ended" }]);
    expect(thrown).toEqual([fault]);
  });

  it("F48: onSessionOver runs as a sign-out begins, before its request goes, and sends no change", async () => {
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        order.push(new URL(String(input)).pathname);
        return json(200, {});
      }),
    );
    const runtime = createOsnAuthRuntime(
      { issuerUrl: ISSUER },
      { storage: createEphemeralStorage(), onSessionOver: () => order.push("over") },
    );
    const changes: SessionChange[] = [];
    runtime.onSessionChange((change) => changes.push(change));

    expect(await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.logout()))).toBe(true);

    expect(order).toEqual(["over", "/logout"]);
    expect(changes).toEqual([]);
  });

  it("F49: onSessionOver runs once when the runtime ends the session, and on no other change", async () => {
    const storage = createEphemeralStorage();
    write(storage, { hasSession: true, activeProfileId: OTHER });
    let answer: Route = (call) => grant(call, { sub: DEFAULT });
    stubFetch({ token: (call) => answer(call) });
    const over = vi.fn();
    const runtime = createOsnAuthRuntime({ issuerUrl: ISSUER }, { storage, onSessionOver: over });
    const changes: SessionChange[] = [];
    runtime.onSessionChange((change) => changes.push(change));

    expect(tagOf(await rejection(runtime.authFetch(API)))).toBe("ActiveProfileResetError");
    expect(changes).toEqual([{ kind: "profile-reset", profileId: DEFAULT }]);
    expect(over).not.toHaveBeenCalled();

    answer = () => json(401, { error: "invalid_grant" });
    await rejection(runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.refreshSession())));
    expect(changes.at(-1)).toEqual({ kind: "ended" });
    expect(over).toHaveBeenCalledTimes(1);
  });

  it("F50: an onSessionOver that throws is reported apart and stops no sign-out", async () => {
    const thrown: unknown[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      Promise.resolve()
        .then(task)
        .catch((err: unknown) => thrown.push(err));
    });
    stubFetch({});
    const fault = new Error("teardown fault");
    const runtime = createOsnAuthRuntime(
      { issuerUrl: ISSUER },
      {
        storage: createEphemeralStorage(),
        onSessionOver: () => {
          throw fault;
        },
      },
    );

    expect(await runtime.run(Effect.flatMap(OsnAuth, (auth) => auth.logout()))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(thrown).toEqual([fault]);
  });
});
