import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetBudgetCache } from "../../src/lib/budget-store";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { lineRow, paymentRow } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

const EVENT = {
  id: "ev_1",
  name: "Ceremony",
  slug: "ev_1",
  sortOrder: 0,
  startAt: "2099-03-20T03:00:00.000Z",
  endAt: "2099-03-20T09:00:00.000Z",
  timezone: "Australia/Sydney",
  address: null,
  description: "",
};

function serve() {
  routeFetch(authFetch, { events: [EVENT] });
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown) =>
    String(input).endsWith("/budget")
      ? new Response(
          JSON.stringify({
            items: [lineRow({ id: "hall", category: "venue", name: "Hall hire" })],
            payments: [
              paymentRow({ id: "p", budgetItemId: "hall", label: "Deposit", dueAt: "2020-01-10" }),
            ],
            budgetTotalMinor: 4_000_000,
            currency: "AUD",
          }),
          { headers: { "Content-Type": "application/json" } },
        )
      : routed(input),
  );
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  localStorage.clear();
  resetViewCaches();
  __resetBudgetCache();
  __resetTasksCache();
  __resetVendorsCache();
});

const SPLIT = { overview: ".overview-body", budget: ".bench[data-pane]" } as const;

const rail = () => document.querySelector<HTMLElement>("[data-rail]")!;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function stand(split: string) {
  const panel = document.querySelector('[class*="@container/panel"]')!.getBoundingClientRect();
  const body = document.querySelector<HTMLElement>(split)!;
  const last = getComputedStyle(body).gridTemplateColumns.split(" ").at(-1)!;
  return {
    rail: rail().getBoundingClientRect().right,
    panel: panel.left,
    room: panel.width,
    side: body.getBoundingClientRect().right - Number.parseFloat(last),
  };
}

describe("the page beside a rail that slides", () => {
  for (const [module, width, lastStep] of [
    ["overview", 951, 16],
    ["overview", 1000, 16],
    ["budget", 1100, Number.POSITIVE_INFINITY],
  ] as const) {
    it(`follows the rail on every frame, its side column in one direction: ${module}, ${width}px`, async () => {
      localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
      serve();
      await page.viewport(width, 700);
      renderOrganiserPage({ module, sub: "" });
      await vi.waitFor(() => {
        const at = document.querySelector(SPLIT[module]);
        if (!at || at.closest("[data-skeleton-outline]")) throw new Error("not drawn yet");
      });
      await document.fonts.ready;
      const before = stand(SPLIT[module]);
      expect(before.rail).toBeGreaterThan(200);

      screen.getByRole("button", { name: "Collapse sidebar" }).click();
      const frames = [];
      do {
        await nextFrame();
        frames.push(stand(SPLIT[module]));
      } while (rail().hasAttribute("data-sliding") && frames.length < 200);
      await nextFrame();
      frames.push(stand(SPLIT[module]));

      expect(frames.length).toBeGreaterThan(5);
      expect(frames.at(-1)!.rail).toBeCloseTo(28 + 42, 0);
      for (const at of [before, ...frames]) expect(at.panel - at.rail).toBeCloseTo(32, 0);

      const sliding = [before, ...frames.filter((at) => at.rail > 28 + 42.5 && at.room < 56 * 16)];
      expect(sliding.length).toBeGreaterThan(2);
      const back = sliding.slice(1).map((at, i) => at.side - sliding[i]!.side);
      expect(Math.max(...back), "the side column never turns back").toBeLessThan(0.75);
      const settles = frames.at(-1)!.side - sliding.at(-1)!.side;
      expect(settles, "and takes one short step to the fold at the end").toBeLessThan(lastStep);
    });
  }

  it("hands the fold line only to the pages that split on it", async () => {
    serve();
    await page.viewport(1280, 800);
    const shown = renderOrganiserPage({ module: "guests", sub: "list" });
    const inPanel = (property: string) =>
      getComputedStyle(document.querySelector('[class*="@container/panel"]')!).getPropertyValue(
        property,
      );
    expect(inPanel("--rail-beside")).toBe("0px");
    expect(inPanel("--rail-w")).toBe("");
    shown.setModule("budget");
    await expect.poll(() => inPanel("--rail-beside")).toBe("256px");
    expect(inPanel("--rail-w")).toBe("");
  });
});
