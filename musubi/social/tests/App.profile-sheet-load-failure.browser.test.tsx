import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../src/App.css";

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
    sessionError: () => undefined,
    session: resource({
      accessToken: `e30.${claims}.sig`,
      expiresAt: epochMilliseconds() + 300_000,
    }),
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
    mainProfileId: () => null,
    profilesError: () => undefined,
    refetchProfiles: () => Promise.resolve(),
  };
  return {
    ...actual,
    AuthProvider: (props: { children?: unknown }) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required
      <actual.AuthContext value={signedIn as any}>{props.children as never}</actual.AuthContext>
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

const noDialog = () => waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

afterEach(async () => {
  try {
    closeCreateProfile();
    await noDialog();
    cleanup();
    clearShellError();
    vi.restoreAllMocks();
  } finally {
    await commands.restoreRequests();
  }
});

it("says to reload, and opens nothing, when the create sheet cannot load", async () => {
  await page.viewport(1440, 900);
  renderAt("/", [{ path: "/", component: () => <main>Connections</main> }], { root: Layout });
  await railChunks();
  const trigger = await waitFor(() => {
    const menu = document.querySelector<HTMLElement>("aside [data-account-menu]");
    expect(menu).not.toBeNull();
    return menu!;
  });
  await userEvent.click(trigger);
  await userEvent.click(
    await waitFor(() => screen.getByRole("menuitem", { name: "Add a profile" })),
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Musubi could not finish loading. Reload and try again.");
  expect(alert.textContent).not.toContain("CreateProfileSheet");
  expect(alert.textContent).not.toMatch(/fetch|import/i);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.queryByRole("dialog")).toBeNull();

  await commands.restoreRequests();
  await userEvent.click(trigger);
  await userEvent.click(
    await waitFor(() => screen.getByRole("menuitem", { name: "Add a profile" })),
  );
  expect(await screen.findByRole("dialog", { name: "Create a new profile" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
}, 30_000);
