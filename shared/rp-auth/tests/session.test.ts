import { Temporal } from "@shared/temporal";
import { describe, expect, it, vi } from "vitest";

import {
  AuthExpiredError,
  clearAccountSelection,
  clearAuthError,
  createAuthFetch,
  fetchSession,
  isAuthExpired,
  onAuthExpired,
  probeSession,
  readAuthError,
  resumeSession,
  signInUrl,
  signOut,
  startCreateAccount,
  startSignIn,
  wantsAccountSelection,
  type RpAuthConfig,
} from "../src/index";

const API_BASE = "https://api.test.invalid";

const stubFetch = (response: Response | (() => Response | Promise<Response>)) => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = async (input: unknown, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : String(input), init });
    return typeof response === "function" ? response() : response;
  };
  return { fetch: fn as unknown as typeof fetch, calls };
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const config = (overrides: Partial<RpAuthConfig> = {}): RpAuthConfig => ({
  apiBase: API_BASE,
  ...overrides,
});

const SIGNED_IN = {
  signedIn: true,
  osnProfileId: "usr_organiser",
  email: "organiser@example.test",
  handle: "organiser",
  displayName: "Test Organiser",
  avatarUrl: "https://cdn.test.invalid/a.png",
  expiresAt: "2026-08-03T00:00:00.000Z",
};

describe("signInUrl", () => {
  it("points at the API's start leg with the destination attached", () => {
    const url = new URL(signInUrl(config(), "https://host.test.invalid/weddings"));
    expect(url.origin).toBe(API_BASE);
    expect(url.pathname).toBe("/api/auth/oidc/start");
    expect(url.searchParams.get("return_to")).toBe("https://host.test.invalid/weddings");
  });

  it("honours a relying party that mounts the auth routes elsewhere", () => {
    const url = new URL(signInUrl(config({ basePath: "/v2/auth" }), "https://app.test.invalid/"));
    expect(url.pathname).toBe("/v2/auth/oidc/start");
  });

  it("tolerates a trailing slash on the API base rather than doubling it", () => {
    const url = new URL(
      signInUrl(config({ apiBase: `${API_BASE}/` }), "https://app.test.invalid/"),
    );
    expect(url.pathname).toBe("/api/auth/oidc/start");
  });

  it("leaves prompt off unless asked for", () => {
    const url = new URL(signInUrl(config(), "https://app.test.invalid/"));
    expect(url.searchParams.has("prompt")).toBe(false);
  });

  it("attaches prompt=select_account when the caller wants the account screen", () => {
    const url = new URL(
      signInUrl(config(), "https://app.test.invalid/", { prompt: "select_account" }),
    );
    expect(url.searchParams.get("prompt")).toBe("select_account");
  });
});

describe("fetchSession", () => {
  it("maps a signed-in answer onto the session shape", async () => {
    const stub = stubFetch(json(SIGNED_IN));
    const session = await fetchSession(config({ fetch: stub.fetch }));
    expect(session).toEqual({
      osnProfileId: "usr_organiser",
      email: "organiser@example.test",
      handle: "organiser",
      displayName: "Test Organiser",
      avatarUrl: "https://cdn.test.invalid/a.png",
      expiresAt: "2026-08-03T00:00:00.000Z",
    });
  });

  it("sends the cookie — without it the API always answers signed-out", async () => {
    const stub = stubFetch(json(SIGNED_IN));
    await fetchSession(config({ fetch: stub.fetch }));
    expect(stub.calls[0]!.url).toBe(`${API_BASE}/api/auth/session`);
    expect(stub.calls[0]!.init?.credentials).toBe("include");
  });

  it("reads a signed-out answer as null", async () => {
    const stub = stubFetch(json({ signedIn: false }));
    expect(await fetchSession(config({ fetch: stub.fetch }))).toBeNull();
  });

  it("treats an unreachable API as signed out rather than throwing", async () => {
    const fetchFn = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await fetchSession(config({ fetch: fetchFn }))).toBeNull();
  });

  it("treats a non-200 as signed out", async () => {
    const stub = stubFetch(json({ error: "boom" }, 500));
    expect(await fetchSession(config({ fetch: stub.fetch }))).toBeNull();
  });

  it("refuses a signed-in answer with no profile id", async () => {
    const stub = stubFetch(json({ signedIn: true, expiresAt: "2026-08-03T00:00:00.000Z" }));
    expect(await fetchSession(config({ fetch: stub.fetch }))).toBeNull();
  });

  it("survives a body that is not JSON", async () => {
    const stub = stubFetch(new Response("<html>maintenance</html>", { status: 200 }));
    expect(await fetchSession(config({ fetch: stub.fetch }))).toBeNull();
  });

  it("keeps missing optional claims as null", async () => {
    const stub = stubFetch(
      json({ signedIn: true, osnProfileId: "usr_x", expiresAt: "2026-08-03T00:00:00.000Z" }),
    );
    const session = await fetchSession(config({ fetch: stub.fetch }));
    expect(session).toMatchObject({
      email: null,
      handle: null,
      displayName: null,
      avatarUrl: null,
    });
  });
});

describe("signOut", () => {
  it("POSTs to the signout route with the cookie", async () => {
    const stub = stubFetch(json({ ok: true }));
    await signOut(config({ fetch: stub.fetch }));
    expect(stub.calls[0]!.url).toBe(`${API_BASE}/api/auth/signout`);
    expect(stub.calls[0]!.init?.method).toBe("POST");
    expect(stub.calls[0]!.init?.credentials).toBe("include");
    expect(stub.calls[0]!.init?.keepalive).toBe(true);
  });

  it("asks for every device when told to", async () => {
    const stub = stubFetch(json({ ok: true }));
    await signOut(config({ fetch: stub.fetch }), { allDevices: true });
    expect(stub.calls[0]!.url).toBe(`${API_BASE}/api/auth/signout?all=1`);
  });

  it("swallows a network failure — the UI still has to end up signed out", async () => {
    const fetchFn = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    await expect(signOut(config({ fetch: fetchFn }))).resolves.toBe(false);
  });

  it("says whether the server confirmed it", async () => {
    expect(await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }))).toBe(true);
    const refused = stubFetch(new Response("no", { status: 503 }));
    expect(await signOut(config({ fetch: refused.fetch }))).toBe(false);
  });
});

describe("createAuthFetch", () => {
  it("attaches the cookie and keeps the caller's init", async () => {
    const stub = stubFetch(json({ ok: true }));
    const authFetch = createAuthFetch(config({ fetch: stub.fetch }));
    await authFetch("https://api.test.invalid/api/organiser/weddings", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    expect(stub.calls[0]!.init?.method).toBe("POST");
    expect(stub.calls[0]!.init?.credentials).toBe("include");
  });

  it("turns a 401 into AuthExpiredError so callers can bounce to sign-in", async () => {
    const stub = stubFetch(json({ error: "unauthorized" }, 401));
    const authFetch = createAuthFetch(config({ fetch: stub.fetch }));
    await expect(authFetch("https://api.test.invalid/api/organiser/weddings")).rejects.toThrow(
      AuthExpiredError,
    );
  });

  it("passes a 403 through — forbidden is not expired, and must not log anyone out", async () => {
    const stub = stubFetch(json({ error: "read_only_role" }, 403));
    const authFetch = createAuthFetch(config({ fetch: stub.fetch }));
    const res = await authFetch("https://api.test.invalid/api/organiser/weddings/w1");
    expect(res.status).toBe(403);
  });
});

describe("isAuthExpired", () => {
  it("recognises the error this package throws", () => {
    expect(isAuthExpired(new AuthExpiredError())).toBe(true);
  });

  it("recognises a structurally tagged error from another realm", () => {
    expect(isAuthExpired({ _tag: "AuthExpiredError" })).toBe(true);
  });

  it("does not claim unrelated failures", () => {
    expect(isAuthExpired(new Error("network"))).toBe(false);
    expect(isAuthExpired(null)).toBe(false);
    expect(isAuthExpired("AuthExpiredError")).toBe(false);
  });
});

describe("startSignIn", () => {
  it("navigates the whole page — a popup would strand the session cookie", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign, href: "https://host.test.invalid/weddings" } });
    try {
      startSignIn(config());
      expect(assign).toHaveBeenCalledWith(
        signInUrl(config(), "https://host.test.invalid/weddings"),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("startCreateAccount", () => {
  it("is the same journey opened on the sign-up screen", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign, href: "https://host.test.invalid/login" } });
    try {
      startCreateAccount(config(), "https://host.test.invalid/");
      const url = new URL(assign.mock.calls[0]![0] as string);
      expect(url.pathname).toBe("/api/auth/oidc/start");
      expect(url.searchParams.get("prompt")).toBe("create");
      expect(url.searchParams.get("return_to")).toBe("https://host.test.invalid/");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("resumeSession", () => {
  const memoryStore = (seed: Record<string, string> = {}) => {
    const map = new Map(Object.entries(seed));
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      map,
    };
  };

  const HOME = "https://host.test.invalid/";

  it("carries a signed-in visitor through to the app", async () => {
    const navigate = vi.fn();
    const store = memoryStore();
    const { fetch, calls } = stubFetch(json(SIGNED_IN));

    const moved = await resumeSession(config({ fetch }), { home: HOME, storage: store, navigate });

    expect(moved).toBe(true);
    expect(navigate).toHaveBeenCalledWith(HOME);
    expect(calls[0]!.url).toBe(`${API_BASE}/api/auth/session`);
    expect(calls[0]!.init?.credentials).toBe("include");
  });

  it("leaves a signed-out visitor on the page", async () => {
    const navigate = vi.fn();
    const { fetch } = stubFetch(json({ signedIn: false }));

    const moved = await resumeSession(config({ fetch }), {
      home: HOME,
      storage: memoryStore(),
      navigate,
    });

    expect(moved).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("treats an unreachable API as signed out rather than stranding the page", async () => {
    const navigate = vi.fn();
    const fetch = (() =>
      Promise.reject(new Error("offline"))) as unknown as typeof globalThis.fetch;

    const moved = await resumeSession(config({ fetch }), {
      home: HOME,
      storage: memoryStore(),
      navigate,
    });

    expect(moved).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not ping-pong when the app bounces straight back", async () => {
    const navigate = vi.fn();
    const store = memoryStore({
      "rp-auth.resumed-at": String(Temporal.Now.instant().epochMilliseconds),
    });
    const { fetch } = stubFetch(json(SIGNED_IN));

    const moved = await resumeSession(config({ fetch }), { home: HOME, storage: store, navigate });

    expect(moved).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("carries a deliberate return visit through once the cooldown has passed", async () => {
    const navigate = vi.fn();
    const store = memoryStore({
      "rp-auth.resumed-at": String(Temporal.Now.instant().epochMilliseconds - 60_000),
    });
    const { fetch } = stubFetch(json(SIGNED_IN));

    const moved = await resumeSession(config({ fetch }), { home: HOME, storage: store, navigate });

    expect(moved).toBe(true);
    expect(navigate).toHaveBeenCalledWith(HOME);
  });

  it("forgets an earlier resume once the visitor is signed out", async () => {
    const store = memoryStore({
      "rp-auth.resumed-at": String(Temporal.Now.instant().epochMilliseconds),
    });
    const { fetch } = stubFetch(json({ signedIn: false }));

    await resumeSession(config({ fetch }), { home: HOME, storage: store, navigate: vi.fn() });

    expect(store.getItem("rp-auth.resumed-at")).toBeNull();
  });

  it("works where the browser refuses storage", async () => {
    const navigate = vi.fn();
    const { fetch } = stubFetch(json(SIGNED_IN));

    const moved = await resumeSession(config({ fetch }), { home: HOME, storage: null, navigate });

    expect(moved).toBe(true);
    expect(navigate).toHaveBeenCalledWith(HOME);
  });

  it("defaults to the site root", async () => {
    const navigate = vi.fn();
    const { fetch } = stubFetch(json(SIGNED_IN));
    vi.stubGlobal("window", { location: { origin: "https://host.test.invalid" } });
    try {
      await resumeSession(config({ fetch }), { storage: memoryStore(), navigate });
      expect(navigate).toHaveBeenCalledWith("https://host.test.invalid/");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("readAuthError / clearAuthError", () => {
  it("reads the marker the callback appends", () => {
    expect(readAuthError("?auth_error=sign_in_declined")).toBe("sign_in_declined");
  });

  it("is null when sign-in went through", () => {
    expect(readAuthError("?tab=guests")).toBeNull();
  });

  it("strips the marker without adding a history entry", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { href: "https://host.test.invalid/weddings?tab=guests&auth_error=sign_in_failed" },
      history: { replaceState },
    });
    try {
      clearAuthError();
      expect(replaceState).toHaveBeenCalledTimes(1);
      const next = new URL(replaceState.mock.calls[0]![2] as string);
      expect(next.searchParams.get("auth_error")).toBeNull();
      expect(next.searchParams.get("tab")).toBe("guests");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves the address bar alone when there is no marker", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { href: "https://host.test.invalid/weddings" },
      history: { replaceState },
    });
    try {
      clearAuthError();
      expect(replaceState).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("probeSession", () => {
  it("distinguishes signed_in, signed_out, and transient outage reasons", async () => {
    expect(await probeSession(config({ fetch: stubFetch(json(SIGNED_IN)).fetch }))).toEqual({
      status: "signed_in",
      session: {
        osnProfileId: "usr_organiser",
        email: "organiser@example.test",
        handle: "organiser",
        displayName: "Test Organiser",
        avatarUrl: "https://cdn.test.invalid/a.png",
        expiresAt: "2026-08-03T00:00:00.000Z",
      },
    });
    expect(
      await probeSession(config({ fetch: stubFetch(json({ signedIn: false })).fetch })),
    ).toEqual({ status: "signed_out" });
    expect(
      await probeSession(config({ fetch: stubFetch(json({ error: "unauth" }, 401)).fetch })),
    ).toEqual({ status: "signed_out" });
    expect(
      await probeSession(config({ fetch: stubFetch(json({ error: "slow" }, 429)).fetch })),
    ).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(
      await probeSession(config({ fetch: stubFetch(json({ error: "boom" }, 503)).fetch })),
    ).toEqual({ status: "unavailable", reason: "server" });
    const offline = (() => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch;
    expect(await probeSession(config({ fetch: offline }))).toEqual({
      status: "unavailable",
      reason: "network",
    });
    const invalidJson = (() =>
      Promise.resolve(new Response("{not json", { status: 200 }))) as unknown as typeof fetch;
    expect(await probeSession(config({ fetch: invalidJson }))).toEqual({
      status: "unavailable",
      reason: "server",
    });
    expect(
      await probeSession(config({ fetch: stubFetch(json({ signedIn: true })).fetch })),
    ).toEqual({ status: "unavailable", reason: "server" });
  });
});

describe("account selection after signOut & onAuthExpired", () => {
  const memoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
  };
  const openTab = (localStorage: ReturnType<typeof memoryStorage>) =>
    vi.stubGlobal("window", { localStorage, sessionStorage: memoryStorage() });

  const ask = () => prompts.at(-1);
  const prompts: (string | null)[] = [];
  const signInHere = () => {
    Object.assign(window, {
      location: {
        href: "https://host.test.invalid/login/",
        assign: (to: string) => prompts.push(new URL(to).searchParams.get("prompt")),
      },
    });
    startSignIn(config(), undefined, wantsAccountSelection() ? { prompt: "select_account" } : {});
  };

  it("marks account selection on signOut, keeps it across signed_out and outages, and clears it once a sign-in here is probed", async () => {
    openTab(memoryStorage());
    try {
      clearAccountSelection();
      expect(wantsAccountSelection()).toBe(false);
      await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }));
      expect(wantsAccountSelection()).toBe(true);
      await probeSession(config({ fetch: stubFetch(json({ signedIn: false })).fetch }));
      expect(wantsAccountSelection()).toBe(true);
      await probeSession(config({ fetch: stubFetch(json({ error: "down" }, 503)).fetch }));
      expect(wantsAccountSelection()).toBe(true);
      signInHere();
      expect(ask()).toBe("select_account");
      await probeSession(config({ fetch: stubFetch(json(SIGNED_IN)).fetch }));
      expect(wantsAccountSelection()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("asks for the account in a new tab too, until a tab that signed in finds the session", async () => {
    const shared = memoryStorage();
    openTab(shared);
    try {
      await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }));
      openTab(shared);
      expect(wantsAccountSelection()).toBe(true);
      signInHere();
      await probeSession(config({ fetch: stubFetch(json(SIGNED_IN)).fetch }));
      expect(wantsAccountSelection()).toBe(false);
      openTab(shared);
      expect(wantsAccountSelection()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the mark in a tab that did not sign in, which a sign-out on its way answers as live", async () => {
    const shared = memoryStorage();
    openTab(shared);
    try {
      let confirm!: (res: Response) => void;
      const held = stubFetch(() => new Promise<Response>((resolve) => (confirm = resolve)));
      const leaving = signOut(config({ fetch: held.fetch }));
      openTab(shared);
      await resumeSession(config({ fetch: stubFetch(json(SIGNED_IN)).fetch }), {
        home: "https://host.test.invalid/",
        navigate: () => {},
      });
      confirm(json({ ok: true }));
      await leaving;
      expect(wantsAccountSelection()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("tells the other tabs of a sign-out once the server confirms it, each time anew", async () => {
    const shared = memoryStorage();
    openTab(shared);
    const told = () => shared.getItem("rp-auth.signed-out-at");
    vi.useFakeTimers({ now: 1_000, toFake: ["Date", "Temporal"] });
    try {
      let answer!: (res: Response) => void;
      const slow = stubFetch(() => new Promise<Response>((resolve) => (answer = resolve)));
      const leaving = signOut(config({ fetch: slow.fetch }));
      await Promise.resolve();
      expect(told()).toBeNull();
      answer(json({ ok: true }));
      await leaving;
      const first = told();
      expect(first).not.toBeNull();
      vi.setSystemTime(2_000);
      await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }));
      expect(told()).not.toBe(first);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["is refused", async () => json({ error: "slow" }, 429)],
    ["fails", async () => json({ error: "down" }, 503)],
    ["never arrives", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("tells no other tab of a sign-out that %s", async (_what, answer) => {
    const shared = memoryStorage();
    openTab(shared);
    try {
      expect(await signOut(config({ fetch: stubFetch(answer).fetch }))).toBe(false);
      expect(shared.getItem("rp-auth.signed-out-at")).toBeNull();
      expect(wantsAccountSelection()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the mark when the answer of a probe sent before the sign-out lands after it", async () => {
    openTab(memoryStorage());
    try {
      let answer!: (res: Response) => void;
      const slow = stubFetch(() => new Promise<Response>((resolve) => (answer = resolve)));
      const probing = probeSession(config({ fetch: slow.fetch }));
      await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }));
      answer(json(SIGNED_IN));
      await probing;
      expect(wantsAccountSelection()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads as unmarked where storage is refused, and still signs out", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("denied");
      },
    });
    try {
      expect(await signOut(config({ fetch: stubFetch(json({ ok: true })).fetch }))).toBe(true);
      expect(wantsAccountSelection()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("notifies onAuthExpired listeners subscribed to the same config on 401", async () => {
    const stub = stubFetch(json({ error: "unauthorized" }, 401));
    const cfg = config({ fetch: stub.fetch });
    const fired = vi.fn();
    const unsub = onAuthExpired(cfg, fired);
    const authFetch = createAuthFetch(cfg);
    await expect(authFetch(`${API_BASE}/api/events`)).rejects.toThrow(AuthExpiredError);
    expect(fired).toHaveBeenCalledTimes(1);
    unsub();
    await expect(authFetch(`${API_BASE}/api/events`)).rejects.toThrow(AuthExpiredError);
    expect(fired).toHaveBeenCalledTimes(1);
  });
});
