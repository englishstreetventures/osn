import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => new Set<string>());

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
  return {
    ...actual,
    AuthProvider: (props: { children?: unknown }) => (
      <actual.AuthContext
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
        value={
          {
            sessionError: () => undefined,
            session: resource({
              accessToken: "not-a-jwt",
              expiresAt: epochMilliseconds() + 60_000,
            }),
            profiles: resource(null),
            profilesError: () => undefined,
            activeProfileId: () => "usr_alice",
            pendingDeletion: () => false,
          } as any
        }
      >
        {props.children as never}
      </actual.AuthContext>
    ),
  };
});
vi.mock("../src/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("../src/components/MobileChrome", () => ({ MobileChrome: () => null }));
vi.mock("../src/components/ShellNotices", () => ({ ShellNotices: () => null }));
vi.mock("../src/components/AccountBanners", () => ({ AccountBanners: () => null }));
vi.mock("../src/components/ShellDialogSet", () => ({ ShellDialogSet: () => null }));
vi.mock("../src/components/DeletionWindow", () => ({ default: () => null }));

vi.mock("../src/pages/ConnectionsPage", () => {
  loaded.add("ConnectionsPage");
  return { ConnectionsPage: () => null, preloadConnections: () => {} };
});
vi.mock("../src/pages/SearchPage", () => {
  loaded.add("SearchPage");
  return { SearchPage: () => null };
});
vi.mock("../src/pages/DiscoverPage", () => {
  loaded.add("DiscoverPage");
  return { DiscoverPage: () => null, preloadDiscover: () => {} };
});
vi.mock("../src/pages/OrganisationsPage", () => {
  loaded.add("OrganisationsPage");
  return { OrganisationsPage: () => null, preloadOrganisations: () => {} };
});
vi.mock("../src/pages/OrgDetailPage", () => {
  loaded.add("OrgDetailPage");
  return { OrgDetailPage: () => null, preloadOrganisation: () => {} };
});
vi.mock("../src/pages/SettingsPage", () => {
  loaded.add("SettingsPage");
  return { SettingsPage: () => null };
});
vi.mock("../src/pages/DeleteAccountPage", () => {
  loaded.add("DeleteAccountPage");
  return { DeleteAccountPage: () => null };
});
vi.mock("../src/pages/ConfirmRequestPage", () => {
  loaded.add("ConfirmRequestPage");
  return { ConfirmRequestPage: () => null };
});
vi.mock("../src/pages/AuthorizePage", () => {
  loaded.add("AuthorizePage");
  return { AuthorizePage: () => null };
});
vi.mock("../src/pages/VerifyEmailLinkPage", () => {
  loaded.add("VerifyEmailLinkPage");
  return { VerifyEmailLinkPage: () => null };
});
vi.mock("../src/pages/PrivacyPage", () => {
  loaded.add("PrivacyPage");
  return { PrivacyPage: () => null };
});
vi.mock("../src/pages/TermsPage", () => {
  loaded.add("TermsPage");
  return { TermsPage: () => null };
});

import App from "../src/App";

const ROUTES: ReadonlyArray<readonly [path: string, page: string]> = [
  ["/", "ConnectionsPage"],
  ["/connections", "ConnectionsPage"],
  ["/search", "SearchPage"],
  ["/discover", "DiscoverPage"],
  ["/organisations", "OrganisationsPage"],
  ["/organisations/acme", "OrgDetailPage"],
  ["/settings", "SettingsPage"],
  ["/settings/delete-account", "DeleteAccountPage"],
  ["/confirm/req_1", "ConfirmRequestPage"],
  ["/authorize", "AuthorizePage"],
  ["/verify/req_1", "VerifyEmailLinkPage"],
  ["/privacy", "PrivacyPage"],
  ["/terms", "TermsPage"],
];

const links: HTMLAnchorElement[] = [];

beforeEach(() => {
  window.history.replaceState(null, "", "/nope");
});

afterEach(() => {
  for (const link of links.splice(0)) link.remove();
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the route table", () => {
  it("loads each route's page code when a link to it takes focus, before any click", async () => {
    render(() => <App />);
    expect([...loaded]).toEqual([]);

    for (const [path] of ROUTES) {
      const link = document.createElement("a");
      link.href = path;
      link.textContent = path;
      document.body.append(link);
      links.push(link);
      link.focus();
    }

    const pages = [...new Set(ROUTES.map(([, page]) => page))].toSorted();
    await vi.waitFor(() => expect([...loaded].toSorted()).toEqual(pages));
    expect(window.location.pathname).toBe("/nope");
  });
});
