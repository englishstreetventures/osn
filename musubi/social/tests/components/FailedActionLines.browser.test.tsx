import { GraphClientError, OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

/**
 * Where a failed action's line sits (DESIGN.md §Empty states and failed
 * loads, A failed action), read off the rendered page in Chromium: a row
 * action's line 16px over its list (Connections), and a sheet's 12px under
 * its words and 16px over its buttons (an organisation's Delete). One case
 * per placement, at a phone's width and a desktop's.
 *
 * The factory is written literally: the shared-factory idiom in
 * `test-support/` does not resolve in the browser project.
 */

const mocks = vi.hoisted(() => ({
  listConnections: vi.fn(),
  listPendingRequests: vi.fn(),
  acceptConnection: vi.fn(),
  getOrg: vi.fn(),
  listMembers: vi.fn(),
  deleteOrg: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    listConnections: mocks.listConnections,
    listPendingRequests: mocks.listPendingRequests,
    acceptConnection: mocks.acceptConnection,
  },
  recommendationClient: {},
  orgClient: {
    getOrg: mocks.getOrg,
    listMembers: mocks.listMembers,
    deleteOrg: mocks.deleteOrg,
    declineOwnershipStatus: () => Promise.reject(new Error("unused")),
    listMyOrgs: () => Promise.resolve({ organisations: [] }),
  },
}));

import { ConnectionsPage } from "../../src/pages/ConnectionsPage";
import { OrgDetailPage } from "../../src/pages/OrgDetailPage";

/** A signed-in reader: a fresh session object per render, so the page cache starts empty. */
function auth() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  const claims = btoa(JSON.stringify({ sub: "usr_alice", handle: "alice" }));
  return {
    session: resource({
      accessToken: `e30.${claims}.sig`,
      idToken: null,
      expiresAt: Date.now() + 60_000,
      scopes: [],
    }),
    profiles: resource([]),
    activeProfileId: () => "usr_alice",
  };
}

function renderAt(path: string, route: () => ReturnType<typeof Route>) {
  const history = createMemoryHistory();
  history.set({ value: path });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the pages read
    <AuthContext.Provider value={auth() as any}>
      <MemoryRouter history={history}>{route()}</MemoryRouter>
    </AuthContext.Provider>
  ));
}

/** No dialog left on the page, its closing included. */
const noDialog = () => waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

afterEach(async () => {
  await noDialog().catch(() => undefined);
  cleanup();
  vi.clearAllMocks();
});

const WIDTHS = [
  [390, 844],
  [1440, 900],
] as const;

describe("a failed action's line", () => {
  it.each(WIDTHS)("sits 16px over a row action's list at %ipx", async (width, height) => {
    await page.viewport(width, height);
    const carol = {
      handle: "carol",
      displayName: "Carol Smith",
      requestedAt: "2026-11-28T10:00:00Z",
    };
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listPendingRequests.mockResolvedValue({ pending: [carol] });
    mocks.acceptConnection.mockRejectedValue(new GraphClientError("PLANTED", 429, "rate_limited"));
    renderAt("/", () => <Route path="/" component={ConnectionsPage} />);
    await userEvent.click(await screen.findByRole("button", { name: "Pending" }));
    await screen.findByText("Carol Smith");
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    const line = await screen.findByRole("alert");
    const list = line.nextElementSibling!;
    expect(list.contains(screen.getByText("Carol Smith"))).toBe(true);
    const gap = list.getBoundingClientRect().top - line.getBoundingClientRect().bottom;
    expect(Math.abs(gap - 16)).toBeLessThanOrEqual(0.5);
  });

  it.each(WIDTHS)(
    "sits 12px under a sheet's words and 16px over its buttons at %ipx",
    async (width, height) => {
      await page.viewport(width, height);
      mocks.getOrg.mockResolvedValue({
        organisation: {
          handle: "acme",
          name: "Acme",
          description: null,
          avatarUrl: null,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
        caller: { role: "admin", owner: true },
      });
      mocks.listMembers.mockResolvedValue({ members: [] });
      mocks.deleteOrg.mockRejectedValue(new OrgClientError("PLANTED", 500, "internal_error"));
      renderAt("/organisations/acme", () => (
        <Route path="/organisations/:handle" component={OrgDetailPage} />
      ));
      await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
      const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
      await userEvent.click(within(sheet).getByRole("button", { name: "Delete" }));

      const line = await within(sheet).findByRole("alert");
      const words = within(sheet).getByText("This cannot be undone.").getBoundingClientRect();
      const body = line.parentElement!;
      const footer = body.nextElementSibling!.getBoundingClientRect();
      const box = line.getBoundingClientRect();
      expect(Math.abs(box.top - words.bottom - 12)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(footer.top - box.bottom - 16)).toBeLessThanOrEqual(0.5);

      await userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    },
  );
});
