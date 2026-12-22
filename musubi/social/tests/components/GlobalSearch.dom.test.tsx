import { GraphClientError } from "@osn/client";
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

import { GlobalSearch } from "../../src/components/GlobalSearch";

const person = (handle: string, connectionStatus = "none", displayName: string | null = null) => ({
  handle,
  displayName,
  avatarUrl: null,
  connectionStatus,
});

const org = (handle: string, name: string, isMember = false) => ({
  handle,
  name,
  avatarUrl: null,
  isMember,
});

const results = (
  people: ReturnType<typeof person>[] = [],
  organisations: ReturnType<typeof org>[] = [],
) => ({ people, organisations });

function renderSearch() {
  return renderAt("/", [
    { path: "/", component: () => <GlobalSearch /> },
    { path: "/organisations/:handle", component: () => <p>org detail</p> },
  ]);
}

async function type(value: string) {
  const input = screen.getByRole("combobox");
  fireEvent.input(input, { target: { value } });
  await vi.advanceTimersByTimeAsync(300);
  return input;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.search.mockResolvedValue(results());
  mocks.sendConnectionRequest.mockResolvedValue({ ok: true });
  mocks.acceptConnection.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

describe("<GlobalSearch />", () => {
  it("draws the rail's combobox as a handle field: the @ inside the box, before the input", () => {
    renderSearch();
    const input = screen.getByRole("combobox", { name: "Search people and organisations" });
    expect(input.getAttribute("placeholder")).toBe("name or handle");
    expect(input.getAttribute("type")).toBe("search");
    expect(input.getAttribute("autocomplete")).toBe("off");
    const at = input.previousElementSibling;
    expect(at?.textContent).toBe("@");
    expect(at?.getAttribute("aria-hidden")).toBe("true");
    expect(at?.parentElement).toBe(input.parentElement);
  });

  it.each(["@alice", "@@alice"])(
    "drops the leading @ from %s as it lands, so the rail's field shows one",
    async (typed) => {
      renderSearch();
      const input = (await type(typed)) as HTMLInputElement;
      expect(input.value).toBe("alice");
    },
  );

  it("debounces so a burst of keystrokes issues a single request", async () => {
    renderSearch();
    const input = screen.getByRole("combobox");
    for (const value of ["al", "ali", "alic", "alice"]) {
      fireEvent.input(input, { target: { value } });
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.advanceTimersByTimeAsync(300);

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith("alice", expect.objectContaining({ limit: 6 }));
  });

  it("puts no operable control inside a listbox option", async () => {
    mocks.search.mockResolvedValue(results([person("alice")], [org("aligned", "Aligned Co")]));
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    for (const option of screen.getAllByRole("option")) {
      expect(option.querySelector("button, a")).toBeNull();
    }
  });

  it("names each option after what activating it will do", async () => {
    mocks.search.mockResolvedValue(
      results([person("alice", "pending_received", "Alice A")], [org("acme", "Acme Inc", true)]),
    );
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    const [personOption, orgOption] = screen.getAllByRole("option");
    expect(personOption!.getAttribute("aria-label")).toBe(
      "Alice A, @alice, accept connection request",
    );
    expect(orgOption!.getAttribute("aria-label")).toBe(
      "Acme Inc, @acme, member, open organisation",
    );
  });

  it("marks an organisation the caller already belongs to", async () => {
    mocks.search.mockResolvedValue(results([], [org("acme", "Acme Inc", true)]));
    renderSearch();
    await type("acme");

    await waitFor(() => expect(screen.getByText("Member")).toBeDefined());
  });

  it("accepts instead of connecting when they asked first", async () => {
    mocks.search.mockResolvedValue(results([person("alice", "pending_received")]));
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getByText("Accept")).toBeDefined());
    fireEvent.click(screen.getByRole("option"));
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.acceptConnection).toHaveBeenCalledWith("alice");
    expect(mocks.sendConnectionRequest).not.toHaveBeenCalled();
  });

  it("does not flip the row when the connect request fails", async () => {
    mocks.search.mockResolvedValue(results([person("alice")]));
    mocks.sendConnectionRequest.mockRejectedValue(new Error("boom"));
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    fireEvent.click(screen.getByRole("option"));
    await vi.advanceTimersByTimeAsync(0);

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    expect(screen.queryByText("Requested")).toBeNull();
  });

  it("says a refused connect in the panel, outside the listbox, and drops it on close", async () => {
    mocks.search.mockResolvedValue(results([person("alice")]));
    mocks.sendConnectionRequest.mockRejectedValue(
      new GraphClientError("PLANTED server text", 429, "rate_limited"),
    );
    renderSearch();
    const input = await type("ali");

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    fireEvent.click(screen.getByRole("option"));
    await vi.advanceTimersByTimeAsync(0);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't send a request to @alice. Too many attempts. Wait a while, then try again.",
    );
    expect(alert.textContent).not.toContain("PLANTED");
    expect(alert.closest('[role="listbox"]')).toBeNull();
    const listbox = screen.getByRole("listbox");
    expect(listbox.parentElement?.contains(alert)).toBe(true);
    expect(alert.compareDocumentPosition(listbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.focusIn(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing on reopening for a refusal that answered after the panel closed", async () => {
    mocks.search.mockResolvedValue(results([person("alice")]));
    let refuse!: (err: unknown) => void;
    const answer = new Promise((_resolve, reject) => {
      refuse = reject;
    });
    mocks.sendConnectionRequest.mockReturnValue(answer);
    renderSearch();
    const input = await type("ali");

    await waitFor(() => expect(screen.getByText("Connect")).toBeDefined());
    fireEvent.click(screen.getByRole("option"));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.sendConnectionRequest).toHaveBeenCalledWith("alice");
    fireEvent.keyDown(input, { key: "Escape" });

    refuse(new GraphClientError("PLANTED server text", 500, "internal_error"));
    await answer.catch(() => undefined);
    fireEvent.focusIn(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("surfaces a failed search instead of spinning forever", async () => {
    mocks.search.mockRejectedValue(new Error("Rate limited"));
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getByText(/Search is unavailable/)).toBeDefined());
    expect(screen.queryByText("Searching…")).toBeNull();
  });

  it("shows a non-actionable label for results already connected or requested", async () => {
    mocks.search.mockResolvedValue(
      results([person("alice", "connected"), person("alicia", "pending_sent")]),
    );
    renderSearch();
    await type("ali");

    await waitFor(() => expect(screen.getByText("Connected")).toBeDefined());
    expect(screen.getByText("Requested")).toBeDefined();
    expect(screen.queryByText("Connect")).toBeNull();
  });

  it("moves the active option with the arrow keys and acts on Enter", async () => {
    mocks.search.mockResolvedValue(results([person("alice"), person("alicia")]));
    renderSearch();
    const input = await type("ali");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("global-search-option-1");

    fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.sendConnectionRequest).toHaveBeenCalledWith("alicia");
  });

  it("walks past the people section into organisations with the arrow keys", async () => {
    mocks.search.mockResolvedValue(results([person("alice")], [org("acme", "Acme Inc")]));
    renderSearch();
    const input = await type("a");
    fireEvent.input(input, { target: { value: "ac" } });
    await vi.advanceTimersByTimeAsync(300);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe("global-search-option-1");

    fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.sendConnectionRequest).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("org detail")).toBeDefined());
  });

  it("wraps to the last option on ArrowUp from an inactive field", async () => {
    mocks.search.mockResolvedValue(results([person("alice"), person("alicia"), person("alina")]));
    renderSearch();
    const input = await type("ali");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe("global-search-option-2");
  });

  it("closes the listbox on Escape", async () => {
    mocks.search.mockResolvedValue(results([person("alice")]));
    renderSearch();
    const input = await type("ali");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("option")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("reports an empty result set instead of leaving the panel blank", async () => {
    mocks.search.mockResolvedValue(results());
    renderSearch();
    await type("zzz");

    await waitFor(() => expect(screen.getByText(/No results for "zzz"/)).toBeDefined());
  });
});
