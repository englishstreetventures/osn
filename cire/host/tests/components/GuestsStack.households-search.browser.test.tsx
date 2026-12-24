import { screen, within } from "@tools/solid-testing";
import { describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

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
vi.mock("@cire/invite-frames", () => ({
  FRAMES: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_FRAME_ID: "classic",
}));

import {
  bringHousehold,
  drawn,
  drawnDown,
  edges,
  edgeToEdge,
  everyFrame,
  expectPass,
  frames,
  household,
  loaded,
  nameOf,
  numberOf,
  panelTo,
  rect,
  render,
  rowLine,
  tabStops,
  useGuestsStack,
  viewBar,
  whenStill,
} from "../test-support/guests-stack";

useGuestsStack("households-search", authFetch);

describe("the count of guests and households", () => {
  it("is drawn whole, clear of the sub-tabs, at every width of the panel", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    for (const rem of [62, 61, 50, 48, 47, 41]) {
      for (const px of [rem * 16 + 1, rem * 16 - 1]) {
        await panelTo(px);
        await whenStill();
        const count = screen.getByText("900 guests across 300 households");
        const inBar = viewBar().contains(count);
        const tabs = rect(viewBar().querySelector("[role=tablist]")!);
        const next = [...viewBar().querySelectorAll("p, input")].map((el) => rect(el).left);
        expectPass(
          `count, panel ${px}: whole, and in the bar only where it fits`,
          count.scrollWidth <= count.clientWidth && inBar === px >= 61 * 16,
          `${count.scrollWidth} in ${count.clientWidth}`,
        );
        expectPass(
          `count, panel ${px}: the bar's parts start past the sub-tabs`,
          next.every((left) => left >= tabs.right),
          `${next.join(", ")} against ${tabs.right}`,
        );
      }
    }
  });
});

describe("a long list draws near the screen", () => {
  const searchbox = () => within(viewBar()).getByRole("searchbox");
  const matchStatus = () =>
    screen
      .queryAllByRole("status")
      .find((el) => /^\d+ households? match(es)?$/.test(el.textContent?.trim() ?? ""));

  it("draws only matches after a search, the first match first, edge to edge", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await userEvent.fill(searchbox(), "Okonkwo");
    await vi.waitFor(() =>
      expect(drawn().length > 0 && drawn().every((g) => nameOf(g).includes("Okonkwo"))).toBe(true),
    );
    await whenStill();
    const rows = drawnDown();
    expectPass(
      "search rows: every household drawn matches",
      rows.every((g) => nameOf(g).includes("Okonkwo")),
    );
    expectPass("search rows: the first drawn is the first match", numberOf(rows[0]!) === 1);
    expectPass(
      "search rows: each household starts where the one before ends",
      edgeToEdge(rows),
      edges(rows),
    );
    expectPass("search rows: a status says how many match", matchStatus() !== undefined);
  });

  it("keeps focus in a household a search moves up the list", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const group = await bringHousehold(145, 0);
    const target = group.querySelector<HTMLElement>("[role=switch]")!;
    target.focus();
    await frames();
    const box = searchbox() as HTMLInputElement;
    box.value = "Okonkwo";
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await vi.waitFor(() => expect(matchStatus()?.textContent).toBe("25 households match"));
    await whenStill();
    expectPass(
      "search kept: Okonkwo 145 is drawn by the element it was before",
      household(145) === group,
      `${household(145) ? "redrawn" : "not drawn"}`,
    );
    expectPass(
      "search kept: its switch still has focus",
      target.isConnected && document.activeElement === target,
      `focus on ${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label") ?? ""}`,
    );
  });

  it("goes on drawing when the household holding focus leaves the list", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const group = await bringHousehold(120, 0);
    group.querySelector<HTMLElement>("[role=switch]")!.focus();
    await frames();
    await userEvent.fill(searchbox(), "KITE-29");
    await vi.waitFor(() => expect(matchStatus()?.textContent).toBe("10 households match"));
    await whenStill();
    expectPass(
      "focus searched away: the households drawn are matches, from the first",
      drawn().length > 2 &&
        drawn().every((g) => g.textContent?.includes("KITE-29")) &&
        household(290) !== undefined,
      drawn().map(numberOf).join(", "),
    );
    await userEvent.clear(searchbox());
    await vi.waitFor(() => expect(household(0)).toBeDefined());
    await whenStill();
    expectPass(
      "focus searched away: back in the list, household 120 is not held drawn",
      household(120) === undefined,
      drawn().map(numberOf).join(", "),
    );
  });

  it("draws every household for print, none over another", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      const rows = drawnDown();
      expectPass("print: every household is drawn", rows.length === 300, `${rows.length}`);
      expectPass(
        "print: no household lies over the one before",
        rows.slice(1).every((g, i) => rect(g).top >= rect(rows[i]!).bottom - 1),
      );
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await whenStill();
    expectPass("print: a screen's worth again after", drawn().length <= 30, `${drawn().length}`);
  });

  it("lays the households out edge to edge after a print that leaves the page elsewhere", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      window.scrollTo(0, Math.round(document.documentElement.scrollHeight / 2));
      await frames();
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await whenStill();
    const rows = drawnDown();
    expectPass(
      "after print: the households drawn cover the window",
      rows.length > 0 && rect(rows[0]!).top <= 0 && rect(rows.at(-1)!).bottom >= innerHeight,
      edges(rows),
    );
    expectPass(
      "after print: each household starts where the one before ends",
      edgeToEdge(rows),
      edges(rows),
    );
  });

  async function scrollUpFromEnd(screens = 1): Promise<number[]> {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const line = rowLine(drawn()[0]!);
    const group = drawn().find((g) => rect(g).top <= line + 1 && rect(g).bottom > line + 1);
    if (!group) return [];
    if (screens > 1) tabStops(group)[0]!.focus({ preventScroll: true });
    await frames();
    const top = rect(group).top;
    window.scrollBy(0, -screens * innerHeight);
    const moved: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await frames(1);
      moved.push(group.isConnected ? Math.round((rect(group).top - top) * 10) / 10 : Number.NaN);
    }
    return moved;
  }
  const steady = (moved: number[], screens = 1) =>
    moved.length > 0 && moved.every((m) => Math.abs(m - screens * innerHeight) <= 1);

  it("does not jump as the page scrolls up from the end", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const moved = await scrollUpFromEnd();
    expectPass(
      "scroll up: the household at the stack's foot moved by the window's height, every frame",
      steady(moved),
      moved.join(", "),
    );
  });

  it("does not jump as the page scrolls up three windows from the end, focus held", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const moved = await scrollUpFromEnd(3);
    expectPass(
      "scroll up far: the focused household moved by three windows' height, every frame",
      steady(moved, 3),
      moved.join(", "),
    );
  });

  it("does not jump as the page scrolls up from the end of a first-name search", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const screens = Math.ceil((scrollY - document.documentElement.scrollHeight / 2) / innerHeight);
    for (let i = 0; i < screens; i += 1) {
      window.scrollBy(0, -innerHeight);
      await frames(2);
    }
    window.scrollTo(0, 0);
    await whenStill();
    await userEvent.fill(searchbox(), "Ada");
    await vi.waitFor(() => expect(matchStatus()).toBeDefined());
    await whenStill();
    const moved = await scrollUpFromEnd();
    expectPass(
      "scroll up, searched: the household at the stack's foot moved by the window's height, every frame",
      steady(moved),
      moved.join(", "),
    );
    const far = await scrollUpFromEnd(3);
    expectPass(
      "scroll up far, searched: the focused household moved by three windows' height, every frame",
      steady(far, 3),
      far.join(", "),
    );
  });

  for (const [side, toWhole] of [
    ["below", Math.floor],
    ["above", Math.ceil],
  ] as const) {
    it(`keeps household 120 first under the stack as the panel crosses each line, from a fraction of a pixel ${side} the foot`, async () => {
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const start = await bringHousehold(120, 0);
      window.scrollTo(0, toWhole(scrollY + rect(start).top - rowLine(start)));
      await whenStill();
      for (const [target, layout] of [
        [61 * 16 - 1, "with its count above"],
        [47 * 16 - 1, "narrow"],
        [48 * 16 + 1, "wide"],
        [62 * 16 + 1, "with its count in the bar"],
      ] as const) {
        const stop = everyFrame(() => {
          const now = household(120);
          return now ? rect(now).top - rowLine(now) : Number.NaN;
        });
        await frames(1);
        await panelTo(target);
        await whenStill();
        const moved = stop();
        const before = moved[0] ?? Number.NaN;
        expectPass(
          `place ${layout}, ${side}: household 120 is first under the stack on every frame`,
          Math.abs(before) <= 1 &&
            moved.every((m) => Math.abs(m) <= 1 || Math.abs(m - before) <= 1),
          moved.join(", "),
        );
        const group = household(120);
        expectPass(`place ${layout}, ${side}: household 120 is drawn`, group !== undefined);
        expectPass(
          `place ${layout}, ${side}: household 120 is first under the stack`,
          Math.abs(rect(group!).top - rowLine(group!)) <= 1,
          `${rect(group!).top} vs ${rowLine(group!)}`,
        );
        const rows = drawnDown();
        expectPass(
          `place ${layout}, ${side}: each household starts where the one before ends`,
          edgeToEdge(rows),
          edges(rows),
        );
      }
    });
  }

  it("names the households drawn and how many there are, for a screen reader", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const line = () => screen.getByText(/^Showing households /);
    const read = () => {
      const m = /^Showing households (\d+)–(\d+) of (\d+); scroll or Tab for more$/.exec(
        line().textContent?.trim() ?? "",
      );
      return m ? { first: Number(m[1]), last: Number(m[2]), of: Number(m[3]) } : null;
    };
    const check = (label: string) => {
      const got = read();
      const numbers = drawn().map(numberOf);
      expectPass(
        `range ${label}: names the households drawn, of all 300`,
        got !== null &&
          got.of === 300 &&
          got.first === Math.min(...numbers) + 1 &&
          got.last === Math.max(...numbers) + 1,
        `${line().textContent} for ${Math.min(...numbers)}–${Math.max(...numbers)}`,
      );
      return got;
    };
    const top = check("at the top");
    expectPass(
      "range: is read in place, not announced",
      line().closest("[aria-live], [role=status], [role=alert]") === null,
    );
    window.scrollBy(0, 5 * innerHeight);
    await whenStill();
    const later = check("after a scroll");
    expectPass("range: changes as the page scrolls", later?.first !== top?.first);
  });
});
