import { OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function tokenWith(claims: object): string {
  const part = (value: object) => btoa(JSON.stringify(value));
  return `${part({ alg: "none" })}.${part(claims)}.sig`;
}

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
  const auth = {
    sessionError: () => undefined,
    session: resource({
      accessToken,
      idToken: null,
      expiresAt: epochMilliseconds() + 60_000,
      scopes: [],
    }),
    profiles: resource([]),
    activeProfileId: () => `usr_${handle}`,
  };
  const { history } = renderAt(
    "/organisations/acme",
    [{ path: "/organisations/:handle", component: OrgDetailPage }],
    {
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
        <AuthContext value={auth as any}>{props.children}</AuthContext>
      ),
    },
  );
  return history;
}

async function removeThrough(handle: string, name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Remove @${handle}` }));
  const sheet = await screen.findByRole("dialog", { name: `Remove ${name} from Acme?` });
  fireEvent.click(within(sheet).getByRole("button", { name: "Remove", hidden: true }));
}

async function rosterShown() {
  await screen.findByRole("heading", { level: 1, name: "Acme" });
  await screen.findByText("@carol");
}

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

  it("offers the owner no Remove when the token names no handle, and still Edit and Delete", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    renderAs("alice", tokenWith({ sub: "usr_alice" }));
    await rosterShown();
    expect(removable()).toEqual([]);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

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

  it("closes the removal's confirmation when the page moves to another organisation", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Remove @bob" }));
    const sheet = await screen.findByRole("dialog", { name: "Remove Bob from Acme?" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    fireEvent.click(within(sheet).getByRole("button", { name: "Remove", hidden: true }));
    expect(screen.queryByRole("button", { name: "Removing @bob" })).toBeNull();
    expect(mocks.removeMember).not.toHaveBeenCalled();
  });

  it("closes Delete's confirmation when the page moves to another organisation", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete", hidden: true }));
    expect(mocks.deleteOrg).not.toHaveBeenCalled();
  });

  it("closes Edit when the page moves to another organisation, and saves nothing", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit organisation" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save", hidden: true }));
    expect(mocks.updateOrg).not.toHaveBeenCalled();
  });

  it("keeps Delete's confirmation while its delete runs and the page moves", async () => {
    mocks.getOrg.mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
    mocks.deleteOrg.mockReturnValue(new Promise(() => {}));
    const history = renderAs("alice");
    await rosterShown();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete", hidden: true }));
    await within(sheet).findByRole("button", { name: "Deleting…" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    expect(sheet.hasAttribute("data-closed")).toBe(false);
    expect(within(sheet).getByRole("button", { name: "Deleting…" })).toBeTruthy();
    expect(mocks.deleteOrg).toHaveBeenCalledWith("acme");
  });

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
    expect(screen.getByRole("button", { name: "Remove @bob" })).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });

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
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete", hidden: true }));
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
    await answer.catch(() => undefined);
    expect(screen.queryByRole("alert")).toBeNull();
  });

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
    fireEvent.click(within(dialog).getByRole("button", { name: "Save", hidden: true }));
    await within(dialog).findByRole("button", { name: "Saving…" });
    history.set({ value: "/organisations/other" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));

    refuse(new OrgClientError(PLANTED, 500, "internal_error"));
    await waitFor(() => expect(sheetClosed()).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });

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
