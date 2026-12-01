import { AuthContext } from "@osn/client/solid";
import { resetToasts, Toaster } from "@shared/toast";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

/**
 * Settings → Security's passkey panel (`@osn/auth-ui`'s `PasskeysView`) in a
 * real browser, each of its screens at 320 and 768px in both schemes: two
 * passkeys; the last one, whose Remove is disabled and described by the line
 * under the list; a rename open; a removal's step-up sheet; no passkeys; and
 * the toast a rename ends with. Beside the shots, what happy-dom cannot see:
 * the line sits under the list, outside its busy place; the rename field,
 * Save and Cancel stay inside the row's card at 320px; nothing scrolls
 * sideways. Shots in `e2e-artifacts/musubi-passkeys/`.
 *
 * The factories are written literally: the shared-factory idiom in
 * `test-support/` does not resolve in the browser project.
 */

// Added on a fixed day, so every shot reads the same "Added …" whenever it
// runs; used at noon three calendar days before today, so "3 days ago" holds
// across a change of the clocks.
const ADDED = Math.floor(new Date(2026, 9, 21, 12).getTime() / 1000);
const today = new Date();
const THREE_DAYS_AGO = Math.floor(
  new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3, 12).getTime() / 1000,
);

const passkey = (id: string, label: string | null, lastUsedAt: number | null, synced = false) => ({
  id,
  label,
  aaguid: null,
  transports: null,
  backupEligible: synced,
  backupState: synced,
  createdAt: ADDED,
  lastUsedAt,
});

const TWO = [
  passkey("pk_aaaaaaaaaaaa", "Safari on iOS", THREE_DAYS_AGO),
  passkey("pk_bbbbbbbbbbbb", "Chrome on Windows", null, true),
];

// What the list answers; `stepUp` lets the passkey factor answer, so a
// step-up hands over its token.
const fixture = vi.hoisted(() => ({
  rows: [] as unknown[],
  stepUp: false,
}));

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: {
    list: async () => ({ passkeys: fixture.rows }),
    rename: ({ id, label }: { id: string; label: string }) => {
      fixture.rows = fixture.rows.map((row) =>
        (row as { id: string }).id === id ? { ...(row as object), label } : row,
      );
      return Promise.resolve({ success: true });
    },
    delete: () => new Promise(() => {}),
    registerBegin: () => new Promise(() => {}),
    registerComplete: () => new Promise(() => {}),
  },
  stepUpClient: {
    passkeyBegin: () =>
      fixture.stepUp ? Promise.resolve({ options: { challenge: "abc" } }) : new Promise(() => {}),
    passkeyComplete: () => Promise.resolve({ token: "stpup_x", expiresIn: 300 }),
    emailBegin: () => new Promise(() => {}),
    emailStatus: () => new Promise(() => {}),
  },
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
  sessionsClient: {
    list: () =>
      Promise.resolve({
        sessions: [
          {
            id: "aaaa000000000001",
            uaLabel: "Firefox on macOS",
            signedInAt: 1_700_000_000,
            lastUsedAt: 1_700_000_100,
            expiresAt: 1_702_592_000,
            isCurrent: true,
          },
        ],
      }),
  },
  recoveryClient: {
    getRecoveryCodesStatus: () => Promise.resolve({ active: 10, total: 10, generatedAt: null }),
    generateRecoveryCodes: () => new Promise(() => {}),
  },
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({
  runPasskeyCeremony: () => Promise.resolve({ id: "cred", rawId: "cred" }),
}));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));

import { SettingsPage } from "../../src/pages/SettingsPage";

/** Relative to this file: the repository's `e2e-artifacts/`. */
const SHOTS = "../../../../e2e-artifacts/musubi-passkeys";

const LAST_PASSKEY = "You can't remove your last passkey.";

/** An unsigned access token carrying the `sub` claim the page reads. */
const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "prof_1" }))}.signature`;

function authValue() {
  const session = { accessToken: ACCESS_TOKEN, idToken: null, expiresAt: 0, scopes: [] };
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    session: resource(session),
    profiles: resource([]),
    maxProfiles: () => 5,
    activeProfileId: () => null,
  };
}

/** Settings → Security with `rows`, drawn at `width` in `theme`, with the app's toasts. */
async function security(rows: unknown[], width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 1000);
  fixture.rows = rows;
  const history = createMemoryHistory();
  history.set({ value: "/settings#security" });
  render(() => (
    <>
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext */}
      <AuthContext.Provider value={authValue() as any}>
        <MemoryRouter history={history}>
          <Route path="/settings" component={SettingsPage} />
        </MemoryRouter>
      </AuthContext.Provider>
      {/* Where the app puts it: at the top on a phone, bottom right above. */}
      <Toaster position={width < 768 ? "top-center" : "bottom-right"} />
    </>
  ));
  return waitFor(() => screen.getByRole("heading", { name: "Passkeys" }));
}

/** Waits for every animation on the page that ends: a sheet's rise, a toast's arrival. */
async function settle() {
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

/** Nothing on the page scrolls sideways. */
function expectNoSidewaysScroll() {
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
}

/** The row's card: the `li`'s one child. */
const cardOf = (el: Element) => el.closest("li")!.firstElementChild as HTMLElement;

beforeAll(async () => {
  document.documentElement.classList.remove("dark");
  // The Security tab is a lazy chunk; load it once, so each test waits only
  // for the swap.
  await import("../../src/components/SecuritySection");
});

afterEach(() => {
  cleanup();
  resetToasts();
  document.documentElement.classList.remove("dark");
  fixture.stepUp = false;
});

const SCREENS = [320, 768].flatMap((width) =>
  ["light", "dark"].map((theme) => [width, theme] as const),
);

describe.each(SCREENS)("Settings → Passkeys at %ipx, %s", (width, theme) => {
  const shot = (name: string) =>
    page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });

  it("two passkeys: the rows, their days, and the rule under the list", async () => {
    await security(TWO, width, theme);
    const remove = await waitFor(() =>
      screen.getByRole("button", { name: "Remove Safari on iOS" }),
    );
    expect((remove as HTMLButtonElement).disabled).toBe(false);
    const row = cardOf(remove);
    expect(row.textContent).toContain("Last used 3 days ago");
    expect(row.textContent).not.toMatch(/\d{1,2}:\d{2}/);
    const rule = screen.getByText(LAST_PASSKEY);
    const list = row.closest("ul")!;
    expect(rule.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      list.getBoundingClientRect().bottom,
    );
    // Outside the list's busy place, so a placeholder stands for rows alone.
    expect(rule.closest("[aria-busy]")).toBeNull();
    expectNoSidewaysScroll();
    await settle();
    await shot("two");
  });

  it("the last passkey: Remove disabled, described by the line 12px under its row", async () => {
    await security([TWO[0]], width, theme);
    const remove = (await waitFor(() =>
      screen.getByRole("button", { name: "Remove Safari on iOS" }),
    )) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    const rule = screen.getByText(LAST_PASSKEY);
    expect(remove.getAttribute("aria-describedby")?.split(" ")).toContain(rule.id);
    const gap = rule.getBoundingClientRect().top - cardOf(remove).getBoundingClientRect().bottom;
    expect(gap).toBeCloseTo(12, 0);
    expectNoSidewaysScroll();
    await settle();
    await shot("last");
  });

  it("a rename open: the field focused on the name, Save and Cancel inside the card", async () => {
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename Chrome on Windows" })),
    );
    const field = screen.getByRole("textbox", { name: "Passkey name" }) as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Chrome on Windows");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    const card = cardOf(field).getBoundingClientRect();
    for (const name of ["Save", "Cancel"]) {
      const button = screen.getByRole("button", { name }).getBoundingClientRect();
      expect(button.right).toBeLessThanOrEqual(card.right);
      expect(button.left).toBeGreaterThanOrEqual(card.left);
    }
    // Save and Cancel sit where Rename and Remove sat: 12px under the row's
    // last meta line below `md`, at the row's end beside the words from it.
    // The field is as wide as the words' column, the card's less its padding
    // on a phone.
    const box = field.getBoundingClientRect();
    const lastMeta = within(cardOf(field)).getByText("Never used").getBoundingClientRect();
    const save = screen.getByRole("button", { name: "Save" }).getBoundingClientRect();
    expect(box.width).toBeGreaterThan(width < 768 ? card.width - 40 : card.width / 2);
    expect(width < 768 ? save.top - lastMeta.bottom : save.left - box.right).toBeCloseTo(12, 0);
    expectNoSidewaysScroll();
    await settle();
    await shot("rename");
  });

  it("a removal's step-up sheet, titled with the passkey", async () => {
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Remove Safari on iOS" })),
    );
    const sheet = await waitFor(() =>
      screen.getByRole("dialog", { name: "Remove Safari on iOS?" }),
    );
    await settle();
    // A server-given name fits the sheet's title, which sits inside the sheet.
    const title = within(sheet).getByRole("heading", { name: "Remove Safari on iOS?" });
    const panel = sheet.getBoundingClientRect();
    expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(panel.right);
    expect(title.getBoundingClientRect().left).toBeGreaterThanOrEqual(panel.left);
    await shot("remove-sheet");
  });

  it("no passkeys: the warning in the list's place, and no rule", async () => {
    await security([], width, theme);
    await waitFor(() => screen.getByText("You don't have any passkeys yet."));
    expect(screen.queryByText(LAST_PASSKEY)).toBeNull();
    expect(screen.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    expectNoSidewaysScroll();
    await settle();
    await shot("empty");
  });

  it("a rename saved: the new name, and the toast that says so", async () => {
    fixture.stepUp = true;
    await security(TWO, width, theme);
    await userEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename Safari on iOS" })),
    );
    await userEvent.keyboard("Phone{Enter}");
    const sheet = await waitFor(() => screen.getByRole("dialog"));
    await userEvent.click(within(sheet).getByRole("button", { name: /Use passkey/ }));
    const toastLine = await waitFor(() => screen.getByText("Passkey renamed"));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rename Phone" })),
    );
    await settle();
    // The toast lands inside the window.
    const toastBox = toastLine.getBoundingClientRect();
    expect(toastBox.left).toBeGreaterThanOrEqual(0);
    expect(toastBox.right).toBeLessThanOrEqual(window.innerWidth);
    expect(toastBox.top).toBeGreaterThanOrEqual(0);
    await shot("renamed");
  });
});
