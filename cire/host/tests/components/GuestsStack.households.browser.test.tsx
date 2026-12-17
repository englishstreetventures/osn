import { screen, within } from "@tools/solid-testing";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch, changeRows } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  changeRows: {
    value: null as null | { markSeq: number; rows: { guestId: string; eventId: string | null }[] },
  },
}));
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
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => changeRows.value,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import {
  bringHousehold,
  drawn,
  drawnDown,
  edges,
  edgeToEdge,
  expectPass,
  frames,
  household,
  loaded,
  nameOf,
  numberOf,
  onTop,
  rect,
  render,
  SIZES,
  tabStops,
  useGuestsStack,
  viewBar,
  virtual,
  whenStill,
} from "../test-support/guests-stack";

useGuestsStack("households", authFetch);

describe("a long list draws near the screen", () => {
  for (const [width, height] of SIZES) {
    it(`at ${width}: draws a screen's worth of the 300 households`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const groups = drawn();
      const nodes = groups.reduce((n, g) => n + 1 + g.querySelectorAll("*").length, 0);
      virtual[String(width)] = { households: groups.length, nodes };
      window.scrollTo(0, Math.round(document.documentElement.scrollHeight / 2));
      await whenStill();
      const mid = drawnDown();
      const above = mid.filter((g) => rect(g).bottom <= 0).length;
      const below = mid.filter((g) => rect(g).top >= innerHeight).length;
      expectPass(
        `near ${width}: halfway down, the households drawn cover the window`,
        mid.length > 0 && rect(mid[0]!).top <= 0 && rect(mid.at(-1)!).bottom >= innerHeight,
      );
      expectPass(
        `near ${width}: halfway down, each household starts where the one before ends`,
        edgeToEdge(mid),
        edges(mid),
      );
      expectPass(
        `near ${width}: halfway down, at most four households are drawn past each edge`,
        above <= 4 && below <= 4,
        `${above} above, ${below} below`,
      );
      expectPass(
        `near ${width}: the page is as long as the whole list`,
        document.documentElement.scrollHeight > 20 * innerHeight,
      );
      expectPass(
        `near ${width}: at most 30 households are drawn`,
        groups.length > 2 && groups.length <= 30,
        `${groups.length}`,
      );
      expectPass(`near ${width}: fewer than 3,000 nodes are drawn`, nodes < 3000, `${nodes}`);
    });

    it(`at ${width}: draws the last household, on screen, at the end`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      window.scrollTo(0, document.documentElement.scrollHeight);
      await whenStill();
      const last = household(299);
      expectPass(`end ${width}: the last household is drawn`, last !== undefined);
      const bar = last!.querySelector("[data-household-bar]")!;
      expectPass(
        `end ${width}: the list's frame closes it, with no rule of its own`,
        getComputedStyle(last!).borderBottomWidth === "0px",
      );
      expectPass(
        `end ${width}: its bar is on screen, below the stack`,
        rect(bar).top >= rect(viewBar()).bottom - 1 &&
          rect(bar).bottom <= innerHeight &&
          onTop(bar),
        `${rect(bar).top}–${rect(bar).bottom}`,
      );
    });

    it(`at ${width}: is as long before its households are measured as after`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const estimated = document.documentElement.scrollHeight;
      for (let i = 0; i < 400; i += 1) {
        if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1) break;
        window.scrollBy(0, innerHeight);
        await frames(2);
      }
      await whenStill();
      const measured = document.documentElement.scrollHeight;
      expectPass(
        `length ${width}: the page is as long, to within 1%, before its households are measured as after`,
        Math.abs(estimated - measured) <= 0.01 * measured,
        `${estimated}px estimated, ${measured}px measured`,
      );
    });

    it(`at ${width}: keeps focus on a switch whose household scrolls away`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const group = await bringHousehold(150, 0);
      const target = group.querySelector<HTMLElement>("[role=switch]")!;
      target.focus();
      await frames();
      const from = scrollY;
      window.scrollBy(0, 4 * innerHeight);
      await whenStill();
      expectPass(`kept focus ${width}: the page moved`, scrollY - from > 3 * innerHeight);
      expectPass(
        `kept focus ${width}: the switch still has focus`,
        target.isConnected && document.activeElement === target,
      );
    });

    it(`at ${width}: Tab walks on from the last household drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      await bringHousehold(100, 0);
      const last = drawn().reduce((a, b) => (numberOf(b) > numberOf(a) ? b : a));
      const n = numberOf(last);
      tabStops(last).at(-1)!.focus({ preventScroll: true });
      await frames();
      expectPass(`tab ${width}: focus draws the next household`, household(n + 1) !== undefined);
      await userEvent.keyboard("{Tab}");
      await frames();
      expectPass(
        `tab ${width}: Tab lands in the next household`,
        document.activeElement?.closest("[role=group]") === household(n + 1),
        `${nameOf(document.activeElement?.closest("[role=group]") ?? document.body)} after ${n}`,
      );
    });

    it(`at ${width}: Shift+Tab walks back from the first household drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      await bringHousehold(150, 0);
      const first = drawn().reduce((a, b) => (numberOf(b) < numberOf(a) ? b : a));
      const n = numberOf(first);
      tabStops(first)[0]!.focus({ preventScroll: true });
      await frames();
      expectPass(
        `shift-tab ${width}: focus draws the household before`,
        household(n - 1) !== undefined,
      );
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames();
      expectPass(
        `shift-tab ${width}: Shift+Tab lands in the household before`,
        document.activeElement?.closest("[role=group]") === household(n - 1),
        `${nameOf(document.activeElement?.closest("[role=group]") ?? document.body)} before ${n}`,
      );
    });
  }

  it("at 390: keeps the open menu's household drawn, and gives focus back to its ⋯", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const group = await bringHousehold(150, 0);
    const trigger = within(group).getByRole("button", { name: /^Actions for / });
    trigger.click();
    await vi.waitFor(() => expect(document.querySelector("[role=menu]")).not.toBeNull());
    const from = scrollY;
    window.scrollBy(0, 4 * innerHeight);
    await whenStill();
    expectPass("menu: the page moved", scrollY - from > 3 * innerHeight);
    expectPass("menu: its household's ⋯ is still drawn", trigger.isConnected);
    const scrolled = scrollY;
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector("[role=menu]")).toBeNull());
    await vi
      .waitFor(() => {
        if (document.activeElement !== trigger) throw new Error("focus not back yet");
      })
      .catch(() => {});
    expectPass(
      "menu: closing gives focus back to its ⋯",
      document.activeElement === trigger,
      `${trigger.isConnected ? "drawn" : "gone"}; focus on ${document.activeElement?.tagName} ${
        document.activeElement?.getAttribute("aria-label") ?? ""
      }`,
    );
    expectPass(
      "menu: closing leaves the page where it was scrolled",
      scrollY === scrolled,
      `${scrolled} then ${scrollY}`,
    );
    const ten = await bringHousehold(10, 0);
    ten.querySelector<HTMLElement>("[role=switch]")!.focus();
    await frames();
    await bringHousehold(80, 0);
    expectPass(
      "menu: once it has closed, household 150 is not held drawn",
      household(150) === undefined,
      drawn().map(numberOf).join(", "),
    );
  });

  it("at 390: gives focus back to the ⋯ when Deactivate's dialog closes, wherever the page went", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const group = await bringHousehold(150, 0);
    const trigger = within(group).getByRole("button", { name: /^Actions for / });
    trigger.click();
    const deactivate = await vi.waitFor(() => screen.getByRole("menuitem", { name: "Deactivate" }));
    await userEvent.click(deactivate);
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")).not.toBeNull());
    await vi.waitFor(() => expect(document.querySelector("[role=menu]")).toBeNull());
    const from = scrollY;
    window.scrollBy(0, 4 * innerHeight);
    await whenStill();
    expectPass("dialog: the page moved", scrollY - from > 3 * innerHeight);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
    expectPass(
      "dialog: closing gives focus back to its household's ⋯",
      trigger.isConnected && document.activeElement === trigger,
      `${trigger.isConnected ? "drawn" : "gone"}; focus on ${document.activeElement?.tagName} ${
        document.activeElement?.getAttribute("aria-label") ?? ""
      }`,
    );
  });
});
