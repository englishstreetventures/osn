import { AuthContext } from "@osn/client/solid";
import { Temporal } from "@shared/temporal";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

const NOW = Temporal.PlainDateTime.from("2026-11-30T13:30").toZonedDateTime(
  Temporal.Now.timeZoneId(),
);
const at = (daysAgo: number, hour: number, minute: number) =>
  Math.floor(
    NOW.subtract({ days: daysAgo }).withPlainTime({ hour, minute }).epochMilliseconds / 1000,
  );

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
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource([]),
    maxProfiles: () => 5,
    mainProfileId: () => null,
    activeProfileId: () => null,
  };
}

async function security(width: number, theme: string) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  await page.viewport(width, 1000);
  fixture.rows = ROWS;
  renderAt("/settings#security", [{ path: "/settings", component: SettingsPage }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={authValue() as any}>{props.children}</AuthContext>
    ),
  });
  await waitFor(() => screen.getByRole("button", { name: "Sign out Firefox on Windows" }));
}

const rowOf = (name: string) => screen.getByText(name).closest("li")!;

beforeAll(async () => {
  await import("../../src/components/SecuritySection");
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW.epochMilliseconds);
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
