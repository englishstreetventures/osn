import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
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
      latest: null,
      refetch: () => {},
      mutate: () => {},
    });
  const signedOut = {
    session: resource(null),
    profiles: resource(null),
    activeProfileId: () => null,
    pendingDeletion: () => false,
    login: () => undefined,
    logout: () => Promise.resolve(),
    handleCallback: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("no session")),
    createProfile: () => Promise.reject(new Error("no session")),
    deleteProfile: () => Promise.resolve(),
    profilesError: () => undefined,
    refetchProfiles: () => Promise.resolve(),
  };
  return {
    ...actual,
    AuthProvider: (props: { children?: unknown }) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required
      <actual.AuthContext.Provider value={signedOut as any}>
        {props.children as never}
      </actual.AuthContext.Provider>
    ),
  };
});
vi.mock("../src/lib/authClients", () => ({
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

vi.mock("@osn/auth-ui/SignIn", async () => {
  const { DialogTitle } = await import("@shared/ui/ui/dialog");
  return {
    SignIn: () => (
      <div class="p-6">
        <DialogTitle>Sign in to Musubi</DialogTitle>
        <p>Sign in form</p>
      </div>
    ),
  };
});
vi.mock("@osn/auth-ui/Register", async () => {
  const { DialogTitle } = await import("@shared/ui/ui/dialog");
  return {
    Register: () => (
      <div class="p-6">
        <DialogTitle>Create your Musubi account</DialogTitle>
      </div>
    ),
  };
});

import { Layout } from "../src/App";
import { SignedOutNote } from "../src/components/SignedOutNote";
import { dialogChunk, railChunks, topBarChunks } from "./test-support/shell-chunks";

beforeEach(async () => {
  await commands.failRequests("/src/components/ShellDialogSet.tsx");
});

afterEach(async () => {
  try {
    cleanup();
  } finally {
    await commands.restoreRequests();
  }
});

const shellSignIn = (shell: "aside" | "header") =>
  [...document.querySelectorAll<HTMLElement>(`${shell} button`)].find(
    (b) => b.textContent === "Sign in",
  );
const shown = (element: Element) => getComputedStyle(element).visibility === "visible";

it("draws the rail with its Sign in held back when the dialogs fail to load; a later load mounts them", async ({
  task,
}) => {
  const first = !task.result?.repeatCount;
  await page.viewport(1440, 900);
  render(() => (
    <MemoryRouter root={Layout}>
      <Route
        path="/"
        component={() => (
          <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
            <h1>Discover</h1>
            <SignedOutNote>Sign in to discover people.</SignedOutNote>
          </main>
        )}
      />
    </MemoryRouter>
  ));

  await railChunks();
  const dialogsLoad = await dialogChunk().then(
    () => "loaded",
    () => "failed",
  );
  expect(dialogsLoad).toBe(first ? "failed" : "loaded");
  const railSignIn = await waitFor(() => {
    const button = shellSignIn("aside");
    expect(button).toBeDefined();
    return button!;
  });
  expect(railSignIn.closest("aside")!.getBoundingClientRect().width).toBe(240);
  const slot = railSignIn.parentElement!;
  const slotHeight = slot.getBoundingClientRect().height;
  expect(slotHeight).toBeGreaterThan(0);
  await waitFor(() =>
    expect(screen.queryByRole("alert")?.textContent).toBe(
      first ? "Error: Musubi could not finish loading. Reload and try again." : undefined,
    ),
  );
  expect(shown(railSignIn)).toBe(!first);
  expect(screen.queryAllByRole("button", { name: "Sign in" })).toHaveLength(first ? 0 : 2);
  expect(screen.getByRole("status").textContent).toBe("Sign in to discover people.");
  const note = screen.getByRole("status").parentElement!;
  const noteHeight = note.getBoundingClientRect().height;
  expect(screen.getByRole("heading", { name: "Discover" })).toBeDefined();
  expect(document.querySelector("main")!.getBoundingClientRect().left).toBe(504);
  await page.screenshot({
    path: `../../../e2e-artifacts/musubi-shell/dialogs-${first ? "failed" : "loaded"}-1440.png`,
  });

  await commands.restoreRequests();
  await page.viewport(390, 844);
  await topBarChunks();
  await dialogChunk();
  const signIn = await waitFor(() => {
    const button = screen
      .queryAllByRole("button", { name: "Sign in" })
      .find((b) => b.closest("header"));
    expect(button).toBeDefined();
    return button!;
  });
  const inNote = within(document.querySelector("main")!).getAllByRole("button", {
    name: "Sign in",
  });
  expect(inNote).toHaveLength(1);
  expect(inNote[0]!.closest("output")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  await userEvent.click(signIn);
  await waitFor(() =>
    expect(screen.getByRole("dialog", { name: "Sign in to Musubi" })).toBeDefined(),
  );
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await page.viewport(1440, 900);
  await railChunks();
  const railShown = await waitFor(() => {
    const button = screen
      .queryAllByRole("button", { name: "Sign in" })
      .find((b) => b.closest("aside"));
    expect(button).toBeDefined();
    return button!;
  });
  expect(railShown.parentElement!.getBoundingClientRect().height).toBe(slotHeight);
  expect(note.getBoundingClientRect().height).toBe(noteHeight);
});
