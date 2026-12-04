import { resetToasts, toast } from "@shared/toast";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../src/App.css";

/**
 * Adding and deleting profiles, signed in, in a real browser: `Layout` with a
 * session and two profiles whose list changes as the provider's does. The
 * account menu offers "Add a profile", which opens the create sheet over the
 * page; Settings' Profile tab lists every profile and deletes any but the one
 * in use, after asking (DESIGN.md §Layout, The account menu; Settings'
 * profiles).
 *
 * The provider is a stand-in: `createProfile` adds to the list and
 * `deleteProfile` takes from it, as the real ones do once their refetch
 * lands. `CreateProfileForm` is `@osn/auth-ui`'s own, with no handle check
 * (the mocked `registrationClient` has none), so a valid handle is enough.
 *
 * Each width's shots go under the gitignored `e2e-artifacts/musubi-profiles/`.
 */

interface Profile {
  id: string;
  handle: string;
  displayName: string | null;
  avatarUrl: null;
}

const ALICE: Profile = { id: "usr_alice", handle: "alice", displayName: "Alice", avatarUrl: null };
const WORK: Profile = {
  id: "usr_alice_work",
  handle: "alice_work",
  displayName: null,
  avatarUrl: null,
};

/** An unsigned token carrying the claims the shell reads for display. */
const tokenFor = (claims: Record<string, string>) => `e30.${btoa(JSON.stringify(claims))}.sig`;

// What the stand-in provider was asked, and the switches to its state.
const control = vi.hoisted(() => ({
  created: [] as [string, string | undefined][],
  switched: [] as string[],
  deleted: [] as string[],
  /** Each display-name change asked: the profile and the name sent. */
  renamed: [] as [string, string][],
  refetches: 0,
  /** When set, `deleteProfile` rejects with it. */
  deleteFails: null as unknown,
  /** When set, `createProfile` rejects with it. */
  createFails: null as unknown,
  /** When true, `createProfile`, `updateProfile` and `deleteProfile` wait on `release`. */
  hold: false,
  release: null as null | (() => void),
  /** When set, `switchProfile` waits on it. */
  heldSwitch: null as null | (() => void),
  /** How many times `logout` was called. */
  logouts: 0,
  /** When set, `logout` rejects with it. */
  logoutFails: null as unknown,
  /** What `logout` resolves: whether osn-api cleared the session. */
  logoutCleared: true,
  set: null as null | {
    profiles: (list: Profile[]) => void;
    active: (id: string | null) => void;
    token: (token: string | null) => void;
    /** The cap the account's list came with; null when it is unknown. */
    max: (cap: number | null) => void;
  },
}));

vi.mock("@osn/client/solid", async () => {
  const actual = await vi.importActual<typeof import("@osn/client/solid")>("@osn/client/solid");
  const { createMemo, createRoot, createSignal } = await import("solid-js");
  return createRoot(() => {
    const [profiles, setProfiles] = createSignal<Profile[]>([]);
    const [active, setActive] = createSignal<string | null>(null);
    const [token, setToken] = createSignal<string | null>(null);
    const [max, setMax] = createSignal<number | null>(5);
    control.set = { profiles: setProfiles, active: setActive, token: setToken, max: setMax };
    // One object per token, as the real resource: the page cache keys on it.
    const current = createMemo(() => {
      const accessToken = token();
      return accessToken ? { accessToken, expiresAt: Date.now() + 300_000 } : null;
    });
    const resource = <T,>(read: () => T) =>
      Object.assign(read, {
        state: "ready",
        loading: false,
        error: undefined,
        get latest() {
          return read();
        },
        refetch: () => {},
        mutate: () => {},
      });
    const signedIn = {
      session: resource(current),
      profiles: resource(profiles),
      maxProfiles: max,
      activeProfileId: active,
      pendingDeletion: () => false,
      login: () => undefined,
      logout: () => {
        control.logouts += 1;
        return control.logoutFails
          ? Promise.reject(control.logoutFails)
          : Promise.resolve(control.logoutCleared);
      },
      handleCallback: () => Promise.resolve(),
      adoptSession: () => Promise.resolve(),
      switchProfile: (id: string) =>
        new Promise((resolve) => {
          control.switched.push(id);
          control.heldSwitch = () => {
            setActive(id);
            resolve({ session: {}, profile: profiles().find((p) => p.id === id) });
          };
        }),
      createProfile: (handle: string, displayName?: string) => {
        control.created.push([handle, displayName]);
        if (control.createFails) return Promise.reject(control.createFails);
        const made: Profile = {
          id: `usr_${handle}`,
          handle,
          displayName: displayName ?? null,
          avatarUrl: null,
        };
        const land = () => {
          setProfiles([...profiles(), made]);
          return made;
        };
        if (!control.hold) return Promise.resolve(land());
        return new Promise((resolve) => {
          control.release = () => resolve(land());
        });
      },
      updateProfile: (id: string, patch: { displayName: string }) => {
        control.renamed.push([id, patch.displayName]);
        const land = () => {
          const name = patch.displayName.trim() || null;
          setProfiles(
            profiles().map((p) =>
              p.id === id
                ? { id: p.id, handle: p.handle, displayName: name, avatarUrl: p.avatarUrl }
                : p,
            ),
          );
          return profiles().find((p) => p.id === id);
        };
        if (!control.hold) return Promise.resolve(land());
        return new Promise((resolve) => {
          control.release = () => resolve(land());
        });
      },
      deleteProfile: (id: string) => {
        control.deleted.push(id);
        if (control.deleteFails) return Promise.reject(control.deleteFails);
        const land = () => {
          setProfiles(profiles().filter((p) => p.id !== id));
        };
        if (!control.hold) return Promise.resolve(land());
        return new Promise<void>((resolve) => {
          control.release = () => resolve(land());
        });
      },
      profilesError: () => undefined,
      refetchProfiles: () => {
        control.refetches += 1;
        return Promise.resolve();
      },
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
});
// The banners fetch account state; this file tests profiles.
vi.mock("../src/components/AccountBanners", () => ({ AccountBanners: () => null }));
vi.mock("../src/lib/authClients", () => ({
  accountClient: {},
  loginClient: {},
  recoveryClient: {},
  registrationClient: {},
  passkeysClient: {},
  stepUpClient: {},
}));

import { Layout } from "../src/App";
import { closeCreateProfile } from "../src/lib/create-profile";
import { switching } from "../src/lib/profile-switch";
import { clearShellError } from "../src/lib/shell-error";
import { SettingsPage } from "../src/pages/SettingsPage";
import { railChunks, topBarChunks } from "./test-support/shell-chunks";

/** Relative to this file: the repository's `e2e-artifacts/`. */
const SHOTS = "../../../e2e-artifacts/musubi-profiles";

/** `ProfileOnboarding`'s own key, which its dismiss sets; cleared after each case. */
const DISMISSED_KEY = "@osn/ui:profile_onboarding_dismissed";

function renderApp(path: string) {
  const history = createMemoryHistory();
  history.set({ value: path });
  return render(() => (
    <MemoryRouter root={Layout} history={history}>
      <Route
        path="/"
        component={() => (
          <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
            <h1 class="text-foreground text-display font-medium">Connections</h1>
          </main>
        )}
      />
      <Route path="/settings" component={SettingsPage} />
    </MemoryRouter>
  ));
}

/** Signed in as alice, with `list` under the cap `max`, the active id known or not. */
function signIn(
  list: Profile[] | undefined,
  options: { active?: string | null; sub?: boolean; max?: number | null } = {},
) {
  control.set!.profiles(list as Profile[]);
  control.set!.max(options.max === undefined ? 5 : options.max);
  control.set!.active(options.active === undefined ? ALICE.id : options.active);
  control.set!.token(
    tokenFor(options.sub === false ? { handle: "alice" } : { sub: ALICE.id, handle: "alice" }),
  );
}

const trigger = (shell: "aside" | "header") =>
  document.querySelector<HTMLElement>(`${shell} [data-account-menu]`);
const radioRows = () => screen.queryAllByRole("menuitemradio");
const sheet = () => screen.queryByRole("dialog", { name: "Create a new profile" });
/** The create sheet, once it has opened. */
const openedSheet = () => screen.findByRole("dialog", { name: "Create a new profile" });
/** Until no dialog is left on the page, its closing fade included. */
const noDialog = () => waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

async function openMenu(shell: "aside" | "header") {
  await waitFor(() => expect(trigger(shell)).not.toBeNull());
  await userEvent.click(trigger(shell)!);
  return waitFor(() => screen.getByRole("menuitem", { name: "Add a profile" }));
}

/** A press outside every open layer, as a tap on the scrim is. */
function pressOutside() {
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
}

/** Every animation on the page that ends: a sheet's rise, a menu's fade. */
async function settle() {
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

/** The Profiles section on Settings' Profile tab. */
const profilesSection = () =>
  waitFor(() => screen.getByRole("region", { name: "Profiles" }) as HTMLElement);
const rowOf = (section: HTMLElement, handle: string) =>
  within(section)
    .getAllByRole("listitem")
    .find((li) => li.textContent?.includes(`@${handle}`))!;

beforeAll(() => {
  document.documentElement.classList.remove("dark");
});

beforeEach(() => {
  control.created.length = 0;
  control.switched.length = 0;
  control.deleted.length = 0;
  control.renamed.length = 0;
  control.refetches = 0;
  control.deleteFails = null;
  control.createFails = null;
  control.heldSwitch = null;
  control.hold = false;
  control.release = null;
  control.logouts = 0;
  control.logoutFails = null;
  control.logoutCleared = true;
  signIn([ALICE, WORK]);
});

afterEach(async () => {
  control.heldSwitch?.();
  control.release?.();
  // The sheet's open flag is the page's, and outlives an unmount: close it,
  // and let its closing run out, or its scrim outlives the render.
  closeCreateProfile();
  await noDialog();
  cleanup();
  // The shell's line is the page's too, and outlives an unmount.
  clearShellError();
  // The toast queue is the page's too: a toast one case raised would sit over
  // the next case's shots.
  resetToasts();
  vi.restoreAllMocks();
  localStorage.removeItem(DISMISSED_KEY);
  document.documentElement.classList.remove("dark");
});

describe("the account menu's Sign out", () => {
  /** Every toast on the page, by its message. */
  const toastTexts = () =>
    [...document.querySelectorAll<HTMLElement>("[data-toast-id] .ui-toast__message")].map((t) =>
      t.textContent?.trim(),
    );

  // Both shells are drawn from one menu; whichever ran it, one toast says so.
  it.each([
    ["the top bar", "header", 390, 844],
    ["the rail", "aside", 1440, 900],
  ] as const)("from %s signs out once and says so in one toast", async (_, shell, w, h) => {
    await page.viewport(w, h);
    renderApp("/");
    await (shell === "header" ? topBarChunks() : railChunks());
    await openMenu(shell);
    await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(toastTexts()).toContain("Signed out"));
    expect(control.logouts).toBe(1);
    expect(toastTexts()).toEqual(["Signed out"]);
  });

  // osn-api never answered, so its cookies may stand and a reload can sign
  // the browser back in: nothing says "Signed out", and the shell's line says
  // what to do, above the page.
  it("says the browser may still be signed in, in the shell's line, when osn-api was not reached", async () => {
    control.logoutCleared = false;
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await openMenu("aside");
    await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "We couldn't reach Musubi, so this browser may still be signed in. Reload and sign out again.",
    );
    expect(alert.closest("main")).toBeNull();
    expect(toastTexts()).toEqual([]);
  });

  it("says it could not sign out, in the shell's line, without the error's text", async () => {
    control.logoutFails = Object.assign(new Error("PLANTED storage text"), {
      status: 500,
      code: "internal_error",
    });
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await openMenu("aside");
    await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't sign out. Something went wrong on our side. Try again.",
    );
    expect(alert.textContent).not.toContain("PLANTED");
    expect(toastTexts()).toEqual([]);
    expect(control.logouts).toBe(1);

    // A second try clears it first, and a sign-out that goes through says so.
    control.logoutFails = null;
    await openMenu("aside");
    await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(toastTexts()).toEqual(["Signed out"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the account menu's Add a profile", () => {
  it("is offered in both shells' menus, and opens the create sheet with focus inside it", async () => {
    await page.viewport(390, 844);
    renderApp("/");
    await topBarChunks();
    await openMenu("header");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryAllByRole("menu")).toHaveLength(0));

    await page.viewport(1440, 900);
    await railChunks();
    const add = await openMenu("aside");
    // After the profile rows, before Sign out.
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      expect.stringContaining("Alice@alice"),
      expect.stringContaining("@alice_work"),
      "Add a profile",
      "Sign out",
    ]);
    await userEvent.click(add);
    const dialog = await openedSheet();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  }, 30_000);

  it("gives focus back to the trigger when the sheet closes", async () => {
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    await waitFor(() => expect(sheet()).not.toBeNull());
    await settle();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(sheet()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger("aside")));
  }, 30_000);

  it("adds a third profile: the form's create reaches the provider and the menu lists three", async () => {
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");
    const create = within(dialog).getByRole("button", { name: "Create profile" });
    await waitFor(() => expect(create.getAttribute("aria-disabled")).not.toBe("true"));
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(create);
    await waitFor(() => expect(sheet()).toBeNull());
    expect(control.created).toEqual([["alice_side", undefined]]);

    await openMenu("aside");
    expect(radioRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("@alice"),
      expect.stringContaining("@alice_work"),
      expect.stringContaining("@alice_side"),
    ]);
  }, 30_000);

  it("says the profile was made, with an action that switches to it", async () => {
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");
    const create = within(dialog).getByRole("button", { name: "Create profile" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(create);
    await noDialog();
    const toastShown = await waitFor(() =>
      [...document.querySelectorAll<HTMLElement>("[data-toast-id]")].find((t) =>
        t.textContent?.includes("Profile @alice_side created"),
      )!,
    );
    expect(control.switched).toEqual([]);
    await userEvent.click(
      within(toastShown).getByRole("button", { name: "Switch to @alice_side" }),
    );
    expect(control.switched).toEqual(["usr_alice_side"]);
    control.heldSwitch!();
    await waitFor(() => expect(switching()).toBe(false));
  }, 30_000);

  it("will not close while its create runs: Escape, a press outside and Cancel all wait", async () => {
    control.hold = true;
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");
    const create = within(dialog).getByRole("button", { name: "Create profile" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(create);
    await within(dialog).findByRole("button", { name: "Creating…" });

    await userEvent.keyboard("{Escape}");
    pressOutside();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sheet()).toBe(dialog);
    expect(
      (within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    control.release!();
    await noDialog();
  }, 30_000);

  it("stays open across 768px with what was typed, and gives focus to the shell's trigger", async () => {
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");

    await page.viewport(390, 844);
    await topBarChunks();
    await waitFor(() => expect(trigger("header")).not.toBeNull());
    const after = await openedSheet();
    expect((within(after).getByLabelText("Handle") as HTMLInputElement).value).toBe("alice_side");
    await settle();
    await userEvent.keyboard("{Escape}");
    await noDialog();
    await waitFor(() => expect(document.activeElement).toBe(trigger("header")));
  }, 30_000);

  it("closes on Escape again once a create is refused", async () => {
    control.createFails = Object.assign(new Error(""), { status: 400, code: "invalid_request" });
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");
    const create = within(dialog).getByRole("button", { name: "Create profile" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(create);
    await within(dialog).findByRole("alert");
    await userEvent.keyboard("{Escape}");
    await noDialog();
  }, 30_000);

  it("closes a sheet left open when the session ends, so the next sign-in does not reopen it", async () => {
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    await waitFor(() => expect(sheet()).not.toBeNull());
    control.set!.token(null);
    await waitFor(() => expect(sheet()).toBeNull());
    signIn([ALICE, WORK]);
    await waitFor(() => expect(trigger("aside")).not.toBeNull());
    // Long enough for a reopen to have drawn.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sheet()).toBeNull();
  }, 30_000);
});

describe("Settings' profiles", () => {
  it("lists every profile, marks the one in use and offers Delete on the others", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    const alice = rowOf(section, "alice");
    const work = rowOf(section, "alice_work");
    expect(within(alice).getByText("Active")).toBeTruthy();
    expect(within(alice).queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(within(work).queryByText("Active")).toBeNull();
    expect(within(work).getByRole("button", { name: "Delete @alice_work" })).toBeTruthy();
    // The field that said "coming soon" is gone; the name heads the card.
    expect(screen.queryByText("Profile editing coming soon.")).toBeNull();
    expect(screen.queryByText("Display name", { exact: true })).toBeNull();
    expect(screen.queryByPlaceholderText("No display name set")).toBeNull();
  }, 30_000);

  it("offers no Delete while it cannot tell which profile is in use", async () => {
    signIn([ALICE, WORK], { active: null, sub: false });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(section).queryAllByRole("button", { name: /^Delete/ })).toHaveLength(0);
    expect(within(section).queryByText("Active")).toBeNull();
  }, 30_000);

  it("falls back to the token's profile when the active id has not landed", async () => {
    signIn([ALICE, WORK], { active: null });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(rowOf(section, "alice")).getByText("Active")).toBeTruthy();
    expect(within(section).getAllByRole("button", { name: /^Delete/ })).toHaveLength(1);
  }, 30_000);

  it("offers no Delete to an account of one profile", async () => {
    signIn([ALICE]);
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    expect(within(section).queryAllByRole("button", { name: /^Delete/ })).toHaveLength(0);
  }, 30_000);

  it("asks before deleting, then deletes the one asked about and says so", async () => {
    const said = vi.spyOn(toast, "success");
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Delete @alice_work?" }),
    );
    expect(control.deleted).toEqual([]);
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete profile" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(control.deleted).toEqual(["usr_alice_work"]);
    expect(said).toHaveBeenCalledWith("Deleted @alice_work");
    await waitFor(() => expect(within(section).getAllByRole("listitem")).toHaveLength(1));
  }, 30_000);

  it("will not close the confirmation while its delete runs, and closes on Escape before it", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    const del = within(section).getByRole("button", { name: "Delete @alice_work" });
    // Before the request: Escape closes it.
    await userEvent.click(del);
    await waitFor(() => screen.getByRole("dialog", { name: "Delete @alice_work?" }));
    await settle();
    await userEvent.keyboard("{Escape}");
    await noDialog();

    control.hold = true;
    await userEvent.click(del);
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Delete @alice_work?" }),
    );
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete profile" }));
    await within(confirm).findByRole("button", { name: "Deleting…" });
    await userEvent.keyboard("{Escape}");
    pressOutside();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.getByRole("dialog", { name: "Delete @alice_work?" })).toBe(confirm);
    expect(
      (within(confirm).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    control.release!();
    await noDialog();
    expect(control.deleted).toEqual(["usr_alice_work"]);
  }, 30_000);

  it("keeps the profile it names in the title while the confirmation closes", async () => {
    await page.viewport(390, 844);
    renderApp("/settings");
    await topBarChunks();
    const section = await profilesSection();
    await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Delete @alice_work?" }),
    );
    await settle();
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    // Mid-exit: the sheet is still on the page, sliding out, and still names the profile.
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Delete @alice_work?");
    await noDialog();
  }, 30_000);

  it("deletes nothing when the profile it names became the one in use while it was open", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Delete @alice_work?" }),
    );
    // Another tab switched to it.
    control.set!.active(WORK.id);
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete profile" }));
    await noDialog();
    expect(control.deleted).toEqual([]);
  }, 30_000);

  it.each([320, 1440])(
    "holds the profile in use's place with a placeholder of its height while the list loads (%ipx)",
    async (width) => {
      signIn(undefined);
      await page.viewport(width, 900);
      renderApp("/settings");
      await (width < 768 ? topBarChunks() : railChunks());
      const section = await profilesSection();
      const list = section.querySelector("ul")!;
      expect(list.getAttribute("aria-busy")).toBe("true");
      const placeholder = list.querySelector("li")!.getBoundingClientRect().height;
      const add = within(section).getByRole("button", { name: "Add a profile" });
      // From the list's top: the add-a-profile card above the tabs arrives with
      // a one-profile list too, and moves the whole card.
      const addTop = add.getBoundingClientRect().top - list.getBoundingClientRect().top;

      control.set!.profiles([ALICE]);
      await waitFor(() => expect(within(section).getAllByRole("listitem")).toHaveLength(1));
      await waitFor(() => expect(list.getAttribute("aria-busy")).toBeNull());
      const row = within(section).getByRole("listitem").getBoundingClientRect().height;
      expect(Math.abs(row - placeholder)).toBeLessThanOrEqual(0.5);
      const addTopNow = add.getBoundingClientRect().top - list.getBoundingClientRect().top;
      expect(Math.abs(addTopNow - addTop)).toBeLessThanOrEqual(0.5);
    },
    30_000,
  );

  // The sheet stays open over a refusal, the line above its buttons: the
  // handle, then the copy map's sentence, never the server's own words.
  it("keeps the row and the sheet, says why in it, and lists again after a 400", async () => {
    control.deleteFails = Object.assign(new Error("PLANTED server text"), {
      status: 429,
      code: "rate_limited",
    });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Delete @alice_work?" }),
    );
    const del = within(confirm).getByRole("button", { name: "Delete profile" });
    await userEvent.click(del);
    const alert = await within(confirm).findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't delete @alice_work. Too many attempts. Wait a while, then try again.",
    );
    expect(alert.textContent).not.toContain("PLANTED");
    expect(alert.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Behind the open sheet the page is hidden from the accessibility tree,
    // so the rows are counted as elements.
    expect(section.querySelectorAll("li")).toHaveLength(2);
    expect(control.refetches).toBe(0);

    control.deleteFails = Object.assign(new Error("PLANTED server text"), {
      status: 400,
      code: "invalid_request",
    });
    await userEvent.click(del);
    await waitFor(() => expect(control.refetches).toBe(1));
    await waitFor(() =>
      expect(within(confirm).getByRole("alert").textContent).toContain(
        "Couldn't delete @alice_work. That didn't work. Try again.",
      ),
    );

    // Cancel takes the line with the sheet: open again, it asks afresh.
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await noDialog();
    await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
    const again = await waitFor(() => screen.getByRole("dialog", { name: "Delete @alice_work?" }));
    expect(within(again).queryByRole("alert")).toBeNull();
    await userEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    await noDialog();
  }, 30_000);

  it("holds Delete while a profile switch runs", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    await openMenu("aside");
    await userEvent.click(radioRows()[1]!);
    await waitFor(() => expect(switching()).toBe(true));
    const section = await profilesSection();
    const del = within(section).getByRole("button", { name: "Delete @alice_work" });
    expect((del as HTMLButtonElement).disabled).toBe(true);
    control.heldSwitch!();
    await waitFor(() => expect(switching()).toBe(false));
  }, 30_000);

  it("opens the same sheet from the add-a-profile card, for an account of one profile", async () => {
    signIn([ALICE]);
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    await profilesSection();
    await userEvent.click(screen.getByRole("button", { name: "Create profile" }));
    await openedSheet();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  }, 30_000);

  it("opens the create sheet from Add a profile", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    await userEvent.click(within(section).getByRole("button", { name: "Add a profile" }));
    await waitFor(() => expect(sheet()).not.toBeNull());
  }, 30_000);
});

/** `count` of alice's profiles: alice, alice_work, then alice_2, alice_3… */
function profilesOf(count: number): Profile[] {
  const more = Array.from({ length: Math.max(0, count - 2) }, (_, i) => ({
    id: `usr_alice_${i + 2}`,
    handle: `alice_${i + 2}`,
    displayName: null,
    avatarUrl: null,
  }));
  return [ALICE, WORK, ...more].slice(0, count);
}

/** The line an account at its cap reads, in both places. */
const capLine = (cap: number) =>
  `You've reached this account's limit of ${cap} ${cap === 1 ? "profile" : "profiles"}.`;

/** Opens the menu and waits for Sign out, the one row every menu has. */
async function openAnyMenu(shell: "aside" | "header") {
  await waitFor(() => expect(trigger(shell)).not.toBeNull());
  await userEvent.click(trigger(shell)!);
  await waitFor(() => screen.getByRole("menuitem", { name: "Sign out" }));
}

const addRow = () => screen.queryByRole("menuitem", { name: "Add a profile" });

// The cap is the account's own, from osn-api's list: these use caps other
// than sign-up's five, so a five written into the app would fail them
// (DESIGN.md §Layout, The account menu; Settings' profiles).
describe("an account at its profile cap", () => {
  it.each([
    ["the rail", "aside", 1440, 900],
    ["the top bar", "header", 390, 844],
  ] as const)(
    "in %s's menu, offers no Add a profile and says why in a row that cannot be chosen",
    async (_, shell, width, height) => {
      signIn(profilesOf(3), { max: 3 });
      await page.viewport(width, height);
      renderApp("/");
      await (shell === "header" ? topBarChunks() : railChunks());
      await openAnyMenu(shell);

      expect(addRow()).toBeNull();
      const line = screen.getByRole("menuitem", { name: capLine(3) });
      expect(line.getAttribute("aria-disabled")).toBe("true");
      // Where the add row was: after the profiles, before Sign out.
      const items = screen.getAllByRole("menuitem").map((item) => item.textContent?.trim());
      expect(items).toEqual([capLine(3), "Sign out"]);
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        await settle();
        await page.screenshot({ path: `${SHOTS}/at-cap-menu-${width}-${theme}.png` });
      }
    },
  );

  it.each([
    [390, 844],
    [1440, 900],
  ] as const)(
    "in Settings at %ipx, offers no Add a profile and says why under the list",
    async (width, height) => {
      signIn(profilesOf(3), { max: 3 });
      await page.viewport(width, height);
      renderApp("/settings");
      await (width < 768 ? topBarChunks() : railChunks());
      const section = await profilesSection();

      expect(within(section).getAllByRole("listitem")).toHaveLength(3);
      expect(within(section).queryByRole("button", { name: "Add a profile" })).toBeNull();
      const line = within(section).getByText(capLine(3));
      expect(line.tagName).toBe("P");
      // The section's own intro line: its ink, size and leading, 12px under
      // the list (DESIGN.md §Layout, Settings' profiles).
      const intro = within(section).getByText(/^Each profile has its own handle/);
      const look = (el: Element) => {
        const style = getComputedStyle(el);
        return [style.color, style.fontSize, style.lineHeight, style.fontWeight];
      };
      expect(look(line)).toEqual(look(intro));
      expect(getComputedStyle(line).marginTop).toBe("12px");
      const list = within(section).getByRole("list");
      expect(line.getBoundingClientRect().top - list.getBoundingClientRect().bottom).toBe(12);
      await userEvent.hover(screen.getByRole("heading", { level: 1 }));
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        expect(look(line)).toEqual(look(intro));
        await settle();
        await page.screenshot({ path: `${SHOTS}/at-cap-settings-${width}-${theme}.png` });
      }
    },
  );

  it.each([
    ["four of five", 4, 5],
    ["five of eight", 5, 8],
  ] as const)(
    "below it (%s), still offers Add a profile in the menu and in Settings",
    async (_, count, cap) => {
      signIn(profilesOf(count), { max: cap });
      await page.viewport(1440, 900);
      renderApp("/settings");
      await railChunks();
      const section = await profilesSection();
      expect(within(section).getByRole("button", { name: "Add a profile" })).toBeTruthy();
      expect(within(section).queryByText(/limit of/)).toBeNull();

      await openAnyMenu("aside");
      expect(addRow()).not.toBeNull();
      expect(screen.queryByRole("menuitem", { name: /limit of/ })).toBeNull();
    },
  );

  it("past it, one over, says the same", async () => {
    signIn(profilesOf(4), { max: 3 });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(section).getByText(capLine(3))).toBeTruthy();
    await openAnyMenu("aside");
    expect(addRow()).toBeNull();
    expect(screen.getByRole("menuitem", { name: capLine(3) })).toBeTruthy();
  });

  // An account of one profile is offered the add-a-profile card above the
  // tabs too; at a cap of one it would offer what the section refuses.
  it("at a cap of one, names one profile and offers no add-a-profile card", async () => {
    signIn([ALICE], { max: 1 });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(
      within(section).getByText("You've reached this account's limit of 1 profile."),
    ).toBeTruthy();
    expect(screen.queryByText("Add another profile")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create profile" })).toBeNull();
  });

  // Settings stays open while the list changes under it: a create from the
  // account menu, or one in another tab that a relist brings in.
  it("in Settings, follows the list to the cap and back", async () => {
    signIn(profilesOf(2), { max: 3 });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(section).getByRole("button", { name: "Add a profile" })).toBeTruthy();

    control.set!.profiles(profilesOf(3));
    await waitFor(() => expect(within(section).getByText(capLine(3))).toBeTruthy());
    expect(within(section).queryByRole("button", { name: "Add a profile" })).toBeNull();

    control.set!.profiles(profilesOf(2));
    await waitFor(() =>
      expect(within(section).getByRole("button", { name: "Add a profile" })).toBeTruthy(),
    );
    expect(within(section).queryByText(capLine(3))).toBeNull();
  });

  it("with the cap unknown, offers Add a profile as before", async () => {
    signIn(profilesOf(3), { max: null });
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    const section = await profilesSection();
    expect(within(section).getByRole("button", { name: "Add a profile" })).toBeTruthy();
  });

  it("takes the row away once the profile that reaches the cap is made", async () => {
    signIn(profilesOf(2), { max: 3 });
    await page.viewport(1440, 900);
    renderApp("/");
    await railChunks();
    await userEvent.click(await openMenu("aside"));
    const dialog = await openedSheet();
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "alice_side");
    const create = within(dialog).getByRole("button", { name: "Create profile" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(create);
    await noDialog();
    expect(control.created).toEqual([["alice_side", undefined]]);

    await openAnyMenu("aside");
    expect(radioRows()).toHaveLength(3);
    expect(addRow()).toBeNull();
    expect(screen.getByRole("menuitem", { name: capLine(3) })).toBeTruthy();
  });
});

describe("Settings' display name", () => {
  const nameField = () => screen.queryByRole("textbox", { name: "Display name" });
  const editName = () => screen.getByRole("button", { name: "Edit display name" });

  // The name changes where it is shown, and the page shows the new one
  // everywhere the account's list reaches, with nothing loaded again: the
  // card's head, the shell's account trigger and both shells' menus.
  // The rail's trigger names the profile; the top bar's shows its avatar alone.
  it.each([
    ["the rail", "aside", 1440, 900, true],
    ["the top bar", "header", 390, 844, false],
  ] as const)(
    "a saved name shows in Settings and in %s's menu at once",
    async (_, shell, w, h, named) => {
      await page.viewport(w, h);
      renderApp("/settings");
      await (shell === "header" ? topBarChunks() : railChunks());
      await profilesSection();

      await userEvent.click(editName());
      const field = nameField() as HTMLInputElement;
      // Focus in the field, the name selected, so typing replaces it.
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Alice".length]);
      await userEvent.fill(field, "Alice Liddell");
      control.hold = true;
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      // While it runs: Save busy and named for its wait, Cancel held, the field read-only.
      const busy = await screen.findByRole("button", { name: "Saving…" });
      expect(busy.getAttribute("aria-busy")).toBe("true");
      expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(field.readOnly).toBe(true);
      control.release!();

      await waitFor(() => expect(nameField()).toBeNull());
      expect(control.renamed).toEqual([[ALICE.id, "Alice Liddell"]]);
      expect(screen.getAllByText("Display name updated").length).toBeGreaterThan(0);
      const head = screen.getByRole("main");
      expect(within(head).getAllByText("Alice Liddell").length).toBeGreaterThan(0);
      // Focus back on the control that opened the field.
      await waitFor(() => expect(document.activeElement).toBe(editName()));

      expect(trigger(shell)!.textContent!.includes("Alice Liddell")).toBe(named);
      await openAnyMenu(shell);
      const row = radioRows().find(
        (r) => r.textContent?.includes("@alice") && !r.textContent?.includes("_work"),
      );
      expect(row?.textContent).toContain("Alice Liddell");
      expect(control.refetches).toBe(0);
    },
  );

  it("Cancel and Escape close the field, keep the name, and send nothing", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    await profilesSection();

    await userEvent.click(editName());
    await userEvent.fill(nameField()!, "Not kept");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(nameField()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editName()));

    await userEvent.click(editName());
    await userEvent.fill(nameField()!, "Not kept either");
    await userEvent.keyboard("{Escape}");
    expect(nameField()).toBeNull();

    expect(control.renamed).toEqual([]);
    expect(within(screen.getByRole("main")).getAllByText("Alice").length).toBeGreaterThan(0);
  });

  it("is held while a profile switch runs", async () => {
    await page.viewport(1440, 900);
    renderApp("/settings");
    await railChunks();
    await profilesSection();
    await openMenu("aside");
    const work = radioRows().find((r) => r.textContent?.includes("@alice_work"))!;
    await userEvent.click(work);
    await waitFor(() => expect(switching()).toBe(true));
    // The menu may still be closing, which hides the page from the tree.
    const held = screen.getByRole("button", { name: "Edit display name", hidden: true });
    expect((held as HTMLButtonElement).disabled).toBe(true);
    control.heldSwitch?.();
    await waitFor(() => expect(switching()).toBe(false));
  });

  it.each([
    [390, 844, "light"],
    [390, 844, "dark"],
    [1440, 900, "light"],
    [1440, 900, "dark"],
  ] as const)("shoots the field and the saved name at %ipx, %s", async (width, height, theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    await page.viewport(width, height);
    renderApp("/settings");
    await (width < 768 ? topBarChunks() : railChunks());
    await profilesSection();
    await userEvent.click(editName());
    await userEvent.fill(nameField()!, "Alice Liddell");
    await settle();
    await page.screenshot({ path: `${SHOTS}/display-name-edit-${width}-${theme}.png` });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nameField()).toBeNull());
    await userEvent.hover(screen.getByRole("heading", { level: 1 }));
    await settle();
    await page.screenshot({ path: `${SHOTS}/display-name-saved-${width}-${theme}.png` });
  });
});

describe("the shell and Settings on a phone", () => {
  it("draw every button and link at least 40px tall below md", async () => {
    await page.viewport(390, 844);
    renderApp("/settings");
    await topBarChunks();
    await profilesSection();
    const short = [
      ...document.querySelectorAll<HTMLElement>("header button, header a, nav a, nav button"),
      ...document.querySelectorAll<HTMLElement>("main button, main a"),
    ]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => [el.getAttribute("aria-label") ?? el.textContent?.trim(), el.offsetHeight])
      .filter(([, height]) => (height as number) < 40);
    expect(short).toEqual([]);
  }, 30_000);
});

describe("pictures", () => {
  it.each([320, 390, 768])(
    "shoots the shell, Settings' profiles and both sheets at %ipx",
    async (width) => {
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        await page.viewport(width, 900);
        const { unmount } = renderApp("/settings");
        await (width < 768 ? topBarChunks() : railChunks());
        const section = await profilesSection();
        // Off every row, so no hover wash or red Delete is in the shot.
        await userEvent.hover(screen.getByRole("heading", { level: 1 }));
        await settle();
        await page.screenshot({ path: `${SHOTS}/settings-profiles-${width}-${theme}.png` });

        await openMenu(width < 768 ? "header" : "aside");
        await settle();
        await page.screenshot({ path: `${SHOTS}/account-menu-${width}-${theme}.png` });
        await userEvent.click(screen.getByRole("menuitem", { name: "Add a profile" }));
        await waitFor(() => expect(sheet()).not.toBeNull());
        await settle();
        await page.screenshot({ path: `${SHOTS}/create-sheet-${width}-${theme}.png` });
        await userEvent.keyboard("{Escape}");
        await waitFor(() => expect(sheet()).toBeNull());
        await settle();

        await userEvent.click(within(section).getByRole("button", { name: "Delete @alice_work" }));
        await waitFor(() => screen.getByRole("dialog", { name: "Delete @alice_work?" }));
        await settle();
        await page.screenshot({ path: `${SHOTS}/delete-sheet-${width}-${theme}.png` });
        await userEvent.keyboard("{Escape}");
        await noDialog();
        unmount();
        resetToasts();
      }
    },
    60_000,
  );
});
