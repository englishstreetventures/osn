import { AuthExpiredError, GraphClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  sendConnectionRequest: vi.fn(),
  acceptConnection: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {
    sendConnectionRequest: mocks.sendConnectionRequest,
    acceptConnection: mocks.acceptConnection,
  },
  orgClient: {},
  recommendationClient: { search: mocks.search },
}));

import { ShellDialogsProvider } from "../../src/components/ShellDialogs";
import { SearchPage } from "../../src/pages/SearchPage";

function authedProvider(signedIn = true) {
  const asResource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: null,
      refetch: () => {},
      mutate: () => {},
    });

  return {
    sessionError: () => undefined,
    session: asResource(
      signedIn
        ? { accessToken: "tkn", idToken: null, expiresAt: epochMilliseconds() + 60_000, scopes: [] }
        : null,
    ),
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

const person = (handle: string, connectionStatus = "none") => ({
  handle,
  displayName: null,
  avatarUrl: null,
  connectionStatus,
});

const org = (handle: string, name: string, isMember = false) => ({
  handle,
  name,
  avatarUrl: null,
  isMember,
});

const PLANTED = "PLANTED server text";

function renderPage(signedIn = true) {
  return renderAt("/", [{ path: "/", component: SearchPage }], {
    wrapper: (props) => (
      <AuthContext value={authedProvider(signedIn)}>
        <ShellDialogsProvider>{props.children}</ShellDialogsProvider>
      </AuthContext>
    ),
  });
}

async function type(value: string) {
  const input = screen.getByLabelText("Search people and organisations");
  fireEvent.input(input, { target: { value } });
  await vi.advanceTimersByTimeAsync(300);
  return input;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.search.mockResolvedValue({ people: [], organisations: [] });
  mocks.sendConnectionRequest.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

describe("<SearchPage />", () => {
  it("draws /search's field as a handle field: the @ inside the box, before the input", () => {
    renderPage();
    const input = screen.getByRole("searchbox", { name: "Search people and organisations" });
    expect(input.getAttribute("placeholder")).toBe("name or handle");
    expect(input.getAttribute("autocomplete")).toBe("off");
    const at = input.previousElementSibling;
    expect(at?.textContent).toBe("@");
    expect(at?.getAttribute("aria-hidden")).toBe("true");
    expect(at?.parentElement).toBe(input.parentElement);
  });

  it.each(["@alice", "@@alice"])(
    "drops the leading @ from %s as it lands, so /search's field shows one",
    async (typed) => {
      renderPage();
      const input = (await type(typed)) as HTMLInputElement;
      expect(input.value).toBe("alice");
    },
  );

  it("prompts before searching, and searches from the first character", async () => {
    renderPage();
    expect(screen.getByText(/Start typing to find people/)).toBeDefined();
    expect(document.title).toBe("Search · Musubi");
    expect(mocks.search).not.toHaveBeenCalled();

    await type("a");
    expect(mocks.search).toHaveBeenCalledWith("a", expect.anything());
  });

  it("groups results under People and Organisations headings", async () => {
    mocks.search.mockResolvedValue({
      people: [person("alice")],
      organisations: [org("aligned", "Aligned Co")],
    });
    renderPage();
    await type("ali");

    await waitFor(() => expect(screen.getByText("People")).toBeDefined());
    expect(screen.getByText("Organisations")).toBeDefined();
    expect(screen.getByText("Aligned Co")).toBeDefined();
  });

  it("omits a section that has no results", async () => {
    mocks.search.mockResolvedValue({ people: [person("alice")], organisations: [] });
    renderPage();
    await type("ali");

    await waitFor(() => expect(screen.getByText("People")).toBeDefined());
    expect(screen.queryByText("Organisations")).toBeNull();
  });

  it("requests a longer page than the rail dropdown", async () => {
    renderPage();
    await type("ali");
    expect(mocks.search).toHaveBeenCalledWith(
      "ali",
      expect.objectContaining({ limit: 15, orgLimit: 8 }),
    );
  });

  it("keeps Accept busy, not disabled, while the accept runs", async () => {
    mocks.search.mockResolvedValue({
      people: [person("alice", "pending_received")],
      organisations: [],
    });
    mocks.acceptConnection.mockReturnValue(new Promise(() => {}));
    renderPage();
    await type("ali");

    await waitFor(() => expect(screen.getByRole("button", { name: "Accept" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await vi.advanceTimersByTimeAsync(0);

    const accepting = screen.getByRole("button", { name: "Accepting…" }) as HTMLButtonElement;
    expect(accepting.getAttribute("aria-busy")).toBe("true");
    expect(accepting.disabled).toBe(false);
    fireEvent.click(accepting);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.acceptConnection).toHaveBeenCalledTimes(1);
  });

  it("reports an empty result set", async () => {
    renderPage();
    await type("zzz");
    await waitFor(() => expect(screen.getByText(/No results for "zzz"/)).toBeDefined());
  });

  it("surfaces a failed search instead of spinning forever", async () => {
    mocks.search.mockRejectedValue(new Error("Rate limited"));
    renderPage();
    await type("ali");

    await waitFor(() => expect(screen.getByText(/Search is unavailable/)).toBeDefined());
    expect(screen.queryByText("Searching…")).toBeNull();
  });

  it("does not flip the row when the connect request fails", async () => {
    mocks.search.mockResolvedValue({ people: [person("alice")], organisations: [] });
    mocks.sendConnectionRequest.mockRejectedValue(new Error("boom"));
    renderPage();
    await type("ali");

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    fireEvent.click(screen.getByText("Connect"));
    await vi.advanceTimersByTimeAsync(0);

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    expect(screen.queryByText("Requested")).toBeNull();
  });

  it("links an organisation to its handle-addressed detail page", async () => {
    mocks.search.mockResolvedValue({ people: [], organisations: [org("acme", "Acme Inc")] });
    renderPage();
    await type("acme");

    await waitFor(() => expect(screen.getByRole("link")).toBeDefined());
    expect(screen.getByRole("link").getAttribute("href")).toBe("/organisations/acme");
  });

  it("asks a signed-out visitor to sign in rather than showing a dead input", async () => {
    renderPage(false);
    expect(screen.getByText(/Sign in to search/)).toBeDefined();
    expect(screen.queryByLabelText("Search people and organisations")).toBeNull();
  });

  it.each([
    [
      "connect",
      "none",
      "Connect",
      "Couldn't send a request to @alice.",
      () => mocks.sendConnectionRequest,
    ],
    [
      "accept",
      "pending_received",
      "Accept",
      "Couldn't accept @alice's request.",
      () => mocks.acceptConnection,
    ],
  ] as const)(
    "says a refused %s above the results, in the copy map's words",
    async (_n, status, label, lead, call) => {
      mocks.search.mockResolvedValue({ people: [person("alice", status)], organisations: [] });
      const toastError = vi.spyOn(toast, "error");
      renderPage();
      await type("ali");
      await waitFor(() => expect(screen.getByRole("button", { name: label })).toBeDefined());

      for (const [err, sentence] of [
        [
          new GraphClientError(PLANTED, 500, "internal_error"),
          "Something went wrong on our side. Try again.",
        ],
        [
          new GraphClientError(PLANTED, 429, "rate_limited"),
          "Too many attempts. Wait a while, then try again.",
        ],
        [new AuthExpiredError({}), "Your session has ended. Sign in again."],
      ] as const) {
        call().mockRejectedValueOnce(err);
        fireEvent.click(screen.getByRole("button", { name: label }));
        expect(screen.queryByRole("alert")).toBeNull();
        await vi.advanceTimersByTimeAsync(0);
        const alert = screen.getByRole("alert");
        expect(alert.textContent).toContain(`${lead} ${sentence}`);
        expect(alert.textContent).not.toContain(PLANTED);
        const row = screen.getByText("@alice");
        expect(alert.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      expect(toastError).not.toHaveBeenCalled();
    },
  );
});
