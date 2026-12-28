import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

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

import type { Module } from "../../src/lib/dashboard-route";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import { EMPTY_CUSTOMISATION } from "../test-support/guests-stack";
import {
  type OrganiserPage,
  renderOrganiserPage,
  routeFetch,
} from "../test-support/organiser-page";
import { resetViewCaches } from "../test-support/view-caches";

const SHOTS = "../../../../e2e-artifacts/cire-host/window-shell";

const ICONS = 42;
const OPEN = 224;

const rail = () => document.querySelector<HTMLElement>("[data-rail]")!;
const railWidth = () => rail().getBoundingClientRect().width;
const stored = () => localStorage.getItem(RAIL_PREFERENCE_KEY);
const press = (name: "Collapse sidebar" | "Expand sidebar") =>
  userEvent.click(screen.getByRole("button", { name }));
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function open(width: number, height: number, module: Module = "budget") {
  await page.viewport(width, height);
  const shown: OrganiserPage = renderOrganiserPage({ module, sub: "" });
  await document.fonts.ready;
  return shown;
}

beforeEach(() =>
  routeFetch(authFetch, { customisation: EMPTY_CUSTOMISATION, invite: EMPTY_CUSTOMISATION }),
);

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetViewCaches();
  window.scrollTo(0, 0);
});

describe("the rail with no choice made", () => {
  it("is icons in the first frame of a small window and opens in a wide one", async () => {
    await page.viewport(1100, 800);
    renderOrganiserPage({ module: "budget", sub: "" });
    await nextFrame();
    expect(railWidth()).toBe(ICONS);
    await page.viewport(1300, 800);
    await expect.poll(railWidth).toBe(OPEN);
    await page.viewport(1100, 800);
    await expect.poll(railWidth).toBe(ICONS);
    expect(stored()).toBeNull();
  });

  it("draws no tab bar as the window crosses the line", async () => {
    await open(1300, 800);
    const bars = () => document.querySelectorAll("[data-tab-bar]").length;
    await expect.poll(bars).toBe(0);
    await page.viewport(1100, 800);
    await expect.poll(railWidth).toBe(ICONS);
    await nextFrame();
    expect(bars()).toBe(0);
  });
});

describe("the host's choice", () => {
  it("opens the rail in a small window, and is there after a reload", async () => {
    const first = await open(1100, 800);
    await press("Expand sidebar");
    await expect.poll(railWidth).toBeGreaterThan(200);
    expect(stored()).toBe("expanded");
    first.unmount();
    await open(1100, 800);
    expect(railWidth()).toBeGreaterThan(200);
  });

  it("is forgotten when a press gives what the window gives anyway", async () => {
    await open(1100, 800);
    await press("Expand sidebar");
    await press("Collapse sidebar");
    await expect.poll(railWidth).toBe(ICONS);
    expect(stored()).toBeNull();
    await page.viewport(1300, 800);
    await expect.poll(railWidth).toBe(OPEN);
  });

  it("keeps the rail collapsed through a small window and back", async () => {
    await open(1440, 900);
    await press("Collapse sidebar");
    await expect.poll(railWidth).toBe(ICONS);
    expect(stored()).toBe("collapsed");
    await page.viewport(1100, 800);
    await nextFrame();
    await page.viewport(1440, 900);
    await nextFrame();
    await nextFrame();
    expect(railWidth()).toBe(ICONS);
  });

  it("goes back to the window's own once collapsed and opened again", async () => {
    await open(1440, 900);
    await press("Collapse sidebar");
    await press("Expand sidebar");
    await expect.poll(railWidth).toBe(OPEN);
    expect(stored()).toBeNull();
    await page.viewport(1100, 800);
    await expect.poll(railWidth).toBe(ICONS);
  });
});

describe("the words of the rail as it opens", () => {
  const partOf = (el: Element) => {
    if (el.closest("[data-rail-card]")) return "card";
    return el.closest("[data-rail-label]") ? "row" : "heading";
  };

  async function fadesWhile(act: () => Promise<unknown>) {
    const parts = new Set<string>();
    const note = (event: AnimationEvent) => {
      const el = event.target as Element;
      if (event.animationName === "rail-label-in" && rail().contains(el)) parts.add(partOf(el));
    };
    document.addEventListener("animationstart", note, true);
    try {
      await act();
      await nextFrame();
      await nextFrame();
    } finally {
      document.removeEventListener("animationstart", note, true);
    }
    return [...parts].toSorted();
  }

  const byWindow = async () => {
    await page.viewport(1100, 800);
    await expect.poll(railWidth).toBe(ICONS);
    await page.viewport(1300, 800);
    await expect.poll(railWidth).toBe(OPEN);
  };
  const byPress = async () => {
    await press("Collapse sidebar");
    await expect.poll(railWidth).toBe(ICONS);
    await press("Expand sidebar");
    await expect.poll(railWidth).toBe(OPEN);
  };

  for (const [card, module] of [
    ["the welcome", "overview"],
    ["the wedding's month", "budget"],
  ] as const) {
    it(`fade in after a press and never for the window, with ${card} in the card`, async () => {
      routeFetch(authFetch, {
        customisation: EMPTY_CUSTOMISATION,
        invite: EMPTY_CUSTOMISATION,
        settings: { wedding: { id: "wed_1", weddingMonth: "2099-03" } },
      });
      const load = () => open(1300, 800, module);
      expect(await fadesWhile(load)).toEqual([]);
      await vi.waitFor(() => {
        if (!document.querySelector("[data-rail-card] p")) throw new Error("no words in the card");
      });
      expect(await fadesWhile(byWindow)).toEqual([]);
      expect(await fadesWhile(byPress)).toEqual(["card", "heading", "row"]);
      expect(await fadesWhile(byWindow)).toEqual([]);
    });
  }
});

describe("a phone held sideways", () => {
  const tabBar = () => document.querySelector("nav[data-tab-bar]");

  for (const module of ["overview", "budget", "settings"] as const) {
    it(`keeps the rail as icons beside ${module}, inside the window`, async () => {
      localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
      await open(594, 368, module);
      await expect.poll(tabBar).toBeNull();
      await expect.poll(railWidth).toBe(ICONS);
      await page.screenshot({ path: `${SHOTS}/sideways-${module}.png` });

      const box = rail().getBoundingClientRect();
      expect(box.bottom).toBeLessThanOrEqual(innerHeight);
      const panel = document.querySelector('[class*="@container/panel"]')!.getBoundingClientRect();
      expect(panel.left).toBeGreaterThanOrEqual(box.right);
      expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull();
      expect(document.querySelector<HTMLElement>("[data-rail-plan]")!.offsetHeight).toBe(0);
      expect(document.querySelector<HTMLElement>("[data-rail-card]")?.offsetHeight ?? 0).toBe(0);

      const nav = screen.getByRole("navigation", { name: "Wedding modules" });
      await expect
        .poll(() => {
          const row = nav.querySelector("[aria-current=page]")!.getBoundingClientRect();
          return row.top >= nav.getBoundingClientRect().top && row.bottom <= innerHeight;
        })
        .toBe(true);
    });
  }

  it("lets the top bar scroll away and gives its height to the page", async () => {
    await open(594, 368, "settings");
    const header = document.querySelector("header")!;
    const before = header.getBoundingClientRect();
    expect(before.top).toBe(0);
    expect(before.height).toBeCloseTo(49, 0);
    document.querySelector<HTMLElement>('[class*="@container/panel"]')!.style.minHeight = "2000px";
    window.scrollTo(0, 300);
    await nextFrame();
    expect(header.getBoundingClientRect().bottom).toBeLessThanOrEqual(0);
    expect(rail().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });

  it("reaches every module from the rail by scrolling it", async () => {
    await open(594, 368);
    const nav = screen.getByRole("navigation", { name: "Wedding modules" });
    for (const name of ["Overview", "Registry", "Settings"]) {
      const row = within(nav).getByRole("button", { name: new RegExp(`^${name}`) });
      row.focus();
      await nextFrame();
      const at = row.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      expect(row.contains(hit), `${name} is on screen`).toBe(true);
    }
  });
});

describe("windows that are not a phone held sideways", () => {
  it("keeps the tab bar and one column on a page zoomed to 320 by 256", async () => {
    await open(320, 256);
    await expect.poll(() => document.querySelector("nav[data-tab-bar]")).not.toBeNull();
    expect(rail().offsetWidth).toBe(0);
    const panel = document.querySelector<HTMLElement>('[class*="@container/panel"]')!;
    expect(panel.offsetWidth).toBeGreaterThanOrEqual(265);
  });

  it("keeps the toggle, the plan and the stuck top bar in a low window on a desktop", async () => {
    await open(1280, 400);
    await expect.poll(railWidth).toBe(OPEN);
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeTruthy();
    expect(document.querySelector<HTMLElement>("[data-rail-plan]")!.offsetHeight).toBeGreaterThan(
      0,
    );
    document.querySelector<HTMLElement>('[class*="@container/panel"]')!.style.minHeight = "2000px";
    window.scrollTo(0, 300);
    await nextFrame();
    expect(document.querySelector("header")!.getBoundingClientRect().top).toBe(0);
  });
});

describe("the wedding card's room in a phone's landscape window", () => {
  it("closes beside the icons and leaves nothing to tab to", async () => {
    await open(951, 585);
    await expect.poll(railWidth).toBe(ICONS);
    const room = document.querySelector<HTMLElement>("[data-rail-card-room]")!;
    expect(room.offsetHeight).toBe(8);
    expect(document.querySelector<HTMLElement>("[data-rail-card]")?.offsetHeight ?? 0).toBe(0);
  });

  it("stays open beside an open rail, and in a taller window", async () => {
    const room = () => document.querySelector<HTMLElement>("[data-rail-card-room]")!.offsetHeight;
    await open(951, 900);
    await expect.poll(railWidth).toBe(ICONS);
    expect(room()).toBe(108);
    await page.viewport(951, 585);
    await press("Expand sidebar");
    await expect.poll(railWidth).toBeGreaterThan(200);
    expect(room()).toBe(108);
  });
});

describe("the open module's row in a short rail", () => {
  const inScroller = () => {
    const box = document.querySelector("[data-rail-scroll]")!.getBoundingClientRect();
    const row = rail().querySelector("[aria-current=page]")!.getBoundingClientRect();
    return row.height > 0 && row.top >= box.top - 0.5 && row.bottom <= box.bottom + 0.5;
  };

  for (const module of ["guests", "seating", "invite", "registry"] as const) {
    it(`is scrolled into view: ${module}`, async () => {
      await open(594, 368, module);
      await expect.poll(railWidth).toBe(ICONS);
      await expect.poll(inScroller).toBe(true);
    });
  }

  it("is scrolled into view when the module changes", async () => {
    const shown = await open(594, 368, "overview");
    await expect.poll(inScroller).toBe(true);
    shown.setModule("registry");
    await expect
      .poll(() => rail().querySelector("[aria-current=page]")?.textContent)
      .toContain("Registry");
    await expect.poll(inScroller).toBe(true);
  });

  it("is scrolled up to when it stands above the rows on screen", async () => {
    const shown = await open(594, 368, "registry");
    await expect.poll(inScroller).toBe(true);
    const down = document.querySelector("[data-rail-scroll]")!.scrollTop;
    expect(down).toBeGreaterThan(50);
    shown.setModule("overview");
    await expect
      .poll(() => rail().querySelector("[aria-current=page]")?.textContent)
      .toContain("Overview");
    await expect.poll(inScroller).toBe(true);
  });

  it("leaves the rail still when it is on screen already", async () => {
    const shown = await open(594, 368, "registry");
    await expect.poll(inScroller).toBe(true);
    const at = () => document.querySelector("[data-rail-scroll]")!.scrollTop;
    const before = at();
    shown.setModule("invite");
    await expect
      .poll(() => rail().querySelector("[aria-current=page]")?.textContent)
      .toContain("Invite");
    await nextFrame();
    expect(inScroller()).toBe(true);
    expect(at()).toBe(before);
  });
});

describe("either side of the short window's lines", () => {
  const toggle = () => screen.queryByRole("button", { name: /^(Expand|Collapse) sidebar$/ });

  for (const [width, height] of [
    [844, 390],
    [932, 430],
    [932, 447],
  ] as const) {
    it(`is a phone held sideways at ${width} by ${height}`, async () => {
      localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
      await open(width, height, "settings");
      await expect.poll(railWidth).toBe(ICONS);
      expect(toggle()).toBeNull();
      expect(document.querySelector("header")!.getBoundingClientRect().height).toBeCloseTo(49, 0);
      expect(rail().getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight);
      await expect.poll(() => document.querySelector("nav[data-tab-bar]")).toBeNull();
    });
  }

  it("gives the rail the host opened back when only the height grows", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
    await open(932, 430, "settings");
    await expect.poll(railWidth).toBe(ICONS);
    await page.viewport(932, 700);
    await expect.poll(railWidth).toBeGreaterThan(200);
    await page.viewport(932, 430);
    await expect.poll(railWidth).toBe(ICONS);
  });

  it("is not one a pixel taller, at 932 by 448", async () => {
    await open(932, 448, "settings");
    await expect.poll(railWidth).toBe(ICONS);
    expect(toggle()).not.toBeNull();
    expect(document.querySelector("header")!.getBoundingClientRect().height).toBeCloseTo(65, 0);
  });
});

describe("the wedding card on an unfolded phone", () => {
  it("has no room under 640px of height, and its own from there", async () => {
    const room = () => document.querySelector<HTMLElement>("[data-rail-card-room]")!.offsetHeight;
    await open(951, 639);
    await expect.poll(railWidth).toBe(ICONS);
    expect(room()).toBe(8);
    await page.viewport(951, 640);
    await expect.poll(room).toBe(108);
  });

  it("is there, unseen, and the Tab key passes it by", async () => {
    await open(951, 585, "overview");
    await expect.poll(railWidth).toBe(ICONS);
    const card = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-rail-card]");
      if (!el) throw new Error("no card");
      return el;
    });
    expect(card.offsetHeight).toBe(0);
    screen.getByRole("button", { name: "Expand sidebar" }).focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.textContent).toContain("Overview");
    expect(document.activeElement?.closest("nav")).not.toBeNull();
  });
});
