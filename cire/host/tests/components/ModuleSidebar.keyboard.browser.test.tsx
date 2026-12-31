import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import ModuleSidebar, { BESIDE_RAIL } from "../../src/components/ModuleSidebar";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { focusInk } from "../test-support/focus-ink";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  __resetModuleRowsStore();
  __resetUpgradeStore();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/module-rows")) return json({ budgetLines: 3, tasks: 0, gifts: 0 });
    if (url.endsWith("/catalogue")) {
      return json({
        tier: "ivory",
        upgrades: [
          {
            tier: "gold",
            fromTier: "ivory",
            title: "Gold tier",
            blurb: "Your budget, checklist and gift registry.",
            amountMinor: 2900,
            currency: "AUD",
          },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  });
});

afterEach(() => {
  for (const d of document.querySelectorAll("dialog[open]")) (d as HTMLDialogElement).close();
  cleanup();
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
});

function mountAt(width: number, opts: { canManage?: boolean } = {}) {
  return render(() => (
    <div class="@container/shell" style={{ width: `${width}px` }}>
      <div class={BESIDE_RAIL}>
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="our-day"
          canManage={opts.canManage ?? true}
          active="overview"
          tier="ivory"
          onSelect={() => {}}
        />
      </div>
    </div>
  ));
}

function liftPastCardAndPlanningHeading(container: HTMLElement): void {
  const rows = within(container.querySelector<HTMLElement>("nav[aria-label='Wedding modules']")!);
  const events = rows.getByRole("button", { name: "Events" }).getBoundingClientRect();
  const checklist = rows.getByRole("button", { name: /^Checklist/ }).getBoundingClientRect();
  const shell = container.querySelector<HTMLElement>("div.\\@container\\/shell")!;
  const room = container.querySelector("[data-rail-card-room]")!.getBoundingClientRect();
  shell.style.marginTop = `${events.bottom - checklist.top - (room.height - 8)}px`;
}

function uncapRail(container: HTMLElement): void {
  container.querySelector<HTMLElement>("[data-rail]")!.style.maxHeight = "none";
}

async function tabTo(target: Element, limit = 12): Promise<void> {
  for (let i = 0; i < limit && document.activeElement !== target; i++) await userEvent.tab();
  expect(document.activeElement).toBe(target);
}

const TRAP_FOCUSABLE =
  'a[href]:not([tabindex="-1"]), button:not([tabindex="-1"]), input:not([tabindex="-1"]), ' +
  'textarea:not([tabindex="-1"]), select:not([tabindex="-1"]), details:not([tabindex="-1"]), ' +
  '[tabindex]:not([tabindex="-1"])';

const focused = () => document.activeElement;
const upgradeButton = () => screen.queryByRole("button", { name: "Upgrade to Gold" });
const cardOf = (button: Element) => button.closest<HTMLElement>('[role="dialog"]')!;
const origin = (el: Element) => getComputedStyle(el).transformOrigin.split(" ").map(parseFloat);
const size = (el: Element) => {
  const style = getComputedStyle(el);
  return { width: parseFloat(style.width), height: parseFloat(style.height) };
};

function paintsOutline(el: Element): boolean {
  const style = getComputedStyle(el);
  return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
}

describe("on the rail", () => {
  const rail = (container: HTMLElement) =>
    container.querySelector<HTMLElement>("nav[aria-label='Wedding modules']")!;
  const lockedRow = (container: HTMLElement, label: string) =>
    within(rail(container)).getByRole("button", { name: new RegExp(`^${label} — locked`) });

  it("moves focus from the locked row to a ringed, named Upgrade button on Enter", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");

    await tabTo(row);
    await userEvent.keyboard("{Enter}");

    await expect.poll(focused).toBe(upgradeButton());
    expect(upgradeButton()).not.toBeNull();
    expect(paintsOutline(upgradeButton()!)).toBe(true);
  });

  it("keeps the card after the row in the tab order, both ways", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.tab({ shift: true });
    expect(focused()).toBe(row);
    expect(upgradeButton()).not.toBeNull();

    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());

    await userEvent.tab();
    expect(focused()).toBe(lockedRow(container, "Run sheet"));
    await expect.poll(upgradeButton).toBeNull();
  });

  it("reaches an owner's download after the upgrade, then the next row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200, { canManage: true });
    const row = lockedRow(container, "Budget");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const download = await screen.findByRole("button", { name: "Download as CSV" });

    await userEvent.tab();
    expect(focused()).toBe(download);

    await userEvent.tab();
    expect(focused()).toBe(within(rail(container)).getByRole("button", { name: "Vendors" }));
  });

  it("moves a co-host's focus onto a card with no upgrade, and Escape gives it back to the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200, { canManage: false });
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");

    const card = await vi.waitFor(() => {
      const open = document.querySelector<HTMLElement>('[role="dialog"][data-open]');
      expect(open?.textContent).toContain("Planning checklist");
      return open!;
    });
    await expect.poll(focused).toBe(card);
    expect(upgradeButton()).toBeNull();

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => card.isConnected).toBe(false);
    await expect.poll(focused).toBe(row);
  });

  it("keeps every row Tab reaches on the scrolled rail clear of the box's edges and the fade", async () => {
    await page.viewport(1280, 600);
    const { container } = mountAt(1200);
    const scroller = container.querySelector<HTMLElement>("[data-rail-scroll]")!;
    const fade = container.querySelector<HTMLElement>("[data-rail-fade]")!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    const band = () => {
      const after = getComputedStyle(fade, "::after");
      return { opacity: Number(after.opacity), height: Number.parseFloat(after.height) };
    };
    const RING = 4;
    // WARNING: scroll offsets snap to whole pixels, so an edge can land up to 1px past a fractional row.
    const check = async (direction: string) => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const row = document.activeElement as HTMLElement;
      const at = row.getBoundingClientRect();
      const edge = scroller.getBoundingClientRect();
      const { opacity, height } = band();
      const floor = edge.bottom - (opacity > 0.1 ? height : 0);
      const name = `${row.textContent} (${direction}, band ${opacity.toFixed(2)})`;
      expect(at.top - RING, `${name}: ring below the box's top`).toBeGreaterThanOrEqual(
        edge.top - 1,
      );
      expect(at.bottom + RING, `${name}: ring above the fade`).toBeLessThanOrEqual(floor + 1);
    };

    const visited: string[] = [];
    (document.activeElement as HTMLElement | null)?.blur();
    for (let i = 0; i < 16; i++) {
      await userEvent.tab();
      if (!scroller.contains(document.activeElement)) {
        if (visited.length > 0) break;
        continue;
      }
      visited.push(document.activeElement!.textContent ?? "");
      await check("down");
    }
    expect(visited).toHaveLength(11 - 1);
    for (let i = 0; i < 16; i++) {
      await userEvent.tab({ shift: true });
      if (!scroller.contains(document.activeElement)) continue;
      await check("up");
      if (document.activeElement!.textContent === "Overview") break;
    }
  });

  it("opens a locked card from the scrolled rail without scrolling it, lined up with its row", async () => {
    await page.viewport(1280, 640);
    const { container } = mountAt(1200);
    const scroller = container.querySelector<HTMLElement>("[data-rail-scroll]")!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    const row = lockedRow(container, "Registry");
    await tabTo(row, 16);
    const at = scroller.scrollTop;
    expect(at).toBeGreaterThan(0);
    const before = row.getBoundingClientRect();

    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);
    await Promise.all(card.getAnimations().map((a) => a.finished));

    expect(scroller.scrollTop).toBe(at);
    expect(row.getBoundingClientRect().top).toBe(before.top);
    const placed = card.getBoundingClientRect();
    const level = Math.min(
      Math.abs(placed.top - before.top),
      Math.abs(placed.bottom - before.bottom),
    );
    expect(level, "the card's top or foot level with the row's").toBeLessThan(1);
    expect(placed.bottom, "the card reaches below the rail's scroll box").toBeGreaterThan(
      scroller.getBoundingClientRect().bottom,
    );
    await page.screenshot({
      path: "__screenshots__/ModuleSidebar.keyboard.browser.test.tsx/rail-scrolled-locked-card.png",
    });
  });

  it("outlines a co-host's focused card, which holds no control, in a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    try {
      await page.viewport(1280, 900);
      const { container } = mountAt(1200, { canManage: false });
      const row = lockedRow(container, "Checklist");
      await tabTo(row);
      await userEvent.keyboard("{Enter}");
      const card = await vi.waitFor(() => {
        const open = document.querySelector<HTMLElement>('[role="dialog"][data-open]');
        expect(open).not.toBeNull();
        return open!;
      });
      await expect.poll(focused).toBe(card);
      expect(card.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(card).outlineStyle).not.toBe("none");
      expect(Number.parseFloat(getComputedStyle(card).outlineWidth)).toBeGreaterThan(0);
    } finally {
      await commands.emulateMedia({ forcedColors: "none" });
    }
  });

  it("closes the card on Escape and gives focus back to the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.keyboard("{Escape}");

    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("opens the purchase dialog with focus on Cancel, and Escape comes back to the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);

    await userEvent.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(card.isConnected).toBe(false);

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("gives focus back to the footer's Upgrade when its dialog closes", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const upgrade = within(rail(container)).getByRole("button", {
      name: "Upgrade to the Gold plan",
    });
    await tabTo(upgrade, 16);
    await userEvent.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(upgrade);
  });

  it("gives focus back to the row when the dialog's Cancel is pressed", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("leaves focus where it was when a pointer's preview closes", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    expect(focused()).toBe(document.body);

    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    await userEvent.unhover(row);

    await expect.poll(upgradeButton).toBeNull();
    await new Promise((done) => setTimeout(done, 100));
    expect(focused()).toBe(document.body);
  });

  it("gives focus back to the row on Escape after a pointer's preview has closed", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    await userEvent.unhover(row);
    await expect.poll(upgradeButton).toBeNull();

    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    await userEvent.keyboard("{Escape}");
    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("grows the card from its top left corner, level with the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);

    expect(getComputedStyle(card).animationName).toBe("menu-pop-in");
    expect(origin(card)).toEqual([0, 0]);
    await Promise.all(card.getAnimations().map((a) => a.finished));
    expect(card.getBoundingClientRect().top).toBeCloseTo(row.getBoundingClientRect().top, 0);
    expect(card.getBoundingClientRect().left - row.getBoundingClientRect().right).toBeCloseTo(8, 0);
  });

  it("puts the card in the rail right after its row, where a screen reader reads it next", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);

    expect(container.contains(card)).toBe(true);
    expect(row.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lines the card up with the row's foot when the window ends below the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    uncapRail(container);
    const foot = lockedRow(container, "Seating").getBoundingClientRect().bottom;
    await page.viewport(1280, Math.ceil(foot) + 48);
    const row = lockedRow(container, "Seating");
    row.focus();
    await userEvent.keyboard("{Enter}");
    const upgrade = await screen.findByRole("button", { name: "Upgrade to Gold" });
    await expect.poll(focused).toBe(upgrade);
    const card = cardOf(upgrade);
    await Promise.all(card.getAnimations().map((a) => a.finished));

    expect(card.getBoundingClientRect().bottom).toBeCloseTo(row.getBoundingClientRect().bottom, 0);
    expect(card.getBoundingClientRect().top).toBeGreaterThan(8);
    expect(origin(card)).toEqual([0, size(card).height]);
  });

  async function openAt(container: HTMLElement, label: string, height: number) {
    await page.viewport(1280, height);
    const row = lockedRow(container, label);
    row.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    const card = document.activeElement!.closest<HTMLElement>('[role="dialog"]')!;
    await Promise.all(card.getAnimations().map((a) => a.finished));
    return { row: row.getBoundingClientRect(), card: card.getBoundingClientRect() };
  }

  async function measure(container: HTMLElement, label: string) {
    const { row, card } = await openAt(container, label, 900);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="dialog"][data-open]')).toBeNull();
    return { top: row.top, bottom: row.bottom, height: card.height };
  }

  it("lines the card up with the row's foot once its own foot would come within 8px of the window's", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    uncapRail(container);
    const at = await measure(container, "Seating");
    const height = Math.ceil(at.top + at.height + 4);
    expect(height).toBeLessThan(at.top + at.bottom);

    const { row, card } = await openAt(container, "Seating", height);
    expect(card.bottom).toBeCloseTo(row.bottom, 0);
  });

  it("keeps the card level with a row in the window's top half, even when its foot passes the window's", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    uncapRail(container);
    liftPastCardAndPlanningHeading(container);
    const at = await measure(container, "Checklist");
    const height = Math.ceil(at.top + at.bottom);
    expect(at.top + at.height).toBeGreaterThan(height - 8);

    const { row, card } = await openAt(container, "Checklist", height);
    expect(Math.abs(card.top - row.top)).toBeLessThan(4);
  });

  it("keeps the card level with a row in the window's bottom half when the card fits below it", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    uncapRail(container);
    const at = await measure(container, "Seating");
    const height = Math.round((at.top + at.height + 8 + at.top + at.bottom) / 2);
    expect(at.top + at.height + 8).toBeLessThan(height);
    expect(height).toBeLessThan(at.top + at.bottom);

    const { row, card } = await openAt(container, "Seating", height);
    expect(card.top).toBeCloseTo(row.top, 0);
  });

  it("keeps an owner's card lined up with the row's top once its download arrives, until the keyboard goes into a card the pointer opened", async () => {
    await page.viewport(1280, 900);
    const answer = authFetch.getMockImplementation()!;
    let release = () => {};
    const holdCount = () => {
      __resetModuleRowsStore();
      const held = new Promise<void>((done) => (release = done));
      authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/module-rows")) await held;
        return answer(url, init);
      });
    };
    const { container } = mountAt(1200, { canManage: true });
    uncapRail(container);
    liftPastCardAndPlanningHeading(container);
    const opened = await openAt(container, "Budget", 900);
    await screen.findByRole("button", { name: "Download as CSV" });
    const tall = cardOf(upgradeButton()!);
    await Promise.all(tall.getAnimations().map((a) => a.finished));
    const full = {
      top: opened.row.top,
      bottom: opened.row.bottom,
      height: tall.getBoundingClientRect().height,
    };
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="dialog"][data-open]')).toBeNull();

    holdCount();
    const short = await openAt(container, "Budget", 900);
    expect(screen.queryByRole("button", { name: "Download as CSV" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="dialog"][data-open]')).toBeNull();
    const low = Math.ceil(full.top + short.card.height + 10);
    const high = Math.floor(Math.min(full.top + full.height + 6, full.top + full.bottom - 2));
    expect(low, "a window where the short card fits below and the grown one does not").toBeLessThan(
      high,
    );

    holdCount();
    const height = Math.round((low + high) / 2);
    const { row, card } = await openAt(container, "Budget", height);
    expect(card.top).toBeCloseTo(row.top, 0);
    release();
    await screen.findByRole("button", { name: "Download as CSV" });
    const grown = cardOf(upgradeButton()!);
    await expect
      .poll(() => Math.round(grown.getBoundingClientRect().bottom))
      .toBe(window.innerHeight - 8);
    expect(grown.dataset.align).toBe("start");
    await page.viewport(1280, height + 1);
    await expect
      .poll(() => Math.round(grown.getBoundingClientRect().bottom))
      .toBe(window.innerHeight - 8);
    expect(grown.dataset.align).toBe("start");

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="dialog"][data-open]')).toBeNull();
    holdCount();
    await page.viewport(1280, height);
    const budget = lockedRow(container, "Budget");
    await tabTo(budget);
    await userEvent.hover(budget);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    const preview = cardOf(upgradeButton()!);
    release();
    await screen.findByRole("button", { name: "Download as CSV" });
    await expect
      .poll(() => Math.round(preview.getBoundingClientRect().bottom))
      .toBe(window.innerHeight - 8);
    expect(preview.dataset.align).toBe("start");

    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());
    await expect.poll(() => preview.dataset.align).toBe("end");
    expect(Math.round(preview.getBoundingClientRect().top)).toBe(8);
  });

  it("outlines the card under a contrast theme after a press on a blank part of it and a key", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    try {
      await page.viewport(1280, 900);
      const { container } = mountAt(1200);
      await userEvent.click(lockedRow(container, "Checklist"));
      await expect.poll(focused).toBe(upgradeButton());
      const card = cardOf(upgradeButton()!);
      await Promise.all(card.getAnimations().map((a) => a.finished));
      await userEvent.click(card, { position: { x: 4, y: 4 } });
      expect(focused()).toBe(card);
      await userEvent.keyboard("x");
      expect(card.matches(":focus-visible")).toBe(true);
      const style = getComputedStyle(card);
      expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
        "solid",
        "2px",
        "2px",
      ]);
    } finally {
      await commands.emulateMedia({ forcedColors: "none" });
    }
  });

  const ringShadow = () => `${focusInk()} 0px 0px 0px 2px`;

  const openByPointer = async (canManage: boolean) => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200, { canManage });
    await userEvent.click(lockedRow(container, "Checklist"));
    const title = await screen.findByText("Planning checklist");
    const card = title.closest<HTMLElement>("[role='dialog']")!;
    if (canManage) await expect.poll(focused).toBe(upgradeButton());
    else await expect.poll(focused).toBe(card);
    await Promise.all(card.getAnimations().map((a) => a.finished));
    return card;
  };

  it("rings an owner's card only once the card itself holds keyboard focus", async () => {
    const card = await openByPointer(true);
    expect(card.contains(focused())).toBe(true);
    expect(getComputedStyle(card).boxShadow).not.toContain(ringShadow());

    await userEvent.click(card, { position: { x: 4, y: 4 } });
    expect(focused()).toBe(card);
    await userEvent.keyboard("x");
    expect(card.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(card).boxShadow).toContain(ringShadow());
  });

  it("rings a co-host's card, which holds no control, on a key and not as a pointer opens it", async () => {
    const card = await openByPointer(false);
    expect(getComputedStyle(card).boxShadow).not.toContain(ringShadow());

    await userEvent.keyboard("x");
    expect(card.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(card).boxShadow).toContain(ringShadow());
  });

  it("rings a co-host's card at once when the keyboard opens it", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200, { canManage: false });
    await tabTo(lockedRow(container, "Checklist"));
    await userEvent.keyboard("{Enter}");
    const title = await screen.findByText("Planning checklist");
    const card = title.closest<HTMLElement>("[role='dialog']")!;
    await expect.poll(focused).toBe(card);
    await Promise.all(card.getAnimations().map((a) => a.finished));
    expect(getComputedStyle(card).boxShadow).toContain(ringShadow());
  });

  it("leaves in one frame with a transition running inside it", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    await tabTo(lockedRow(container, "Checklist"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);
    expect(card.hasAttribute("data-open")).toBe(true);
    await Promise.all(card.getAnimations().map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const upgrade = upgradeButton()!;
      upgrade.classList.add("slow-fade");
      void getComputedStyle(upgrade).opacity;
      upgrade.style.opacity = "0.5";
      expect(upgrade.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(card.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });

  it("shows a collapsed item's tooltip on focus without moving the focus", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const overview = within(rail(container)).getByRole("button", { name: "Overview" });

    await tabTo(overview);

    const tip = await vi.waitFor(() => {
      const shown = document.querySelector<HTMLElement>("[data-rail-tip]");
      expect(shown?.textContent).toContain("Overview");
      return shown!;
    });
    expect(focused()).toBe(overview);
    expect(tip.contains(focused())).toBe(false);
  });

  it("names the wedding's plan in the collapsed Settings row's tooltip on focus", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const settings = within(rail(container)).getByRole("button", { name: "Settings" });

    await tabTo(settings, 16);

    await vi.waitFor(() =>
      expect(document.querySelector("[data-rail-tip]")?.textContent).toBe(
        "SettingsProfile, budget, co-hosts, and exportIvory plan",
      ),
    );
    expect(focused()).toBe(settings);
  });

  it("keeps a card the pointer opened once the keyboard has gone into it", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);

    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    expect(focused()).toBe(row);

    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());

    await userEvent.unhover(row);
    await new Promise((done) => setTimeout(done, 600));
    expect(upgradeButton()).not.toBeNull();
    expect(focused()).toBe(upgradeButton());

    await userEvent.keyboard("{Escape}");
    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("closes a pointer's preview once the pointer leaves the card", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    const card = cardOf(upgradeButton()!);
    await userEvent.hover(card);
    await userEvent.unhover(card);
    await expect.poll(() => card.isConnected, { timeout: 5000 }).toBe(false);
  });

  it("shows no label on a collapsed row the mouse's Cancel gives the focus back to", async () => {
    localStorage.setItem(RAIL_PREFERENCE_KEY, "collapsed");
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await userEvent.click(row);
    await expect.poll(upgradeButton).not.toBeNull();
    await userEvent.click(upgradeButton()!);
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect.poll(focused).toBe(row);

    await new Promise(requestAnimationFrame);
    expect(document.querySelector("[data-rail-tip]")).toBeNull();
  });
});

describe("in the sheet", () => {
  beforeAll(async () => {
    await import("../../src/components/MenuSheet");
  });
  const sheet = () => screen.getByRole("dialog", { name: "Wedding modules" });
  const sheetTrigger = () => screen.getByRole("button", { name: /open wedding navigation$/ });
  const lockedRow = (label: string) =>
    within(sheet()).getByRole("button", { name: new RegExp(`^${label} — locked`) });

  async function openSheetAndCard() {
    await page.viewport(414, 896);
    mountAt(375);
    await tabTo(sheetTrigger());
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    const row = lockedRow("Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    return row;
  }

  it("gives focus back to More when the menu closes, by Escape or by its ×", async () => {
    await page.viewport(414, 896);
    mountAt(375);
    const more = sheetTrigger();
    await tabTo(more);
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    await expect.poll(focused).toBe(more);

    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close modules" }));
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    await expect.poll(focused).toBe(more);
  });

  it("gives focus back to More when a press opened the menu without focusing it", async () => {
    await page.viewport(414, 896);
    mountAt(375);
    const more = sheetTrigger();
    (document.activeElement as HTMLElement | null)?.blur();
    more.click();
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    await expect.poll(focused).toBe(more);
  });

  it("gives focus to the rail's open module when the shell widens with the menu open", async () => {
    await page.viewport(1280, 896);
    const { container } = mountAt(375);
    await tabTo(sheetTrigger());
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    container.querySelector<HTMLElement>("div.\\@container\\/shell")!.style.width = "1100px";
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    const open = document.querySelector<HTMLElement>('[data-rail] [aria-current="page"]')!;
    await expect.poll(focused).toBe(open);
  });

  it("lets focus into the card past the sheet's focus trap", async () => {
    const row = await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    expect(paintsOutline(upgradeButton()!)).toBe(true);

    await userEvent.tab({ shift: true });
    await expect.poll(focused).toBe(row);
    await userEvent.tab();
    await expect.poll(focused).toBe(upgradeButton());
  });

  it("moves on from the card's last button to the next row in the sheet", async () => {
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
    const trapStops = sheet().querySelectorAll(TRAP_FOCUSABLE);
    expect(trapStops[trapStops.length - 1]).not.toBe(upgradeButton());

    await userEvent.tab();

    await expect.poll(focused).toBe(lockedRow("Run sheet"));
    await expect.poll(upgradeButton).toBeNull();
    expect(sheet()).toBeTruthy();
  });

  it("grows the card from the middle of its foot, above the row", async () => {
    const row = await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    const card = cardOf(upgradeButton()!);

    expect(origin(card)).toEqual([size(card).width / 2, size(card).height]);
    await Promise.all(card.getAnimations().map((a) => a.finished));
    await vi.waitFor(() =>
      expect(row.getBoundingClientRect().top - card.getBoundingClientRect().bottom).toBeCloseTo(
        8,
        0,
      ),
    );
  });

  it("closes only the card on Escape, leaving the sheet open on the row", async () => {
    const row = await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.keyboard("{Escape}");

    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
    expect(sheet()).toBeTruthy();
  });

  it("hands the upgrade to the purchase dialog, and Escape returns to the sheet's trigger", async () => {
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());

    let hiddenWhenFocused: Element | null | undefined;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element;
      if (target.textContent === "Cancel") {
        hiddenWhenFocused = target.closest('[aria-hidden="true"]');
      }
    };
    document.addEventListener("focusin", onFocusIn);
    await userEvent.keyboard("{Enter}");
    document.removeEventListener("focusin", onFocusIn);

    expect(hiddenWhenFocused).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    expect(focused()).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(sheetTrigger());
  });

  it("gives the purchase dialog the focus and a press as the menu leaves, at 390px", async () => {
    await page.viewport(390, 844);
    mountAt(390);
    await userEvent.click(sheetTrigger());
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.click(lockedRow("Checklist"));
    const upgrade = await vi.waitFor(() => {
      const found = upgradeButton();
      expect(found, "the card's upgrade button").not.toBeNull();
      return found!;
    });

    await userEvent.click(upgrade);
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await expect.poll(focused).toBe(cancel);
    await userEvent.click(cancel);

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
  });

  it("returns to the sheet's trigger when the dialog's Cancel is pressed", async () => {
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(sheetTrigger());
  });
});

describe("the sheet's card without the Popover API", () => {
  let showPopover: PropertyDescriptor | undefined;
  let unstyled: HTMLStyleElement | undefined;

  beforeAll(async () => {
    await import("../../src/components/MenuSheet");
  });

  beforeEach(() => {
    showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    unstyled = document.createElement("style");
    unstyled.textContent = "[popover]:not(:popover-open) { display: block; }";
    document.head.append(unstyled);
  });

  afterEach(() => {
    if (showPopover) Object.defineProperty(HTMLElement.prototype, "showPopover", showPopover);
    unstyled?.remove();
    unstyled = undefined;
  });

  it("renders inside the menu, on top, and takes a press there", async () => {
    await page.viewport(414, 896);
    mountAt(375);
    await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
    const sheet = await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.click(within(sheet).getByRole("button", { name: /^Checklist — locked/ }));

    const upgrade = await vi.waitFor(() => {
      const found = upgradeButton();
      expect(found, "the card's upgrade button").not.toBeNull();
      return found!;
    });
    expect(sheet.contains(upgrade)).toBe(true);
    expect(upgrade.closest('[aria-hidden="true"]')).toBeNull();
    const at = upgrade.getBoundingClientRect();
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    expect(hit !== null && upgrade.contains(hit), "the upgrade button is on top").toBe(true);

    await userEvent.click(upgrade);
    await screen.findByRole("dialog", { name: /upgrade: gold/i });
  });
});
