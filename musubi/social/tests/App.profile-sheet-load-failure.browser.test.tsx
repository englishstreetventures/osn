import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../src/App.css";

/**
 * The create-profile sheet's chunk fails to load. "Add a profile" then opens
 * nothing later, unasked: it says, in the shell frame's words, to reload, and
 * the page stays as it was. With the network back, the next press loads it.
 *
 * Its own file because the request fails for the whole page, and the page
 * keeps the sheet's module once a load of it succeeds: a test before this one
 * that loaded it would leave nothing to fail.
 */

vi.mock("@osn/client/solid", async () => {
  const actual = await vi.importActual<typeof import("@osn/client/solid")>("@osn/client/solid");
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  const claims = btoa(JSON.stringify({ sub: "usr_alice", handle: "alice" }));
  const signedIn = {
    session: resource({ accessToken: `e30.${claims}.sig`, expiresAt: Date.now() + 300_000 }),
    profiles: resource([
      { id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null },
    ]),
    activeProfileId: () => "usr_alice",
    pendingDeletion: () => false,
    login: () => undefined,
    logout: () => Promise.resolve(),
    handleCallback: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("not in this test")),
    createProfile: () => Promise.reject(new Error("not in this test")),
    deleteProfile: () => Promise.resolve(),
    maxProfiles: () => 5,
    profilesError: () => undefined,
    refetchProfiles: () => Promise.resolve(),
  };
  return {
    ...actual,
    AuthProvider: (props: { children?: unknown }) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required
      <actual.AuthContext.Provider value={signedIn as any}>
        {props.children as never}
      </actual.AuthContext.Provider>
    ),
  };
});
vi.mock("../src/components/AccountBanners", () => ({ AccountBanners: () => null }));
vi.mock("../src/lib/authClients", () => ({
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

import { Layout } from "../src/App";
import { closeCreateProfile } from "../src/lib/create-profile";
import { clearShellError } from "../src/lib/shell-error";
import { railChunks } from "./test-support/shell-chunks";

beforeEach(async () => {
  await commands.failRequests("/src/components/CreateProfileSheet.tsx");
});

/** Until no dialog is left on the page, its closing fade included. */
const noDialog = () => waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

afterEach(async () => {
  try {
    // The sheet the retry opened: closed, and its closing let run out, or the
    // modal's hold on the rest of the page outlives the render.
    closeCreateProfile();
    await noDialog();
    cleanup();
    clearShellError();
    vi.restoreAllMocks();
  } finally {
    // Lifted even when cleanup throws: the route holds for the whole page.
    await commands.restoreRequests();
  }
});

it("says to reload, and opens nothing, when the create sheet cannot load", async () => {
  await page.viewport(1440, 900);
  render(() => (
    <MemoryRouter root={Layout}>
      <Route path="/" component={() => <main>Connections</main>} />
    </MemoryRouter>
  ));
  await railChunks();
  const trigger = await waitFor(() =>
    document.querySelector<HTMLElement>("aside [data-account-menu]")!,
  );
  await userEvent.click(trigger);
  await userEvent.click(
    await waitFor(() => screen.getByRole("menuitem", { name: "Add a profile" })),
  );
  // The shell's line, above the page: never the browser's own words, which
  // name the chunk's address.
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Musubi could not finish loading. Reload and try again.");
  expect(alert.textContent).not.toContain("CreateProfileSheet");
  expect(alert.textContent).not.toMatch(/fetch|import/i);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.queryByRole("dialog")).toBeNull();

  // The network back, a second press loads the sheet: a failed load is not kept.
  await commands.restoreRequests();
  await userEvent.click(trigger);
  await userEvent.click(
    await waitFor(() => screen.getByRole("menuitem", { name: "Add a profile" })),
  );
  expect(await screen.findByRole("dialog", { name: "Create a new profile" })).toBeTruthy();
  // The press cleared the line before it loaded.
  expect(screen.queryByRole("alert")).toBeNull();
}, 30_000);
