import { GraphClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listConnections: vi.fn(),
  listPendingRequests: vi.fn(),
  listSentRequests: vi.fn(),
  listBlocks: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: mocks,
  orgClient: {},
  recommendationClient: {},
}));

import { PageErrorBoundary } from "../../src/components/PageErrorBoundary";
import { bindScope } from "../../src/lib/page-cache";
import { ConnectionsPage } from "../../src/pages/ConnectionsPage";

const session = {
  accessToken: "tkn",
  idToken: null,
  expiresAt: epochMilliseconds() + 60_000,
  scopes: [],
};

function signedIn() {
  const ready = <T,>(value: T) =>
    Object.assign(() => value, { state: "ready", loading: false, error: undefined, latest: value });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page reads the session and the active profile alone
  return {
    sessionError: () => undefined,
    session: ready(session),
    profiles: ready([]),
    activeProfileId: () => "usr_1",
  } as any;
}

afterEach(() => {
  cleanup();
  bindScope(null);
  vi.clearAllMocks();
});

describe("<PageErrorBoundary />", () => {
  it("reads a failed page's rows again on Try again, and draws the page once they land", async () => {
    mocks.listConnections
      .mockRejectedValueOnce(new GraphClientError("Internal error", 500, "internal_error"))
      .mockResolvedValue({ connections: [{ handle: "bob", displayName: "Bob Jones" }] });

    const { history } = renderAt(
      "/connections",
      [
        { path: "/connections", component: ConnectionsPage },
        { path: "/elsewhere", component: () => <p>Another page</p> },
      ],
      {
        root: (props) => <PageErrorBoundary>{props.children}</PageErrorBoundary>,
        wrapper: (props) => <AuthContext value={signedIn()}>{props.children}</AuthContext>,
      },
    );
    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("This page didn't load.");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Bob Jones")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(mocks.listConnections).toHaveBeenCalledTimes(2);

    history.set({ value: "/elsewhere" });
    expect(await screen.findByText("Another page")).toBeTruthy();
    expect(screen.queryByText("Bob Jones")).toBeNull();
  });
});
