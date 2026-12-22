import { AuthProvider } from "@shared/rp-auth/solid";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Header } from "../../src/components/Header";
import { ExploreNav } from "../../src/explore/ExploreNav";
import { authConfig, authFetch, isExpired, PULSE_API_URL } from "../../src/lib/auth";
import { fakeSession } from "../helpers/auth";
import { renderRouted } from "../helpers/router";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const live = { signedIn: true, ...fakeSession() };

let session: () => Response;
const assign = vi.fn();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  session = () => json(live);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      if (pathname === "/api/auth/session") return session();
      if (pathname === "/api/auth/signout") {
        session = () => json({ signedIn: false });
        return json({ ok: true });
      }
      return json({ error: "unauthorized" }, 401);
    }),
  );
  vi.spyOn(window.location, "assign").mockImplementation(assign);
});

afterEach(() => {
  cleanup();
  assign.mockReset();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const signIn = (page: ReturnType<typeof renderRouted>) =>
  page.findByRole("button", { name: /Continue with musubi/i });

describe.each([
  { name: "Header", Bar: () => <Header /> },
  { name: "ExploreNav", Bar: () => <ExploreNav query="" onQueryChange={() => {}} /> },
])("$name over the real session", ({ Bar }) => {
  const mount = () =>
    renderRouted(() => (
      <AuthProvider config={authConfig}>
        <Bar />
      </AuthProvider>
    ));

  it("offers sign-in as soon as a request is refused as signed out", async () => {
    const page = mount();
    await page.findByText("M");
    expect(page.queryByText(/Continue with musubi/i)).toBeNull();

    session = () => new Response(null, { status: 503 });
    const refusal = await authFetch(`${PULSE_API_URL}/events`).catch((err: unknown) => err);

    expect(isExpired(refusal)).toBe(true);
    expect(await signIn(page)).toBeTruthy();
    expect(page.queryByText("M")).toBeNull();
  });

  it("asks which account to use on the sign-in after a log out, and not on a first visit", async () => {
    const page = mount();
    fireEvent.pointerDown((await page.findByText("M")).closest("button")!, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Log out" }));
    fireEvent.click(await signIn(page));

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    const url = new URL(assign.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/auth/oidc/start");
    expect(url.searchParams.get("prompt")).toBe("select_account");
    cleanup();

    localStorage.clear();
    const fresh = mount();
    fireEvent.click(await signIn(fresh));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(2));
    expect(new URL(assign.mock.calls[1]![0] as string).searchParams.has("prompt")).toBe(false);
  });
});
