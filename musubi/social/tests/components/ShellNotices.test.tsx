// @vitest-environment happy-dom
import type { OsnAuthRuntime, OsnAuthService, Session } from "@osn/client";
import { OsnAuth } from "@osn/client";
import { AuthProvider, useAuth } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";

/**
 * The shell's line about an account-menu action that failed goes when it
 * stops being about what is on screen: when the path changes, and when a
 * session arrives after none. A profile switch, which changes the session
 * but not whether there is one, leaves it. Through the real `AuthProvider`,
 * on a runtime that answers from memory (the pattern of
 * `PageCacheScope.test.tsx`).
 */

// The account and profile the fake runtime holds; `null` while signed out.
const world = vi.hoisted(() => ({
  account: null as string | null,
  profile: null as string | null,
}));

vi.mock("../../src/lib/api", () => ({ graphClient: {}, orgClient: {}, recommendationClient: {} }));
vi.mock("../../src/lib/authClients", () => ({ connectionsClient: {} }));
vi.mock("../../src/components/ShellDialogs", () => ({
  useShellDialogs: () => ({ ready: () => true, failed: () => false, open: () => {} }),
}));

import { ShellNotices } from "../../src/components/ShellNotices";
import { clearShellError, showShellError } from "../../src/lib/shell-error";

const LINE = "Couldn't switch to @alice_work. Too many attempts. Wait a while, then try again.";

let loads = 0;
const sessionFor = (account: string, profile: string): Session => {
  loads += 1;
  return {
    accessToken: `${account}.${profile}.${loads}`,
    idToken: null,
    expiresAt: Date.now() + 60_000,
    scopes: [],
  };
};

function fakeRuntime(): OsnAuthRuntime {
  const service = {
    loadSession: () =>
      Effect.sync(() => (world.account ? sessionFor(world.account, world.profile!) : null)),
    listProfiles: () => Effect.sync(() => ({ profiles: [], maxProfiles: 5 })),
    getActiveProfile: () => Effect.sync(() => world.profile),
    switchProfile: (profileId: string) =>
      Effect.sync(() => {
        world.profile = profileId;
        return {
          session: sessionFor(world.account!, profileId),
          profile: {
            id: profileId,
            handle: profileId,
            email: "",
            displayName: null,
            avatarUrl: null,
          },
        };
      }),
    setSession: (next: Session) =>
      Effect.sync(() => {
        const [account, profile] = next.accessToken.split(".");
        world.account = account!;
        world.profile = profile!;
      }),
  } as unknown as OsnAuthService;
  return {
    authFetch: vi.fn(),
    run: (effect) => Effect.runPromise(Effect.provideService(effect, OsnAuth, service)),
    onSessionChange: () => () => {},
  };
}

/** Renders the shell's notices on `/`, and hands back the history and the auth context. */
async function renderNotices() {
  const history = createMemoryHistory();
  history.set({ value: "/" });
  let auth!: ReturnType<typeof useAuth>;
  render(() => (
    <MemoryRouter
      history={history}
      root={(props) => (
        <AuthProvider auth={fakeRuntime()}>
          {(() => {
            auth = useAuth();
            return null;
          })()}
          <ShellNotices />
          {props.children}
        </AuthProvider>
      )}
    >
      <Route path="*" component={() => null} />
    </MemoryRouter>
  ));
  await waitFor(() => expect(auth.session.loading).toBe(false));
  return { history, auth };
}

afterEach(() => {
  cleanup();
  clearShellError();
  world.account = null;
  world.profile = null;
});

it("takes the line away when the path changes", async () => {
  world.account = "acc_a";
  world.profile = "prof_a";
  const { history } = await renderNotices();
  showShellError(LINE);
  expect((await screen.findByRole("alert")).textContent).toContain(LINE);

  history.set({ value: "/discover" });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("takes the line away when a session arrives after none", async () => {
  const { auth } = await renderNotices();
  expect(auth.session()).toBeNull();
  showShellError(LINE);
  await screen.findByRole("alert");

  await auth.adoptSession(sessionFor("acc_b", "prof_b"));
  await waitFor(() => expect(auth.session()).not.toBeNull());
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("keeps the line through a profile switch, which keeps a session", async () => {
  world.account = "acc_a";
  world.profile = "prof_a";
  const { auth } = await renderNotices();
  const before = auth.session();
  showShellError(LINE);
  await screen.findByRole("alert");

  await auth.switchProfile("prof_c");
  await waitFor(() => expect(auth.session()).not.toBe(before));
  expect(screen.getByRole("alert").textContent).toContain(LINE);
});
