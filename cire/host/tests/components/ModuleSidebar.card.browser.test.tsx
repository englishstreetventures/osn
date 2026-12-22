import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => ({ markSeq: 0, rows: [] }),
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/components/GettingStarted", () => ({ default: () => <div /> }));

import ModuleShell from "../../src/components/ModuleShell";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { defaultSub, type Module } from "../../src/lib/dashboard-route";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { eventPayload, guestList } from "../test-support/rsvp-guests";
import { resetViewCaches } from "../test-support/view-caches";

const COLLAPSED = 42;

const shot = (name: string) => `__screenshots__/ModuleSidebar.card.browser.test.tsx/${name}.png`;

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

interface Wedding {
  date?: string | null;
  replies?: { invited: number; responded: number };
  owner?: boolean;
  module?: Module;
  hold?: Promise<void>;
}

function answer({ date = inDays(142), replies = { invited: 120, responded: 84 }, hold }: Wedding) {
  const ceremony = {
    ...eventPayload("evt_ceremony", "Ceremony", guestList(12), 0),
    ...replies,
    noResponse: replies.invited - replies.responded,
  };
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/settings")) {
      await hold;
      return json({
        wedding: { id: "wed_1", slug: "r-and-v", displayName: "R & V", weddingDate: date },
      });
    }
    if (path.endsWith("/rsvps")) return json({ events: [ceremony] });
    if (path.endsWith("/tasks")) return json({ tasks: [] });
    if (path.endsWith("/vendors")) return json({ vendors: [] });
    if (path.endsWith("/budget")) {
      return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
    }
    return json([]);
  });
}

function mount(wedding: Wedding = {}) {
  answer(wedding);
  const [module, setModule] = createSignal<Module>(wedding.module ?? "events");
  render(() => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <header class="border-border bg-bg/95 sticky top-0 z-30 border-b">
          <div class="page-frame h-[calc(var(--chrome-h)-1px)]" />
        </header>
        <main class="page-frame @container/page flex flex-col gap-8 py-8 @2xl/frame:py-10">
          <ModuleShell
            weddingId="wed_1"
            weddingName="R & V"
            weddingSlug="r-and-v"
            callerRole={(wedding.owner ?? true) ? "owner" : "viewer"}
            canManage={wedding.owner ?? true}
            canEdit={wedding.owner ?? true}
            module={module()}
            sub={defaultSub(module())}
            onModule={setModule}
            onSub={() => {}}
            tier="crimson"
            entitlements={[]}
            guestCap={1000}
          />
        </main>
      </div>
    </div>
  ));
  return (next: Module) => {
    setModule(next);
    flush();
  };
}

const rail = () => document.querySelector<HTMLElement>("[data-rail]")!;
const nav = () => screen.getByRole("navigation", { name: "Wedding modules" });
const row = (name: string) =>
  within(nav()).getByRole("button", { name: new RegExp(`^${name}(,|$)`) });
const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
const card = () => rail().querySelector<HTMLElement>("[data-rail-card]");
const scroller = () => rail().querySelector<HTMLElement>("[data-rail-scroll]")!;
const tip = () => document.querySelector<HTMLElement>("[data-rail-tip]");
const box = (el: Element) => el.getBoundingClientRect();
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const pill = () =>
  [...nav().querySelectorAll<HTMLElement>("span[aria-hidden='true'][style]")].find(
    (each) => each.style.opacity === "1",
  )!;

async function drawn(): Promise<HTMLElement> {
  const found = await vi.waitFor(() => {
    const el = card();
    if (!el) throw new Error("no card");
    return el;
  });
  await Promise.all(found.getAnimations().map((animation) => animation.finished));
  await document.fonts.ready;
  return found;
}

async function still() {
  await vi.waitFor(() =>
    expect(
      rail()
        .getAnimations({ subtree: true })
        .filter((a) => a.timeline instanceof DocumentTimeline),
    ).toHaveLength(0),
  );
  await nextFrame();
}

async function collapse() {
  await userEvent.click(toggle());
  await expect.poll(() => box(rail()).width).toBe(COLLAPSED);
  await still();
}

const rowTops = () =>
  ["Overview", "Checklist", "Registry", "Settings"].map((name) => box(row(name)).top);

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function ratio(el: Element): number {
  const grounds: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    grounds.unshift(getComputedStyle(node).backgroundColor);
  }
  const ground = composite(grounds);
  return contrastRatio(composite([ground, getComputedStyle(el).color]), ground)!;
}

function ringInside(el: HTMLElement) {
  const at = box(el);
  const style = getComputedStyle(el);
  const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  expect(style.outlineStyle).not.toBe("none");
  for (let node = el.parentElement; node && rail().contains(node); node = node.parentElement) {
    const clip = getComputedStyle(node);
    if (clip.overflowX === "visible" && clip.overflowY === "visible") continue;
    const edge = box(node);
    const name = `<${node.localName} class="${node.className}">`;
    expect(at.left - reach, `left, ${name}`).toBeGreaterThanOrEqual(
      edge.left + parseFloat(clip.borderLeftWidth),
    );
    expect(at.top - reach, `top, ${name}`).toBeGreaterThanOrEqual(
      edge.top + parseFloat(clip.borderTopWidth),
    );
    expect(at.right + reach, `right, ${name}`).toBeLessThanOrEqual(
      edge.right - parseFloat(clip.borderRightWidth),
    );
    expect(at.bottom + reach, `bottom, ${name}`).toBeLessThanOrEqual(
      edge.bottom - parseFloat(clip.borderBottomWidth),
    );
  }
}

const words = (root: Element) =>
  [...root.querySelectorAll("*")].filter(
    (el) =>
      !el.closest(".sr-only") &&
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
  );

beforeEach(() => localStorage.removeItem(RAIL_PREFERENCE_KEY));

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
  delete document.documentElement.dataset.theme;
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the rail's wedding card", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const [name, wedding, shown] of [
      ["dated", {}, /^142 days to go/],
      ["undated", { date: null }, /^Set a date/],
      ["undated-co-host", { date: null, owner: false }, /^No date yet/],
      ["no-invites", { replies: { invited: 0, responded: 0 } }, /^142 days to go/],
      ["today", { date: inDays(0) }, /^Today/],
      ["past", { date: inDays(-12) }, /^12 days ago/],
      ["far", { date: inDays(26_500) }, /^26500 days to go/],
    ] as const satisfies readonly (readonly [string, Wedding, RegExp])[]) {
      it(`reads whole, expanded and collapsed: ${name}, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        await page.viewport(1280, 800);
        mount(wedding);
        const el = await drawn();
        expect(el.textContent).toMatch(shown);
        expect(el.textContent?.includes("84 of 120 replied")).toBe(name !== "no-invites");
        await still();
        await page.screenshot({ path: shot(`${theme}-${name}-expanded`) });
        const legible = (root: Element) => {
          expect(words(root).length).toBeGreaterThan(0);
          for (const each of words(root)) {
            const measured = ratio(each);
            expect(
              measured,
              `"${each.textContent}" measured ${measured.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
          }
        };
        legible(el);
        const mono = (root: Element) => {
          const figure = words(root)[0]!;
          expect(figure.textContent).toMatch(/^\d+$/);
          expect(getComputedStyle(figure).fontFamily).toContain("ui-monospace");
        };
        if (name === "dated" || name === "far") mono(el);
        const written = [...el.querySelectorAll("p")]
          .map((line) => line.textContent ?? "")
          .find((line) => /\b\d{4}$/.test(line));
        expect(written === undefined).toBe(name.startsWith("undated"));
        const tops = rowTops();

        await collapse();
        expect(rowTops(), "collapsing moved a row").toEqual(tops);
        const tile = card()!;
        expect(box(tile).width).toBe(COLLAPSED);
        const inner = box(tile.firstElementChild!);
        for (const each of words(tile)) {
          const at = box(each);
          expect(at.left - inner.left, `"${each.textContent}" left`).toBeGreaterThanOrEqual(1);
          expect(inner.right - at.right, `"${each.textContent}" right`).toBeGreaterThanOrEqual(1);
        }
        if (words(tile).length > 0) legible(tile);
        if (name === "dated" || name === "far") mono(tile);
        await userEvent.hover(tile);
        await vi.waitFor(() => expect(tip()?.textContent).toMatch(shown));
        expect(tip()!.textContent?.includes("84 of 120 replied")).toBe(name !== "no-invites");
        expect(tip()!.textContent).toContain(written ?? "");
        await Promise.all(
          tip()!
            .getAnimations()
            .map((animation) => animation.finished),
        );
        expect(Math.abs(box(tip()!).left - box(tile).right - 8)).toBeLessThan(2);
        await page.screenshot({ path: shot(`${theme}-${name}-collapsed`) });
      });
    }
  }

  it("cuts no word short on the narrow rail, with the longest date and the largest counts", async () => {
    await page.viewport(1000, 800);
    const wednesday = new Date(2099, 8, 23);
    expect(wednesday.getDay()).toBe(3);
    mount({ date: "2099-09-23", replies: { invited: 5000, responded: 4999 } });
    const el = await drawn();
    expect(box(rail()).width).toBe(208);
    expect(el.textContent).toContain("23 September 2099");
    for (const line of el.querySelectorAll<HTMLElement>("p, [data-rail-count]")) {
      expect(line.scrollWidth, `"${line.textContent}" is cut`).toBeLessThanOrEqual(
        line.clientWidth || line.scrollWidth,
      );
      expect(box(line).right).toBeLessThanOrEqual(box(el).right - 12);
    }
    await page.screenshot({ path: shot("light-narrow-longest"), element: rail() });
  });

  it("holds its room while its reads are out, so no row moves when they land", async () => {
    await page.viewport(1280, 800);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    mount({ hold });
    await still();
    expect(card()).toBeNull();
    const tops = rowTops();
    await page.screenshot({ path: shot("light-unread"), element: rail() });
    release();
    const el = await drawn();
    expect(el.textContent).toContain("142 days to go");
    expect(rowTops()).toEqual(tops);
  });

  for (const [w, h] of [
    [1280, 800],
    [1280, 600],
  ] as const) {
    it(`glides the rows to and from the Overview with the mark on its row, at ${w}×${h}`, async () => {
      await page.viewport(w, h);
      const go = mount({ module: "overview" });
      await still();
      expect(card()).toBeNull();
      const closed = box(row("Overview")).top;
      expect(closed - box(toggle()).bottom).toBeLessThan(24);
      const onRow = (name: string) => {
        expect(box(pill()).top).toBeCloseTo(box(row(name)).top, 0);
        expect(box(pill()).height).toBeCloseTo(box(row(name)).height, 0);
      };
      onRow("Overview");

      const travel = async (name: Module) => {
        go(name);
        const tops = [box(row("Overview")).top];
        for (let i = 0; i < 60; i++) {
          await nextFrame();
          tops.push(box(row("Overview")).top);
          if (i > 2 && tops.at(-1) === tops.at(-2) && tops.at(-1) !== tops[0]) break;
        }
        await still();
        return tops;
      };
      const down = await travel("checklist");
      const open = box(row("Overview")).top;
      expect(open - closed).toBeCloseTo(100, 0);
      expect(down.filter((top) => top > closed + 1 && top < open - 1).length).toBeGreaterThan(1);
      onRow("Checklist");
      const up = await travel("overview");
      expect(box(row("Overview")).top).toBe(closed);
      expect(up.filter((top) => top > closed + 1 && top < open - 1).length).toBeGreaterThan(1);
      onRow("Overview");

      scroller().scrollTop = scroller().scrollHeight;
      go("registry");
      await still();
      onRow("Registry");
      go("overview");
      await still();
      onRow("Overview");
      go("settings");
      await still();
      onRow("Settings");
    });
  }

  it("moves the rows at once for a reader who asked for no motion", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await page.viewport(1280, 800);
    const go = mount({ module: "overview" });
    await still();
    const closed = box(row("Overview")).top;
    go("events");
    await nextFrame();
    await nextFrame();
    expect(box(row("Overview")).top - closed).toBeCloseTo(100, 0);
  });

  it("scrolls away with the rows on a short window, the footer in place", async () => {
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1366, 657);
      mount();
      const el = await drawn();
      await still();
      expect(box(row("Settings")).bottom).toBeLessThanOrEqual(innerHeight);
      await page.screenshot({ path: shot(`${theme}-1366x657-top`) });
      scroller().scrollTop = scroller().scrollHeight;
      await nextFrame();
      expect(box(el).top).toBeLessThan(box(scroller()).top);
      expect(box(row("Registry")).bottom).toBeLessThanOrEqual(
        box(nav().querySelector("[data-rail-plan]")!).top,
      );
      await page.screenshot({ path: shot(`${theme}-1366x657-end`) });
      cleanup();
      resetViewCaches();
    }
  });

  it("fits above every row at 1280×800, with nothing to scroll", async () => {
    await page.viewport(1280, 800);
    mount();
    await drawn();
    expect(scroller().scrollHeight).toBeLessThanOrEqual(scroller().clientHeight);
  });

  it("keeps the whole focus ring round the way to set a date, and opens its tooltip", async () => {
    await page.viewport(1280, 800);
    mount({ date: null });
    await drawn();
    const link = () => within(card()!).getByRole("link", { name: "Set a date" });
    toggle().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(link());
    ringInside(link());
    await userEvent.tab();
    expect(document.activeElement).toBe(row("Overview"));
    await collapse();
    toggle().focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(link());
    ringInside(link());
    await vi.waitFor(() => expect(tip()?.textContent).toMatch(/^Set a date/));
    await page.screenshot({ path: shot("light-undated-collapsed-focus") });
  });

  it("opens the collapsed card's tooltip from the keyboard, under one name", async () => {
    await page.viewport(1280, 800);
    mount();
    await drawn();
    await collapse();
    toggle().focus();
    await userEvent.tab();
    const tile = within(card()!).getByRole("img", {
      name: /^142 days to go\. .+\. 84 of 120 replied$/,
    });
    expect(document.activeElement).toBe(tile);
    expect(tile.hasAttribute("aria-describedby")).toBe(false);
    expect(tile.hasAttribute("aria-labelledby")).toBe(false);
    ringInside(tile);
    await vi.waitFor(() =>
      expect(tip()?.textContent).toMatch(/^142 days to go.+84 of 120 replied$/),
    );
    await page.screenshot({ path: shot("light-dated-collapsed-focus") });
    await userEvent.keyboard("{Enter}");
    expect(card()).not.toBeNull();
    expect(row("Events").getAttribute("aria-current")).toBe("page");
    await userEvent.tab();
    expect(document.activeElement).toBe(row("Overview"));
  });

  for (const theme of ["light", "dark"] as const) {
    it(`is not on a phone, in the bar or its menu, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(390, 844);
      mount();
      const visible = () =>
        [...document.querySelectorAll<HTMLElement>("body *")]
          .filter((el) => /replied|to go/.test(el.textContent ?? "") && el.checkVisibility())
          .filter((el) => el.closest("[data-rail], nav[data-tab-bar], [role='dialog'], dialog"));
      await vi.waitFor(() => expect(document.querySelector("nav[data-tab-bar]")).not.toBeNull());
      await vi.waitFor(() => expect(card()).not.toBeNull());
      expect(visible()).toHaveLength(0);
      await page.screenshot({ path: shot(`${theme}-390-phone`) });
      await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
      const sheet = await vi.waitFor(() => screen.getByRole("dialog", { name: "Wedding modules" }));
      await expect.poll(() => sheet.hasAttribute("data-starting-style")).toBe(false);
      await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
      expect(visible()).toHaveLength(0);
      await page.screenshot({ path: shot(`${theme}-390-phone-menu`) });
      for (const d of document.querySelectorAll("dialog[open]")) (d as HTMLDialogElement).close();
    });
  }
});
