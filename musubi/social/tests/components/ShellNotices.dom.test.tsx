import type { OsnAuthRuntime, OsnAuthService, Session } from "@osn/client";
import { OsnAuth } from "@osn/client";
import { AuthProvider, useAuth } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  account: null as string | null,
  profile: null as string | null,
  listFails: false,
  listHeld: null as Promise<void> | null,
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
    expiresAt: epochMilliseconds() + 60_000,
    scopes: [],
  };
};

function fakeRuntime(): OsnAuthRuntime {
  const service = {
    loadSession: () =>
      Effect.sync(() => (world.account ? sessionFor(world.account, world.profile!) : null)),
    listProfiles: () =>
      Effect.tryPromise({
        try: async () => {
          await world.listHeld;
          if (world.listFails) throw new Error("list failed");
          return { profiles: [], maxProfiles: 5, mainProfileId: null };
        },
        catch: (err) => err,
      }),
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
    adoptSession: (next: Session) =>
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

async function renderNotices() {
  let auth!: ReturnType<typeof useAuth>;
  const { history } = renderAt("/", [{ path: "*", component: () => null }], {
    root: (props) => (
      <AuthProvider auth={fakeRuntime()}>
        {(() => {
          auth = useAuth();
          return null;
        })()}
        <ShellNotices />
        {props.children}
      </AuthProvider>
    ),
  });
  await waitFor(() => expect(auth.session()).not.toBeUndefined());
  return { history, auth };
}

afterEach(() => {
  cleanup();
  clearShellError();
  world.account = null;
  world.profile = null;
  world.listFails = false;
  world.listHeld = null;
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

it("hides Try again while the profile list is read again, and takes the line away once it lands", async () => {
  world.account = "acc_a";
  world.profile = "prof_a";
  world.listFails = true;
  await renderNotices();
  await screen.findByText(/Your profiles didn't load\./);

  let release!: () => void;
  world.listHeld = new Promise((resolve) => (release = resolve));
  world.listFails = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  expect(screen.getByText(/Your profiles didn't load\./)).toBeTruthy();

  release();
  await waitFor(() => expect(screen.queryByText(/Your profiles didn't load\./)).toBeNull());
});
