import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const { authFetch, dropSession } = vi.hoisted(() => ({ authFetch: vi.fn(), dropSession: vi.fn() }));

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      sessionError: () => null,
      authFetch,
      dropSession,
      logout: async () => {},
      refresh: async () => {},
    }),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { keepClaimToken, keptClaimToken } from "../../src/lib/claim-token";
import { dashboardFetch, LISTING, ORGS, SESSION } from "../test-support/dashboard";
import { deferred } from "../test-support/deferred";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const TICKET = {
  id: "sup_1",
  reference: "CS-7K4M2Q",
  status: "answered",
  about: { page: "vendor/billing", subject: { id: "dv_1", name: "Rosewood Barn" } },
  createdAt: 0,
  lastMessageAt: 1,
};

const LISTED_AS = "The Old Barn";

type Summary = () => Promise<Response>;

function api(summary: Summary) {
  authFetch.mockImplementation(async (input: string) => {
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
    if (pathname === `/api/vendor/orgs/${ORGS[0]!.id}/listing`) {
      return json({ listing: { ...LISTING, name: LISTED_AS }, canEdit: true });
    }
    return dashboardFetch(input);
  });
}

const asked = (path: string) =>
  authFetch.mock.calls.flatMap(([url], at) =>
    new URL(String(url)).pathname === path ? [authFetch.mock.results[at]!.value] : [],
  );

async function heardFromSupport() {
  await waitFor(() => expect(asked("/api/support")).not.toEqual([]));
  await Promise.allSettled(asked("/api/support"));
  await new Promise((drawn) => setTimeout(drawn));
  flush();
}

async function openMenu() {
  const menu = screen.getByRole("button", { name: /^Account menu/ });
  fireEvent.pointerDown(menu, { button: 0 });
  fireEvent.click(menu);
  await screen.findByRole("menuitem", { name: "Sign out" });
}

const open: Summary = async () => json({ on: true, unread: 1 });

function start(hash: string) {
  history.replaceState(null, "", `/${hash}`);
  render(() => <VendorApp />);
  flush();
}

const goTo = (hash: string) => {
  window.location.hash = hash;
  window.dispatchEvent(new Event("hashchange"));
  flush();
};

const helpLink = () => screen.findByRole("button", { name: "Help with this page" });

beforeAll(async () => {
  await Promise.all([
    import("../../src/components/HelpView"),
    import("../../src/components/ProfileMenu"),
    import("../../src/components/BillingPanel"),
    import("../../src/components/AvailabilityPanel"),
    import("../../src/components/VendorEnquiryThread"),
    import("@cire/ui/help/help-form"),
  ]);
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
  authFetch.mockReset();
  dropSession.mockReset();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("Help in the vendor portal", () => {
  it.each([
    ["off", async () => json({ on: false, unread: 1 })],
    ["not answering", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["failing", async () => json({ error: "support_unavailable" }, 503)],
  ] as const)("shows nowhere while support is %s", async (_name, summary) => {
    api(summary);
    start("");
    await heardFromSupport();
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: /help/i })).toBeNull();
  });

  it("shows nowhere until support has answered", async () => {
    const answer = deferred<Response>();
    api(() => answer.promise);
    start("");
    expect(await screen.findByText(ORGS[0]!.name)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
    answer.resolve(await open());
    expect(await helpLink()).toBeTruthy();
  });

  it("leaves the Help page for the listings when support is off", async () => {
    api(async () => json({ on: false, unread: 0 }));
    start("#/help/sup_1");
    expect(await screen.findByText(ORGS[0]!.name)).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("opens the request an email links to, and leads from it to the list and back", async () => {
    vi.stubGlobal("requestIdleCallback", () => 1);
    api(open);
    start("#/help/sup_1");
    expect(await screen.findByText("We put it back.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /All requests/ }));
    expect(window.location.hash).toBe("#/help");
    fireEvent.click(await screen.findByRole("button", { name: /^Billing/ }));
    expect(window.location.hash).toBe("#/help/sup_1");
    expect(await screen.findByText("We put it back.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Help with this page" })).toBeNull();
  });

  it("follows the browser into Help and back, with no tab lit and no foot on its page", async () => {
    api(open);
    start("");
    await helpLink();
    const current = () => document.querySelector("[aria-current]")?.textContent ?? "none";
    expect(current()).toBe("Listings");
    goTo("#/help/sup_1");
    expect(await screen.findByText("We put it back.")).toBeTruthy();
    expect(current()).toBe("none");
    expect(screen.queryByRole("button", { name: "Help with this page" })).toBeNull();
    goTo("#/help");
    expect(await screen.findByRole("button", { name: /^Billing/ })).toBeTruthy();
    goTo("");
    expect(await screen.findByText(ORGS[0]!.name)).toBeTruthy();
    expect(current()).toBe("Listings");
    expect(await helpLink()).toBeTruthy();
  });

  it("is reached from the account menu, whose button says an answer waits", async () => {
    api(open);
    start("");
    const menu = await screen.findByRole("button", { name: "Account menu, 1 unread answer" });
    fireEvent.click(menu);
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Help/ }));
    expect(window.location.hash).toBe("#/help");
    expect(await screen.findByRole("heading", { name: "Help" })).toBeTruthy();
  });

  it.each([
    ["", "Listings"],
    ["#/enquiries", "Enquiries"],
    [`#/orgs/${ORGS[0]!.id}`, "Listing"],
    [`#/orgs/${ORGS[0]!.id}/availability`, "Availability"],
    [`#/orgs/${ORGS[0]!.id}/billing`, "Billing"],
  ])("asks about the view at %s", async (hash, words) => {
    api(open);
    start(hash);
    fireEvent.click(await helpLink());
    await screen.findByLabelText("How can we help?");
    const about = screen.getByRole("button", { name: "Remove" }).parentElement!;
    expect(about.textContent).toContain(`What this is about${words}`);
    const names = hash.includes("/orgs/") ? LISTED_AS : "Remove";
    await waitFor(() => expect(about.textContent).toContain(`${words}${names}`));
    expect(about.textContent).not.toContain(ORGS[0]!.name);
  });

  it("shows a new name for the listing once it is saved under one", async () => {
    api(open);
    start(`#/orgs/${ORGS[0]!.id}`);
    fireEvent.click(await helpLink());
    const about = (await screen.findByRole("button", { name: "Remove" })).parentElement!;
    await waitFor(() => expect(about.textContent).toContain(LISTED_AS));
    const answers = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: string, init?: RequestInit) =>
      new URL(input).pathname.endsWith("/listing")
        ? json({ listing: { ...LISTING, name: "The New Barn" }, canEdit: true })
        : answers(input, init),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(about.textContent).toContain("The New Barn"));
  });

  it("ends the page's session when another person's has taken its place", async () => {
    api(open);
    keepClaimToken("tok");
    const written = vi.fn(async () => json({ error: "other_profile" }, 401));
    vi.stubGlobal("fetch", written);
    start("");
    fireEvent.click(await helpLink());
    fireEvent.input(await screen.findByLabelText("How can we help?"), {
      target: { value: "For my eyes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(dropSession).toHaveBeenCalledTimes(1));
    expect(keptClaimToken()).toBe("");
    const [, init] = written.mock.calls[0]! as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).expectedProfile).toBe(SESSION.osnProfileId);
  });

  it("keeps an open form, and drops the button, when a later read says support is off", async () => {
    let summary = open;
    api(() => summary());
    start("");
    fireEvent.click(await helpLink());
    fireEvent.input(await screen.findByLabelText("How can we help?"), {
      target: { value: "Half a thought" },
    });
    summary = async () => json({}, 500);
    vi.useFakeTimers({ now: epochMilliseconds() + 120_000, toFake: ["Date", "Temporal"] });
    onTestFinished(() => void vi.useRealTimers());
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>("How can we help?").value).toBe(
      "Half a thought",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("button", { name: "Help with this page" })).toBeNull();
  });

  it("keeps a half-written request while the vendor looks at another view", async () => {
    api(open);
    start("#/enquiries");
    fireEvent.click(await helpLink());
    fireEvent.input(await screen.findByLabelText("How can we help?"), {
      target: { value: "Half a thought" },
    });
    goTo("");
    await screen.findByText(ORGS[0]!.name);
    expect(screen.getByLabelText<HTMLTextAreaElement>("How can we help?").value).toBe(
      "Half a thought",
    );
  });
});
