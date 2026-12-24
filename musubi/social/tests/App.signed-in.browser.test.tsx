import { AuthExpiredError } from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../src/App.css";

const control = vi.hoisted(() => ({
  calls: [] as string[],
  running: null as null | { land: () => void; fail: (err: unknown) => void },
}));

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
  const profiles = [
    { id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null },
    { id: "usr_alice_work", handle: "alice_work", displayName: null, avatarUrl: null },
  ];
  const { createRoot, createSignal } = await import("solid-js");
  const [active, setActive] = createRoot(() => createSignal("usr_alice"));
  const switchProfile = (id: string) => {
    control.calls.push(id);
    return new Promise((resolve, reject) => {
      control.running = {
        land: () => {
          setActive(id);
          resolve({ session: {}, profile: profiles.find((p) => p.id === id) });
        },
        fail: reject,
      };
    });
  };
  const claims = btoa(JSON.stringify({ sub: "usr_alice", handle: "alice" }));
  const signedIn = {
    sessionError: () => undefined,
    session: resource({
      accessToken: `e30.${claims}.sig`,
      expiresAt: epochMilliseconds() + 300_000,
    }),
    profiles: resource(profiles),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: active,
    pendingDeletion: () => false,
    login: () => undefined,
    logout: () => Promise.resolve(),
    handleCallback: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile,
    createProfile: () => Promise.reject(new Error("not in this test")),
    deleteProfile: () => Promise.resolve(),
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
import { clearShellError } from "../src/lib/shell-error";
import { railChunks, topBarChunks } from "./test-support/shell-chunks";

const SHOTS = "../../../e2e-artifacts/musubi-shell";

function renderApp() {
  return renderAt(
    "/",
    [
      {
        path: "/",
        component: () => (
          <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
            <h1 class="text-foreground text-display font-medium">Discover</h1>
          </main>
        ),
      },
    ],
    { root: Layout },
  );
}

const accountTrigger = (shell: "aside" | "header") =>
  document.querySelector<HTMLElement>(`${shell} [data-account-menu]`);
const rows = () => screen.queryAllByRole("menuitemradio");
const checkedRows = () => rows().map((row) => row.getAttribute("aria-checked"));
const held = () => rows().map((row) => row.getAttribute("aria-disabled") === "true");

async function openMenu(shell: "aside" | "header") {
  await waitFor(() => expect(accountTrigger(shell)).not.toBeNull());
  await userEvent.click(accountTrigger(shell)!);
  await waitFor(() => expect(rows()).toHaveLength(2));
}

async function closed() {
  await waitFor(() => expect(screen.queryAllByRole("menu")).toHaveLength(0));
}

beforeAll(() => {
  document.documentElement.classList.remove("dark");
});

beforeEach(() => {
  control.calls.length = 0;
  control.running = null;
});

afterEach(() => {
  cleanup();
  clearShellError();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
});

const MENU_SHOTS = "__screenshots__/App.signed-in.browser.test.tsx";

describe("the account menu's triggers", () => {
  it("are named by what they say: the rail's by the name and handle alone, the top bar's by what it opens and whose", async () => {
    await page.viewport(1440, 900);
    renderApp();
    await railChunks();
    await waitFor(() => expect(accountTrigger("aside")).not.toBeNull());
    expect(screen.getByRole("button", { name: /^Alice\s*@alice$/ })).toBe(accountTrigger("aside"));

    await page.viewport(390, 844);
    await topBarChunks();
    await waitFor(() => expect(accountTrigger("header")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Account menu, @alice" })).toBe(
      accountTrigger("header"),
    );
  }, 30_000);
});

describe("the account menu's profiles", () => {
  it("are radio rows, the active one checked, at both widths", async () => {
    await page.viewport(1440, 900);
    renderApp();
    await railChunks();
    await openMenu("aside");
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Alice@alice"),
      expect.stringContaining("@alice_work"),
    ]);
    expect(checkedRows()).toEqual(["true", "false"]);
    expect(screen.queryByRole("menuitem", { name: "Switch profile" })).toBeNull();
    await page.screenshot({ path: `${SHOTS}/account-menu-1440.png` });
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.screenshot({ path: `${MENU_SHOTS}/account-menu-1440-${theme}.png` });
    }
    document.documentElement.classList.remove("dark");
    await userEvent.keyboard("{Escape}");
    await closed();

    await page.viewport(390, 844);
    await topBarChunks();
    document.documentElement.classList.add("dark");
    await openMenu("header");
    expect(checkedRows()).toEqual(["true", "false"]);
    await page.screenshot({ path: `${SHOTS}/account-menu-390-dark.png` });
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.screenshot({ path: `${MENU_SHOTS}/account-menu-390-${theme}.png` });
    }
  }, 30_000);

  it("switch on a choice, hold every row while the switch runs, and let go however it ends", async () => {
    const switched = vi.spyOn(toast, "success");
    await page.viewport(1440, 900);
    renderApp();
    await railChunks();

    await openMenu("aside");
    await userEvent.click(rows()[0]!);
    await closed();
    expect(control.calls).toEqual([]);

    await openMenu("aside");
    await userEvent.click(rows()[1]!);
    await closed();
    expect(control.calls).toEqual(["usr_alice_work"]);

    await openMenu("aside");
    expect(held()).toEqual([true, true]);
    expect(checkedRows()).toEqual(["true", "false"]);
    await userEvent.keyboard("{Escape}");
    await closed();

    await page.viewport(390, 844);
    await topBarChunks();
    await openMenu("header");
    expect(held()).toEqual([true, true]);
    rows()[1]!.focus();
    await userEvent.keyboard("{Enter}");
    expect(control.calls).toEqual(["usr_alice_work"]);
    await userEvent.keyboard("{Escape}");
    await closed();
    await page.viewport(1440, 900);
    await railChunks();

    control.running!.fail(new AuthExpiredError({}));
    const ended = await screen.findByRole("alert");
    expect(ended.textContent).toContain(
      "Couldn't switch to @alice_work. Your session has ended. Sign in again.",
    );
    await openMenu("aside");
    expect(held()).toEqual([false, false]);

    await userEvent.click(rows()[1]!);
    await closed();
    expect(control.calls).toEqual(["usr_alice_work", "usr_alice_work"]);
    expect(screen.queryByRole("alert")).toBeNull();
    control.running!.fail(
      Object.assign(new Error("PLANTED server text"), { status: 429, code: "rate_limited" }),
    );
    const limited = await screen.findByRole("alert");
    expect(limited.textContent).toContain(
      "Couldn't switch to @alice_work. Too many attempts. Wait a while, then try again.",
    );
    expect(limited.textContent).not.toContain("PLANTED");

    await openMenu("aside");
    await userEvent.click(rows()[1]!);
    await closed();
    expect(control.calls).toEqual(["usr_alice_work", "usr_alice_work", "usr_alice_work"]);
    expect(screen.queryByRole("alert")).toBeNull();
    control.running!.land();
    await waitFor(() => expect(switched).toHaveBeenCalledWith("Switched to @alice_work"));
    await openMenu("aside");
    expect(checkedRows()).toEqual(["false", "true"]);
  }, 30_000);
});
