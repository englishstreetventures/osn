import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

/**
 * The step-up sheet as each of Settings' callers opens it, in a real browser:
 * Security's passkey add, rename and removal, the authenticator's add and
 * removal, recovery codes, Account's data download, and the security-events
 * banner's Acknowledge. Each opens the real sheet (`osn/auth-ui/DESIGN.md`
 * §8), described by the caller's own line, with its title and line inside the
 * sheet and nothing scrolling sideways at 320px and 768px, and no browser
 * dialog asked first. A passkey's removal goes through to the end: the
 * warning, the passkey, and the row gone. Shots in
 * `e2e-artifacts/musubi-step-up/`.
 *
 * The deletion window's Keep, the account's deletion and an app's request
 * open the same sheet from their own browser tests (`DeletionWindow.browser`,
 * `DeleteAccountPage.browser`, `ConfirmRequestPage.browser`), whose harnesses
 * they need.
 */

const fixture = vi.hoisted(() => ({
  passkeys: [] as { id: string; label: string }[],
  // Whether the account has an authenticator app; the Security tab offers
  // Remove, or Add, by it.
  enrolled: true,
  codes: 10,
  // Lets the passkey factor answer, so a step-up hands over its token.
  stepUp: false,
  deleted: [] as string[],
}));

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: {
    list: () =>
      Promise.resolve({
        passkeys: fixture.passkeys.map(({ id, label }) => ({
          id,
          label,
          aaguid: null,
          transports: null,
          backupEligible: false,
          backupState: false,
          createdAt: 1_700_000_000,
          lastUsedAt: 1_700_005_000,
        })),
      }),
    delete: ({ id }: { id: string }) => {
      fixture.deleted.push(id);
      fixture.passkeys = fixture.passkeys.filter((p) => p.id !== id);
      return Promise.resolve({ success: true });
    },
  },
  // The passkey's begin never answers unless `stepUp` lets it, so each sheet
  // stays as it opened.
  stepUpClient: {
    passkeyBegin: () =>
      fixture.stepUp ? Promise.resolve({ options: { challenge: "abc" } }) : new Promise(() => {}),
    passkeyComplete: () => Promise.resolve({ token: "stpup_x", expiresIn: 300 }),
  },
  // Every field of `TotpStatus`: the row formats `createdAt` and `lastUsedAt`.
  totpClient: {
    status: () =>
      Promise.resolve(
        fixture.enrolled
          ? { enrolled: true, label: null, createdAt: 1_700_000_000, lastUsedAt: null }
          : { enrolled: false, label: null, createdAt: null, lastUsedAt: null },
      ),
  },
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
    getRecoveryCodesStatus: () =>
      Promise.resolve({ active: fixture.codes, total: fixture.codes, generatedAt: null }),
  },
  securityEventsClient: {
    list: () =>
      Promise.resolve({
        events: [
          {
            id: "sev_1",
            kind: "recovery_code_consume",
            createdAt: 1_700_000_000,
            uaLabel: "Firefox on macOS",
            ipHash: null,
          },
        ],
      }),
  },
  accountClient: {},
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({
  runPasskeyCeremony: () => Promise.resolve({ id: "cred", rawId: "cred" }),
}));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));

import SecurityEventsBannerMount from "../../src/components/SecurityEventsBannerMount";
import { SettingsPage } from "../../src/pages/SettingsPage";
import { description, expectCallerSheet, watchBrowserDialogs } from "../test-support/step-up-walk";

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "prof_1", handle: "alice" }))}.signature`;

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

/** Settings at `tab`, drawn. */
function renderSettings(tab: "security" | "account") {
  const history = createMemoryHistory();
  history.set({ value: `/settings#${tab}` });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/settings" component={SettingsPage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
}

/** Presses the button named `name` once it is drawn and free. */
async function press(name: string) {
  const button = await waitFor(() => {
    const found = screen.getByRole("button", { name });
    expect(found.getAttribute("aria-disabled")).toBeNull();
    return found;
  });
  await userEvent.click(button);
}

interface Caller {
  name: string;
  /** Draws the caller and presses what opens its sheet. */
  open: () => Promise<void>;
  title: string;
  line: string;
}

const CALLERS: Caller[] = [
  {
    name: "passkey-add",
    open: async () => {
      renderSettings("security");
      await press("Add a passkey");
    },
    title: "Confirm it's you",
    line: "To add a passkey, confirm it's you.",
  },
  {
    name: "passkey-rename",
    open: async () => {
      renderSettings("security");
      await press("Rename Work laptop");
      const field = await waitFor(() => screen.getByRole("textbox", { name: "Passkey name" }));
      await userEvent.clear(field);
      await userEvent.type(field, "Laptop");
      await press("Save");
    },
    title: "Confirm it's you",
    line: "To rename Work laptop, confirm it's you.",
  },
  {
    name: "passkey-remove",
    open: async () => {
      renderSettings("security");
      await press("Remove Work laptop");
    },
    title: "Remove Work laptop?",
    line: "You'll need another credential to sign in. Confirm it's you to remove it.",
  },
  {
    name: "authenticator-add",
    open: async () => {
      fixture.enrolled = false;
      renderSettings("security");
      await press("Add an authenticator app");
    },
    title: "Confirm it's you",
    line: "To add an authenticator app, confirm it's you.",
  },
  {
    name: "authenticator-remove",
    open: async () => {
      renderSettings("security");
      await press("Remove Authenticator app");
    },
    title: "Remove Authenticator app?",
    line: "You'll lose it as a way back into your account. Confirm it's you to remove it.",
  },
  {
    name: "recovery-codes",
    open: async () => {
      fixture.codes = 0;
      renderSettings("security");
      await press("Generate recovery codes");
    },
    title: "Confirm it's you",
    line: "To generate recovery codes, confirm it's you.",
  },
  {
    name: "data-download",
    open: async () => {
      renderSettings("account");
      await press("Download my data");
    },
    title: "Confirm it's you",
    line: "To download your data, confirm it's you.",
  },
  {
    name: "security-alerts",
    open: async () => {
      render(() => <SecurityEventsBannerMount />);
      await press("Acknowledge");
    },
    title: "Confirm it's you",
    line: "To acknowledge these alerts, confirm it's you.",
  },
];

beforeAll(async () => {
  // The Security tab is a lazy chunk; load it before the first test waits on it.
  await import("../../src/components/SecuritySection");
});

beforeEach(() => {
  fixture.passkeys = [
    { id: "pk_aaaaaaaaaaaa", label: "Work laptop" },
    { id: "pk_bbbbbbbbbbbb", label: "Phone" },
  ];
  fixture.enrolled = true;
  fixture.codes = 10;
  fixture.stepUp = false;
  fixture.deleted = [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the step-up sheet from each of Settings' callers", () => {
  for (const [width, height] of [
    [320, 720],
    [768, 1024],
  ] as const) {
    for (const caller of CALLERS) {
      it(`${caller.name} at ${width}px: the caller's line, inside the sheet`, async () => {
        await page.viewport(width, height);
        const dialogs = watchBrowserDialogs();
        await caller.open();
        const sheet = await waitFor(() => screen.getByRole("dialog", { name: caller.title }));
        // The caller's line, through the sheet's `aria-describedby`; the rest in the helper.
        expect(description(sheet)).toBe(caller.line);
        await expectCallerSheet(sheet, caller.line, caller.name, dialogs);
      });
    }
  }
});

// A name a person typed, with no space to break at: the title and the
// rename's line carry it, and must hold it inside a 320px sheet.
describe("a passkey named with no space to break at, at 320px", () => {
  const LONG = "WorkLaptopOfTheGreaterMetropolitanArea42";

  it("its removal's title stays inside the sheet", async () => {
    await page.viewport(320, 720);
    fixture.passkeys[0]!.label = LONG;
    const dialogs = watchBrowserDialogs();
    renderSettings("security");
    await press(`Remove ${LONG}`);
    const sheet = await waitFor(() => screen.getByRole("dialog", { name: `Remove ${LONG}?` }));
    const line = "You'll need another credential to sign in. Confirm it's you to remove it.";
    expect(description(sheet)).toBe(line);
    await expectCallerSheet(sheet, line, "passkey-remove-long-name", dialogs);
  });

  it("its rename's line stays inside the sheet", async () => {
    await page.viewport(320, 720);
    fixture.passkeys[0]!.label = LONG;
    const dialogs = watchBrowserDialogs();
    renderSettings("security");
    await press(`Rename ${LONG}`);
    const field = await waitFor(() => screen.getByRole("textbox", { name: "Passkey name" }));
    await userEvent.clear(field);
    await userEvent.type(field, "Laptop");
    await press("Save");
    const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Confirm it's you" }));
    const line = `To rename ${LONG}, confirm it's you.`;
    expect(description(sheet)).toBe(line);
    await expectCallerSheet(sheet, line, "passkey-rename-long-name", dialogs);
  });
});

describe("removing a passkey", () => {
  it("asks in the step-up sheet, with its warning, and never through a browser dialog", async () => {
    await page.viewport(390, 844);
    fixture.stepUp = true;
    const dialogs = watchBrowserDialogs();
    renderSettings("security");
    await press("Remove Work laptop");
    const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Remove Work laptop?" }));
    expect(description(sheet)).toBe(
      "You'll need another credential to sign in. Confirm it's you to remove it.",
    );
    expect(fixture.deleted).toEqual([]);
    await userEvent.click(within(sheet).getByRole("button", { name: "Use passkey" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove Work laptop" })).toBeNull(),
    );
    expect(fixture.deleted).toEqual(["pk_aaaaaaaaaaaa"]);
    expect(screen.getByRole("button", { name: "Remove Phone" })).toBeTruthy();
    for (const asked of dialogs) expect(asked).not.toHaveBeenCalled();
  });
});
