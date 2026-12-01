import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

/**
 * Settings → Security's session list (`@osn/auth-ui`'s `SessionsView`) in a
 * real browser, at 320 and 1440px in both schemes, with the clock pinned so
 * the rows carry the longest words a date takes: "Signed in 6 days ago at
 * 12:59 PM" and "Last used 6 days ago at 12:59 PM". What happy-dom cannot see:
 * each date stays on one line at 320px, so a row keeps the height its
 * placeholder holds (`osn/auth-ui/DESIGN.md` §4), and nothing scrolls
 * sideways. Shots of the list's section in `e2e-artifacts/musubi-sessions/`.
 *
 * The factories are written literally: the shared-factory idiom in
 * `test-support/` does not resolve in the browser project.
 */

// The clock stands still, so every shot reads the same whenever it runs.
const NOW = new Date(2026, 10, 30, 13, 30);
const at = (daysAgo: number, hour: number, minute: number) =>
  Math.floor(new Date(2026, 10, 30 - daysAgo, hour, minute).getTime() / 1000);

const fixture = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: {
    list: () =>
      Promise.resolve({
        passkeys: [
          {
            id: "pk_aaaaaaaaaaaa",
            label: "Work laptop",
            aaguid: null,
            transports: null,
            backupEligible: false,
            backupState: false,
            createdAt: 1_700_000_000,
            lastUsedAt: null,
          },
        ],
      }),
  },
  stepUpClient: {},
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
  sessionsClient: { list: () => Promise.resolve({ sessions: fixture.rows }) },
  recoveryClient: {
    getRecoveryCodesStatus: () => Promise.resolve({ active: 10, total: 10, generatedAt: null }),
  },
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({ runPasskeyCeremony: () => {} }));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));

import { SettingsPage } from "../../src/pages/SettingsPage";

/** Relative to this file: the repository's `e2e-artifacts/`. */
const SHOTS = "../../../../e2e-artifacts/musubi-sessions";

const device = (
  id: string,
  uaLabel: string,
  signedInAt: number,
  lastUsedAt: number | null,
  isCurrent: boolean,
) => ({ id, uaLabel, signedInAt, lastUsedAt, expiresAt: at(-30, 12, 0), isCurrent });

const ROWS = [
  device("aaaa000000000001", "Chrome on macOS", at(6, 12, 59), at(0, 13, 28), true),
  device("aaaa000000000002", "Safari on iPhone", at(16, 9, 0), at(6, 12, 59), false),
  device("aaaa000000000003", "Firefox on Windows", at(2, 22, 47), at(1, 22, 47), false),
];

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

/** Settings → Security with the session rows landed, drawn at `width` in `theme`. */
async function security(width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 1000);
  fixture.rows = ROWS;
  const history = createMemoryHistory();
  history.set({ value: "/settings#security" });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/settings" component={SettingsPage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
  await waitFor(() => screen.getByRole("button", { name: "Sign out Firefox on Windows" }));
}

/** A row's words, found by its device's name. */
const rowOf = (name: string) => screen.getByText(name).closest("li")!;

beforeAll(async () => {
  // The Security tab is a lazy chunk; load it once, so each test waits only
  // for the swap.
  await import("../../src/components/SecuritySection");
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.classList.remove("dark");
});

const SCREENS = [320, 1440].flatMap((width) =>
  ["light", "dark"].map((theme) => [width, theme] as const),
);

describe.each(SCREENS)("Settings → Active sessions at %ipx, %s", (width, theme) => {
  it("dates each row in days with the time, each date on one line", async () => {
    await security(width, theme);

    const lines = [
      within(rowOf("Chrome on macOS")).getByText(/^Signed in 6 days ago at /),
      within(rowOf("Chrome on macOS")).getByText(/^Last used today at /),
      within(rowOf("Safari on iPhone")).getByText("Signed in 2 weeks ago"),
      within(rowOf("Safari on iPhone")).getByText(/^Last used 6 days ago at /),
      within(rowOf("Firefox on Windows")).getByText(/^Signed in 2 days ago at /),
      within(rowOf("Firefox on Windows")).getByText(/^Last used yesterday at /),
    ];
    // Each line as tall as one line, named by its words when one wraps.
    const heights = (lineHeight: (line: HTMLElement) => number) =>
      lines.map((line) => `${line.textContent}: ${Math.round(lineHeight(line))}px`);
    expect(heights((line) => line.getBoundingClientRect().height)).toEqual(
      heights((line) => Number.parseFloat(getComputedStyle(line).lineHeight)),
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

    const section = screen.getByRole("heading", { name: "Active sessions" }).closest("section")!;
    await page.screenshot({ element: section, path: `${SHOTS}/sessions-${width}-${theme}.png` });
  });
});
