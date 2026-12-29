import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache } from "../../src/lib/events-store";
import { writeRailChoice } from "../../src/lib/rail-preference";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { taskRow } from "../test-support/checklist-server";
import { RSVPS_300 } from "../test-support/guests-300";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { vendorRow } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

const REM = 16;
const root = document.documentElement;

afterEach(() => {
  cleanup();
  root.style.removeProperty("scrollbar-gutter");
  root.style.removeProperty("overflow");
  authFetch.mockReset();
  writeRailChoice(null);
  resetViewCaches();
  __resetBudgetCache();
  __resetEventsCache();
  __resetTasksCache();
  __resetVendorsCache();
});

describe("a phone unfolded like a book, its rail collapsed", () => {
  it.each([
    ["checklist", "The months ahead and task details"],
    ["budget", "Payments and details"],
    ["vendors", "What is coming up, and vendor details"],
    ["guests", "Reply counts and details"],
  ] as const)("starts the %s's side column just past the middle", async (module, label) => {
    await page.viewport(900, 900);
    root.style.scrollbarGutter = "auto";
    root.style.overflow = "hidden";
    writeRailChoice("collapsed");
    routeFetch(authFetch, {
      tasks: { tasks: [taskRow()], viewerHostId: null },
      vendors: { vendors: [vendorRow({})] },
      rsvps: RSVPS_300,
    });
    renderOrganiserPage({ module, sub: module === "guests" ? "rsvps" : "" });
    const side = await screen.findByRole("complementary", { name: label }, { timeout: 10_000 });
    await document.fonts.ready;
    const panel = side.closest(String.raw`.\@container\/panel`)!.getBoundingClientRect().width;
    expect(panel).toBeGreaterThanOrEqual(48 * REM);
    expect(panel).toBeLessThan(56 * REM);
    const shell = side.closest(String.raw`.\@container\/shell`)!.getBoundingClientRect();
    expect(side.getBoundingClientRect().left).toBeCloseTo(shell.left + shell.width / 2 + REM, 0);
  });
});

describe("the sidebar's toggle on a phone unfolded", () => {
  it.each([
    ["rsvps", true],
    ["list", false],
  ] as const)("keeps the page's middle on the fold for guests/%s: %s", async (sub, kept) => {
    await page.viewport(900, 900);
    routeFetch(authFetch, {});
    renderOrganiserPage({ module: "guests", sub });
    await screen.findByRole("tablist", { name: "Views" });
    expect(document.querySelector("[data-splits-at-fold]") !== null).toBe(kept);
  });
});
