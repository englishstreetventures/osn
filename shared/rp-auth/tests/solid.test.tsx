// @vitest-environment happy-dom
import { render, waitFor } from "@tools/solid-testing";
import { Errored, Show } from "solid-js";
import { describe, expect, it, vi } from "vitest";

import { AuthExpiredError } from "../src/index";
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

/** Answers each URL from `routes`; 404s anything else so a typo is loud. */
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

/**
 * A reader shaped like `pulse/web`'s header: outside any `<Loading>`, it offers
 * sign-in until a session says otherwise.
 */
function Header() {
  const { session } = useAuth();
  return (
    <Show when={session()} fallback={<button type="button">Continue with musubi</button>}>
      {(current) => <span data-testid="signed-in">{current().osnProfileId}</span>}
    </Show>
  );
}

describe("AuthProvider", () => {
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

    // The probe is still out: the reader draws at once, signed out.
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
    // The app's rows are keyed on the real `usr_*` id, never the pairwise sub.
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

    // The re-probe is still out, and the header already shows signed out.
    await waitFor(() => expect(getByTestId("state").textContent).toBe("out"));
    expect(stub.seen).toContain(`POST ${API_BASE}/api/auth/signout`);
    expect(stub.seen.filter((call) => call.endsWith("/api/auth/session"))).toHaveLength(2);

    // The re-probe's answer agrees, and logout settles with it.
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
    vi.restoreAllMocks();
  });
});

describe("useAuth", () => {
  it("refuses to run outside a provider rather than returning a hollow session", () => {
    // Caught by a boundary, as a page would catch it: a refusal thrown out of
    // `render` leaves its root behind to throw again.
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
