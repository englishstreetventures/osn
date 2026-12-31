import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { deferred } from "../test-support/deferred";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

const { dropSession } = vi.hoisted(() => ({ dropSession: vi.fn() }));

vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const { authFetchMock: fetched } = await import("../test-support/mocks");
  const base = {
    authFetch: (...args: unknown[]) => fetched(...args),
    dropSession,
    logout: async () => {},
    refresh: async () => {},
    session: () => ({
      osnProfileId: "usr_owner",
      displayName: "Alex Host",
      handle: "alex",
      email: null,
      avatarUrl: null,
      expiresAt: "2099-01-01T00:00:00Z",
    }),
    sessionError: () => null,
  };
  const AuthContext = createContext<typeof base | null>(null);
  return {
    AuthContext,
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => useContext(AuthContext) ?? base,
  };
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

vi.mock("../../src/components/WeddingList", () => ({
  default: () => <div data-testid="wedding-list" />,
}));

vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: () => <div data-testid="module-shell" />,
}));

vi.mock("../../src/components/RunSheetView", () => ({
  default: () => <div data-testid="run-sheet" />,
}));

import OrganiserApp from "../../src/components/OrganiserApp";
import { keepCode, keptCode } from "../../src/lib/removal-storage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const TICKET = {
  id: "sup_1",
  reference: "CS-7K4M2Q",
  status: "answered",
  about: { page: "host/guests/list", subject: { id: "wed_a", name: "Anna & Ben" } },
  createdAt: 0,
  lastMessageAt: 1,
};

type Summary = () => Promise<Response>;

function api(summary: Summary, role = "owner") {
  authFetchMock.mockImplementation(async (input: string) => {
    const { pathname } = new URL(input);
    if (pathname === "/api/support") return summary();
    if (pathname === "/api/support/tickets") {
      return json({ tickets: [{ ...TICKET, unread: true }] });
    }
    if (pathname === "/api/support/tickets/sup_1") {
      return json({
        ticket: TICKET,
        messages: [{ id: "m1", author: "support", text: "We put it back.", createdAt: 1 }],
      });
    }
    if (pathname === "/api/organiser/weddings") {
      return json({
        weddings: [
          {
            id: "wed_a",
            slug: "a",
            displayName: "Anna & Ben",
            role,
            tier: "ivory",
            entitlements: [],
            guestCap: 100,
          },
        ],
      });
    }
    return json({ error: "not_found" }, 404);
  });
}

const open: Summary = async () => json({ on: true, unread: 1 });
const closed: Summary = async () => json({ on: false, unread: 0 });

function start(hash: string) {
  history.replaceState(null, "", `/${hash}`);
  render(() => <OrganiserApp />);
  flush();
}

const calls = (path: string) =>
  authFetchMock.mock.calls.flatMap(([url], at) =>
    new URL(String(url)).pathname === path ? [authFetchMock.mock.results[at]!.value] : [],
  );

async function heardFromSupport() {
  await waitFor(() => expect(calls("/api/support")).not.toEqual([]));
  await Promise.allSettled(calls("/api/support"));
  await new Promise((drawn) => setTimeout(drawn));
  flush();
}

async function openPalette() {
  fireEvent.click(screen.getByRole("button", { name: "Search and jump to" }));
  await screen.findByRole("option", { name: "Sign out" });
}

const comeBackLater = (minutes: number) => {
  vi.useFakeTimers({ now: epochMilliseconds() + minutes * 60_000, toFake: ["Date", "Temporal"] });
  onTestFinished(() => void vi.useRealTimers());
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("visibilitychange"));
};

const accountMenu = () => screen.getByRole("button", { name: /account menu/i });
const openMenu = () => fireEvent.pointerDown(accountMenu(), { button: 0 });

beforeAll(async () => {
  await import("../../src/components/HelpView");
  await import("../../src/components/HelpDialog");
  await import("../../src/components/CommandPalette");
});

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (work: () => void) => {
    queueMicrotask(work);
    return 1;
  });
  vi.stubGlobal("cancelIdleCallback", () => {});
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  dropSession.mockReset();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("Help in the host portal", () => {
  it.each([
    ["off", closed],
    ["not answering", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["failing", async () => json({ error: "support_unavailable" }, 503)],
  ] as const)("shows nowhere while support is %s", async (_name, summary) => {
    api(summary, "helper");
    start("#/w/wed_a/run-sheet");
    await screen.findByTestId("run-sheet");
    await heardFromSupport();
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
    expect(accountMenu().getAttribute("aria-label")).toBe("Account menu");
    openMenu();
    await screen.findByRole("menuitem", { name: "Security & passkeys" });
    expect(screen.queryByRole("menuitem", { name: /help/i })).toBeNull();
    cleanup();
    start("#/weddings");
    await openPalette();
    await heardFromSupport();
    expect(screen.queryByRole("option", { name: "Help" })).toBeNull();
  });

  it("shows nowhere until support has answered", async () => {
    const answer = deferred<Response>();
    api(() => answer.promise, "helper");
    start("#/w/wed_a/run-sheet");
    await screen.findByTestId("run-sheet");
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
    answer.resolve(await open());
    expect(await screen.findByRole("button", { name: "Help with this page" })).toBeTruthy();
  });

  it("is reached from the search, whose row is there once support is on", async () => {
    api(open);
    start("#/weddings");
    await openPalette();
    fireEvent.click(await screen.findByRole("option", { name: "Help" }));
    expect(window.location.hash).toBe("#/help");
    expect(await screen.findByRole("heading", { name: "Help" })).toBeTruthy();
  });

  it.each([
    ["to sign in when the session has ended", "AuthExpiredError", 1],
    ["nowhere when cire-api cannot be reached", "Failed to fetch", 0],
  ])("goes %s, from a press on a request", async (_name, message, times) => {
    api(open);
    start("#/help");
    const row = await screen.findByRole("button", { name: /Guests: Households/ });
    authFetchMock.mockRejectedValue(new Error(message));
    fireEvent.click(row);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't load this request.",
    );
    expect(redirectSpy).toHaveBeenCalledTimes(times);
  });

  it("leaves the Help page for the weddings when support is off", async () => {
    api(closed);
    start("#/help/sup_1");
    expect(await screen.findByTestId("wedding-list")).toBeTruthy();
    expect(window.location.hash).toBe("#/weddings");
  });

  it("opens the request an email links to, and leads from it to the list", async () => {
    vi.stubGlobal("requestIdleCallback", () => 1);
    api(open);
    start("#/help/sup_1");
    expect(await screen.findByText("We put it back.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /All requests/ }));
    expect(window.location.hash).toBe("#/help");
    fireEvent.click(await screen.findByRole("button", { name: /Guests: Households/ }));
    expect(window.location.hash).toBe("#/help/sup_1");
  });

  it("keeps an open Help page when a later read of the summary fails", async () => {
    let summary = open;
    api(() => summary());
    start("#/help/sup_1");
    await screen.findByText("We put it back.");
    summary = async () => json({}, 500);
    comeBackLater(2);
    await waitFor(() => expect(accountMenu().getAttribute("aria-label")).toBe("Account menu"));
    expect(screen.getByText("We put it back.")).toBeTruthy();
  });

  it("is reached from the account menu, which says an answer waits", async () => {
    api(open);
    start("#/weddings");
    expect(
      await screen.findByRole("button", { name: "Account menu, 1 unread answer" }),
    ).toBeTruthy();
    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Help/ }));
    expect(window.location.hash).toBe("#/help");
    expect(await screen.findByRole("heading", { name: "Help" })).toBeTruthy();
  });

  it("asks about the run sheet a helper sees, without leaving it", async () => {
    api(open, "helper");
    start("#/w/wed_a/run-sheet");
    fireEvent.click(await screen.findByRole("button", { name: "Help with this page" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for help" });
    expect(dialog.textContent).toContain("Run sheet");
    expect(dialog.textContent).toContain("Anna & Ben");
    expect(screen.getByTestId("run-sheet")).toBeTruthy();
  });

  it("keeps an open form, and its words, when a later read says support is off", async () => {
    let summary = open;
    api(() => summary(), "helper");
    start("#/w/wed_a/run-sheet");
    fireEvent.click(await screen.findByRole("button", { name: "Help with this page" }));
    const box = await screen.findByLabelText<HTMLTextAreaElement>("How can we help?");
    fireEvent.input(box, { target: { value: "Half a thought" } });
    summary = closed;
    comeBackLater(2);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Help with this page", hidden: true }),
      ).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Ask for help" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>("How can we help?").value).toBe(
      "Half a thought",
    );
  });

  describe("a message that meets another session", () => {
    async function sendMeets(error: string) {
      api(open, "helper");
      const written = vi.fn(async () => json({ error }, 401));
      vi.stubGlobal("fetch", written);
      start("#/w/wed_a/run-sheet");
      fireEvent.click(await screen.findByRole("button", { name: "Help with this page" }));
      fireEvent.input(await screen.findByLabelText("How can we help?"), {
        target: { value: "For my eyes" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(written).toHaveBeenCalledTimes(1));
      return written.mock.calls[0] as unknown as [string, RequestInit];
    }

    it("ends the page's session when it is another person's", async () => {
      keepCode("Zx9_confirmed_code");
      const [, init] = await sendMeets("other_profile");
      await waitFor(() => expect(dropSession).toHaveBeenCalledTimes(1));
      expect(keptCode()).toBeNull();
      expect(JSON.parse(String(init.body)).expectedProfile).toBe("usr_owner");
    });

    it("keeps the page, and reads nothing by itself, when the session has only ended", async () => {
      await sendMeets("unauthorised");
      await screen.findByText(/You're signed out: copy your message/);
      expect(dropSession).not.toHaveBeenCalled();
      const before = authFetchMock.mock.calls.length;
      authFetchMock.mockRejectedValue(new Error("AuthExpiredError"));
      comeBackLater(20);
      await new Promise((drawn) => setTimeout(drawn));
      expect(authFetchMock.mock.calls).toHaveLength(before);
      expect(redirectSpy).not.toHaveBeenCalled();
      expect(screen.getByLabelText<HTMLTextAreaElement>("How can we help?").value).toBe(
        "For my eyes",
      );
    });
  });

  it("asks a general question from the Help page", async () => {
    api(open);
    start("#/help");
    fireEvent.click(await screen.findByRole("button", { name: "Ask for help" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for help" });
    expect(within(dialog).getByLabelText("How can we help?")).toBeTruthy();
    expect(dialog.textContent).not.toContain("What this is about");
  });
});
