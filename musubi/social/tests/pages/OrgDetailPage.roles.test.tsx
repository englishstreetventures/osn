// @vitest-environment happy-dom
import { OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * An organisation's actions follow the reader's own standing, as the routes
 * do: Edit for an admin, Delete for the owner, Remove on a member's row for an
 * admin and on an admin's row for the owner, never on the reader's own row,
 * and nothing while the standing is unknown. The server refuses the rest; this
 * holds the page to offering nothing it would refuse.
 */

const mocks = vi.hoisted(() => ({
  getOrg: vi.fn(),
  listMembers: vi.fn(),
  removeMember: vi.fn(),
  deleteOrg: vi.fn(),
  updateOrg: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {},
  recommendationClient: {},
  orgClient: {
    getOrg: mocks.getOrg,
    listMembers: mocks.listMembers,
    removeMember: mocks.removeMember,
    deleteOrg: mocks.deleteOrg,
    updateOrg: mocks.updateOrg,
    declineOwnershipStatus: () => Promise.reject(new Error("unused")),
    listMyOrgs: () => Promise.resolve({ organisations: [] }),
  },
}));

import { OrgDetailPage } from "../../src/pages/OrgDetailPage";

const ORG = {
  handle: "acme",
  name: "Acme",
  description: null,
  avatarUrl: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const ROSTER = {
  members: [
    { handle: "alice", displayName: "Alice", role: "admin", joinedAt: "2026-01-01T00:00:00Z" },
    { handle: "bob", displayName: "Bob", role: "admin", joinedAt: "2026-01-02T00:00:00Z" },
    { handle: "carol", displayName: "Carol", role: "member", joinedAt: "2026-01-03T00:00:00Z" },
  ],
};

/** An access token carrying `claims`, signed by nobody: the page only reads it. */
function tokenWith(claims: object): string {
  const part = (value: object) => btoa(JSON.stringify(value));
  return `${part({ alg: "none" })}.${part(claims)}.sig`;
}

/** An access token whose claims name `handle`, as the issuer's do. */
function tokenFor(handle: string): string {
  return tokenWith({ sub: `usr_${handle}`, handle });
}

const PLANTED = "PLANTED server text";

function renderAs(handle: string, accessToken = tokenFor(handle)) {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  // A fresh session object per render: the page cache clears on a new one.
  const auth = {
    session: resource({
      accessToken,
      idToken: null,
      expiresAt: Date.now() + 60_000,
      scopes: [],
    }),
    profiles: resource([]),
    activeProfileId: () => `usr_${handle}`,
  };
  const history = createMemoryHistory();
  history.set({ value: "/organisations/acme" });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={auth as any}>
      <MemoryRouter history={history}>
        <Route path="/organisations/:handle" component={OrgDetailPage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
  return history;
}

/** Presses the row's Remove, then the confirmation sheet's own Remove. */
async function removeThrough(handle: string, name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Remove @${handle}` }));
  const sheet = await screen.findByRole("dialog", { name: `Remove ${name} from Acme?` });
  fireEvent.click(within(sheet).getByRole("button", { name: "Remove" }));
}

/** The roster has landed: every member's handle is on screen. */
async function rosterShown() {
  await screen.findByRole("heading", { level: 1, name: "Acme" });
  await screen.findByText("@carol");
}

/** No dialog open, or the one there closing: happy-dom never ends a Kobalte exit. */
const sheetClosed = () => screen.queryByRole("dialog")?.hasAttribute("data-closed") ?? true;

const removable = () =>
  screen
    .queryAllByRole("button", { name: /^Remov(e|ing) @/ })
    .map((button) => button.getAttribute("aria-label"));

beforeEach(() => {
  mocks.listMembers.mockReset().mockResolvedValue(ROSTER);
  mocks.removeMember.mockReset();
  mocks.deleteOrg.mockReset();
  mocks.updateOrg.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("<OrgDetailPage /> actions by standing", () => {
  it("offers nothing to a reader who is not in it", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: null });
    renderAs("mallory");
    await rosterShown();
    expect(removable()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("offers nothing to a plain member", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "member", owner: false } });
    renderAs("carol");
    await rosterShown();
    expect(removable()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("lets an admin edit and remove members, but not admins or delete", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: false } });
    renderAs("bob");
    await rosterShown();
    expect(removable()).toEqual(["Remove @carol"]);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("lets the owner remove an admin too, never their own row, and delete", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    renderAs("alice");
    await rosterShown();
    expect(removable()).toEqual(["Remove @bob", "Remove @carol"]);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  // The owner's token names no handle, so the page cannot tell which row is
  // the reader's own: it offers no Remove at all rather than one on that row.
  it("offers the owner no Remove when the token names no handle, and still Edit and Delete", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    renderAs("alice", tokenWith({ sub: "usr_alice" }));
    await rosterShown();
    expect(removable()).toEqual([]);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  // The held row itself is the musubi-org-detail flow's "remove busy" checks;
  // a flow never has two Remove buttons at once.
  it("keeps every other row's Remove available while one request runs", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    mocks.removeMember.mockReturnValue(new Promise(() => {}));
    renderAs("alice");
    await rosterShown();
    await removeThrough("bob", "Bob");
    await screen.findByRole("button", { name: "Removing @bob" });
    await waitFor(() => expect(mocks.removeMember).toHaveBeenCalledWith("acme", "bob"));
    const other = screen.getByRole("button", { name: "Remove @carol" });
    expect(other.getAttribute("aria-disabled")).toBeNull();
  });

  // The page stays mounted when only the handle changes, so a confirmation
  // left open while Back or a link moves it would act on the next
  // organisation: it closes instead, and removes nobody.
  it("closes the removal's confirmation when the page moves to another organisation", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Remove @bob" }));
    const sheet = await screen.findByRole("dialog", { name: "Remove Bob from Acme?" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    // A press on the sheet while it leaves does nothing either: no row's
    // Remove starts its wait.
    fireEvent.click(within(sheet).getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("button", { name: "Removing @bob" })).toBeNull();
    expect(mocks.removeMember).not.toHaveBeenCalled();
  });

  // Delete reads the page's handle as it is pressed: a sheet left open while
  // the page moves would delete the organisation the owner moved to.
  it("closes Delete's confirmation when the page moves to another organisation", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    // A press on the sheet while it leaves does nothing either.
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));
    expect(mocks.deleteOrg).not.toHaveBeenCalled();
  });

  // Edit was filled from one organisation: left open while the page moves,
  // its Save would write that organisation's name onto the next.
  it("closes Edit when the page moves to another organisation, and saves nothing", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit organisation" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(mocks.updateOrg).not.toHaveBeenCalled();
  });

  // A delete already running holds the handle it started with, so its sheet
  // stays and keeps showing the wait.
  it("keeps Delete's confirmation while its delete runs and the page moves", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    mocks.deleteOrg.mockReturnValue(new Promise(() => {}));
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));
    await within(sheet).findByRole("button", { name: "Deleting…" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    expect(sheet.hasAttribute("data-closed")).toBe(false);
    expect(within(sheet).getByRole("button", { name: "Deleting…" })).toBeTruthy();
    expect(mocks.deleteOrg).toHaveBeenCalledWith("acme");
  });

  // A refused removal says so above the roster, under its heading: the
  // member's handle, then the copy map's sentence, never the server's text.
  it.each([
    [500, "internal_error", "Something went wrong on our side. Try again."],
    [429, "rate_limited", "Too many attempts. Wait a while, then try again."],
  ])("says a refused removal above the roster at %i", async (status, code, sentence) => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    mocks.removeMember.mockRejectedValue(new OrgClientError(PLANTED, status, code));
    const toastError = vi.spyOn(toast, "error");
    renderAs("alice");
    await rosterShown();
    await removeThrough("bob", "Bob");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(`Couldn't remove @bob. ${sentence}`);
    expect(alert.textContent).not.toContain(PLANTED);
    const heading = screen.getByRole("heading", { name: "Members" });
    const first = screen.getByText("@alice");
    expect(heading.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Bob stays, and so does his Remove.
    expect(screen.getByRole("button", { name: "Remove @bob" })).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });

  // A write that answers once the page has moved to another organisation
  // says nothing there: the line would sit on a page it is not about. Its
  // sheet closes, as it would have at the move.
  it("says nothing on the next organisation when a delete started on this one fails", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    let refuse!: (err: unknown) => void;
    mocks.deleteOrg.mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));
    await within(sheet).findByRole("button", { name: "Deleting…" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));

    refuse(new OrgClientError(PLANTED, 500, "internal_error"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing on the next organisation when a removal started on this one fails", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    let refuse!: (err: unknown) => void;
    const answer = new Promise((_resolve, reject) => {
      refuse = reject;
    });
    mocks.removeMember.mockReturnValue(answer);
    const history = renderAs("alice");
    await rosterShown();
    await removeThrough("bob", "Bob");
    await screen.findByRole("button", { name: "Removing @bob" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));

    refuse(new OrgClientError(PLANTED, 500, "internal_error"));
    // The page awaited the answer first, so its handler has run once this
    // later one does.
    await answer.catch(() => undefined);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Save holds its organisation's handle: one that fails once the page shows
  // another says nothing there, and its dialog closes.
  it("says nothing on the next organisation when a save started on this one fails", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    let refuse!: (err: unknown) => void;
    const answer = new Promise((_resolve, reject) => {
      refuse = reject;
    });
    mocks.updateOrg.mockReturnValue(answer);
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit organisation" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await within(dialog).findByRole("button", { name: "Saving…" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));

    refuse(new OrgClientError(PLANTED, 500, "internal_error"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // A line about this organisation's roster does not stay over the next one's.
  it("takes a removal's line away when the page moves to another organisation", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    mocks.removeMember.mockRejectedValue(new OrgClientError(PLANTED, 500, "internal_error"));
    const history = renderAs("alice");
    await rosterShown();
    await removeThrough("bob", "Bob");
    await screen.findByRole("alert");

    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
