import { AuthContext } from "@osn/client/solid";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/lib/authClients", () => ({
  registrationClient: { checkHandle: vi.fn() },
}));
vi.mock("../../src/components/SecuritySection", () => ({
  default: () => <div data-testid="security-section" />,
}));
vi.mock("../../src/components/ConnectedAppsSection", () => ({
  ConnectedAppsSection: () => <div data-testid="apps-section" />,
}));

import { SettingsPage } from "../../src/pages/SettingsPage";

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

function renderSettings(initialPath: string) {
  const { history } = renderAt(initialPath, [{ path: "/settings", component: SettingsPage }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={authValue() as any}>{props.children}</AuthContext>
    ),
  });
  return history;
}

afterEach(() => cleanup());

describe("<SettingsPage /> tabs", () => {
  it("opens Profile when the URL names no tab", () => {
    renderSettings("/settings");
    expect(screen.getByText("Handles cannot be changed.")).toBeTruthy();
    expect(screen.queryByTestId("security-section")).toBeNull();
    expect(document.title).toBe("Settings · Musubi");
  });

  it("falls back to Profile for a fragment that names no tab", () => {
    renderSettings("/settings#nonsense");
    expect(screen.getByText("Handles cannot be changed.")).toBeTruthy();
  });

  it("switches tab on a click, and writes the fragment", async () => {
    const history = renderSettings("/settings");
    screen.getByRole("button", { name: "Security" }).click();

    expect(await screen.findByTestId("security-section")).toBeTruthy();
    await waitFor(() => expect(history.get()).toContain("#security"));
  });

  it("switches tab when a link lands on /settings#security while Settings is open", async () => {
    const history = renderSettings("/settings#profile");
    expect(screen.getByText("Handles cannot be changed.")).toBeTruthy();

    history.set({ value: "/settings#security" });

    expect(await screen.findByTestId("security-section")).toBeTruthy();
  });
});
