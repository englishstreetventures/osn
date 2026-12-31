import { cleanup, render, waitFor } from "@tools/solid-testing";
import { createEffect, Errored, flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthExpiredError, clearAccountSelection, createAuthFetch } from "../src/index";
import { AuthProvider, useAuth } from "../src/solid";

const API_BASE = "https://api.test.invalid";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const SIGNED_IN = {
  signedIn: true,
  osnProfileId: "usr_organiser",
  email: "organiser@example.test",
  handle: "organiser",
  displayName: "Test Organiser",
  avatarUrl: null,
  expiresAt: "2026-08-03T00:00:00.000Z",
};

const routedFetch = (routes: Record<string, () => Response | Promise<Response>>) => {
  const seen: string[] = [];
  const fn = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push(`${init?.method ?? "GET"} ${url}`);
    const route = routes[new URL(url).pathname + (new URL(url).search || "")];
    return route ? route() : json({ error: "not_found" }, 404);
  };
  return { fetch: fn as unknown as typeof fetch, seen };
};

function Probe(props: { onLogout?: (leaving: Promise<void>) => void }) {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="state">
        {auth.session() === undefined ? "loading" : auth.session() ? "in" : "out"}
      </span>
      <Show when={auth.session()}>
        {(session) => <span data-testid="profile">{session().osnProfileId}</span>}
      </Show>
      <span data-testid="active">{auth.activeProfileId() ?? "none"}</span>
      <button type="button" onClick={() => props.onLogout?.(auth.logout())}>
        sign out
      </button>
    </div>
  );
}

function Header() {
  const { session } = useAuth();
  return (
    <Show when={session()} fallback={<button type="button">Continue with musubi</button>}>
      {(current) => <span data-testid="signed-in">{current().osnProfileId}</span>}
    </Show>
  );
}

describe("AuthProvider", () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearAccountSelection();
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    clearAccountSelection();
    vi.restoreAllMocks();
  });
  it("draws a reader outside any <Loading> signed out while the first probe runs", async () => {
    let answer!: (response: Response) => void;
    const answered = new Promise<Response>((resolve) => (answer = resolve));
    const probe = (() => answered) as unknown as typeof fetch;
    const { getByRole, getByTestId, queryByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: probe }}>
        <Header />
        <Probe />
      </AuthProvider>
    ));

    expect(getByRole("button", { name: "Continue with musubi" })).toBeTruthy();
    expect(queryByTestId("signed-in")).toBeNull();
    expect(getByTestId("state").textContent).toBe("loading");
    expect(getByTestId("active").textContent).toBe("none");

    answer(json(SIGNED_IN));
    await waitFor(() => expect(getByTestId("signed-in").textContent).toBe("usr_organiser"));
  });

  it("reports the signed-in profile once the probe lands", async () => {
    const stub = routedFetch({ "/api/auth/session": () => json(SIGNED_IN) });
    const { getByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Probe />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    expect(getByTestId("profile").textContent).toBe("usr_organiser");
    expect(getByTestId("active").textContent).toBe("usr_organiser");
  });

  it("settles on signed-out when there is no session cookie", async () => {
    const stub = routedFetch({ "/api/auth/session": () => json({ signedIn: false }) });
    const { getByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Probe />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("out"));
    expect(getByTestId("active").textContent).toBe("none");
  });

  it("drops to signed-out on logout without waiting for the re-probe", async () => {
    let signedIn = true;
    let answerReprobe!: () => void;
    const reprobe = new Promise<void>((resolve) => (answerReprobe = resolve));
    const stub = routedFetch({
      "/api/auth/session": () =>
        signedIn ? json(SIGNED_IN) : reprobe.then(() => json({ signedIn: false })),
      "/api/auth/signout": () => {
        signedIn = false;
        return json({ ok: true });
      },
    });
    let leaving: Promise<void> | undefined;
    const { getByTestId, getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Probe onLogout={(promise) => (leaving = promise)} />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    getByRole("button", { name: "sign out" }).click();

    await waitFor(() => expect(getByTestId("state").textContent).toBe("out"));
    expect(stub.seen).toContain(`POST ${API_BASE}/api/auth/signout`);
    expect(stub.seen.filter((call) => call.endsWith("/api/auth/session"))).toHaveLength(2);

    answerReprobe();
    await leaving;
    expect(getByTestId("state").textContent).toBe("out");
    expect(getByTestId("active").textContent).toBe("none");
  });

  it("hands out an authFetch that raises AuthExpiredError on 401", async () => {
    const stub = routedFetch({
      "/api/auth/session": () => json(SIGNED_IN),
      "/api/organiser/weddings": () => json({ error: "unauthorized" }, 401),
    });
    let thrown: unknown;

    function Caller() {
      const auth = useAuth();
      void auth
        .authFetch(`${API_BASE}/api/organiser/weddings`)
        .catch((err: unknown) => (thrown = err));
      return null;
    }

    render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Caller />
      </AuthProvider>
    ));

    await waitFor(() => expect(thrown).toBeInstanceOf(AuthExpiredError));
  });

  it("sends the browser to the issuer when signIn is called", async () => {
    const assign = vi.fn();
    const stub = routedFetch({ "/api/auth/session": () => json({ signedIn: false }) });
    vi.spyOn(window.location, "assign").mockImplementation(assign);

    function Caller() {
      const auth = useAuth();
      return (
        <button type="button" onClick={() => auth.signIn("https://host.test.invalid/weddings")}>
          sign in
        </button>
      );
    }

    const { getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Caller />
      </AuthProvider>
    ));

    getByRole("button", { name: "sign in" }).click();
    expect(assign).toHaveBeenCalledTimes(1);
    const target = new URL(assign.mock.calls[0]![0] as string);
    expect(target.pathname).toBe("/api/auth/oidc/start");
    expect(target.searchParams.get("return_to")).toBe("https://host.test.invalid/weddings");
    expect(target.searchParams.get("prompt")).toBeNull();
  });

  it("sends prompt=select_account on signIn after an explicit logout", async () => {
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    let signedIn = true;
    const stub = routedFetch({
      "/api/auth/session": () => (signedIn ? json(SIGNED_IN) : json({ signedIn: false })),
      "/api/auth/signout": () => {
        signedIn = false;
        return json({ ok: true });
      },
    });

    function Caller() {
      const auth = useAuth();
      return (
        <div>
          <button type="button" onClick={() => void auth.logout()}>
            log out
          </button>
          <button type="button" onClick={() => auth.signIn("https://pulse.test.invalid/")}>
            sign in
          </button>
        </div>
      );
    }

    const { getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Caller />
      </AuthProvider>
    ));

    getByRole("button", { name: "log out" }).click();
    await waitFor(() => expect(stub.seen).toContain(`POST ${API_BASE}/api/auth/signout`));

    getByRole("button", { name: "sign in" }).click();
    const target = new URL(assign.mock.calls[0]![0] as string);
    expect(target.searchParams.get("prompt")).toBe("select_account");
  });

  it("preserves an explicit prompt=create option even after logout", async () => {
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    const stub = routedFetch({
      "/api/auth/session": () => json({ signedIn: false }),
      "/api/auth/signout": () => json({ ok: true }),
    });

    function Caller() {
      const auth = useAuth();
      return (
        <div>
          <button type="button" onClick={() => void auth.logout()}>
            log out
          </button>
          <button
            type="button"
            onClick={() => auth.signIn("https://pulse.test.invalid/", { prompt: "create" })}
          >
            create
          </button>
        </div>
      );
    }

    const { getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Caller />
      </AuthProvider>
    ));

    getByRole("button", { name: "log out" }).click();
    await waitFor(() => expect(stub.seen).toContain(`POST ${API_BASE}/api/auth/signout`));

    getByRole("button", { name: "create" }).click();
    const target = new URL(assign.mock.calls[0]![0] as string);
    expect(target.searchParams.get("prompt")).toBe("create");
  });

  it("drops reactive session() via useAuth().authFetch 401, avoids flashing stale session during refresh, and ignores stale in-flight probes", async () => {
    let resolveProbe!: (res: Response) => void;
    let probeCalls = 0;
    const stub = routedFetch({
      "/api/auth/session": () => {
        probeCalls += 1;
        if (probeCalls === 1) return json(SIGNED_IN);
        return new Promise<Response>((resolve) => {
          resolveProbe = resolve;
        });
      },
      "/api/events": () => json({ error: "unauthorized" }, 401),
    });

    let authRef!: ReturnType<typeof useAuth>;
    function Gate() {
      const auth = useAuth();
      authRef = auth;
      return (
        <div>
          <span data-testid="state">
            {auth.session() === undefined ? "loading" : auth.session() ? "in" : "out"}
          </span>
          <span data-testid="err">{auth.sessionError() ?? "none"}</span>
        </div>
      );
    }

    const { getByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Gate />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));

    const inflightRefresh = authRef.refresh();
    await waitFor(() => expect(probeCalls).toBe(2));
    await expect(authRef.authFetch(`${API_BASE}/api/events`)).rejects.toThrow(AuthExpiredError);
    await waitFor(() => expect(getByTestId("state").textContent).toBe("out"));

    resolveProbe(json(SIGNED_IN));
    await inflightRefresh;
    expect(getByTestId("state").textContent).toBe("out");

    const post401Refresh = authRef.refresh();
    await waitFor(() => expect(probeCalls).toBe(3));
    expect(getByTestId("state").textContent).toBe("out");

    resolveProbe(json({ error: "down" }, 503));
    await post401Refresh;
    await waitFor(() => expect(getByTestId("err").textContent).toBe("server"));
    expect(getByTestId("state").textContent).toBe("out");

    const recovery = authRef.refresh();
    await waitFor(() => expect(probeCalls).toBe(4));
    resolveProbe(json(SIGNED_IN));
    await recovery;
    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    expect(getByTestId("err").textContent).toBe("none");
  });

  it("drops reactive session() immediately when either useAuth().authFetch or a shared createAuthFetch hits 401", async () => {
    const stub = routedFetch({
      "/api/auth/session": () => json(SIGNED_IN),
      "/api/events": () => json({ error: "unauthorized" }, 401),
    });
    const sharedConfig = { apiBase: API_BASE, fetch: stub.fetch };
    const moduleAuthFetch = createAuthFetch(sharedConfig);

    const { getByTestId } = render(() => (
      <AuthProvider config={sharedConfig}>
        <Probe />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    await expect(moduleAuthFetch(`${API_BASE}/api/events`)).rejects.toThrow(AuthExpiredError);
    await waitFor(() => expect(getByTestId("state").textContent).toBe("out"));
    expect(getByTestId("active").textContent).toBe("none");
  });

  it("exposes sessionError without dropping to null on transient 5xx and recovers on refresh", async () => {
    let healthy = false;
    const stub = routedFetch({
      "/api/auth/session": () => (healthy ? json(SIGNED_IN) : json({ error: "down" }, 503)),
    });

    function Gate() {
      const auth = useAuth();
      return (
        <div>
          <span data-testid="state">
            {auth.session() === undefined ? "loading" : auth.session() ? "in" : "out"}
          </span>
          <span data-testid="err">{auth.sessionError() ?? "none"}</span>
          <button type="button" onClick={() => void auth.refresh()}>
            retry
          </button>
        </div>
      );
    }

    const { getByTestId, getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Gate />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("err").textContent).toBe("server"));
    expect(getByTestId("state").textContent).toBe("loading");

    healthy = true;
    getByRole("button", { name: "retry" }).click();
    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    expect(getByTestId("err").textContent).toBe("none");
  });

  it("preserves a signed-in session when a later refresh hits a transient outage", async () => {
    let healthy = true;
    const stub = routedFetch({
      "/api/auth/session": () => (healthy ? json(SIGNED_IN) : json({ error: "down" }, 503)),
    });

    function Gate() {
      const auth = useAuth();
      return (
        <div>
          <span data-testid="state">
            {auth.session() === undefined ? "loading" : auth.session() ? "in" : "out"}
          </span>
          <span data-testid="err">{auth.sessionError() ?? "none"}</span>
          <button type="button" onClick={() => void auth.refresh()}>
            retry
          </button>
        </div>
      );
    }

    const { getByTestId, getByRole } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Gate />
      </AuthProvider>
    ));

    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    healthy = false;
    getByRole("button", { name: "retry" }).click();
    await waitFor(() => expect(getByTestId("err").textContent).toBe("server"));
    expect(getByTestId("state").textContent).toBe("in");
  });
});

describe("an outage after a sign-out", () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    clearAccountSelection();
  });

  it("stays signed out when the probe after logout cannot be answered", async () => {
    let healthy = true;
    const stub = routedFetch({
      "/api/auth/session": () => (healthy ? json(SIGNED_IN) : json({ error: "down" }, 503)),
      "/api/auth/signout": () => {
        healthy = false;
        return json({ ok: true });
      },
    });
    let auth!: ReturnType<typeof useAuth>;
    function Reader() {
      auth = useAuth();
      return (
        <div>
          <Probe />
          <span data-testid="err">{auth.sessionError() ?? "none"}</span>
        </div>
      );
    }
    const { getByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Reader />
      </AuthProvider>
    ));
    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));

    await auth.logout();

    await waitFor(() => expect(getByTestId("err").textContent).toBe("server"));
    expect(getByTestId("state").textContent).toBe("out");
    expect(auth.session()).toBeNull();
  });
});

describe("a sign-out in another tab", () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    clearAccountSelection();
  });

  const flagged = (newValue: string | null, key = "rp-auth.signed-out-at") =>
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));

  function open(session: () => Response | Promise<Response>) {
    const stub = routedFetch({
      "/api/auth/session": session,
      "/api/auth/signout": () => json({ ok: true }),
    });
    const seen: string[] = [];
    const heard = vi.fn(() => void seen.push("heard"));
    let auth!: ReturnType<typeof useAuth>;
    function Reader() {
      auth = useAuth();
      createEffect(
        () => `${auth.session()?.osnProfileId ?? "out"} ${auth.sessionError() ?? "none"}`,
        (now) => void seen.push(now),
      );
      return <Probe />;
    }
    const view = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }} onSignedOutElsewhere={heard}>
        <Reader />
      </AuthProvider>
    ));
    const state = () => view.getByTestId("state").textContent;
    return { auth, seen, heard, state, calls: stub.seen, unmount: view.unmount };
  }

  it("drops the session here, and asks no server", async () => {
    const { state, calls } = open(() => json(SIGNED_IN));
    await waitFor(() => expect(state()).toBe("in"));
    flagged("1");
    flush();
    expect(state()).toBe("out");
    expect(calls).toHaveLength(1);
  });

  it("says so before the session goes, and says nothing of one that ended by itself", async () => {
    const { auth, heard, seen, state } = open(() => json(SIGNED_IN));
    await waitFor(() => expect(state()).toBe("in"));
    flagged("1");
    flush();
    expect(seen.slice(-2)).toEqual(["heard", "out none"]);
    await auth.refresh();
    await waitFor(() => expect(state()).toBe("in"));
    auth.dropSession();
    flush();
    expect(state()).toBe("out");
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("does not take the first probe's answer when that was asked before it", async () => {
    let answer!: (response: Response) => void;
    const { state } = open(() => new Promise((resolve) => (answer = resolve)));
    expect(state()).toBe("loading");
    flagged("1");
    const late = json(SIGNED_IN);
    answer(late);
    await waitFor(() => expect(late.bodyUsed).toBe(true));
    await waitFor(() => expect(state()).toBe("out"));
    flush();
    expect(state()).toBe("out");
  });

  it.each([
    ["the key's removal", null, undefined],
    ["a sign-out no server has confirmed", "1", "rp-auth.select-account"],
    ["another key", "1", "theme"],
  ])("keeps the session through %s", async (_what, value, key) => {
    const { state } = open(() => json(SIGNED_IN));
    await waitFor(() => expect(state()).toBe("in"));
    flagged(value, key);
    flush();
    expect(state()).toBe("in");
  });

  it.each([
    ["has no session", async () => {}],
    ["is the one that signed out", (auth: ReturnType<typeof useAuth>) => auth.logout()],
  ] as const)("changes nothing in a tab that %s", async (_what, leave) => {
    let answer = () => json(_what === "has no session" ? { signedIn: false } : SIGNED_IN);
    const { auth, seen, state, calls } = open(() => answer());
    await waitFor(() => expect(state()).not.toBe("loading"));
    answer = () => json({ error: "down" }, 503);
    await leave(auth);
    await auth.refresh();
    await waitFor(() => expect(seen.at(-1)).toBe("out server"));
    const before = [seen.length, calls.length];
    flagged("1");
    flush();
    expect([seen.length, calls.length]).toEqual(before);
  });

  it("is not listened for once the provider has gone", async () => {
    const { state, unmount } = open(() => json(SIGNED_IN));
    await waitFor(() => expect(state()).toBe("in"));
    const stopped = vi.spyOn(window, "removeEventListener");
    unmount();
    expect(stopped.mock.calls.map(([type]) => type)).toContain("storage");
    stopped.mockRestore();
  });
});

describe("dropSession", () => {
  it("drops the session on this page, asks no server, and lets a later refresh bring it back", async () => {
    const stub = routedFetch({ "/api/auth/session": () => json(SIGNED_IN) });
    let auth!: ReturnType<typeof useAuth>;
    function Reader() {
      auth = useAuth();
      return <Probe />;
    }
    const { getByTestId } = render(() => (
      <AuthProvider config={{ apiBase: API_BASE, fetch: stub.fetch }}>
        <Reader />
      </AuthProvider>
    ));
    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    auth.dropSession();
    flush();
    expect(getByTestId("state").textContent).toBe("out");
    expect(stub.seen).toHaveLength(1);
    await auth.refresh();
    await waitFor(() => expect(getByTestId("state").textContent).toBe("in"));
    cleanup();
  });
});

describe("useAuth", () => {
  it("refuses to run outside a provider rather than returning a hollow session", () => {
    let refusal: unknown;
    render(() => (
      <Errored
        fallback={(error) => {
          refusal = error();
          return null;
        }}
      >
        <Probe />
      </Errored>
    ));
    expect(String(refusal)).toMatch(/within <AuthProvider>/);
  });
});
