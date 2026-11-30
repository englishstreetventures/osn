// @vitest-environment happy-dom
import { OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The decline block the "you now own" email links to (`?decline=1`): shown
 * only on that link and only when the server says this caller may decline,
 * so a link sent to anyone else shows no claim that they own it; Decline
 * passes the organisation on or deletes it and goes back to the list, and a
 * refusal says it can no longer be declined, in place of the card. Delete asks
 * first, in the app's dialog.
 */

const mocks = vi.hoisted(() => ({
  getOrg: vi.fn(),
  listMembers: vi.fn(),
  declineOwnership: vi.fn(),
  declineOwnershipStatus: vi.fn(),
  deleteOrg: vi.fn(),
  updateOrg: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {},
  recommendationClient: {},
  orgClient: {
    getOrg: mocks.getOrg,
    listMembers: mocks.listMembers,
    declineOwnership: mocks.declineOwnership,
    declineOwnershipStatus: mocks.declineOwnershipStatus,
    deleteOrg: mocks.deleteOrg,
    updateOrg: mocks.updateOrg,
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

/** A fresh session object per render: the page cache clears on a new one. */
function authValue() {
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
    session: resource({
      accessToken: "tkn",
      idToken: null,
      expiresAt: Date.now() + 60_000,
      scopes: [],
    }),
    profiles: resource([]),
    activeProfileId: () => "usr_1",
  };
}

function renderOrg(path: string) {
  const history = createMemoryHistory();
  history.set({ value: path });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/organisations/:handle" component={OrgDetailPage} />
        <Route path="/organisations" component={() => <p>Organisations list</p>} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
  return history;
}

beforeEach(() => {
  // The owner: Delete is the owner's alone.
  mocks.getOrg
    .mockReset()
    .mockResolvedValue({ organisation: ORG, caller: { role: "admin", owner: true } });
  mocks.listMembers.mockReset().mockResolvedValue({ members: [] });
  mocks.declineOwnership.mockReset();
  mocks.deleteOrg.mockReset();
  mocks.updateOrg.mockReset();
  mocks.declineOwnershipStatus
    .mockReset()
    .mockResolvedValue({ declineUntil: "2026-12-16T12:00:00.000Z" });
  vi.spyOn(toast, "success");
  vi.spyOn(toast, "error");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("<OrgDetailPage /> decline", () => {
  it("offers Decline only on the email's link", async () => {
    renderOrg("/organisations/acme");
    await screen.findByRole("heading", { name: "Acme" });
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(mocks.declineOwnershipStatus).not.toHaveBeenCalled();
  });

  it("says the day the owner may decline it before", async () => {
    // A decline is refused from the instant on, so "until <day>" would offer
    // the rest of that day: the line ends at the day's start instead.
    renderOrg("/organisations/acme?decline=1");
    await screen.findByRole("button", { name: "Decline" });
    expect(mocks.declineOwnershipStatus).toHaveBeenCalledWith("acme");
    const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(
      Date.parse("2026-12-16T12:00:00.000Z"),
    );
    expect(screen.getByText(new RegExp(`You can decline it before ${day}\\.`))).toBeTruthy();
  });

  it.each([
    [403, "not_owner"],
    [409, "not_declinable"],
  ])("claims nothing on the link when the server refuses at %i", async (status, code) => {
    mocks.declineOwnershipStatus.mockRejectedValue(new OrgClientError("refused", status, code));
    renderOrg("/organisations/acme?decline=1");
    expect(
      await screen.findByText(/You can no longer decline this organisation here\./),
    ).toBeTruthy();
    expect(screen.queryByText(/passed to you/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it("declines, says where it went, and goes back to the list", async () => {
    mocks.declineOwnership.mockResolvedValue({ outcome: "passed" });
    const history = renderOrg("/organisations/acme?decline=1");
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() => expect(history.get()).toBe("/organisations"));
    expect(mocks.declineOwnership).toHaveBeenCalledWith("acme");
    expect(toast.success).toHaveBeenCalledWith("Organisation passed on");
  });

  it.each([
    [403, "not_owner"],
    [409, "not_declinable"],
  ])("says it can no longer be declined when refused at %i", async (status, code) => {
    mocks.declineOwnership.mockRejectedValue(new OrgClientError("refused", status, code));
    const history = renderOrg("/organisations/acme?decline=1");
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    const line = await screen.findByText(/You can no longer decline this organisation here\./);
    expect(line.closest("[role='alert']")).not.toBeNull();
    // The card gives way: no "until" above a line that says otherwise.
    expect(screen.queryByText(/passed to you/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(history.get()).toBe("/organisations/acme?decline=1");
  });
});

describe("<OrgDetailPage /> delete", () => {
  it("asks first in the app's dialog, and Cancel deletes nothing", async () => {
    renderOrg("/organisations/acme");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocks.deleteOrg).not.toHaveBeenCalled();
  });

  it("deletes from the dialog's Delete, and goes back to the list", async () => {
    mocks.deleteOrg.mockResolvedValue(undefined);
    const history = renderOrg("/organisations/acme");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(mocks.deleteOrg).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(history.get()).toBe("/organisations"));
    expect(mocks.deleteOrg).toHaveBeenCalledWith("acme");
  });
});

const PLANTED = "PLANTED server text";
const SERVER = "Something went wrong on our side. Try again.";
const WAIT = "Too many attempts. Wait a while, then try again.";

/** Asserts `alert` reads `line`, not the server's text, sits before `action`, and no toast said it. */
function expectLine(alert: HTMLElement, line: string, action: HTMLElement) {
  expect(toast.error).not.toHaveBeenCalled();
  expect(alert.textContent).toContain(line);
  expect(alert.textContent).not.toContain(PLANTED);
  expect(alert.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

// Each refusal is a line above the action it follows, in the copy map's
// words: never the server's own text, and never a toast.
describe("<OrgDetailPage /> a refused write", () => {
  it.each([
    [500, "internal_error", SERVER],
    [429, "rate_limited", WAIT],
  ])(
    "keeps Delete's sheet open with the line above its buttons at %i",
    async (status, code, sentence) => {
      mocks.deleteOrg.mockRejectedValue(new OrgClientError(PLANTED, status, code));
      const history = renderOrg("/organisations/acme");
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
      const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
      fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));

      const alert = await within(sheet).findByRole("alert");
      expectLine(
        alert,
        `Couldn't delete the organisation. ${sentence}`,
        within(sheet).getByRole("button", { name: "Delete" }),
      );
      expect(sheet.hasAttribute("data-closed")).toBe(false);
      expect(history.get()).toBe("/organisations/acme");
    },
  );

  it.each([
    [400, "invalid_request", "Check the details you entered and try again."],
    [500, "internal_error", SERVER],
    [429, "rate_limited", WAIT],
  ])("keeps Edit open with the line above its buttons at %i", async (status, code, sentence) => {
    mocks.updateOrg.mockRejectedValue(new OrgClientError(PLANTED, status, code));
    renderOrg("/organisations/acme");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit organisation" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    const alert = await within(dialog).findByRole("alert");
    expectLine(
      alert,
      `Couldn't save the organisation. ${sentence}`,
      within(dialog).getByRole("button", { name: "Save" }),
    );
    expect(dialog.hasAttribute("data-closed")).toBe(false);
  });

  it.each([
    [500, "internal_error", SERVER],
    [429, "rate_limited", WAIT],
  ])(
    "says a refused Decline in its card, above the button, at %i",
    async (status, code, sentence) => {
      mocks.declineOwnership.mockRejectedValue(new OrgClientError(PLANTED, status, code));
      const history = renderOrg("/organisations/acme?decline=1");
      fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

      const alert = await screen.findByRole("alert");
      const decline = screen.getByRole("button", { name: "Decline" });
      expectLine(alert, `Couldn't decline the organisation. ${sentence}`, decline);
      // In the card: the card's heading and the line share its box.
      const card = screen.getByRole("heading", {
        name: "This organisation passed to you",
      }).parentElement!;
      expect(card.contains(alert)).toBe(true);
      expect(history.get()).toBe("/organisations/acme?decline=1");
    },
  );

  it("clears Delete's line as its sheet opens again", async () => {
    mocks.deleteOrg.mockRejectedValue(new OrgClientError(PLANTED, 500, "internal_error"));
    renderOrg("/organisations/acme");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const sheet = await screen.findByRole("dialog", { name: "Delete this organisation?" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));
    await within(sheet).findByRole("alert");
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sheet.hasAttribute("data-closed")).toBe(true));

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    const again = await waitFor(() => {
      const open = screen
        .getAllByRole("dialog", { name: "Delete this organisation?" })
        .find((d) => !d.hasAttribute("data-closed"));
      expect(open).toBeTruthy();
      return open!;
    });
    expect(within(again).queryByRole("alert")).toBeNull();
  });

  it("clears Edit's line as it opens again", async () => {
    mocks.updateOrg.mockRejectedValue(new OrgClientError(PLANTED, 500, "internal_error"));
    renderOrg("/organisations/acme");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit organisation" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog.hasAttribute("data-closed")).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const again = await waitFor(() => {
      const open = screen
        .getAllByRole("dialog", { name: "Edit organisation" })
        .find((d) => !d.hasAttribute("data-closed"));
      expect(open).toBeTruthy();
      return open!;
    });
    expect(within(again).queryByRole("alert")).toBeNull();
  });

  // Decline holds the handle it was pressed on: a refusal once the page shows
  // another organisation says nothing there, and a line already up goes.
  it("says nothing on the next organisation when a Decline started on this one fails", async () => {
    let refuse!: (err: unknown) => void;
    const answer = new Promise((_resolve, reject) => {
      refuse = reject;
    });
    mocks.declineOwnership.mockReturnValue(answer);
    const history = renderOrg("/organisations/acme?decline=1");
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    await screen.findByRole("button", { name: "Declining…" });
    history.set({ value: "/organisations/other?decline=1" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));

    refuse(new OrgClientError(PLANTED, 500, "internal_error"));
    await answer.catch(() => undefined);
    // The next organisation's card is up, and no line in it.
    await screen.findByRole("button", { name: "Decline" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes Decline's line away when the page moves to another organisation", async () => {
    mocks.declineOwnership.mockRejectedValue(new OrgClientError(PLANTED, 500, "internal_error"));
    const history = renderOrg("/organisations/acme?decline=1");
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    await screen.findByRole("alert");

    history.set({ value: "/organisations/other?decline=1" });
    await waitFor(() => expect(mocks.getOrg).toHaveBeenCalledWith("other"));
    // The card hides while the next organisation's standing loads: wait for
    // it to come back before reading the line.
    await waitFor(() => expect(mocks.declineOwnershipStatus).toHaveBeenCalledWith("other"));
    await screen.findByRole("button", { name: "Decline" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
