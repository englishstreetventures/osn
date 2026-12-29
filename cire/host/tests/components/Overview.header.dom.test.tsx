import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("../../src/components/GettingStarted", () => ({
  default: () => <div data-testid="getting-started" />,
}));
vi.mock("../../src/components/BudgetView", () => ({ default: () => <div data-testid="budget" /> }));
vi.mock("../../src/components/ChecklistView", () => ({
  default: () => <div data-testid="checklist" />,
}));
vi.mock("../../src/components/DirectoryBrowseView", () => ({
  default: () => <div data-testid="directory-browse" />,
}));
vi.mock("../../src/components/EnquiriesView", () => ({
  default: () => <div data-testid="enquiries-view" />,
}));
vi.mock("../../src/components/EventsEditor", () => ({
  default: () => <div data-testid="events-editor" />,
}));
vi.mock("../../src/components/EventTable", () => ({ default: () => <div data-testid="events" /> }));
vi.mock("../../src/components/GuestsEditor", () => ({
  default: () => <div data-testid="guests-editor" />,
}));
vi.mock("../../src/components/GuestTable", () => ({ default: () => <div data-testid="guests" /> }));
vi.mock("../../src/components/HostsPanel", () => ({ default: () => <div data-testid="hosts" /> }));
vi.mock("../../src/components/ImportPanel", () => ({
  default: () => <div data-testid="import" />,
}));
vi.mock("../../src/components/InviteBuilder", () => ({
  default: () => <div data-testid="invite-design" />,
}));
vi.mock("../../src/components/RegistryView", () => ({
  default: () => <div data-testid="registry" />,
}));
vi.mock("../../src/components/RemintPanel", () => ({ default: () => <div data-testid="codes" /> }));
vi.mock("../../src/components/RsvpView", () => ({ default: () => <div data-testid="rsvps" /> }));
vi.mock("../../src/components/SettingsPanel", () => ({
  default: () => <div data-testid="settings" />,
}));
vi.mock("../../src/components/VendorsView", () => ({
  default: () => <div data-testid="vendors" />,
}));

import ModuleShell from "../../src/components/ModuleShell";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { defaultSub, type Module } from "../../src/lib/dashboard-route";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { MODULE_NAV } from "../../src/lib/module-nav";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import type { Tier } from "../../src/lib/tiers";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";
import { NO_BUDGET } from "../test-support/vendor-budget-server";

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function routeEmpty() {
  authFetchMock.mockImplementation((url: string) => {
    if (url.endsWith("/settings")) return Promise.resolve(json({ wedding: {} }));
    if (url.endsWith("/rsvps")) return Promise.resolve(json({ events: [] }));
    if (url.endsWith("/budget")) return Promise.resolve(json(NO_BUDGET));
    if (url.endsWith("/tasks")) return Promise.resolve(json({ tasks: [] }));
    if (url.endsWith("/vendors")) return Promise.resolve(json({ vendors: [] }));
    return Promise.resolve(json([]));
  });
}

function resetAll() {
  resetOrganiserMocks();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
}

async function renderShell(module: Module, tier: Tier = "ivory") {
  const utils = render(() => (
    <ModuleShell
      weddingId="wed_1"
      weddingName="R & V"
      weddingSlug="r-and-v"
      callerRole="owner"
      canManage={true}
      canEdit={true}
      module={module}
      sub={defaultSub(module)}
      onModule={() => {}}
      onSub={() => {}}
      tier={tier}
      entitlements={[]}
      guestCap={100}
    />
  ));
  if (module === "overview") await screen.findByTestId("getting-started");
  return utils;
}

function namesOutsideNav(text: string): HTMLElement[] {
  const rail = screen.getByRole("navigation", { name: /Wedding modules/i });
  const bar = screen.getByRole("navigation", { name: "Main modules" });
  return screen.queryAllByText(text).filter((el) => !rail.contains(el) && !bar.contains(el));
}

describe("the module heading", () => {
  afterEach(() => {
    cleanup();
    resetAll();
  });

  it("names the module once outside the nav", async () => {
    routeEmpty();
    await renderShell("overview");

    expect(namesOutsideNav("Overview")).toHaveLength(1);
  });

  it("sends one read each with the rail when the wedding opens on the Overview", async () => {
    routeEmpty();
    await renderShell("overview");
    for (const path of ["/settings", "/events", "/rsvps"]) {
      const reads = authFetchMock.mock.calls.filter(([url]) => String(url).endsWith(path));
      expect(reads, `${path} reads`).toHaveLength(1);
    }
  });

  it("names every module in one heading no one sees, with no rule or hint over its content", async () => {
    for (const mod of MODULE_NAV) {
      routeEmpty();
      await renderShell(mod.id, mod.lock?.tier ?? "ivory");

      const heading = screen.getByRole("heading", { name: mod.label, level: 2 });
      expect(namesOutsideNav(mod.label)).toEqual([heading]);
      expect(heading.classList.contains("sr-only")).toBe(true);
      expect(namesOutsideNav(mod.hint)).toHaveLength(0);
      expect(heading.closest("header")).toBeNull();
      expect(heading.parentElement!.querySelector(":scope > hr")).toBeNull();

      cleanup();
      resetAll();
    }
  });
});
