import { AuthExpiredError, GraphClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  suggestConnections: vi.fn(),
  sendConnectionRequest: vi.fn(),
  acceptConnection: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    sendConnectionRequest: mocks.sendConnectionRequest,
    acceptConnection: mocks.acceptConnection,
  },
  orgClient: {},
  recommendationClient: {
    suggestConnections: mocks.suggestConnections,
  },
}));

import { DiscoverPage } from "../../src/pages/DiscoverPage";

function authedProvider() {
  const asResource = <T,>(value: T) =>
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
    session: asResource({
      accessToken: "tkn",
      idToken: null,
      expiresAt: epochMilliseconds() + 60_000,
      scopes: [],
    }),
    profiles: asResource([]),
    activeProfileId: () => "usr_1",
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("unused")),
    createProfile: () => Promise.reject(new Error("unused")),
    deleteProfile: () => Promise.resolve(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required for this test
  } as any;
}

const suggestion = (overrides: Record<string, unknown>) => ({
  handle: "bob",
  displayName: null,
  avatarUrl: null,
  mutualCount: 0,
  reason: "shared_organisation",
  sharedOrganisation: null,
  ...overrides,
});

function renderDiscover(auth = authedProvider()) {
  return renderAt("/", [{ path: "/", component: DiscoverPage }], {
    wrapper: (props) => <AuthContext value={auth}>{props.children}</AuthContext>,
  });
}

beforeEach(() => {
  mocks.suggestConnections.mockResolvedValue({ suggestions: [] });
  mocks.sendConnectionRequest.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  vi.clearAllMocks();
});

describe("<DiscoverPage />", () => {
  it("explains a friends-of-friends suggestion with its mutual count", async () => {
    mocks.suggestConnections.mockResolvedValue({
      suggestions: [suggestion({ reason: "mutual_connections", mutualCount: 3 })],
    });
    renderDiscover();
    expect(await screen.findByText("3 mutual connections")).toBeDefined();
    expect(document.title).toBe("Discover · Musubi");
  });

  it("singularises a lone mutual connection", async () => {
    mocks.suggestConnections.mockResolvedValue({
      suggestions: [suggestion({ reason: "mutual_connections", mutualCount: 1 })],
    });
    renderDiscover();
    expect(await screen.findByText("1 mutual connection")).toBeDefined();
  });

  it("names the shared organisation for a cold-start suggestion", async () => {
    mocks.suggestConnections.mockResolvedValue({
      suggestions: [
        suggestion({
          reason: "shared_organisation",
          sharedOrganisation: { handle: "acme", name: "Acme Inc" },
        }),
      ],
    });
    renderDiscover();
    expect(await screen.findByText("Also in Acme Inc")).toBeDefined();
  });

  it("points an empty suggestion list at search rather than a dead end", async () => {
    renderDiscover();
    const link = await screen.findByText("Search for someone");
    expect(link.getAttribute("href")).toBe("/search");
    expect(link.parentElement?.textContent).toBe(
      "No suggestions yet. Search for someone, or join an organisation to find people you already share one with.",
    );
    expect(link.closest("output")).toBeNull();
    expect(link.parentElement?.querySelector("output")?.textContent).toBe("No suggestions yet.");
  });
});

const PLANTED = "PLANTED server text";

describe("<DiscoverPage /> — a refused Connect", () => {
  it.each([
    [
      "a server error",
      new GraphClientError(PLANTED, 500, "internal_error"),
      "Something went wrong on our side. Try again.",
    ],
    [
      "a rate limit",
      new GraphClientError(PLANTED, 429, "rate_limited"),
      "Too many attempts. Wait a while, then try again.",
    ],
    ["an ended session", new AuthExpiredError({}), "Your session has ended. Sign in again."],
  ])("says so above the cards for %s, without the server's text", async (_name, err, sentence) => {
    mocks.suggestConnections.mockResolvedValue({
      suggestions: [suggestion({ reason: "mutual_connections", mutualCount: 2 })],
    });
    mocks.sendConnectionRequest.mockRejectedValue(err);
    const toastError = vi.spyOn(toast, "error");
    renderDiscover();
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(`Couldn't send a request to @bob. ${sentence}`);
    expect(alert.textContent).not.toContain(PLANTED);
    const card = screen.getByText("@bob");
    expect(alert.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("clears the line as the next Connect starts", async () => {
    mocks.suggestConnections.mockResolvedValue({
      suggestions: [suggestion({ reason: "mutual_connections", mutualCount: 2 })],
    });
    mocks.sendConnectionRequest
      .mockRejectedValueOnce(new GraphClientError(PLANTED, 500, "internal_error"))
      .mockReturnValueOnce(new Promise(() => {}));
    renderDiscover();
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("<DiscoverPage /> — a card the read in flight removes", () => {
  it("Connect waits for the read and sends no request for a card that has gone", async () => {
    const auth = authedProvider();
    mocks.suggestConnections.mockResolvedValueOnce({
      suggestions: [suggestion({ reason: "mutual_connections", mutualCount: 2 })],
    });
    const first = renderDiscover(auth);
    await screen.findByText("Connect");
    first.unmount();

    let answer!: (value: unknown) => void;
    mocks.suggestConnections.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderDiscover(auth);
    fireEvent.click(screen.getByText("Connect"));
    expect(await screen.findByText("Sending…")).toBeDefined();
    answer({ suggestions: [] });
    await screen.findByText("Search for someone");
    expect(mocks.sendConnectionRequest).not.toHaveBeenCalled();
  });
});
