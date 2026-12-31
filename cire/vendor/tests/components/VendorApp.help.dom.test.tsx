import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      sessionError: () => null,
      authFetch,
      logout: async () => {},
      refresh: async () => {},
    }),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { dashboardFetch, ORGS } from "../test-support/dashboard";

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
    return dashboardFetch(input);
  });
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
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

describe("Help in the vendor portal", () => {
  it.each([
    ["off", async () => json({ on: false, unread: 1 })],
    ["not answering", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["failing", async () => json({ error: "support_unavailable" }, 503)],
    ["not known yet", () => new Promise<Response>(() => {})],
  ] as const)("shows nowhere while support is %s", async (_name, summary) => {
    api(summary);
    start("");
    await expect(
      screen.findByRole("button", { name: "Help with this page" }, { timeout: 200 }),
    ).rejects.toThrow(/Unable to find role="button"/);
    expect(authFetch.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringMatching(/\/api\/support\?as=vendor$/),
    );
    const menu = screen.getByRole("button", { name: "Account menu" });
    fireEvent.pointerDown(menu, { button: 0 });
    fireEvent.click(menu);
    await screen.findByRole("menuitem", { name: "Sign out" });
    expect(screen.queryByRole("menuitem", { name: /help/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /\bhelp\b/i, hidden: true })).toBeNull();
  });

  it("leaves the Help page for the listings when support is off", async () => {
    api(async () => json({ on: false, unread: 0 }));
    start("#/help/sup_1");
    expect(await screen.findByText(ORGS[0]!.name)).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("opens the request an email links to, and leads from it to the list and back", async () => {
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
    expect(about.textContent!.includes(ORGS[0]!.name)).toBe(hash.includes("/orgs/"));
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
    await screen.findByRole("button", { name: "Account menu" });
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
