import { AuthContext } from "@osn/client/solid";
import { cleanup, render, screen } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/components/SecuritySection", () => ({ default: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  registrationClient: { checkHandle: () => Promise.resolve(true) },
  connectionsClient: {
    list: () =>
      Promise.resolve({
        connections: [
          {
            clientId: "client_1",
            clientName: "Pulse",
            logoUrl: null,
            profileId: "usr_alice",
            scope: "openid",
            grantedAt: 1_700_000_000,
            manageDataUrl: null,
          },
        ],
      }),
    revoke: () => Promise.resolve(),
  },
  accountClient: {},
  stepUpClient: {},
  totpClient: {},
}));

import type { JSX } from "@solidjs/web";

import { PrivacyPage } from "../../src/pages/PrivacyPage";
import { SettingsPage } from "../../src/pages/SettingsPage";
import { TermsPage } from "../../src/pages/TermsPage";

type Tab = "account" | "apps";

const CONTROLS: Record<string, { tab: Tab; find: () => Promise<HTMLElement> }> = {
  "download a copy of your data": {
    tab: "account",
    find: () => screen.findByRole("button", { name: "Download my data" }),
  },
  "disconnect an app": {
    tab: "apps",
    find: () => screen.findByRole("button", { name: /^Revoke / }),
  },
  "delete your account": {
    tab: "account",
    find: () => screen.findByRole("link", { name: "Delete account…" }),
  },
};

const KNOWN_SENTENCES: { words: RegExp; action: string }[] = [
  { words: /Turning an app off in Settings under Connected apps/, action: "disconnect an app" },
  { words: /you can do yourself in Settings — /, action: "the list" },
  {
    words: /turn any app off at any time in Settings under Connected apps/,
    action: "disconnect an app",
  },
  { words: /You can delete your account at any time from Settings/, action: "delete your account" },
];

function pageText(Page: () => JSX.Element): string {
  const { container, unmount } = render(() => <Page />);
  const text = (container.textContent ?? "").replace(/\s+/g, " ");
  unmount();
  return text;
}

function settingsSentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter((sentence) => /\bSettings\b/.test(sentence));
}

function selfServiceItems(text: string): string[] {
  const list = text.match(/you can do yourself in Settings — ([^.]+)\./);
  if (!list) throw new Error("the notice has no list of things to do in Settings");
  return list[1].split(/,\s*(?:or\s+|and\s+)?/).map((item) => item.trim());
}

const ACCESS_TOKEN = `header.${btoa(JSON.stringify({ sub: "usr_alice" }))}.signature`;

function renderSettings(tab: Tab) {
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
  const auth = {
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource([]),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: () => null,
  };
  renderAt(`/settings#${tab}`, [{ path: "/settings", component: SettingsPage }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext Settings reads
      <AuthContext value={auth as any}>{props.children}</AuthContext>
    ),
  });
}

beforeAll(async () => {
  await import("../../src/components/ConnectedAppsSection");
});

afterEach(() => cleanup());

describe("what the privacy notice and the terms say can be done in Settings", () => {
  it.each([
    ["the privacy notice", PrivacyPage],
    ["the terms", TermsPage],
  ])("%s names Settings only in sentences this file checks", (_name, Page) => {
    const unknown = settingsSentences(pageText(Page)).filter(
      (sentence) => !KNOWN_SENTENCES.some((known) => known.words.test(sentence)),
    );
    expect(unknown).toEqual([]);
  });

  it("matches each of those sentences to an action with a control", () => {
    const unmatched = KNOWN_SENTENCES.filter(
      (known) => known.action !== "the list" && !(known.action in CONTROLS),
    );
    expect(unmatched).toEqual([]);
  });

  it("the privacy notice lists only actions that have a control in Settings", () => {
    const items = selfServiceItems(pageText(PrivacyPage));
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((item) => !(item in CONTROLS))).toEqual([]);
  });

  it.each(Object.keys(CONTROLS))("finds the control for “%s” on its tab", async (item) => {
    const control = CONTROLS[item];
    renderSettings(control.tab);
    const element = await control.find();
    expect(element.hasAttribute("disabled")).toBe(false);
  });
});

describe("Settings' Connected apps tab", () => {
  it("says what Revoke does for the one profile its row is for", async () => {
    renderSettings("apps");
    await screen.findByRole("button", { name: "Revoke Pulse" });
    expect(
      screen.getByText(
        "Apps your profiles have signed in to. Revoking removes an app's access to that profile until you next sign in there with it.",
      ),
    ).toBeTruthy();
  });
});
