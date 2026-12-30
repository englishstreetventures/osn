import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { PAGE_MAIN } from "../../src/components/shell-layout";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { defaultSub, type Module } from "../../src/lib/dashboard-route";
import { addDays, localDay } from "../../src/lib/days";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { pictureViewport } from "../test-support/picture-each";
import { eventPayload, guestList } from "../test-support/rsvp-guests";
import { wordBox } from "../test-support/text-lines";
import { resetViewCaches } from "../test-support/view-caches";

const COLLAPSED = 42;
const CARD_HEIGHT = 92;
const CLOSE_DELAY_MS = 300;
const POINTER_STEPS = 12;

const PICTURES = "../../../../test-artifacts/wedding-month";

const shot = (name: string) => `__screenshots__/ModuleSidebar.card.browser.test.tsx/${name}.png`;

const LONG_NAME = "Ceremony and blessing at the old boathouse down by the river";
const UNBROKEN_NAME = "Eheschließungszeremoniegartengesellschaftsnachmittagsvorbereitung";
const ARABIC_NAME = "حفل الزفاف والعشاء في البيت القديم على ضفة النهر مع العائلة والأصدقاء!";
const ARABIC_FIRST_WORD = "حفل";

const dayOf = (days: number) =>
  isoToEpochMilliseconds(`${addDays(localDay(epochMilliseconds()), days)}T15:00:00`);

const inFull = (days: number) =>
  new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric" }).format(
    dayOf(days),
  );

const todayIn = (parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-AU", parts).format(epochMilliseconds());
const TODAY = () => todayIn({ weekday: "long", day: "numeric", month: "long" });

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

interface Wedding {
  days?: number | null;
  name?: string;
  month?: string | null;
  replies?: { invited: number; responded: number };
  owner?: boolean;
  module?: Module;
  hold?: Promise<void>;
  host?: string;
}

function answer({
  days = 142,
  name = "Ceremony",
  month = "2099-06",
  replies = { invited: 120, responded: 84 },
  hold,
}: Wedding) {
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
        wedding: {
          id: "wed_1",
          slug: "r-and-v",
          displayName: "R & V",
          weddingMonth: month,
          country: null,
          currency: "AUD",
        },
      });
    }
    if (path.endsWith("/changes/head")) return json({ revision: "rev-1" });
    if (path.endsWith("/events")) {
      if (days === null) return json([]);
      const start = dayOf(days);
      return json([
        {
          id: "evt_ceremony",
          name,
          slug: "ceremony",
          sortOrder: 0,
          startAt: epochMillisecondsToIso(start),
          endAt: epochMillisecondsToIso(start + 3_600_000),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          address: null,
          description: "",
          dressCodeDescription: null,
          dressCodePalette: null,
          pinterestUrl: null,
          mapsUrl: null,
          imageUrl: null,
          imageCrop: null,
        },
      ]);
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

const onSub = vi.fn();

function mount(wedding: Wedding = {}) {
  answer(wedding);
  const [module, setModule] = createSignal<Module>(wedding.module ?? "events");
  render(() => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <header class="border-border bg-bg/95 sticky top-0 z-30 border-b">
          <div class="page-frame h-[calc(var(--top-bar-h)-1px)]" />
        </header>
        <main class={PAGE_MAIN}>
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
            onSub={onSub}
            tier="crimson"
            entitlements={[]}
            guestCap={1000}
            hostName={"host" in wedding ? wedding.host : "Priya Raman"}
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

const compositeCtx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
let mediaDirty = false;

function composite(layers: readonly string[]): string {
  compositeCtx.clearRect(0, 0, 1, 1);
  for (const layer of layers) {
    compositeCtx.fillStyle = layer;
    compositeCtx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = compositeCtx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function ratio(el: Element, ink = getComputedStyle(el).color): number {
  const grounds: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    grounds.unshift(getComputedStyle(node).backgroundColor);
  }
  const ground = composite(grounds);
  return contrastRatio(composite([ground, ink]), ground)!;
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

const figures: Record<string, unknown> = {};
const round = (n: number) => Math.round(n * 10) / 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Point {
  x: number;
  y: number;
}

const centre = (el: Element): Point => {
  const { left, top, right, bottom } = box(el);
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
};

async function movePointer(from: Point, to: Point) {
  const origin = box(document.body);
  for (let step = 1; step <= POINTER_STEPS; step++) {
    const along = step / POINTER_STEPS;
    await userEvent.hover(document.body, {
      position: {
        x: from.x + (to.x - from.x) * along - origin.left,
        y: from.y + (to.y - from.y) * along - origin.top,
      },
    });
  }
}

const words = (root: Element) =>
  [...root.querySelectorAll("*")].filter(
    (el) =>
      !el.closest(".sr-only") &&
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
  );

beforeEach(() => {
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
});

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  onSub.mockReset();
  resetViewCaches();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
  localStorage.removeItem(RAIL_PREFERENCE_KEY);
  if (mediaDirty) {
    await commands.emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" });
    mediaDirty = false;
  }
});

afterAll(async () => {
  await commands.writeFile(
    ".vitest/rail-card/measurements.json",
    `${JSON.stringify(figures, null, 2)}\n`,
  );
});

describe("the rail's wedding card", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const [name, wedding, shown, tileWords] of [
      ["event", {}, /^142 days to go/, ["142", "days"]],
      ["long-name", { name: LONG_NAME }, /^142 days to go/, ["142", "days"]],
      ["month", { days: null }, /^June 2099/, ["Jun", "2099"]],
      ["set-a-month", { days: null, month: null }, /^Set a month/, []],
      ["no-month-yet", { days: null, month: null, owner: false }, /^No month yet/, []],
      ["no-invites", { replies: { invited: 0, responded: 0 } }, /^142 days to go/, ["142", "days"]],
      ["today", { days: 0 }, /^Today/, ["Today"]],
      ["far", { days: 26_500 }, /^26500 days to go/, ["26500", "days"]],
    ] as const satisfies readonly (readonly [string, Wedding, RegExp, readonly string[]])[]) {
      it(`reads whole at one height, open and collapsed: ${name}, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        await page.viewport(1280, 800);
        const { days = 142, name: event = "Ceremony" }: Wedding = wedding;
        const picture = (state: string) =>
          pictureViewport(`${PICTURES}/rail-${name}-${state}-1280-${theme}.png`);
        mount(wedding);
        const el = await drawn();
        expect(el.textContent).toMatch(shown);
        expect(el.textContent?.includes("84 of 120 replied")).toBe(name !== "no-invites");
        expect(el.textContent?.includes(event)).toBe(days !== null);
        await userEvent.hover(screen.getAllByRole("heading", { level: 2 })[0]!);
        await vi.waitFor(() => expect(tip()).toBeNull());
        await still();
        await picture("open");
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
        const oneHeight = (root: HTMLElement) => {
          const edge = box(root);
          expect(edge.height).toBe(CARD_HEIGHT);
          for (const each of words(root)) {
            const at = box(each);
            expect(at.top, `"${each.textContent}" top`).toBeGreaterThan(edge.top);
            expect(at.bottom, `"${each.textContent}" bottom`).toBeLessThan(edge.bottom);
          }
        };
        legible(el);
        oneHeight(el);
        const mono = (root: Element) => {
          const figure = words(root)[0]!;
          expect(figure.textContent).toMatch(/^\d+$/);
          expect(getComputedStyle(figure).fontFamily).toContain("ui-monospace");
        };
        const counted = days !== null && days > 0;
        if (counted) mono(el);
        const tops = rowTops();

        await collapse();
        expect(rowTops(), "collapsing moved a row").toEqual(tops);
        const tile = card()!;
        expect(box(tile).width).toBe(COLLAPSED);
        oneHeight(tile);
        const inner = box(tile.firstElementChild!);
        for (const each of words(tile)) {
          const at = box(each);
          expect(at.left - inner.left, `"${each.textContent}" left`).toBeGreaterThanOrEqual(1);
          expect(inner.right - at.right, `"${each.textContent}" right`).toBeGreaterThanOrEqual(1);
        }
        if (words(tile).length > 0) legible(tile);
        if (counted) mono(tile);
        expect(words(tile).map((each) => each.textContent)).toEqual(tileWords);
        await userEvent.hover(tile);
        await vi.waitFor(() => expect(tip()?.textContent).toMatch(shown));
        expect(tip()!.textContent?.includes("84 of 120 replied")).toBe(name !== "no-invites");
        expect(tip()!.textContent?.includes(event)).toBe(days !== null);
        expect(tip()!.textContent?.includes(inFull(days ?? 0))).toBe(days !== null);
        expect(tip()!.scrollWidth, "the tooltip cuts nothing").toBeLessThanOrEqual(
          tip()!.clientWidth,
        );
        await Promise.all(
          tip()!
            .getAnimations()
            .map((animation) => animation.finished),
        );
        expect(Math.abs(box(tip()!).left - box(tile).right - 8)).toBeLessThan(2);
        await picture("collapsed");
      });
    }
  }

  for (const [state, wedding] of [
    ["an event", { days: 26_500, name: LONG_NAME }],
    ["the longest month", { days: null, month: "2099-09" }],
  ] as const) {
    it(`cuts nothing but an event's name on the narrow rail, with the largest counts: ${state}`, async () => {
      localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
      await page.viewport(1000, 800);
      mount({ ...wedding, replies: { invited: 5000, responded: 4999 } });
      const el = await drawn();
      expect(box(rail()).width).toBe(208);
      expect(box(el).height).toBe(CARD_HEIGHT);
      const lines = [...el.querySelectorAll<HTMLElement>("p, [data-rail-count]")];
      const cut = lines.filter((line) => line.clientWidth && line.scrollWidth > line.clientWidth);
      expect(cut.map((line) => line.textContent)).toEqual(wedding.days === null ? [] : [LONG_NAME]);
      for (const line of cut) expect(getComputedStyle(line).textOverflow).toBe("ellipsis");
      for (const line of lines) {
        expect(box(line).right).toBeLessThanOrEqual(box(el).right - 12);
      }
    });
  }

  const panelBeside = async (of: HTMLElement) => {
    const panel = await vi.waitFor(() => {
      const shown = tip();
      if (!shown?.textContent?.includes(inFull(142))) throw new Error("no tooltip for the event");
      return shown;
    });
    await Promise.all(panel.getAnimations().map((animation) => animation.finished));
    expect(Math.abs(box(panel).left - box(of).right - 8)).toBeLessThan(2);
    expect(panel.scrollWidth, "the tooltip cuts nothing").toBeLessThanOrEqual(panel.clientWidth);
    for (const each of words(panel)) {
      expect(box(each).right, `"${each.textContent}" right`).toBeLessThanOrEqual(box(panel).right);
    }
    return panel;
  };

  for (const width of [1280, 1440, 1920, 2560]) {
    it(`draws the toggle's rule level with the rule under the sub-tabs, ${width}px`, async () => {
      await page.viewport(width, 800);
      mount({ module: "guests" });
      await drawn();
      await still();
      const underToggle = box(document.querySelector("[data-rail] > div")!).bottom;
      const underTabs = box(document.querySelector("[data-view-bar]")!).bottom;
      expect(Math.abs(underToggle - underTabs)).toBeLessThan(0.5);
    });
  }

  it("gives a cut name whole, with its day, beside the card and clear of the toggle", async () => {
    await page.viewport(1280, 800);
    mount({ name: LONG_NAME });
    await userEvent.hover(screen.getAllByRole("heading", { level: 2 })[0]!);
    const el = await drawn();
    await still();
    await vi.waitFor(() => expect(tip()).toBeNull());
    const name = within(el).getByText(LONG_NAME);
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    await userEvent.hover(name);
    const panel = await panelBeside(el);
    expect(panel.textContent).toContain(LONG_NAME);
    expect(panel.textContent).toContain(inFull(142));
    const [over, button] = [box(panel), box(toggle())];
    expect(
      over.left >= button.right || over.top >= button.bottom || over.bottom <= button.top,
      "the tooltip crosses the toggle",
    ).toBe(true);
    await still();
    await pictureViewport(`${PICTURES}/rail-long-name-open-hovered-1280-light.png`);

    await userEvent.click(toggle());
    await expect.poll(() => box(rail()).width).toBe(COLLAPSED);
  });

  it("shows the first word of a cut Arabic name, and the whole of it in both tooltips", async () => {
    await page.viewport(1280, 800);
    mount({ name: ARABIC_NAME });
    const el = await drawn();
    await still();
    const name = within(el).getByText(ARABIC_NAME);
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    const first = wordBox(name, ARABIC_FIRST_WORD);
    expect(first.left).toBeGreaterThan(box(name).left);
    expect(first.right).toBeLessThanOrEqual(box(name).right + 1);
    for (const state of ["open", "collapsed"] as const) {
      if (state === "collapsed") await collapse();
      await userEvent.hover(within(card()!).getByRole("img"));
      const whole = within(await panelBeside(card()!)).getByText(ARABIC_NAME);
      expect(getComputedStyle(whole).direction, `${state} direction`).toBe("rtl");
      await pictureViewport(`${PICTURES}/rail-arabic-name-${state}-hovered-1280-light.png`);
    }
  });

  it("names the event in one ink in both tooltips", async () => {
    await page.viewport(1280, 800);
    mount();
    await drawn();
    await still();
    const ink = async () => {
      await userEvent.hover(within(card()!).getByRole("img"));
      return getComputedStyle(within(await panelBeside(card()!)).getByText("Ceremony")).color;
    };
    const open = await ink();
    await collapse();
    expect(await ink()).toBe(open);
  });

  it("sets the words for no month at the size of a month", async () => {
    await page.viewport(1280, 800);
    const sizeOf = async (wedding: Wedding, says: string) => {
      mount(wedding);
      const size = getComputedStyle(within(await drawn()).getByText(says)).fontSize;
      cleanup();
      resetViewCaches();
      __resetEventsCache();
      return size;
    };
    const month = await sizeOf({ days: null }, "June 2099");
    expect(await sizeOf({ days: null, month: null, owner: false }, "No month yet")).toBe(month);
  });

  it("opens the counted block's tooltip from the keyboard, and says it once", async () => {
    await page.viewport(1280, 800);
    mount({ name: LONG_NAME });
    const el = await drawn();
    await still();
    toggle().focus();
    await userEvent.tab();
    const block = within(el).getByRole("img", {
      name: new RegExp(`^142 days to go\\s+${LONG_NAME}\\s+.+${inFull(142)}$`),
    });
    expect(document.activeElement).toBe(block);
    expect(block.hasAttribute("aria-describedby")).toBe(false);
    ringInside(block);
    const panel = await panelBeside(el);
    expect(panel.textContent).toContain(LONG_NAME);
    expect(panel.textContent).toContain(inFull(142));
    expect(panel.getAttribute("aria-hidden")).toBe("true");
    await page.screenshot({ path: shot("light-event-open-focus") });
    await userEvent.tab();
    expect(document.activeElement).toBe(row("Overview"));
    await vi.waitFor(() => expect(tip()).toBeNull());
  });

  for (const state of ["open", "collapsed"] as const) {
    it(`shows the name and the day for a tap, and says nothing more, ${state}`, async () => {
      await page.viewport(1280, 800);
      mount({ name: LONG_NAME });
      await drawn();
      await still();
      if (state === "collapsed") await collapse();
      const block = within(card()!).getByRole("img");
      const touch = (type: string) =>
        block.dispatchEvent(
          new PointerEvent(type, { pointerType: "touch", bubbles: true, isPrimary: true }),
        );
      touch("pointerover");
      touch("pointerdown");
      touch("pointerup");
      block.click();
      const panel = await panelBeside(card()!);
      expect(panel.textContent).toContain(LONG_NAME);
      expect(panel.textContent).toContain(inFull(142));
      await nextFrame();
      const live = [...document.querySelectorAll("[aria-live], [role='status'], [role='alert']")];
      expect(live.filter((region) => region.textContent?.includes(LONG_NAME))).toHaveLength(0);
      await userEvent.click(toggle());
      await expect.poll(() => box(rail()).width).toBe(state === "open" ? COLLAPSED : 224);
    });

    it(`holds the pointer on its tooltip, with every tab free beside it, ${state}`, async () => {
      await page.viewport(1280, 800);
      mount({ name: LONG_NAME, module: "guests" });
      await drawn();
      await still();
      if (state === "collapsed") await collapse();
      const trigger = within(card()!).getByRole("img");
      await userEvent.hover(trigger);
      const panel = await panelBeside(card()!);
      await movePointer(centre(trigger), centre(panel));
      await wait(2 * CLOSE_DELAY_MS);
      expect(tip()).toBe(panel);
      expect(panel.matches(":hover")).toBe(true);
      const tabs = screen.getAllByRole("tab");
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        "Households",
        "Edit",
        "RSVPs",
        "Questions",
        "Answers",
      ]);
      for (const tab of tabs) {
        const { left, top, right, bottom } = box(tab);
        const { x: across, y: down } = centre(tab);
        for (const [x, y] of [
          [left + 2, down],
          [right - 2, down],
          [across, top + 2],
          [across, bottom - 2],
        ] as const) {
          expect(
            tab.contains(document.elementFromPoint(x, y)),
            `${tab.textContent} at ${x},${y}`,
          ).toBe(true);
        }
      }
      await userEvent.click(tabs[1]!);
      expect(onSub.mock.calls).toEqual([["edit"]]);
      await vi.waitFor(() => expect(tip()).toBeNull());
    });

    for (const [w, h] of [
      [1280, 800],
      [1280, 600],
      [1440, 900],
    ] as const) {
      it(`opens its tooltip under the tabs and inside the window, ${state}, at ${w}×${h}`, async () => {
        await page.viewport(w, h);
        for (const [kind, replies] of [
          ["replies", { invited: 120, responded: 84 }],
          ["no-replies", { invited: 0, responded: 0 }],
        ] as const) {
          mount({ name: LONG_NAME, module: "guests", replies });
          await drawn();
          await still();
          if (state === "collapsed") await collapse();
          await userEvent.hover(within(card()!).getByRole("img"));
          const over = box(await panelBeside(card()!));
          const tabs = box(screen.getByRole("tablist"));
          const at = box(card()!);
          figures[`${state} ${w}x${h} ${kind}`] = {
            card: [round(at.top), round(at.bottom)],
            tabs: [round(tabs.top), round(tabs.bottom)],
            tip: [round(over.left), round(over.top), round(over.right), round(over.bottom)],
          };
          expect(over.top, `${kind}, under the tabs`).toBeGreaterThanOrEqual(tabs.bottom);
          expect(over.top, `${kind}, still beside the card`).toBeLessThan(at.bottom - 24);
          expect(over.bottom, `${kind}, inside the window`).toBeLessThanOrEqual(h);
          expect(over.right, `${kind}, inside the window`).toBeLessThanOrEqual(w);
          await pictureViewport(`${PICTURES}/rail-tip-${kind}-${state}-${w}x${h}-light.png`);
          cleanup();
          resetViewCaches();
          __resetEventsCache();
          localStorage.removeItem(RAIL_PREFERENCE_KEY);
        }
      });
    }

    it(`keeps its tooltip under the tabs with the rail scrolled, ${state}`, async () => {
      await page.viewport(1280, 600);
      mount({ name: LONG_NAME, module: "guests" });
      await drawn();
      await still();
      if (state === "collapsed") await collapse();
      scroller().scrollTop = 36;
      await nextFrame();
      expect(box(card()!).top).toBeLessThan(box(scroller()).top);
      await userEvent.hover(within(card()!).getByRole("img"));
      const panel = await panelBeside(card()!);
      expect(box(panel).top).toBeGreaterThanOrEqual(box(screen.getByRole("tablist")).bottom);
    });

    it(`keeps a long name with no break inside its tooltip, ${state}`, async () => {
      await page.viewport(1280, 800);
      mount({ name: UNBROKEN_NAME });
      await drawn();
      await still();
      if (state === "collapsed") await collapse();
      await userEvent.hover(within(card()!).getByRole("img"));
      const panel = await panelBeside(card()!);
      expect(panel.textContent).toContain(UNBROKEN_NAME);
      await pictureViewport(`${PICTURES}/rail-unbroken-name-${state}-hovered-1280-light.png`);
    });
  }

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

  for (const state of ["open", "collapsed"] as const) {
    for (const [w, h] of [
      [1280, 800],
      [1280, 600],
    ] as const) {
      it(`moves no row to and from the Overview, on any frame, ${state}, at ${w}×${h}`, async () => {
        await page.viewport(w, h);
        const go = mount({ module: "overview" });
        await drawn();
        await still();
        if (state === "collapsed") await collapse();
        const tops = rowTops();
        const edge = box(card()!);
        const onRow = (name: string) => {
          expect(box(pill()).top).toBeCloseTo(box(row(name)).top, 0);
          expect(box(pill()).height).toBeCloseTo(box(row(name)).height, 0);
        };
        onRow("Overview");
        for (const [module, name] of [
          ["checklist", "Checklist"],
          ["overview", "Overview"],
          ["settings", "Settings"],
          ["overview", "Overview"],
        ] as const) {
          go(module);
          for (let i = 0; i < 30; i++) {
            expect(rowTops(), `${name}, frame ${i}`).toEqual(tops);
            const at = card();
            expect(at ? box(at).top : edge.top, `card, frame ${i}`).toBe(edge.top);
            await nextFrame();
          }
          await still();
          onRow(name);
        }
        expect(box(card()!).height).toBe(CARD_HEIGHT);
      });
    }
  }

  it("keeps one card between the Overview and the rest, changing only its words", async () => {
    await page.viewport(1280, 800);
    const go = mount({ module: "events" });
    const el = await drawn();
    expect(el.textContent).toContain("142 days to go");
    go("overview");
    expect(card()).toBe(el);
    expect(el.textContent).toContain(TODAY());
    expect(el.textContent).not.toContain("days to go");
    go("events");
    expect(card()).toBe(el);
    expect(el.textContent).toContain("142 days to go");
  });

  it("fades in once: the box as it is first drawn, then only the words", async () => {
    await page.viewport(1280, 800);
    const go = mount({ module: "events" });
    const el = await drawn();
    const fading = () =>
      el
        .getAnimations({ subtree: true })
        .filter((a): a is CSSAnimation => a instanceof CSSAnimation)
        .map((a) => a.animationName);
    const swap = async (module: Module) => {
      go(module);
      const names = fading();
      await still();
      return names;
    };
    expect(await swap("overview")).toEqual(["rail-card-in"]);
    await collapse();
    await userEvent.click(toggle());
    await still();
    expect(await swap("events")).toEqual(["rail-card-in"]);
    expect(await swap("overview")).toEqual(["rail-card-in"]);
    go("events");
    cleanup();
    resetViewCaches();
    mount({ module: "overview" });
    const names = await vi.waitFor(() => {
      const first = card()!;
      return first.getAnimations({ subtree: true }).map((a) => (a as CSSAnimation).animationName);
    });
    expect(names).toEqual(["rail-card-in"]);
  });

  it("greets the host before any read lands", async () => {
    await page.viewport(1280, 800);
    mount({ module: "overview", hold: new Promise<void>(() => {}) });
    await vi.waitFor(() => expect(card()?.textContent).toContain("Priya Raman"));
  });

  for (const theme of ["light", "dark"] as const) {
    for (const [name, host] of [
      ["named", "Priya Raman"],
      ["long", "Maximiliana Featherstonehaugh-Cholmondeley"],
      ["arabic", "عبد الرحمن بن محمد الهاشمي القرشي آل سعيد"],
      ["nameless", undefined],
    ] as const) {
      it(`greets the host over the date on the Overview: ${name}, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        localStorage.setItem(RAIL_PREFERENCE_KEY, "expanded");
        await page.viewport(1000, 800);
        mount({ module: "overview", host });
        const el = await drawn();
        await userEvent.hover(screen.getAllByRole("heading", { level: 2 })[0]!);
        await still();
        const inside = (root: HTMLElement) => {
          const edge = box(root);
          expect(edge.height).toBe(CARD_HEIGHT);
          for (const each of words(root)) {
            const at = box(each);
            expect(at.top).toBeGreaterThan(edge.top);
            expect(at.bottom).toBeLessThan(edge.bottom);
            expect(at.left).toBeGreaterThan(edge.left);
            expect(at.right).toBeLessThan(edge.right);
            expect(ratio(each)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
          }
        };
        inside(el);
        expect(words(el).map((each) => each.textContent)).toEqual(
          host ? ["Welcome back,", host, TODAY()] : ["Welcome back", TODAY()],
        );
        const cut = words(el).filter((each) => each.scrollWidth > each.clientWidth + 1);
        expect(cut.map((each) => each.textContent)).toEqual(
          name === "long" || name === "arabic" ? [host] : [],
        );
        await pictureViewport(`${PICTURES}/rail-welcome-${name}-open-1000-${theme}.png`);

        await collapse();
        const tile = card()!;
        inside(tile);
        expect(words(tile).map((each) => each.textContent)).toEqual([
          todayIn({ day: "numeric" }),
          todayIn({ month: "long" }).slice(0, 3),
        ]);
        const named = host ? `Welcome back, ${host}. ${TODAY()}` : `Welcome back. ${TODAY()}`;
        await userEvent.hover(within(tile).getByRole("img", { name: named }));
        await vi.waitFor(() => expect(tip()?.textContent).toContain(TODAY()));
        expect(tip()!.textContent).toBe(`Welcome back${host ?? ""}${TODAY()}`);
        expect(tip()!.scrollWidth).toBeLessThanOrEqual(tip()!.clientWidth);
        await still();
        await pictureViewport(`${PICTURES}/rail-welcome-${name}-collapsed-1000-${theme}.png`);
      });
    }
  }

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

  it("keeps the whole focus ring round the way to set a month, and opens its tooltip", async () => {
    await page.viewport(1280, 800);
    mount({ days: null, month: null });
    await drawn();
    const link = () => within(card()!).getByRole("link", { name: "Set a month" });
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
    await vi.waitFor(() => expect(tip()?.textContent).toMatch(/^Set a month/));
    await page.screenshot({ path: shot("light-set-a-month-collapsed-focus") });
  });

  for (const theme of ["light", "dark"] as const) {
    it(`tints the way to set a month under the pointer, its icon still clear, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      mount({ days: null, month: null });
      await drawn();
      await still();
      await collapse();
      const link = within(card()!).getByRole("link", { name: "Set a month" });
      const ground = () => getComputedStyle(link).backgroundColor;
      const rest = ground();
      await userEvent.hover(link);
      await vi.waitFor(() => expect(tip()?.textContent).toMatch(/^Set a month/));
      await still();
      expect(ground()).not.toBe(rest);
      const icon = ratio(link.querySelector("svg")!);
      figures[`hovered set-a-month icon, ${theme}`] = round(icon);
      expect(icon).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      await pictureViewport(`${PICTURES}/rail-set-a-month-collapsed-hovered-1280-${theme}.png`);
    });
  }

  for (const state of ["open", "collapsed"] as const) {
    for (const look of ["dark", "contrast"] as const) {
      it(`draws the whole focus ring on the count, ${state}, in ${look}`, async () => {
        if (look === "dark") document.documentElement.dataset.theme = "dark";
        else {
          mediaDirty = true;
          await commands.emulateMedia({ forcedColors: "active" });
        }
        await page.viewport(1280, 800);
        mount();
        await drawn();
        await still();
        if (state === "collapsed") await collapse();
        toggle().focus();
        await userEvent.tab();
        const block = within(card()!).getByRole("img");
        expect(document.activeElement).toBe(block);
        ringInside(block);
        const { outlineWidth, outlineColor } = getComputedStyle(block);
        expect(parseFloat(outlineWidth)).toBeGreaterThanOrEqual(2);
        const ring = ratio(block, outlineColor);
        figures[`focus ring, ${state}, ${look}`] = round(ring);
        expect(ring).toBeGreaterThanOrEqual(WCAG_UI_MIN);
        await panelBeside(card()!);
        await pictureViewport(`${PICTURES}/rail-event-${state}-focused-1280-${look}.png`);
      });
    }
  }

  it("opens the collapsed card's tooltip from the keyboard, under one name", async () => {
    await page.viewport(1280, 800);
    mount();
    await drawn();
    await collapse();
    toggle().focus();
    await userEvent.tab();
    const tile = within(card()!).getByRole("img", {
      name: /^142 days to go\. Ceremony\. .+\. 84 of 120 replied$/,
    });
    expect(document.activeElement).toBe(tile);
    expect(tile.hasAttribute("aria-describedby")).toBe(false);
    expect(tile.hasAttribute("aria-labelledby")).toBe(false);
    ringInside(tile);
    await vi.waitFor(() =>
      expect(tip()?.textContent).toMatch(/^142 days to goCeremony.+84 of 120 replied$/),
    );
    await page.screenshot({ path: shot("light-event-collapsed-focus") });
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
          .filter(
            (el) => /replied|to go|Welcome back/.test(el.textContent ?? "") && el.checkVisibility(),
          )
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
