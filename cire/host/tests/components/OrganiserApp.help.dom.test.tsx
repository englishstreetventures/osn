import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const { authFetchMock: fetched } = await import("../test-support/mocks");
  const base = {
    authFetch: (...args: unknown[]) => fetched(...args),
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

const accountMenu = () => screen.getByRole("button", { name: /account menu/i });
const openMenu = () => fireEvent.pointerDown(accountMenu(), { button: 0 });

beforeAll(async () => {
  await import("../../src/components/HelpView");
  await import("../../src/components/HelpDialog");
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
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("Help in the host portal", () => {
  it.each([
    ["off", closed],
    ["not answering", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["failing", async () => json({ error: "support_unavailable" }, 503)],
    ["not known yet", () => new Promise<Response>(() => {})],
  ] as const)("shows nowhere while support is %s", async (_name, summary) => {
    api(summary, "helper");
    start("#/w/wed_a/run-sheet");
    await screen.findByTestId("run-sheet");
    await expect(
      screen.findByRole("button", { name: "Help with this page" }, { timeout: 200 }),
    ).rejects.toThrow(/Unable to find role="button"/);
    expect(authFetchMock.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringMatching(/\/api\/support\?as=host$/),
    );
    expect(accountMenu().getAttribute("aria-label")).toBe("Account menu");
    openMenu();
    await screen.findByRole("menuitem", { name: "Security & passkeys" });
    expect(screen.queryByRole("menuitem", { name: /help/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
  });

  it.each([
    ["to sign in when the session has ended", "AuthExpiredError", 1],
    ["nowhere when the API cannot be reached", "Failed to fetch", 0],
  ])("goes %s, once it opens a request", async (_name, message, times) => {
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
    vi.useFakeTimers({ now: epochMilliseconds() + 120_000, toFake: ["Date", "Temporal"] });
    onTestFinished(() => void vi.useRealTimers());
    window.dispatchEvent(new Event("focus"));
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

  it("asks a general question from the Help page", async () => {
    api(open);
    start("#/help");
    fireEvent.click(await screen.findByRole("button", { name: "Ask for help" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for help" });
    expect(within(dialog).getByLabelText("How can we help?")).toBeTruthy();
    expect(dialog.textContent).not.toContain("What this is about");
  });
});
