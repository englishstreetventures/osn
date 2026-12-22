import { AuthExpiredError, GraphClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listConnections: vi.fn(),
  listPendingRequests: vi.fn(),
  listSentRequests: vi.fn(),
  listBlocks: vi.fn(),
  removeConnection: vi.fn(),
  acceptConnection: vi.fn(),
  rejectConnection: vi.fn(),
  unblockProfile: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: mocks,
  orgClient: {},
  recommendationClient: {},
}));

import { ConnectionsPage } from "../../src/pages/ConnectionsPage";

const REQUESTED_AT = "2026-12-10T12:00:00.000Z";

function authedProvider() {
  const session = {
    accessToken: "tkn",
    idToken: null,
    expiresAt: epochMilliseconds() + 60_000,
    scopes: [],
  };
  const authValue = {
    sessionError: () => undefined,
    session: Object.assign(() => session, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: session,
      refetch: () => {},
      mutate: () => {},
    }),
    profiles: Object.assign(() => [], {
      state: "ready",
      loading: false,
      error: undefined,
      latest: null,
      refetch: () => {},
      mutate: () => {},
    }),
    activeProfileId: () => "usr_1",
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("unused")),
    createProfile: () => Promise.reject(new Error("unused")),
    deleteProfile: () => Promise.resolve(),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required for this test
  return authValue as any;
}

async function renderConnectionsPage() {
  mocks.listConnections.mockResolvedValue({
    connections: [{ handle: "bob", displayName: "Bob Jones" }],
  });
  mocks.listPendingRequests.mockResolvedValue({ pending: [] });
  mocks.listSentRequests.mockResolvedValue({ sent: [] });
  mocks.listBlocks.mockResolvedValue({ blocks: [] });
  mocks.removeConnection.mockResolvedValue(undefined);

  const result = render(() => (
    <AuthContext value={authedProvider()}>
      <ConnectionsPage />
    </AuthContext>
  ));
  await screen.findByText("Bob Jones");
  return result;
}

let noMotion: HTMLStyleElement | undefined;
beforeEach(() => {
  noMotion = document.createElement("style");
  noMotion.textContent = "* { animation-name: none; }";
  document.head.append(noMotion);
});

afterEach(() => {
  noMotion?.remove();
  vi.restoreAllMocks();
  cleanup();
  vi.clearAllMocks();
});

describe("<ConnectionsPage /> — remove friend confirmation", () => {
  it("opens a confirmation dialog and does not call the API when clicking Remove on a row", async () => {
    await renderConnectionsPage();
    expect(document.title).toBe("Connections · Musubi");

    const rowRemove = screen.getByText("Remove");
    fireEvent.click(rowRemove);

    const title = await screen.findByText(/Remove Bob Jones as a friend\?/);
    expect(title).toBeDefined();

    expect(screen.getByText("You can always add them again later.")).toBeDefined();

    expect(mocks.removeConnection).not.toHaveBeenCalled();
  });

  it("cancelling the dialog closes it and still does not call the API", async () => {
    await renderConnectionsPage();

    fireEvent.click(screen.getByText("Remove"));
    await screen.findByText(/Remove Bob Jones as a friend\?/);

    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() => expect(screen.queryByText(/Remove Bob Jones as a friend\?/)).toBeNull());

    fireEvent.click(screen.getAllByText("Remove")[0]!);
    await screen.findByText(/Remove Bob Jones as a friend\?/);
    const removeButtons = screen.getAllByText("Remove");
    fireEvent.click(removeButtons[removeButtons.length - 1]);
    await waitFor(() => expect(mocks.removeConnection).toHaveBeenCalled());
    expect(mocks.removeConnection).toHaveBeenCalledTimes(1);
  });

  it("confirming the dialog invokes graphClient.removeConnection exactly once with the correct handle", async () => {
    await renderConnectionsPage();

    fireEvent.click(screen.getByText("Remove"));
    await screen.findByText(/Remove Bob Jones as a friend\?/);

    const removeButtons = screen.getAllByText("Remove");
    const confirmButton = removeButtons[removeButtons.length - 1];
    fireEvent.click(confirmButton);

    await waitFor(() => expect(mocks.removeConnection).toHaveBeenCalledTimes(1));
    expect(mocks.removeConnection).toHaveBeenCalledWith("bob");
  });
});

describe("<ConnectionsPage /> — sent requests", () => {
  it("shows outgoing requests under the Sent tab and cancels via removeConnection", async () => {
    await renderConnectionsPage();
    mocks.listSentRequests.mockResolvedValue({
      sent: [{ handle: "carol", displayName: "Carol Smith", requestedAt: REQUESTED_AT }],
    });

    fireEvent.click(screen.getByText("Sent"));
    await screen.findByText("Carol Smith");

    fireEvent.click(screen.getByText("Cancel"));

    await waitFor(() => expect(mocks.removeConnection).toHaveBeenCalledTimes(1));
    expect(mocks.removeConnection).toHaveBeenCalledWith("carol");
  });

  it.each(["Pending", "Sent"])(
    "says the day of a request under %s, and keeps the row when its time is malformed",
    async (tab) => {
      await renderConnectionsPage();
      const rows = [
        { handle: "carol", displayName: "Carol Smith", requestedAt: REQUESTED_AT },
        { handle: "dan", displayName: "Dan Lee", requestedAt: "soon" },
      ];
      if (tab === "Pending") mocks.listPendingRequests.mockResolvedValue({ pending: rows });
      else mocks.listSentRequests.mockResolvedValue({ sent: rows });
      fireEvent.click(screen.getByText(tab));
      await screen.findByText("Carol Smith");
      const day = new Intl.DateTimeFormat().format(1_796_904_000_000);
      expect(screen.getByText(`Requested ${day}`)).toBeTruthy();
      expect(screen.getByText("Requested Invalid Date")).toBeTruthy();
      expect(screen.getByText("Dan Lee")).toBeTruthy();
    },
  );

  it("shows an empty state when there are no outgoing requests", async () => {
    await renderConnectionsPage();

    fireEvent.click(screen.getByText("Sent"));
    const emptyState = await screen.findByText("No outgoing connection requests.");
    expect(emptyState).toBeDefined();
  });
});

describe("<ConnectionsPage /> — a row the list read in flight removes", () => {
  it("Accept waits for the read and sends nothing for a request that has gone", async () => {
    mocks.listPendingRequests.mockResolvedValueOnce({
      pending: [{ handle: "bob", displayName: "Bob Jones", requestedAt: REQUESTED_AT }],
    });
    await renderConnectionsPage();
    fireEvent.click(screen.getByText("Pending"));
    await screen.findByText("Bob Jones");

    let answer!: (value: unknown) => void;
    mocks.listPendingRequests.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fireEvent.click(screen.getByText("All"));
    fireEvent.click(screen.getByText("Pending"));
    expect(screen.getByText("Bob Jones")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("button", { name: "Accepting…" })).toBeTruthy();
    answer({ pending: [] });
    await screen.findByText("No pending connection requests.");
    expect(mocks.acceptConnection).not.toHaveBeenCalled();
  });
});

const PLANTED = "PLANTED server text";
const SERVER = "Something went wrong on our side. Try again.";
const WAIT = "Too many attempts. Wait a while, then try again.";

const FAILURES = [
  ["a server error", 500, "internal_error", SERVER],
  ["a rate limit", 429, "rate_limited", WAIT],
] as const;

const CAROL = {
  handle: "carol",
  displayName: "Carol Smith",
  requestedAt: REQUESTED_AT,
};

const ACTIONS = [
  {
    name: "remove",
    tab: "All",
    call: () => mocks.removeConnection,
    lead: "Couldn't remove @carol.",
    press: async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    },
  },
  {
    name: "accept",
    tab: "Pending",
    call: () => mocks.acceptConnection,
    lead: "Couldn't accept @carol's request.",
    press: async () => fireEvent.click(screen.getByRole("button", { name: "Accept" })),
  },
  {
    name: "decline",
    tab: "Pending",
    call: () => mocks.rejectConnection,
    lead: "Couldn't decline @carol's request.",
    press: async () => fireEvent.click(screen.getByRole("button", { name: "Decline" })),
  },
  {
    name: "cancel",
    tab: "Sent",
    call: () => mocks.removeConnection,
    lead: "Couldn't cancel your request to @carol.",
    press: async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
  },
  {
    name: "unblock",
    tab: "Blocked",
    call: () => mocks.unblockProfile,
    lead: "Couldn't unblock @carol.",
    press: async () => fireEvent.click(screen.getByRole("button", { name: "Unblock" })),
  },
] as const;

async function renderWithCarol() {
  await renderConnectionsPage();
  mocks.listConnections.mockResolvedValue({ connections: [CAROL] });
  mocks.listPendingRequests.mockResolvedValue({ pending: [CAROL] });
  mocks.listSentRequests.mockResolvedValue({ sent: [CAROL] });
  mocks.listBlocks.mockResolvedValue({ blocks: [{ handle: "carol", displayName: null }] });
}

async function openTab(tab: string) {
  if (tab === "All") fireEvent.click(screen.getByRole("button", { name: "Pending" }));
  fireEvent.click(screen.getByRole("button", { name: tab }));
  await screen.findByText(tab === "Blocked" ? "@carol" : "Carol Smith");
}

describe("<ConnectionsPage /> — a refused row action", () => {
  describe.each(ACTIONS)("$name", (action) => {
    it.each(FAILURES)(
      "says so above the list for %s, without the server's text",
      async (_name, status, code, sentence) => {
        const toastError = vi.spyOn(toast, "error");
        await renderWithCarol();
        action.call().mockRejectedValue(new GraphClientError(PLANTED, status, code));
        await openTab(action.tab);
        await action.press();

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain(`${action.lead} ${sentence}`);
        expect(alert.textContent).not.toContain(PLANTED);
        const row = screen.getByText(action.tab === "Blocked" ? "@carol" : "Carol Smith");
        expect(alert.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(toastError).not.toHaveBeenCalled();
      },
    );
  });

  it("words an ended session as the copy map's sentence", async () => {
    await renderWithCarol();
    mocks.acceptConnection.mockRejectedValue(new AuthExpiredError({}));
    await openTab("Pending");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't accept @carol's request. Your session has ended. Sign in again.",
    );
  });

  it("takes the line away when the tab changes", async () => {
    await renderWithCarol();
    mocks.acceptConnection.mockRejectedValue(new GraphClientError(PLANTED, 500, "internal_error"));
    await openTab("Pending");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Sent" }));
    await screen.findByText("Carol Smith");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing on another tab when a refusal answers after the tab changed", async () => {
    await renderWithCarol();
    let refuse!: (err: unknown) => void;
    const answer = new Promise((_resolve, reject) => {
      refuse = reject;
    });
    mocks.acceptConnection.mockReturnValue(answer);
    await openTab("Pending");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(mocks.acceptConnection).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Sent" }));
    await screen.findByText("Carol Smith");
    refuse(new GraphClientError(PLANTED, 500, "internal_error"));
    await answer.catch(() => undefined);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears the line as the next action starts", async () => {
    await renderWithCarol();
    mocks.acceptConnection.mockRejectedValueOnce(
      new GraphClientError(PLANTED, 500, "internal_error"),
    );
    mocks.acceptConnection.mockReturnValueOnce(new Promise(() => {}));
    await openTab("Pending");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("<ConnectionsPage /> — unblock", () => {
  it("takes the row off Blocked at once, without reading the list again", async () => {
    await renderConnectionsPage();
    mocks.listBlocks.mockResolvedValue({ blocks: [{ handle: "carol", displayName: null }] });
    mocks.unblockProfile.mockResolvedValue(undefined);

    fireEvent.click(screen.getByText("Blocked"));
    await screen.findByText("@carol");
    const reads = mocks.listBlocks.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Unblock" }));

    await screen.findByText("You haven't blocked anyone.");
    expect(screen.queryByText("@carol")).toBeNull();
    expect(mocks.unblockProfile).toHaveBeenCalledWith("carol");
    expect(mocks.listBlocks.mock.calls.length).toBe(reads);
  });
});

describe("<ConnectionsPage /> — no connections yet", () => {
  it("links Discover from the empty note", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listPendingRequests.mockResolvedValue({ pending: [] });
    mocks.listSentRequests.mockResolvedValue({ sent: [] });
    mocks.listBlocks.mockResolvedValue({ blocks: [] });
    renderAt("/", [
      {
        path: "/",
        component: () => (
          <AuthContext value={authedProvider()}>
            <ConnectionsPage />
          </AuthContext>
        ),
      },
    ]);
    const link = await screen.findByRole("link", { name: "Discover" });
    expect(link.getAttribute("href")).toBe("/discover");
    expect(link.parentElement?.textContent).toBe(
      "No connections yet. Discover people to connect with.",
    );
    expect(link.closest("output")).toBeNull();
    expect(link.parentElement?.querySelector("output")?.textContent).toBe("No connections yet.");
  });
});
