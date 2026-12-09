import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, screen, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

/**
 * The stuck stack on the Guests module, at the size a wedding reaches: 300
 * households, five events, 900 guests, in the real `ModuleShell` under the
 * real `TopBar` (`test-support/organiser-page.tsx`).
 *
 * As the page scrolls, layers hold at the top of the window, each one's top at
 * the foot of the one above: the top bar, the module's view bar, then the
 * view's own — the RSVP table's head row; the households' head strip and the
 * bar of the household on screen; the editor's card header. What is checked,
 * at 1280×800 and 390×844, on each tab:
 *
 * - the layers meet to the pixel, and the whole stack stays inside the owner's
 *   limit (220px on a laptop, 200px on a phone), the fixed rows at their
 *   declared heights;
 * - the household bar that holds is the household on screen, and no other;
 * - a search, made deep in a list, brings the list back to the stack's foot and
 *   leaves focus in the field; made at the top, it moves nothing;
 * - a sub-tab change made with the bar stuck puts the new panel at the foot,
 *   and does not move again when its data lands;
 * - a control taking focus deep in a list is never left under the stack;
 * - a phone scrolls nothing sideways; the rail stays under the top bar;
 * - each view goes narrow below the panel width its wide layout needs and no
 *   sooner, with every action still on screen and reachable either side;
 * - the invite builder's own sticky tabs sit under the bar, or under the top
 *   bar where a module has no bar, and a module with no bar leaves no
 *   `--bar-h` behind;
 * - a reply filter, a sort or another event, chosen deep in the RSVP list,
 *   brings it back to the foot as a search does;
 * - the panel's hold lets go when the data lands, when it fails, and when the
 *   host leaves first; `--bar-h` is written once per settled height, not on
 *   every frame of the bar's slide;
 * - an invite-message link followed from deep in a list lands its heading on
 *   screen;
 * - icon-only controls show their names in the page's one tooltip on keyboard
 *   focus, and a household's mark its explanation on hover; no household
 *   control or editor head mounts a popup of its own;
 * - the household list draws only the households near the screen
 *   (`src/lib/window-list.ts`): at most 30 of the 300, the last reachable at
 *   the end, focus and an open menu's household kept drawn however far the
 *   page moves, Tab and Shift+Tab walking on past the drawn edge, a search
 *   drawing only matches edge to edge, nothing jumping as the page scrolls up
 *   (one window, or three with focus held) or the panel crosses its narrow
 *   line, every household in print, and a line for a screen reader naming
 *   which households are drawn;
 * - the editor's cards are drawn the same way, edited in place: at most 30,
 *   Tab and Shift+Tab past the drawn edge, Add household and "Fix 1 error"
 *   landing focus on screen in a card not drawn (on the Email field when an
 *   address is all that is wrong), focus left where it was when the host
 *   scrolls as the card arrives, an open popover's card and a card's sideways
 *   scroll kept (and dropped on a reload), the page still as a card gains or
 *   loses a guest, the card being read held as Undo, Discard or a reload puts
 *   a household back far above, as the household just above it is deleted and
 *   put back, and on every frame as the panel crosses its narrow line either
 *   way, a deleted card closed over, and every card in print.
 *
 * Artifacts: a screenshot per tab, size and theme, scrolled, and of the
 * editor's save bar offering "Fix 1 error", in `__screenshots__/` beside this
 * file; `cire/host/.vitest/guests-stack/results.json`, one pass or fail per
 * named check, with no pixel values so a rerun writes the same file; and
 * `virtual.json` beside it, how many households or cards and nodes each list
 * drew at each width. All are gitignored.
 */

const { authFetch, changeRows } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  /** What the RSVP table's read of the rows a guest changed answers; null by default. */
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

import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { filterRows, mergeRows, type RsvpSort, sortRows } from "../../src/lib/rsvp-filter";
import { applySavedReply } from "../../src/lib/rsvp-save";
import { __resetRsvpsCache } from "../../src/lib/rsvps-store";
import { EVENTS_300, GUESTS_300, HOUSEHOLDS_300, RSVPS_300 } from "../test-support/guests-300";
import {
  type PageOptions,
  type PageRoutes,
  renderOrganiserPage,
  routeFetch,
  topBar,
} from "../test-support/organiser-page";
import { backdrop, over } from "../test-support/painted";
import { everyDrawn, rangeTotal, revealWhere } from "../test-support/reveal";

const SIZES = [
  [1280, 800],
  [390, 844],
] as const;
const LIMIT = { 1280: 220, 390: 200 } as const;
const TABS = [
  ["list", "Households"],
  ["edit", "Edit"],
  ["rsvps", "RSVPs"],
] as const;

const FULL: PageRoutes = {
  rsvps: RSVPS_300,
  guests: GUESTS_300,
  events: EVENTS_300,
  households: HOUSEHOLDS_300,
};

/** Every invite section empty: the builder's own fixture. */
const EMPTY_CUSTOMISATION = {
  designId: "classic",
  hero: { title: null, subtitle: null, imageUrl: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
};

// ── The record ───────────────────────────────────────────────────────────────
const results: Record<string, "pass" | "fail"> = {};
/** How much of the household list is drawn, per width: `virtual.json`. */
const virtual: Record<string, { households: number; nodes: number }> = {};

/** Assert `ok`, and write the outcome under `name` for the artifact. */
function expectPass(name: string, ok: boolean, detail = "") {
  results[name] = ok ? "pass" : "fail";
  expect(ok, `${name}${detail ? ` — ${detail}` : ""}`).toBe(true);
}

beforeAll(() => {
  // Positions are what is read here; no transition may sit between a change
  // and its measurement.
  const style = document.createElement("style");
  style.dataset.noTransitions = "";
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetGuestsCache();
  __resetEventsCache();
  __resetHouseholdsCache();
  window.scrollTo(0, 0);
  document.querySelector("style[data-unstick]")?.remove();
  delete document.documentElement.dataset.theme;
});

afterAll(async () => {
  const sorted = Object.fromEntries(
    Object.entries(results).toSorted(([a], [b]) => a.localeCompare(b)),
  );
  await commands.writeFile(
    ".vitest/guests-stack/results.json",
    `${JSON.stringify(sorted, null, 2)}\n`,
  );
  if (Object.keys(virtual).length > 0) {
    await commands.writeFile(
      ".vitest/guests-stack/virtual.json",
      `${JSON.stringify(virtual, null, 2)}\n`,
    );
  }
});

// ── Page helpers ─────────────────────────────────────────────────────────────
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });

/**
 * Read `read()` once a frame, until the function returned is called, which
 * hands back every reading, rounded to a tenth of a pixel. Started before a
 * change, its callback is the first of each frame's, so each reading is of
 * the frame before as it was painted — as long as the change itself is made
 * inside a frame's callbacks (`await frames(1)` first), not between frames,
 * where a reading would catch a page the frame's resize observers have not
 * yet answered. The list's own correction, a frame late, runs after the
 * reading, so a frame painted out of place is caught.
 */
function everyFrame(read: () => number): () => number[] {
  const seen: number[] = [];
  let on = true;
  const step = () => {
    if (!on) return;
    seen.push(Math.round(read() * 10) / 10);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return () => {
    on = false;
    return seen;
  };
}

function render(opts: PageOptions, routes: PageRoutes = FULL) {
  routeFetch(authFetch, routes);
  return renderOrganiserPage(opts);
}

/**
 * Wait until the tab on screen has drawn its list. Each list draws only the
 * rows near the screen, so each is in once a few are drawn, the read is no
 * longer busy, and the page is as long as the whole list.
 */
async function loaded(sub: string) {
  const selector =
    sub === "list"
      ? "[data-household-bar]"
      : sub === "edit"
        ? "[data-card-head]"
        : "[data-row-key]";
  const drawnEnough = () =>
    document.querySelectorAll(selector).length > 2 &&
    document.querySelector("[aria-busy=true]") === null &&
    document.documentElement.scrollHeight > 10 * innerHeight;
  await vi.waitFor(() => expect(drawnEnough()).toBe(true), { timeout: 10_000 });
  await document.fonts.ready;
  await frames();
}

// ── The households drawn ─────────────────────────────────────────────────────
/** The households the list has drawn, in the order they are in the page. */
const drawn = () => [...document.querySelectorAll<HTMLElement>("[role=group][aria-labelledby]")];

/** A household's name, as its bar reads it. */
const nameOf = (group: Element) =>
  document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent ?? "";

/** A household's number in the fixture: every name ends in it ("Sharma 120"). */
const numberOf = (group: Element) => Number(/(\d+)$/.exec(nameOf(group))?.[1] ?? Number.NaN);

/** Household `n`, if it is drawn. */
const household = (n: number) => drawn().find((g) => numberOf(g) === n);

// ── The editor's cards drawn ─────────────────────────────────────────────────
/** The editor's household cards drawn, in the order they are in the page. */
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-edit-card]")];

/** A card's household name, as its name field holds it. */
const cardName = (card: Element) =>
  card.querySelector<HTMLInputElement>("input[aria-label='Household name']")?.value ?? "";

/** A card's household number in the fixture ("Sharma 120"). */
const cardNumber = (card: Element) => Number(/(\d+)$/.exec(cardName(card))?.[1] ?? Number.NaN);

/** Household `n`'s card, if it is drawn. */
const cardFor = (n: number) => cards().find((c) => cardNumber(c) === n);

/** The line the editor's cards stick under: the top bar and the view bar. */
const editLine = (scope: Element) => cssPx("calc(var(--chrome-h) + var(--bar-h, 0px))", scope);

/**
 * Scroll until household `n`'s card is drawn, then put its top `above` px
 * over the foot of the stuck stack (under it). Jumps by the cards' measured
 * height rather than stepping from the top, so a card 200 deep is found in a
 * few moves.
 */
async function bringCard(n: number, above = 0): Promise<HTMLElement> {
  for (let i = 0; i < 60 && cardFor(n) === undefined; i += 1) {
    const drawnNow = cards().toSorted((a, b) => rect(a).top - rect(b).top);
    const numbers = drawnNow.map(cardNumber);
    const lo = Math.min(...numbers);
    const hi = Math.max(...numbers);
    const each = (rect(drawnNow.at(-1)!).bottom - rect(drawnNow[0]!).top) / drawnNow.length;
    const by = n < lo ? (n - lo) * each : (n - hi) * each;
    window.scrollBy(0, Math.sign(by) * Math.max(innerHeight / 2, Math.abs(by)));
    await frames(2);
  }
  const found = cardFor(n);
  if (!found) throw new Error(`card ${n} is not drawn`);
  window.scrollTo(0, scrollY + rect(found).top - editLine(found) + above);
  await whenStill();
  return cardFor(n)!;
}

/** The editor's unsaved-changes bar, once the draft is dirty. */
const saveBar = () =>
  screen
    .queryByRole("button", { name: /^(Save changes|Working…)$/ })
    ?.closest<HTMLElement>(".fixed") ?? null;

/** Scroll until household `n` is drawn, then put its top `below` px under the stack. */
async function bringHousehold(n: number, below = 0): Promise<HTMLElement> {
  const group = await revealWhere((g) => numberOf(g) === n, "[role=group][aria-labelledby]");
  window.scrollTo(0, scrollY + rect(group).top - rowLine(group) + below);
  await whenStill();
  return household(n)!;
}

/**
 * Wait, a frame at a time, until the page has stopped moving: the same scroll
 * position and the same households (or, on Edit, cards) at the same places
 * for 12 frames running, which outlasts the list's 150ms wait for the end of a
 * scroll. Gives up after two seconds' worth of frames.
 */
async function whenStill() {
  let last = "";
  let same = 0;
  for (let i = 0; i < 120 && same < 12; i += 1) {
    await frames(1);
    const now = `${scrollY}|${drawn()
      .map((g) => `${numberOf(g)}@${rect(g).top}`)
      .join()}|${cards()
      .map((c) => `${cardNumber(c)}@${rect(c).top}`)
      .join()}`;
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

/** The controls in `scope` Tab stops on, in order. */
const tabStops = (scope: Element) =>
  [
    ...scope.querySelectorAll<HTMLElement>(
      "button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
    ),
  ].filter((el) => el.getClientRects().length > 0);

const rect = (el: Element) => el.getBoundingClientRect();

/** The households drawn, top down. */
const drawnDown = () => drawn().toSorted((a, b) => rect(a).top - rect(b).top);

/**
 * Whether each of `rows`, top down, starts where the one before ends, to the
 * pixel: the households are placed from measured and estimated heights, so a
 * gap or an overlap between two of them is a sum gone wrong.
 */
const edgeToEdge = (rows: readonly Element[]) =>
  rows.slice(1).every((g, i) => Math.abs(rect(g).top - rect(rows[i]!).bottom) <= 1);
const edges = (rows: readonly Element[]) =>
  rows.map((g) => `${numberOf(g)}: ${rect(g).top}–${rect(g).bottom}`).join(", ");
const viewBar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;

/** The one of `els` whose top sits at `y`, to the pixel. */
const at = (els: Iterable<Element>, y: number) =>
  [...els].find((el) => Math.abs(rect(el).top - y) <= 1);

/** The stack's layers on the tab on screen, top down, as they hold now. */
function layers(sub: string, compact: boolean): { name: string; el: Element | undefined }[] {
  const out: { name: string; el: Element | undefined }[] = [
    { name: "top bar", el: topBar() },
    { name: "view bar", el: viewBar() },
  ];
  const foot = rect(viewBar()).bottom;
  if (sub === "rsvps" && !compact) {
    out.push({ name: "head row", el: document.querySelector("thead th") ?? undefined });
  }
  if (sub === "list") {
    let under = foot;
    if (!compact) {
      const strip = document.querySelector("[data-head-strip]") ?? undefined;
      out.push({ name: "head strip", el: strip });
      if (strip) under = rect(strip).bottom;
    }
    out.push({
      name: "household bar",
      el: at(document.querySelectorAll("[data-household-bar]"), under),
    });
  }
  if (sub === "edit") {
    out.push({ name: "card header", el: at(document.querySelectorAll("[data-card-head]"), foot) });
  }
  return out;
}

/** The line a view's own rows stick under: the chrome, the bar, the heads. */
function rowLine(scope: Element): number {
  return cssPx("calc(var(--chrome-h) + var(--bar-h, 0px) + var(--heads-h, 0px))", scope);
}

/**
 * Scroll to the middle of the page, well into the list — and, on a tab whose
 * layers belong to one household or card, 60px into one, so its layer is held
 * rather than being pushed out by the end of the one before.
 */
async function scrollMid(sub = "rsvps") {
  window.scrollTo(0, Math.round(document.documentElement.scrollHeight / 2));
  await frames();
  const unit =
    sub === "list" ? "[role=group][aria-labelledby]" : sub === "edit" ? "[data-edit-card]" : null;
  if (!unit) return;
  const all = [...document.querySelectorAll(unit)];
  const line = rowLine(all[0]!);
  const host = all.find((el) => rect(el).bottom > line + 300) ?? all.at(-1)!;
  window.scrollTo(0, scrollY + rect(host).top - line + 60);
  await frames();
}

/** A picture of the window, not the whole page. */
async function screenshotWindow(name: string) {
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(frame);
  await page.screenshot({
    path: `__screenshots__/GuestsStack.browser.test.tsx/${name}.png`,
    element: frame,
  });
  frame.remove();
}

/** Whether `el` is the thing painted at its own centre. */
function onTop(el: Element): boolean {
  const r = rect(el);
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit !== null && el.contains(hit);
}

/** Whether `el` is wholly inside the window and painted on top. */
function reachable(el: Element): boolean {
  const r = rect(el);
  return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && onTop(el);
}

/** The px height of a CSS length, measured in the page's own scope. */
function cssPx(value: string, scope: Element = document.querySelector("main")!): number {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;height:${value}`;
  scope.append(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}

// ── The stack ────────────────────────────────────────────────────────────────
describe("the stuck stack on Guests", () => {
  for (const [width, height] of SIZES) {
    const compact = width === 390;
    for (const [sub, label] of TABS) {
      it(`${label} at ${width}: the layers meet and fit under ${LIMIT[width]}px`, async () => {
        await page.viewport(width, height);
        render({ module: "guests", sub });
        await loaded(sub);
        await scrollMid(sub);
        const stack = layers(sub, compact);
        for (const layer of stack) {
          expectPass(`${label} ${width}: ${layer.name} holds`, layer.el !== undefined);
        }
        for (let i = 1; i < stack.length; i += 1) {
          const above = rect(stack[i - 1]!.el!).bottom;
          const top = rect(stack[i]!.el!).top;
          expectPass(
            `${label} ${width}: ${stack[i]!.name} meets the ${stack[i - 1]!.name}`,
            Math.abs(top - above) <= 1,
            `${top} vs ${above}`,
          );
          expectPass(`${label} ${width}: ${stack[i]!.name} is on top`, onTop(stack[i]!.el!));
        }
        const total = rect(stack.at(-1)!.el!).bottom;
        expectPass(
          `${label} ${width}: the stack is inside its limit`,
          total <= LIMIT[width],
          `${total}px`,
        );
        // The fixed rows are the heights the stylesheet declares, which is
        // what a focused control's scroll margin adds up.
        if (sub === "list") {
          const bar = stack.at(-1)!.el!;
          expectPass(
            `${label} ${width}: the household bar is its declared height`,
            Math.abs(rect(bar).height - cssPx("var(--hh-bar-h)")) <= 0.5,
          );
        }
        if (sub === "edit") {
          const head = stack.at(-1)!.el!;
          const declared = cssPx("calc(var(--card-head-h) + var(--head-strip-h) + 1px)");
          expectPass(
            `${label} ${width}: the card header is its declared height`,
            Math.abs(rect(head).height - declared) <= 0.5,
          );
        }
        for (const theme of ["light", "dark"] as const) {
          document.documentElement.dataset.theme = theme;
          await frames();
          await screenshotWindow(`${sub}-${width}-scrolled-${theme}`);
        }
      });
    }

    it(`at ${width}: --chrome-h is the top bar's height`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      expectPass(
        `chrome ${width}: --chrome-h is the top bar`,
        Math.abs(cssPx("var(--chrome-h)") - rect(topBar()).height) <= 0.5,
      );
    });

    it(`Households at ${width}: the bar that holds is the household on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const k = 120;
      const group = await bringHousehold(k, 60);
      const ownBar = group.querySelector("[data-household-bar]")!;
      const under2 = compact
        ? rect(viewBar()).bottom
        : rect(document.querySelector("[data-head-strip]")!).bottom;
      const held = at(document.querySelectorAll("[data-household-bar]"), under2);
      expectPass(
        `Households ${width}: the held bar is household k's`,
        held === ownBar,
        nameOf(group),
      );
      expectPass(`Households ${width}: the held bar is painted`, onTop(ownBar));
      // Of the households drawn: the list draws only those near the screen.
      const earlier = drawn()
        .filter((g) => numberOf(g) < k)
        .map((g) => g.querySelector("[data-household-bar]")!);
      expectPass(
        `Households ${width}: no earlier household bar shows`,
        earlier.every((bar) => rect(bar).bottom <= under2 + 1),
      );
    });

    it(`at ${width}: a focused control deep in the list is not left under the stack`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "rsvps" });
      await loaded("rsvps");
      await scrollMid();
      const foot = rect(layers("rsvps", compact).at(-1)!.el!).bottom;
      // A reply button well down the screen, then the page scrolled so it
      // sits just under the stack, where the browser would take it for on
      // screen if the stack did not say otherwise.
      const buttons = [
        ...document.querySelectorAll<HTMLButtonElement>("button[aria-label*=' reply for ']"),
      ];
      const target = buttons.find((b) => rect(b).top > foot + 100)!;
      expectPass(`focus ${width}: a button below the stack`, target !== undefined);
      window.scrollTo(0, scrollY + rect(target).top - (foot - 20));
      await frames();
      expectPass(`focus ${width}: the button is under the stack`, rect(target).top < foot);
      target.focus();
      await frames();
      expectPass(
        `focus ${width}: the focused button is below the stack`,
        rect(target).top >= foot - 1,
      );
      expectPass(`focus ${width}: the focused button is painted`, onTop(target));
    });

    it(`at ${width}: the household list's focus clears its bar and head strip`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      await scrollMid("list");
      // A plus-one switch well down the screen, scrolled to just under the
      // household's held bar, then focused: the browser must bring it out.
      const stackFoot = () => rect(layers("list", compact).at(-1)!.el!).bottom;
      const foot = stackFoot();
      const switches = [...document.querySelectorAll<HTMLElement>("[role=switch]")];
      const target = switches.find((el) => rect(el.closest("label")!).top > foot + 100)!;
      expectPass(`households focus ${width}: a switch below the stack`, target !== undefined);
      const label = target.closest("label")!;
      window.scrollTo(0, scrollY + rect(label).top - (foot - 10));
      await frames();
      expectPass(
        `households focus ${width}: the switch is under the stack`,
        rect(label).top < foot,
      );
      target.focus();
      await frames();
      const held = layers("list", compact).at(-1)!.el;
      expectPass(
        `households focus ${width}: the focused switch is below the stack`,
        held !== undefined ? rect(label).top >= rect(held).bottom - 1 : rect(label).top >= foot - 1,
      );
    });
  }

  // Phones only: a laptop's tables are wide by design. The household list
  // draws only the households near the screen, so it is read at the top and
  // again at the end.
  it(`at 390: nothing on RSVPs or Households scrolls sideways`, async () => {
    await page.viewport(390, 844);
    for (const sub of ["rsvps", "list"] as const) {
      const view = render({ module: "guests", sub });
      await loaded(sub);
      const places = sub === "list" ? (["top", "end"] as const) : (["top"] as const);
      for (const place of places) {
        if (place === "end") {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await whenStill();
        }
        const lists = [
          ...document.querySelectorAll<HTMLElement>(
            '[role=group] ul, ul[aria-label^="Replies"], [role=group] li, ul[aria-label^="Replies"] > li',
          ),
        ];
        const where = place === "top" ? "" : ` at the ${place}`;
        expectPass(
          `phone ${sub}${where}: no list is wider than its box`,
          lists.length > 0 && lists.every((el) => el.scrollWidth <= el.clientWidth + 0.5),
        );
        expectPass(
          `phone ${sub}${where}: the page is no wider than the window`,
          document.documentElement.scrollWidth <= innerWidth,
        );
      }
      view.unmount();
      __resetGuestsCache();
      __resetEventsCache();
    }
  });

  // Laptops only: a phone has no rail, only the module sheet.
  it(`at 1280: the rail stays under the top bar`, async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await scrollMid("list");
    const rail = screen.getByRole("navigation", { name: "Wedding modules" });
    const first = rail.querySelector("button, a")!;
    expectPass(
      "rail 1280: its first entry is below the top bar",
      rect(first).top >= rect(topBar()).bottom,
    );
  });
});

// ── One popup for the page ───────────────────────────────────────────────────
/** The page's one tooltip panel, if open. `aria-hidden`, so found by attribute. */
const tipPanel = () => document.querySelector<HTMLElement>("[data-tip-panel]");

describe("one popup for the page, not one per control", () => {
  for (const [width, height] of SIZES) {
    it(`Households at ${width}: no household control mounts a tooltip or menu of its own`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      // Kobalte's own triggers carry these attributes whatever their state.
      const noTrigger = () =>
        document.querySelector(
          "[data-household-bar] [data-closed], [data-household-bar] [data-expanded], [data-household-bar] [aria-haspopup='true']",
        ) === null;
      for (const place of ["top", "end"] as const) {
        if (place === "end") {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await whenStill();
        }
        const bars = document.querySelectorAll("[data-household-bar]");
        const controls = document.querySelectorAll("[data-household-bar] button");
        expectPass(
          `roots ${width} at the ${place}: a screen's worth of households is drawn`,
          bars.length > 2 && bars.length <= 30,
          `${bars.length}`,
        );
        expectPass(
          `roots ${width} at the ${place}: their controls are drawn`,
          controls.length >= bars.length,
        );
        expectPass(
          `roots ${width} at the ${place}: no household control is a Kobalte trigger`,
          noTrigger(),
        );
      }
      expectPass(
        `roots ${width}: the last household is drawn at the end`,
        household(299) !== undefined,
      );
      expectPass(`roots ${width}: no menu is open`, document.querySelector("[role=menu]") === null);
    });
  }

  it("at 390: names each icon-only control in the tooltip on keyboard focus", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const add = within(viewBar()).getByRole("button", { name: "Add household" });
    add.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("Add household"));
    expectPass(
      "tip 390: Add household's panel is for the eye only",
      tipPanel()!.getAttribute("aria-hidden") === "true",
    );
    expectPass(
      "tip 390: Add household is not described by it",
      !add.hasAttribute("aria-describedby"),
    );
    const tab = within(viewBar()).getByRole("tab", { name: "RSVPs" });
    tab.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("RSVPs"));
    expectPass(
      "tip 390: the icon-only sub-tab is not described by it",
      !tab.hasAttribute("aria-describedby"),
    );
    // The mode switch keeps its own description, the hint under the bar.
    const mode = within(viewBar()).getByRole("radio", { name: "Spreadsheet import" });
    const hint = mode.getAttribute("aria-describedby");
    mode.focus();
    await vi.waitFor(() => expect(tipPanel()?.textContent).toBe("Spreadsheet import"));
    expectPass(
      "tip 390: the mode switch is described by its hint alone",
      hint !== null &&
        !hint.includes(" ") &&
        mode.getAttribute("aria-describedby") === hint &&
        document.getElementById(hint)?.textContent?.trim() !== "",
    );
  });

  it("at 1280: shows no tooltip for a sub-tab whose words are on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    within(viewBar()).getByRole("tab", { name: "RSVPs" }).focus();
    await wait(400);
    expectPass("tip 1280: a labelled sub-tab shows none", tipPanel() === null);
  });

  it("at 1280: explains a household's mark on hover", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const opens = (g: Element) =>
      [...g.querySelectorAll<HTMLElement>("[data-household-bar] [data-tip]")].find((el) =>
        el.textContent?.includes("Opened"),
      );
    const opened = opens(await revealWhere((g) => opens(g) !== undefined, "[role=group]"))!;
    opened.scrollIntoView({ block: "center" });
    await frames();
    await userEvent.hover(opened);
    await vi.waitFor(() =>
      expect(tipPanel()?.textContent?.startsWith("A guest opened this invite")).toBe(true),
    );
    expectPass(
      "mark 1280: the panel is painted above the mark",
      rect(tipPanel()!).bottom <= rect(opened).top + 1,
    );
  });
});

// ── Searches and view changes ────────────────────────────────────────────────
describe("the Guests views' bar icon buttons", () => {
  /** `button`'s fill, edge and ink, each as one comparable paint. */
  const look = (button: Element) => {
    const style = getComputedStyle(button);
    return [style.backgroundColor, style.borderTopColor, style.color].map((c) => over(c, "#000"));
  };
  /** The bar's hover, as the portal paints it, read off a probe. */
  function lifted() {
    const probe = document.createElement("div");
    probe.style.cssText =
      "background-color:color-mix(in oklab, var(--surface) 60%, transparent);border:1px solid var(--gold);color:var(--text)";
    document.body.append(probe);
    const want = look(probe);
    probe.remove();
    return want;
  }

  const CASES = [{ width: 390, sub: "edit", names: ["Add household"] }] as const;
  for (const { width, sub, names } of CASES) {
    it(`at ${width}: lifts ${names.join(" and ")}'s ground under the pointer, in the body ink with a gold edge`, async () => {
      await page.viewport(width, 844);
      render({ module: "guests", sub });
      await loaded(sub);
      for (const name of names) {
        const button = screen.getByRole("button", { name });
        await userEvent.hover(button);
        expectPass(
          `bar ${width}: ${name} lifts under the pointer`,
          JSON.stringify(look(button)) === JSON.stringify(lifted()),
          JSON.stringify(look(button)),
        );
        await userEvent.unhover(button);
      }
    });
  }
});

describe("moving within the stack", () => {
  const searchbox = () => within(viewBar()).getByRole("searchbox");
  /** The guests' rows the table has drawn: it draws only those near the
   *  screen, between spacer rows that are no guest's. */
  const guestRows = () => document.querySelectorAll("tbody > tr[data-row-key]");

  it("brings a long search result back to the foot of the stack, focus kept", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    const box = searchbox();
    box.focus({ preventScroll: true });
    // A surname a twelfth of the list carries: far more than a screen of rows.
    await userEvent.fill(box, "Sharma");
    await frames();
    const rows = guestRows();
    // The table body stands for every row left, drawn or not.
    expectPass(
      "search deep: more than a screen of rows is left",
      rect(document.querySelector("tbody")!).height > innerHeight,
      `${rangeTotal()} rows`,
    );
    const headFoot = rect(document.querySelector("thead th")!).bottom;
    expectPass(
      "search deep: the first row sits at the stack's foot",
      Math.abs(rect(rows[0]!).top - headFoot) <= 1,
      `${rect(rows[0]!).top} vs ${headFoot}`,
    );
    expectPass("search deep: focus stays in the field", document.activeElement === box);
  });

  it("moves nothing for a search made at the top", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    await userEvent.fill(searchbox(), "Sharma");
    await frames();
    expectPass("search top: the page does not move", window.scrollY === 0);
  });

  it("leaves a short result out from under the stack", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    // One household's code: a row or two, far shorter than the page was.
    await userEvent.fill(searchbox(), GUESTS_300[200]!.publicId);
    await frames();
    const rows = guestRows();
    expectPass(
      "search short: a few rows are left",
      rows.length > 0 && rangeTotal() < 6,
      `${rangeTotal()} rows`,
    );
    expectPass(
      "search short: the first row is not under the stack",
      rect(rows[0]!).top >= rect(document.querySelector("thead th")!).bottom - 1,
    );
  });

  // The search is not the only thing that redraws the list: a reply filter, a
  // sort and another event do too, and each is pressed deep in the list.
  const TRIGGERS = [
    ["the No reply filter", () => within(viewBar()).getByRole("radio", { name: /^No reply/ })],
    [
      "the Guest head's sort",
      () =>
        within(document.querySelector<HTMLElement>("thead")!).getByRole("button", {
          name: "Guest",
        }),
    ],
    ["the second event", () => within(viewBar()).getAllByRole("tab", { name: /, \d+ guests/ })[1]!],
  ] as const;
  for (const [what, control] of TRIGGERS) {
    it(`brings the list back to the foot for ${what}, focus kept`, async () => {
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "rsvps" });
      await loaded("rsvps");
      window.scrollTo(0, document.documentElement.scrollHeight);
      await frames();
      const target = control();
      await userEvent.click(target);
      await frames();
      const rows = guestRows();
      const headFoot = rect(document.querySelector("thead th")!).bottom;
      const first = rect(rows[0]!).top;
      expectPass(`${what}: the first row is not under the stack`, first >= headFoot - 1);
      // Where more than a screen of rows is left, the first sits at the foot.
      // How many are left is what the table's screen-reader line names: it
      // draws only the rows near the screen.
      const left = rangeTotal();
      expectPass(
        `${what}: the first row sits at the stack's foot`,
        left <= 20 || Math.abs(first - headFoot) <= 1,
        `${first} vs ${headFoot}, ${left} rows`,
      );
      expectPass(`${what}: focus stays on the control pressed`, document.activeElement === target);
    });
  }

  it("brings a household search back to the foot, once the debounce settles", async () => {
    await page.viewport(390, 844);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    window.scrollTo(0, document.documentElement.scrollHeight);
    await frames();
    await userEvent.fill(searchbox(), "Sharma");
    // Every household drawn is a match once the search has taken: the list
    // draws only those near the screen, so a count alone would pass at once.
    await vi.waitFor(() =>
      expect(drawn().length > 0 && drawn().every((g) => nameOf(g).includes("Sharma"))).toBe(true),
    );
    await frames();
    const first = document.querySelector("[data-household-bar]")!;
    expectPass(
      "household search: the first household is not under the stack",
      rect(first).top >= rect(viewBar()).bottom - 1,
    );
    expectPass(
      "household search: focus stays in the field",
      document.activeElement === searchbox(),
    );
  });

  it("puts the new panel at the foot on a sub-tab change made deep, and holds it there", async () => {
    await page.viewport(1280, 800);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(
      { module: "guests", sub: "list" },
      {
        ...FULL,
        rsvps: async () => {
          await held;
          return RSVPS_300;
        },
      },
    );
    await loaded("list");
    await scrollMid();
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await frames();
    const panel = document.getElementById("subpanel-guests")!;
    const foot = () => rect(viewBar()).bottom;
    expectPass(
      "sub-tab deep: the new panel's top is at the foot while it loads",
      Math.abs(rect(panel).top - foot()) <= 1,
      `${rect(panel).top} vs ${foot()}`,
    );
    const before = window.scrollY;
    release();
    await loaded("rsvps");
    expectPass(
      "sub-tab deep: the page does not move again when the data lands",
      window.scrollY === before,
    );
    expectPass(
      "sub-tab deep: the panel's top is still at the foot",
      Math.abs(rect(panel).top - foot()) <= 1,
    );
    expectPass("sub-tab deep: the hold lets go once the data is in", panel.style.minHeight === "");
  });

  it("lets the panel go when the new view's read fails", async () => {
    await page.viewport(1280, 800);
    render(
      { module: "guests", sub: "list" },
      { ...FULL, rsvps: () => new Response("{}", { status: 500 }) },
    );
    await loaded("list");
    await scrollMid("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    const panel = document.getElementById("subpanel-guests")!;
    await vi.waitFor(() => expect(within(panel).getByText(/Could not load RSVPs/)).toBeTruthy());
    await frames();
    expectPass("hold failed: the panel is not held a screen tall", panel.style.minHeight === "");
  });

  it("lets the panel go when the host leaves before the data lands", async () => {
    await page.viewport(1280, 800);
    const never = new Promise<never>(() => {});
    render({ module: "guests", sub: "list" }, { ...FULL, rsvps: () => never });
    await loaded("list");
    await scrollMid("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await frames();
    const panel = document.getElementById("subpanel-guests")!;
    expectPass("hold left: held while RSVPs load", panel.style.minHeight !== "");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "Households" }));
    await loaded("list");
    expectPass("hold left: let go with RSVPs gone", panel.style.minHeight === "");
  });

  // A short window, so the invite builder the link opens is long enough that
  // the page is not simply clamped back to its top.
  it("lands the heading an invite-message link opens on screen, from deep in a list", async () => {
    await page.viewport(1280, 400);
    render({ module: "guests", sub: "list" }, { ...FULL, customisation: EMPTY_CUSTOMISATION });
    await loaded("list");
    const link = screen.getByRole("link", { name: "Invite, Codes" });
    // The links just under the view bar: the module's heading has gone under
    // the top bar.
    window.scrollTo(0, scrollY + rect(link).top - rect(viewBar()).bottom - 4);
    await frames();
    expectPass(
      "link deep: the module's heading is under the top bar",
      rect(screen.getByRole("heading", { level: 2, name: "Guests" })).bottom <=
        rect(topBar()).bottom,
    );
    await userEvent.click(link);
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
    await vi.waitFor(() => screen.getByText("Save invite"), { timeout: 10_000 });
    await frames();
    const heading = document.activeElement as HTMLElement;
    expectPass("link deep: the page moved rather than clamping to its top", scrollY > 0);
    expectPass(
      "link deep: the heading it lands on is below the top bar",
      rect(heading).top >= rect(topBar()).bottom - 1,
      `${rect(heading).top} vs ${rect(topBar()).bottom}`,
    );
    expectPass("link deep: the heading is painted", onTop(heading));
  });

  it("moves nothing on a sub-tab change made at the top", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    await userEvent.click(within(viewBar()).getByRole("tab", { name: "RSVPs" }));
    await loaded("rsvps");
    expectPass("sub-tab top: the page does not move", window.scrollY === 0);
  });

  it("follows the bar's height into --bar-h, and holds layers with the 0px fallback", async () => {
    await page.viewport(1280, 800);
    const view = render({ module: "guests", sub: "list" });
    await loaded("list");
    const shell = viewBar().closest(".\\@container\\/shell")!;
    const barH = () => cssPx("var(--bar-h)", shell.querySelector("[data-head-strip]")!);
    expectPass("bar-h: one row", Math.abs(barH() - rect(viewBar()).height) <= 0.5);
    view.setSub("rsvps");
    await loaded("rsvps");
    await frames();
    expectPass("bar-h: the bar grows to two rows", rect(viewBar()).height > 80);
    expectPass(
      "bar-h: follows the second row",
      Math.abs(cssPx("var(--bar-h)", document.querySelector("thead")!) - rect(viewBar()).height) <=
        0.5,
    );
    // Before the bar's first measure there is no --bar-h; a layer then holds
    // at the top bar's foot rather than nowhere.
    (shell as HTMLElement).style.removeProperty("--bar-h");
    const th = document.querySelector("thead th")!;
    expectPass(
      "bar-h: an unset --bar-h falls back to 0px",
      Math.abs(parseFloat(getComputedStyle(th).top) - rect(topBar()).height) <= 0.5,
    );
  });

  it("writes --bar-h once per settled height, ahead of the bar's slide", async () => {
    await page.viewport(1280, 800);
    const view = render({ module: "guests", sub: "list" });
    await loaded("list");
    const shell = viewBar().closest<HTMLElement>(".\\@container\\/shell")!;
    const barH = () => parseFloat(shell.style.getPropertyValue("--bar-h"));
    const hairline = parseFloat(getComputedStyle(viewBar()).borderBottomWidth);
    const writes: string[] = [];
    const set = shell.style.setProperty.bind(shell.style);
    shell.style.setProperty = (name: string, value: string | null, priority?: string) => {
      if (name === "--bar-h") writes.push(String(value));
      set(name, value, priority);
    };
    // This case needs the slide itself: the file's transition kill is lifted.
    const still = document.querySelector<HTMLStyleElement>("style[data-no-transitions]")!;
    still.sheet!.disabled = true;
    try {
      view.setSub("rsvps");
      // While the bar slides to its new height, the layers under it already
      // hold at the height it is sliding to: --bar-h is the settled height,
      // not the bar's height of the moment.
      let midSlide = 0;
      let ahead = 0;
      for (let i = 0; i < 30; i += 1) {
        await frames(1);
        const frame = viewBar().firstElementChild as HTMLElement;
        const settled = rect(frame.firstElementChild!).height + hairline;
        if (frame.style.height !== "" && Math.abs(rect(viewBar()).height - settled) > 1) {
          midSlide += 1;
          if (Math.abs(barH() - settled) <= 0.5) ahead += 1;
        }
      }
      expectPass("bar-h writes: the slide was seen", midSlide > 0);
      expectPass(
        "bar-h writes: mid-slide, --bar-h is already the settled height",
        ahead === midSlide,
        `${ahead} of ${midSlide}`,
      );
      await loaded("rsvps");
      await wait(600);
      // One write per height the bar settles at: the placeholder row while the
      // replies load, then the loaded row, which is the same height today.
      expectPass(
        "bar-h writes: at most one per settled height",
        writes.length >= 1 && writes.length <= 2,
        writes.join(", "),
      );
      expectPass(
        "bar-h writes: the last is the settled bar",
        Math.abs(barH() - rect(viewBar()).height) <= 0.5,
      );
    } finally {
      still.sheet!.disabled = false;
    }
  });

  it("keeps the editor's head strip level with its table as it scrolls sideways", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const card = document.querySelectorAll("[data-edit-card]")[3]!;
    const box = card.querySelector("section")!;
    const strip = card.querySelector<HTMLElement>("[data-head-strip]")!;
    expectPass("strip: the table is wider than its box", box.scrollWidth > box.clientWidth);
    box.scrollLeft = 160;
    await vi.waitFor(() => expect(strip.scrollLeft).toBe(box.scrollLeft));
    expectPass("strip: follows the box", strip.scrollLeft === box.scrollLeft);
    // The columns line up: each head over its own column's cells.
    const heads = [...strip.querySelectorAll("th")];
    const cells = [...box.querySelectorAll("tbody tr:first-child > td")];
    expectPass(
      "strip: every head is over its column",
      heads.length === cells.length &&
        heads.every((h, i) => Math.abs(rect(h).left - rect(cells[i]!).left) <= 1),
    );
    // Another card's strip is its own.
    const other = document.querySelectorAll<HTMLElement>("[data-edit-card] [data-head-strip]")[0]!;
    expectPass("strip: another card's strip stays put", other.scrollLeft === 0);
  });

  it("shows a cut-short event name whole, from a button", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await vi.waitFor(() =>
      expect(
        document.querySelector(
          "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
        ),
      ).not.toBeNull(),
    );
    const card = document.querySelector("[data-edit-card]")!;
    const button = card.querySelector<HTMLButtonElement>(
      "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
    )!;
    button.focus();
    await userEvent.keyboard("{Enter}");
    const panel = await screen.findByRole("dialog");
    expectPass(
      "event name: the whole name opens",
      panel.textContent?.includes("Sangeet night and welcome dinner") === true,
    );
    expectPass(
      "event name: the head says it is open",
      button.getAttribute("aria-expanded") === "true",
    );
    // The short name is no button.
    expectPass(
      "event name: a name that fits is plain",
      card.querySelector("[data-head-strip] button[aria-label='Event: Mehndi']") === null,
    );
    // One popover for the editor: no head is a Kobalte trigger of its own.
    expectPass(
      "event name: no head mounts a popover of its own",
      document.querySelector(
        "[data-head-strip] [data-closed], [data-head-strip] [data-expanded]",
      ) === null,
    );
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "event name: Escape gives focus back to the head",
      document.activeElement === button,
    );
    expectPass(
      "event name: the head says it is closed",
      button.getAttribute("aria-expanded") === "false",
    );
    // Another card's head opens the same popover there.
    const other = document
      .querySelectorAll("[data-edit-card]")[1]!
      .querySelector<HTMLButtonElement>(
        "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
      )!;
    other.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog");
    expectPass(
      "event name: one popover at a time",
      document.querySelectorAll("[role=dialog]").length === 1,
    );
    // Its head gone — the card redrawn, or the column grown to fit — the
    // popover goes too, rather than stay open over nothing.
    other.remove();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass("event name: no popover outlives its head", screen.queryByRole("dialog") === null);
  });
});

// ── A long list draws near the screen ────────────────────────────────────────
/**
 * The household list draws only the households near the screen
 * (`src/lib/window-list.ts`, `cire/host/DESIGN.md` §Long lists draw near the
 * screen). Each case is one way that goes wrong: too much drawn, a household
 * out of reach, focus or a menu's household dropped as the page moves, Tab
 * stopping at the drawn edge, a row showing another household after a search,
 * rows parting or overlapping, rows jumping as the page scrolls up or the
 * panel narrows, a print missing households, and a screen reader left not
 * knowing there is more.
 */
describe("a long list draws near the screen", () => {
  const searchbox = () => within(viewBar()).getByRole("searchbox");
  /** The status a search writes, "12 households match". */
  const matchStatus = () =>
    screen
      .queryAllByRole("status")
      .find((el) => /^\d+ households? match(es)?$/.test(el.textContent?.trim() ?? ""));

  for (const [width, height] of SIZES) {
    it(`at ${width}: draws a screen's worth of the 300 households`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const groups = drawn();
      const nodes = groups.reduce((n, g) => n + 1 + g.querySelectorAll("*").length, 0);
      virtual[String(width)] = { households: groups.length, nodes };
      // Halfway down, the households drawn run unbroken across the window,
      // and past each edge of it by no more than the list's four.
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
      // Only the households at the top are measured yet; the rest are laid
      // out from the estimate the list fitted to those.
      const estimated = document.documentElement.scrollHeight;
      // A window at a time to the end, so every household is drawn and
      // measured.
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
      // Focused from a script, with no scroll: the next household is drawn
      // before a key is pressed.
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
    // A click that leaves focus where it was, as Safari's click on a button
    // does: the open menu, not focus, keeps its household drawn.
    trigger.click();
    await vi.waitFor(() => expect(document.querySelector("[role=menu]")).not.toBeNull());
    const from = scrollY;
    window.scrollBy(0, 4 * innerHeight);
    await whenStill();
    expectPass("menu: the page moved", scrollY - from > 3 * innerHeight);
    expectPass("menu: its household's ⋯ is still drawn", trigger.isConnected);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector("[role=menu]")).toBeNull());
    // Kobalte 2 hands the focus back once the closed panel has painted: wait
    // for it, and let the check below say where it went if it never comes.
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
    // Closed, the menu holds nothing drawn. Focus, which holds a household
    // of its own, moves to household 10, and the page goes where neither 10
    // nor 150 is near the screen.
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
    // A click that leaves focus where it was, as Safari's does.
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

  it("draws only matches after a search, the first match first, edge to edge", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    // Household 0 is not an Okonkwo; the first match is household 1. A row
    // kept by its place in the list would go on showing household 0.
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
    // Okonkwo 145 is the thirteenth Okonkwo: a search for the name keeps it
    // drawn, held by focus, at index 12 in place of 145. The search lands
    // with focus in its row (typed, then the row clicked within the wait),
    // so the row must go on being the same element. A row matched to its
    // household by the library's index would be lost for the moment the list
    // is the new one and the library's items still the old, and drawn afresh
    // without focus.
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
    // Ten codes, 290 to 299: household 120 is not among them.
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
    // Left the list, it holds nothing drawn when the search is cleared and
    // it comes back: focus is in the search field, not in it.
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
    // Households first drawn while the page prints are not measured then:
    // those still on screen after it are, or they sit at their estimates,
    // over or apart from their neighbours.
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

  /**
   * At the end of the list, the household across the stack's foot moves down
   * by exactly the window's height when the page scrolls up one window: on
   * the first frame and every frame after, while the households above it are
   * drawn and measured. Any difference is a jump. Returns how far it had
   * moved on each of 20 frames; none when no household was across the foot.
   */
  async function scrollUpFromEnd(screens = 1): Promise<number[]> {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const line = rowLine(drawn()[0]!);
    const group = drawn().find((g) => rect(g).top <= line + 1 && rect(g).bottom > line + 1);
    if (!group) return [];
    // Past the rows drawn beyond the screen's edge, the household is kept
    // drawn by holding focus in it, and every household the page scrolls
    // up to is drawn and measured on screen.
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
    // The back half of the list scrolled through first, so the list has
    // measured those households whole before the search.
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const screens = Math.ceil((scrollY - document.documentElement.scrollHeight / 2) / innerHeight);
    for (let i = 0; i < screens; i += 1) {
      window.scrollBy(0, -innerHeight);
      await frames(2);
    }
    window.scrollTo(0, 0);
    await whenStill();
    // A first name: each household that matches shows only its Adas, so it
    // is shorter than the list measured it before the search.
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

  // The page scrolls to whole pixels and households are fractional heights,
  // so a household put at the stack's foot sits a fraction of a pixel to one
  // side of it, and the one before it ends there. Each side is checked.
  for (const [side, toWhole] of [
    ["below", Math.floor],
    ["above", Math.ceil],
  ] as const) {
    it(`keeps household 120 first under the stack as the panel crosses its narrow line, from a fraction of a pixel ${side} the foot`, async () => {
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "list" });
      await loaded("list");
      const start = await bringHousehold(120, 0);
      window.scrollTo(0, toWhole(scrollY + rect(start).top - rowLine(start)));
      await whenStill();
      for (const [target, layout] of [
        [47 * 16 - 1, "narrow"],
        [48 * 16 + 1, "wide"],
      ] as const) {
        const stop = everyFrame(() => {
          const now = household(120);
          return now ? rect(now).top - rowLine(now) : Number.NaN;
        });
        await frames(1);
        await panelTo(target);
        await whenStill();
        const moved = stop();
        // The start is up to a pixel off the foot by design (the scroll is
        // whole pixels), and the rows settle a fraction of a pixel as the
        // layout changes, so a frame passes within a pixel of the foot or of
        // where household 120 stood before the panel moved; the start itself
        // within a pixel of the foot.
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

// ── The editor's cards draw near the screen ──────────────────────────────────
/**
 * The editor draws only the household cards near the screen, as the
 * household list does (`src/lib/window-list.ts`, `cire/host/DESIGN.md` §Long
 * lists draw near the screen). Each case is one way that goes wrong: too much
 * drawn, Add household or "Fix N errors" leaving the card it means off screen
 * or without focus, or focus on the wrong field, or taken from a host who has
 * scrolled away, Tab stopping at the drawn edge, an open event-name popover
 * or a card's sideways scroll lost as the card leaves the page, or kept
 * across a reload, the cut-short heads read from a card no longer drawn, the
 * page moving under the host as a card grows, the list changes above them or
 * the panel crosses its narrow line, even for one frame, a print missing cards, and a screen reader left not knowing there is more.
 */
describe("the editor's cards draw near the screen", () => {
  /** Household `h` of the fixture: its guests, in order. */
  const guestsOf = (h: number) => GUESTS_300.filter((g) => g.familyId === `fam_${h}`);

  /** Elements under the cards drawn, each card's own included. */
  const cardNodes = () => cards().reduce((n, c) => n + 1 + c.querySelectorAll("*").length, 0);

  /** A field's value set as typing sets it, without moving the page. */
  function setField(field: HTMLInputElement, value: string) {
    field.value = value;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }

  /** Wait for the save bar, risen and at rest. */
  async function barUp(): Promise<HTMLElement> {
    const bar = await vi.waitFor(() => {
      const found = saveBar();
      expect(found).not.toBeNull();
      return found!;
    });
    await Promise.all(bar.getAnimations().map((a) => a.finished));
    return bar;
  }

  /**
   * Whether `field` landed where the host can see it: below its card's stuck
   * head and strip, above the save bar, and painted on top.
   */
  function landed(field: HTMLElement, bar: HTMLElement) {
    const head = field.closest("[data-edit-card]")!.querySelector("[data-card-head]")!;
    return (
      rect(field).top >= rect(head).bottom - 1 &&
      rect(field).bottom <= rect(bar).top + 1 &&
      onTop(field)
    );
  }
  const where = (field: Element, bar: Element | null) =>
    `field ${rect(field).top}–${rect(field).bottom}, head ${
      rect(field.closest("[data-edit-card]")!.querySelector("[data-card-head]")!).bottom
    }, bar ${bar ? rect(bar).top : "none"}`;

  /**
   * Put an error on household `h`'s `g`th `field` (its first name, cleared,
   * unless told otherwise), then leave the page at the top with focus in
   * household 2's card, so household `h`'s card is not drawn when the host
   * asks to fix it.
   */
  async function errorFarDown(h: number, g: number, field = "First name", value = "") {
    const target = await bringCard(h, 0);
    const fields = target.querySelectorAll<HTMLInputElement>(`input[aria-label='${field}']`);
    setField(fields[g]!, value);
    await barUp();
    const near = await bringCard(2, 0);
    near.querySelector<HTMLElement>("input[aria-label='Household name']")!.focus({
      preventScroll: true,
    });
    window.scrollTo(0, 0);
    await whenStill();
    expectPass(`fix ${h}: its card is not drawn from the top`, cardFor(h) === undefined);
  }

  for (const [width, height] of SIZES) {
    it(`at ${width}: draws a screen's worth of the 300 cards, before and after the first key`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      virtual[`edit ${width}`] = { households: cards().length, nodes: cardNodes() };
      expectPass(
        `edit near ${width}: the page is as long as the whole list`,
        document.documentElement.scrollHeight > 20 * innerHeight,
      );
      for (const when of ["at first", "after the first key"] as const) {
        if (when !== "at first") {
          setField(
            cards()[0]!.querySelector<HTMLInputElement>("input[aria-label='First name']")!,
            "Adaeze",
          );
          await barUp();
          await whenStill();
        }
        expectPass(
          `edit near ${width} ${when}: at most 30 cards are drawn`,
          cards().length > 2 && cards().length <= 30,
          `${cards().length}`,
        );
        expectPass(
          `edit near ${width} ${when}: fewer than 4,000 elements are drawn`,
          cardNodes() < 4000,
          `${cardNodes()}`,
        );
      }
    });

    it(`at ${width}: Tab walks on from the last card drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await bringCard(100, 0);
      const last = cards().reduce((a, b) => (cardNumber(b) > cardNumber(a) ? b : a));
      const n = cardNumber(last);
      // Focused from a script, with no scroll: the next card is drawn before
      // a key is pressed.
      tabStops(last).at(-1)!.focus({ preventScroll: true });
      await frames();
      expectPass(`edit tab ${width}: focus draws the next card`, cardFor(n + 1) !== undefined);
      await userEvent.keyboard("{Tab}");
      await frames();
      expectPass(
        `edit tab ${width}: Tab lands in the next card`,
        document.activeElement?.closest("[data-edit-card]") === cardFor(n + 1),
        `${cardName(document.activeElement?.closest("[data-edit-card]") ?? document.body)} after ${n}`,
      );
    });

    it(`at ${width}: Shift+Tab walks back from the first card drawn`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await bringCard(150, 0);
      const first = cards().reduce((a, b) => (cardNumber(b) < cardNumber(a) ? b : a));
      const n = cardNumber(first);
      first
        .querySelector<HTMLElement>("input[aria-label='Household name']")!
        .focus({ preventScroll: true });
      await frames();
      expectPass(
        `edit shift-tab ${width}: focus draws the card before`,
        cardFor(n - 1) !== undefined,
      );
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames();
      expectPass(
        `edit shift-tab ${width}: Shift+Tab lands in the card before`,
        document.activeElement?.closest("[data-edit-card]") === cardFor(n - 1),
        `${cardName(document.activeElement?.closest("[data-edit-card]") ?? document.body)} before ${n}`,
      );
    });
  }

  it("at 1280: Add household from the top hands focus to the new card's name, on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await userEvent.click(within(viewBar()).getByRole("button", { name: "Add household" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-label")).toBe("Household name");
      return el!;
    });
    const bar = await barUp();
    await whenStill();
    const added = field.closest("[data-edit-card]");
    expectPass(
      "add: focus is in the new card",
      added !== null &&
        field.isConnected &&
        added.textContent?.includes("code minted on save") === true,
    );
    expectPass(
      "add: its name sits between the stack's foot and the save bar",
      document.activeElement === field &&
        rect(field).top >= rect(viewBar()).bottom - 1 &&
        rect(field).bottom <= rect(bar).top + 1 &&
        onTop(field),
      where(field, bar),
    );
  });

  it("at 1280: keeps a card whose event-name popover is open drawn, and gives focus back to its head", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(100, 0);
    const head = await vi.waitFor(() => {
      const found = host.querySelector<HTMLButtonElement>(
        "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
      );
      expect(found).not.toBeNull();
      return found!;
    });
    // A click that leaves focus where it was, as Safari's does: the open
    // popover, not focus, keeps its card drawn.
    head.click();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull());
    const from = scrollY;
    window.scrollBy(0, 20 * innerHeight);
    await whenStill();
    expectPass("edit popover: the page moved", scrollY - from > 10 * innerHeight);
    expectPass("edit popover: its head is still drawn", head.isConnected);
    expectPass("edit popover: it is still open", screen.queryByRole("dialog") !== null);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectPass(
      "edit popover: closing gives focus back to its head",
      document.activeElement === head,
      `focus on ${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label") ?? ""}`,
    );
  });

  it("at 1280: puts a card's sideways scroll back when it is drawn again", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(120, 0);
    const box = host.querySelector<HTMLElement>("section")!;
    box.scrollLeft = 160;
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("[data-head-strip]")!.scrollLeft).toBe(160),
    );
    for (let i = 0; i < 40 && box.isConnected; i += 1) {
      window.scrollBy(0, innerHeight);
      await frames(2);
    }
    expectPass("sideways: the card left the page", !box.isConnected);
    const again = await bringCard(120, 0);
    expectPass(
      "sideways: its table is scrolled where it was",
      again.querySelector("section")!.scrollLeft === 160,
      `${again.querySelector("section")!.scrollLeft}`,
    );
    expectPass(
      "sideways: its head strip is scrolled where it was",
      again.querySelector("[data-head-strip]")!.scrollLeft === 160,
      `${again.querySelector("[data-head-strip]")!.scrollLeft}`,
    );
  });

  it("at 1280: reads which event names are cut short from a card still drawn", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await vi.waitFor(() =>
      expect(document.querySelector("[data-head-strip] button[data-event-head]")).not.toBeNull(),
    );
    // Far enough that the first card, whose strip was read, is gone.
    await bringCard(40, 0);
    expectPass("heads: the first card is no longer drawn", cardFor(0) === undefined);
    // Wide enough that every event name fits its column.
    const main = document.querySelector<HTMLElement>("main")!;
    await page.viewport(3840, 800);
    main.style.setProperty("--page-max", "3800px");
    try {
      const fits = () =>
        [...document.querySelectorAll<HTMLElement>("[data-event-head]")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        );
      await vi.waitFor(() => expect(fits()).toBe(true));
      await vi.waitFor(() =>
        expect(document.querySelector("[data-head-strip] button[data-event-head]")).toBeNull(),
      );
      expectPass(
        "heads: every head drawn is plain once all fit",
        document.querySelector("[data-head-strip] button[data-event-head]") === null &&
          document.querySelector("[data-head-strip] span[data-event-head]") !== null,
      );
    } finally {
      main.style.removeProperty("--page-max");
    }
  });

  for (const [width, height] of SIZES) {
    it(`at ${width}: Fix 1 error draws the card with the error and focuses its field, on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      await errorFarDown(150, 0);
      const fix = screen.getByRole("button", { name: "Fix 1 error" });
      expectPass(
        `fix ${width}: the bar says why Save waits`,
        fix.closest(".fixed")?.textContent?.includes("Fix 1 error before saving.") === true,
      );
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.dataset.theme = theme;
        await frames();
        await screenshotWindow(`edit-fix-errors-${width}-${theme}`);
        // The danger ink reads on the save bar's own ground.
        const ground = backdrop(fix);
        const ratio = contrastRatio(over(getComputedStyle(fix).color, ground), ground)!;
        expectPass(
          `fix ${width}: the danger ink reads on the save bar, ${theme}`,
          ratio >= WCAG_TEXT_MIN,
          `${ratio}`,
        );
        // Focused: the house ring (§4 Focus), a regular-weight word, and the
        // underline 2px off the words.
        // A key press first, so the browser draws the ring a keyboard reader sees.
        await userEvent.keyboard("{Shift}");
        fix.focus();
        await frames();
        const style = getComputedStyle(fix);
        const probe = document.createElement("span");
        probe.style.color = "var(--focus)";
        document.body.append(probe);
        const focusInk = getComputedStyle(probe).color;
        probe.remove();
        expectPass(
          `fix ${width}: the focused button draws the 2px focus ring at a 2px offset, ${theme}`,
          fix.matches(":focus-visible") &&
            style.outlineStyle === "solid" &&
            style.outlineWidth === "2px" &&
            style.outlineOffset === "2px" &&
            style.outlineColor === focusInk,
          `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} offset ${style.outlineOffset}; weight ${style.fontWeight}; underline offset ${style.textUnderlineOffset}`,
        );
        expectPass(
          `fix ${width}: the button is regular weight like the words round it, ${theme}`,
          style.fontWeight === "400",
          style.fontWeight,
        );
        await screenshotWindow(`edit-fix-errors-focus-${width}-${theme}`);
        fix.blur();
        await frames();
      }
      delete document.documentElement.dataset.theme;
      await userEvent.click(fix);
      const field = await vi.waitFor(() => {
        const el = document.activeElement as HTMLElement | null;
        expect(el?.getAttribute("aria-invalid")).toBe("true");
        return el!;
      });
      await whenStill();
      expectPass(
        `fix ${width}: focus is in household 150's card`,
        field.closest("[data-edit-card]") === cardFor(150) &&
          field.getAttribute("aria-label") === "First name",
      );
      const bar = saveBar()!;
      expectPass(
        `fix ${width}: the field is on screen, clear of its head and the bar`,
        landed(field, bar),
        where(field, bar),
      );
    });
  }

  it("at 1280×400: Fix 1 error on the last guest of a tall card shows that guest, not the card's top", async () => {
    await page.viewport(1280, 400);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    // Household 154 holds five guests.
    const last = guestsOf(154).length - 1;
    await errorFarDown(154, last);
    await userEvent.click(screen.getByRole("button", { name: "Fix 1 error" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-invalid")).toBe("true");
      return el!;
    });
    await whenStill();
    const host = cardFor(154)!;
    expectPass(
      "fix tall: the card is taller than the room under the stack",
      rect(host).height > innerHeight - editLine(host),
      `${rect(host).height}`,
    );
    const names = host.querySelectorAll("input[aria-label='First name']");
    expectPass("fix tall: focus is on the last guest's first name", field === names[last]);
    const bar = saveBar()!;
    expectPass(
      "fix tall: the field is on screen, clear of its head and the bar",
      landed(field, bar),
      where(field, bar),
    );
  });

  it("at 1280: Fix 1 error on an address alone takes focus to the Email field, on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    // Household 152's first guest holds an address the host gave, a field
    // they can edit; it is made not an address. Any error on a guest marks
    // their first name invalid too, but the address is the one thing wrong,
    // so its field is where to go.
    await errorFarDown(152, 0, "Email", "not an address");
    await userEvent.click(screen.getByRole("button", { name: "Fix 1 error" }));
    const field = await vi.waitFor(() => {
      const el = document.activeElement as HTMLElement | null;
      expect(el?.getAttribute("aria-invalid")).toBe("true");
      return el!;
    });
    await whenStill();
    expectPass(
      "fix email: focus is on the Email field in household 152's card",
      field.closest("[data-edit-card]") === cardFor(152) &&
        field.getAttribute("aria-label") === "Email",
      `focus on ${field.getAttribute("aria-label")}`,
    );
    const bar = saveBar()!;
    expectPass(
      "fix email: the field is on screen, clear of its head and the bar",
      landed(field, bar),
      where(field, bar),
    );
  });

  it("at 1280: leaves focus where it was when the host scrolls as Fix 1 error brings the card", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await errorFarDown(150, 0);
    const before = document.activeElement;
    // Clicked from a script, which leaves focus where it is, so the frame the
    // card is first drawn in can be caught before the page comes to rest.
    screen.getByRole("button", { name: "Fix 1 error" }).click();
    for (let i = 0; i < 120 && cardFor(150) === undefined; i += 1) await frames(1);
    const card = cardFor(150);
    expectPass("fix scrolled away: the card is drawn on the way", card !== undefined);
    // The host turns the wheel back a little as the card arrives.
    document.documentElement.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
    );
    window.scrollBy(0, -100);
    const top = rect(card!).top;
    await whenStill();
    const focused = document.activeElement;
    expectPass(
      "fix scrolled away: focus stays where it was",
      focused === before,
      `focus on ${focused?.getAttribute("aria-label")} in ${cardName(
        focused?.closest("[data-edit-card]") ?? document.body,
      )}`,
    );
    const now = cardFor(150);
    expectPass(
      "fix scrolled away: the page stays where the host took it",
      now !== undefined && Math.abs(rect(now).top - top) <= 1,
      `${now ? rect(now).top : "not drawn"} vs ${top}`,
    );
  });

  it("at 1280×400: holds the page still as a card under the stack gains and loses a guest", async () => {
    await page.viewport(1280, 400);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    // A card with a guest's own address on it: that row is taller than an
    // editable one, so the card is not the height the list estimates for
    // its guest count.
    const h = HOUSEHOLDS_300.findIndex(
      (x, i) =>
        i >= 100 &&
        x.guestCount >= 3 &&
        GUESTS_300.some((g) => g.familyId === x.familyId && g.emailSource === "guest"),
    );
    let host = await bringCard(h, 0);
    const addGuest = () => within(host).getByRole("button", { name: "Add guest" });
    window.scrollTo(0, scrollY + rect(addGuest()).bottom - (innerHeight - 40));
    await whenStill();
    host = cardFor(h)!;
    expectPass("grow: the card's top is under the stack", rect(host).top < editLine(host) - 1);
    const lastRow = () => [...host.querySelectorAll("tbody > tr")].at(-1)!;
    for (const step of ["add", "remove"] as const) {
      const y = scrollY;
      const top = rect(host).top;
      const end = rect(lastRow()).bottom;
      if (step === "add") addGuest().click();
      else within(host).getByRole("button", { name: "Remove guest" }).click();
      // Drawn in this task, as the click's own frame paints it.
      flush();
      const moved: string[] = [];
      for (let i = 0; i < 13; i += 1) {
        const blank = [
          ...host.querySelectorAll<HTMLInputElement>("input[aria-label='First name']"),
        ].find((f) => f.value === "");
        const rowTop = blank ? rect(blank.closest("tr")!).top - end : 0;
        moved.push(`${scrollY - y}/${rect(host).top - top}/${Math.round(rowTop)}`);
        if (i < 12) await frames(1);
      }
      expectPass(
        `grow ${step}: the page and the card hold still, and a new row starts where the last ended`,
        moved.every((m) => m === "0/0/0"),
        `household ${h}; page/card/new row per frame: ${moved.join(", ")}`,
      );
      await whenStill();
    }
  });

  for (const how of ["Undo", "Discard changes"] as const) {
    it(`at 1280: holds the card at the stack's foot when ${how} puts back a household far above`, async () => {
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      const ten = await bringCard(10, 0);
      within(ten).getByRole("button", { name: "Delete household" }).click();
      await vi.waitFor(() => expect(cardFor(10)).toBeUndefined());
      const reader = await bringCard(200, 40);
      const top = rect(reader).top;
      expectPass(`${how} far: household 10 is not drawn`, cardFor(10) === undefined);
      screen.getByRole("button", { name: how }).click();
      const moved: number[] = [];
      for (let i = 0; i < 13; i += 1) {
        moved.push(
          reader.isConnected ? Math.round((rect(reader).top - top) * 10) / 10 : Number.NaN,
        );
        if (i < 12) await frames(1);
      }
      expectPass(
        `${how} far: the card at the stack's foot held, that frame and every frame after`,
        moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    });
  }

  it("at 1280: holds the card at the stack's foot as the household just above it is deleted and put back", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    // The card just above the reader's is drawn, past the screen's top edge,
    // so the one put back by Undo is drawn the moment it is back.
    await bringCard(200, 40);
    // Each edit made inside a frame's callbacks, after that frame's reading,
    // and read on each frame from there until 12 after it.
    const holds = async (step: string, act: () => void) => {
      const top = rect(cardFor(200)!).top;
      const stop = everyFrame(() => {
        const reader = cardFor(200);
        return reader ? rect(reader).top - top : Number.NaN;
      });
      await frames(1);
      act();
      await frames(13);
      const moved = stop();
      expectPass(
        `next above, ${step}: the card at the stack's foot held, that frame and every frame after`,
        moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    };
    for (const round of ["one width", "narrowed between"] as const) {
      const above = cardFor(199);
      expectPass(`next above, ${round}: household 199 is drawn`, above !== undefined);
      await holds(`${round}, delete`, () =>
        within(above!).getByRole("button", { name: "Delete household" }).click(),
      );
      await barUp();
      await whenStill();
      // Narrowed while the household is out of the list, so no size is known
      // for it in the narrow layout: Undo draws it for the first time there.
      if (round === "narrowed between") {
        await panelTo(36 * 16 - 1);
        await whenStill();
      }
      await holds(`${round}, undo`, () => screen.getByRole("button", { name: "Undo" }).click());
      expectPass(`next above, ${round}: household 199 is back`, cardFor(199) !== undefined);
      await whenStill();
    }
  });

  it("at 1280: holds the card at the stack's foot when Reload and keep my edits puts in a household far above", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await bringCard(200, 40);
    // The host's own edit, a rename: it adds and takes away no household, so
    // the reload is the first change to which households there are.
    setField(
      cardFor(200)!.querySelector<HTMLInputElement>("input[aria-label='Household name']")!,
      "Renamed 200",
    );
    await barUp();
    // Meanwhile a co-host added a household sixth in the list, and the save
    // is refused as stale.
    const newcomer = {
      familyId: "fam_new",
      publicId: "NEWX-KITE-999",
      familyName: "Newcomer 999",
    };
    const sixth = GUESTS_300.findIndex((g) => g.familyId === "fam_5");
    routeFetch(authFetch, {
      ...FULL,
      head: "rev_2",
      guests: [
        ...GUESTS_300.slice(0, sixth),
        { ...GUESTS_300[0]!, ...newcomer, guestId: "g_new" },
        ...GUESTS_300.slice(sixth),
      ],
      households: [
        ...HOUSEHOLDS_300.slice(0, 5),
        { ...HOUSEHOLDS_300[0]!, ...newcomer },
        ...HOUSEHOLDS_300.slice(5),
      ],
    });
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: unknown) =>
      String(input).includes("/changes/preview")
        ? new Response(JSON.stringify({ reason: "stale_draft", error: "Stale" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          })
        : routed(input, init),
    );
    screen.getByRole("button", { name: "Save changes" }).click();
    const reload = await vi.waitFor(() =>
      screen.getByRole("button", { name: "Reload and keep my edits" }),
    );
    const before = cardFor(200)!;
    const top = rect(before).top;
    reload.click();
    // The rows are drawn afresh once the reload lands: the frames until then
    // and 12 after.
    const moved: number[] = [];
    let after = -1;
    for (let i = 0; i < 120 && (after < 0 || i - after < 12); i += 1) {
      await frames(1);
      const now = cardFor(200);
      moved.push(now ? Math.round((rect(now).top - top) * 10) / 10 : Number.NaN);
      if (after < 0 && now !== before) after = i;
    }
    expectPass("reload far: the rows were read again", after >= 0);
    expectPass(
      "reload far: the list holds the household added",
      /of 301;/.test(screen.queryByText(/^Showing households /)?.textContent ?? ""),
    );
    expectPass(
      "reload far: the card at the stack's foot held, every frame",
      moved.every((m) => Math.abs(m) <= 1),
      moved.join(", "),
    );
  });

  it("at 1280: draws a card scrolled sideways unscrolled after Reload and keep my edits", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(200, 40);
    host.querySelector<HTMLElement>("section")!.scrollLeft = 160;
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLElement>("[data-head-strip]")!.scrollLeft).toBe(160),
    );
    setField(
      host.querySelector<HTMLInputElement>("input[aria-label='Household name']")!,
      "Renamed 200",
    );
    await barUp();
    // The save is refused as stale, and the host reloads, keeping the rename.
    routeFetch(authFetch, { ...FULL, head: "rev_2" });
    const routed = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (input: unknown, init?: unknown) =>
      String(input).includes("/changes/preview")
        ? new Response(JSON.stringify({ reason: "stale_draft", error: "Stale" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          })
        : routed(input, init),
    );
    screen.getByRole("button", { name: "Save changes" }).click();
    const reload = await vi.waitFor(() =>
      screen.getByRole("button", { name: "Reload and keep my edits" }),
    );
    reload.click();
    const again = await vi.waitFor(() => {
      const now = cardFor(200);
      expect(now).toBeDefined();
      expect(now).not.toBe(host);
      return now!;
    });
    await whenStill();
    const box = again.querySelector<HTMLElement>("section")!;
    const strip = again.querySelector<HTMLElement>("[data-head-strip]")!;
    expectPass(
      "reload sideways: the card's table is drawn unscrolled",
      box.scrollLeft === 0,
      `${box.scrollLeft}`,
    );
    expectPass(
      "reload sideways: its head strip is drawn unscrolled",
      strip.scrollLeft === 0,
      `${strip.scrollLeft}`,
    );
  });

  it("at 1280: closes the list up over a card deleted mid-list", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const host = await bringCard(150, 40);
    const top = rect(host).top;
    const remove = within(host).getByRole("button", { name: "Delete household" });
    remove.focus();
    remove.click();
    await vi.waitFor(() => expect(cardFor(150)).toBeUndefined());
    await whenStill();
    const next = cardFor(151);
    expectPass("delete: the next card is drawn", next !== undefined);
    expectPass(
      "delete: the next card takes the deleted card's place",
      next !== undefined && Math.abs(rect(next).top - top) <= 1,
      `${next ? rect(next).top : "none"} vs ${top}`,
    );
  });

  it("at 1280: draws every card for print, none over another", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      const rows = cards().toSorted((a, b) => rect(a).top - rect(b).top);
      expectPass("edit print: every card is drawn", rows.length === 300, `${rows.length}`);
      expectPass(
        "edit print: no card lies over the one before",
        rows.slice(1).every((c, i) => rect(c).top >= rect(rows[i]!).bottom - 1),
      );
      // In the page's flow, each card 24px after the one before, as on
      // screen: a card left at its place on screen sits where the list
      // estimated it, which is not where the card before it ends.
      const gaps = rows.slice(1).map((c, i) => Math.round(rect(c).top - rect(rows[i]!).bottom));
      expectPass(
        "edit print: each card starts 24px below the one before",
        gaps.every((g) => Math.abs(g - 24) <= 1),
        [...new Set(gaps)].join(", "),
      );
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await whenStill();
    expectPass(
      "edit print: a screen's worth again after",
      cards().length <= 30,
      `${cards().length}`,
    );
  });

  it("at 1280: does not jump as the page scrolls up three windows from the end of the cards", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    // The cards three windows above the end are drawn for the first time as
    // the page comes up to them, and measured then: each must move the page
    // by what it differs from the list's estimate, or the card the reader is
    // on jumps. Past the cards drawn beyond the screen's edge, the reader's
    // card is kept drawn by holding focus in it.
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    const line = editLine(cards()[0]!);
    const reader = cards().find((c) => rect(c).top <= line + 1 && rect(c).bottom > line + 1);
    expectPass("edit scroll up: a card is across the stack's foot", reader !== undefined);
    tabStops(reader!).at(-1)!.focus({ preventScroll: true });
    await frames();
    const top = rect(reader!).top;
    window.scrollBy(0, -3 * innerHeight);
    const moved: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await frames(1);
      moved.push(
        reader!.isConnected ? Math.round((rect(reader!).top - top) * 10) / 10 : Number.NaN,
      );
    }
    expectPass(
      "edit scroll up: the card at the stack's foot moved by three windows' height, every frame",
      moved.every((m) => Math.abs(m - 3 * innerHeight) <= 1),
      moved.join(", "),
    );
  });

  // The card across the stack's foot, 60px into it, as the panel narrows past
  // the editor's narrow line (36rem) and widens back past it, read on every
  // frame from the width's change until the page is still. The first crossing
  // each way, so the narrow layout has no fitted estimate yet.
  it("at 1280: keeps the card at the stack's foot on every frame as the panel crosses its narrow line, both ways", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    await bringCard(120, 60);
    for (const [target, layout] of [
      [36 * 16 - 1, "narrow"],
      [37 * 16 + 1, "wide"],
    ] as const) {
      const card = cardFor(120);
      expectPass(`edit place ${layout}: household 120 is drawn`, card !== undefined);
      const offset = rect(card!).top - editLine(card!);
      const stop = everyFrame(() => {
        const now = cardFor(120);
        return now ? rect(now).top - editLine(now) - offset : Number.NaN;
      });
      // The width changes inside a frame's callbacks, after this frame's
      // reading, so every reading is of a frame as it was painted.
      await frames(1);
      await panelTo(target);
      await whenStill();
      const moved = stop();
      expectPass(
        `edit place ${layout}: the panel crossed the line`,
        Math.abs(rect(document.querySelector(".\\@container\\/panel")!).width - target) < 1,
      );
      expectPass(
        `edit place ${layout}: the card at the stack's foot held, every frame`,
        moved.length > 0 && moved.every((m) => Math.abs(m) <= 1),
        moved.join(", "),
      );
    }
  });

  it("at 1280: names the cards drawn and how many there are, for a screen reader", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "edit" });
    await loaded("edit");
    const line = () => screen.queryByText(/^Showing households /);
    const read = () => {
      const m = /^Showing households (\d+)–(\d+) of (\d+); scroll or Tab for more$/.exec(
        line()?.textContent?.trim() ?? "",
      );
      return m ? { first: Number(m[1]), last: Number(m[2]), of: Number(m[3]) } : null;
    };
    const check = (label: string) => {
      const got = read();
      const numbers = cards().map(cardNumber);
      expectPass(
        `edit range ${label}: names the cards drawn, of all 300`,
        got !== null &&
          got.of === 300 &&
          got.first === Math.min(...numbers) + 1 &&
          got.last === Math.max(...numbers) + 1,
        `${line()?.textContent ?? "no line"} for ${Math.min(...numbers)}–${Math.max(...numbers)}`,
      );
      return got;
    };
    const top = check("at the top");
    expectPass(
      "edit range: is read in place, not announced",
      line() !== null && line()!.closest("[aria-live], [role=status], [role=alert]") === null,
    );
    window.scrollBy(0, 5 * innerHeight);
    await whenStill();
    const later = check("after a scroll");
    expectPass(
      "edit range: changes as the page scrolls",
      later !== null && later.first !== top?.first,
    );
  });
});

// ── The replies draw near the screen ─────────────────────────────────────────
/**
 * The RSVP table, and the stacked replies on a phone, draw only the guests
 * near the screen, as the households and the editor's cards do
 * (`src/lib/window-list.ts`, `cire/host/DESIGN.md` §Long lists draw near the
 * screen) — but in the page's flow, between spacer rows, since a table row
 * cannot be placed with `top`. Each case is one way that goes wrong: too much
 * drawn; a gap, an overlap or a spacer the wrong size; the end out of reach;
 * columns that move; a page that changes length as rows are measured; focus
 * dropped or stopped at the drawn edge; the reply editor jumping, lost with
 * what was typed, or out of the Tab order; focus not back on the reply after
 * Save or Cancel, or taken from a host who has moved on; a search landing on
 * the wrong row; another event's sizes reused; a jump scrolling up; "New"
 * lost on a row not drawn; a print missing guests; a screen reader left not
 * knowing there is more, or told the wrong row numbers.
 */
describe("the replies draw near the screen", () => {
  const EVENT = RSVPS_300.events[0]!;
  const OTHER = RSVPS_300.events[1]!;
  /** Event 0's replies in the order the view lists them. */
  const ORDER = mergeRows(EVENT);
  const keyOf = (i: number, event = EVENT, order = ORDER) =>
    `${event.id}/${order[i]?.guestId ?? "none"}`;
  const ROW = "[data-row-key]:not([data-row-key$='/editor'])";
  /** The guests drawn, in page order. */
  const replies = () => [...document.querySelectorAll<HTMLElement>(ROW)];
  /** Guest `i` of event 0, if it is drawn. */
  const reply = (i: number) => document.querySelector<HTMLElement>(`[data-row-key="${keyOf(i)}"]`);
  /** Where a drawn guest is in event 0's list. */
  const indexOf = (row: Element) =>
    ORDER.findIndex((r) => `${EVENT.id}/${r.guestId}` === row.getAttribute("data-row-key"));
  const editorRow = () => document.querySelector<HTMLElement>("[data-row-key$='/editor']");
  /** The box the replies are drawn in: the table's body, or the stacked list. */
  const box = () =>
    document.querySelector<HTMLElement>("tbody") ??
    document.querySelector<HTMLElement>("ul[aria-label^='Replies']")!;
  const spacers = () => [...box().querySelectorAll<HTMLElement>(":scope > [data-spacer]")];
  const replyButton = (row: Element) =>
    row.querySelector<HTMLElement>("[aria-label*=' reply for ']")!;
  const compactNow = () => document.querySelector("tbody") === null;
  /** The line the replies stick under: the top bar, the view bar and, in the table, its head row. */
  const replyLine = () =>
    cssPx(
      compactNow()
        ? "calc(var(--chrome-h) + var(--bar-h, 0px))"
        : "calc(var(--chrome-h) + var(--bar-h, 0px) + var(--rsvp-head-h, 0px))",
      box().closest("[role=tabpanel]")!,
    );
  const nameIn = (row: Element) => row.querySelector("[data-name]")?.textContent?.trim() ?? "";
  const searchbox = () => within(viewBar()).getByRole("searchbox");

  /** Wait until the page and the guests drawn hold still for 12 frames. */
  async function repliesStill() {
    let last = "";
    let same = 0;
    for (let i = 0; i < 120 && same < 12; i += 1) {
      await frames(1);
      const now = `${scrollY}|${[...box().children]
        .map((r) => `${r.getAttribute("data-row-key") ?? "s"}@${rect(r).top}`)
        .join()}`;
      same = now === last ? same + 1 : 0;
      last = now;
    }
  }

  /** Scroll until guest `i` is drawn, then put its top `below` px under the stack's foot. */
  async function bringReply(i: number, below = 0): Promise<HTMLElement> {
    const row = await revealWhere((r) => r.getAttribute("data-row-key") === keyOf(i), ROW);
    window.scrollTo(0, scrollY + rect(row).top - replyLine() - below);
    await repliesStill();
    return reply(i)!;
  }

  /** Whether each child of the box, rows and spacers, starts where the one before ends. */
  const flowing = () => {
    const kids = [...box().children];
    return kids.slice(1).every((r, i) => Math.abs(rect(r).top - rect(kids[i]!).bottom) <= 1);
  };
  const flowEdges = () =>
    [...box().children]
      .map((r) => `${r.getAttribute("data-row-key") ?? "spacer"}: ${rect(r).top}–${rect(r).bottom}`)
      .join(", ");

  async function openRsvps(width: number, height: number, canEdit = true) {
    await page.viewport(width, height);
    render({ module: "guests", sub: "rsvps", canEdit });
    await loaded("rsvps");
  }

  /**
   * The replies drawn, the host away on Households and back: the view reads
   * the replies again on its return, and that read is held until `release`,
   * which answers with `body` or, without one, with the fixture. `before`
   * runs while the host is away.
   */
  async function viaHeldRead(width: number, height: number, before?: () => void) {
    await page.viewport(width, height);
    routeFetch(authFetch, FULL);
    const routed = authFetch.getMockImplementation()!;
    let reads = 0;
    let release: (body?: unknown) => void = () => {};
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).split("?")[0]!;
      if (path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
        reads += 1;
        if (reads === 2) {
          const body = await new Promise<unknown>((done) => (release = done));
          if (body !== undefined) return new Response(JSON.stringify(body), { status: 200 });
        }
      }
      return routed(input, init);
    });
    const shell = renderOrganiserPage({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    shell.setSub("list");
    await loaded("list");
    before?.();
    shell.setSub("rsvps");
    await loaded("rsvps");
    await vi.waitFor(() => expect(reads).toBe(2));
    return { release: (body?: unknown) => release(body), reads: () => reads };
  }

  /**
   * Answer a reply's PUT with the stored row, as the API does; `holdNext`
   * holds the next one, and `nextPut` settles once the next one is sent.
   * With `"nothing"`, a PUT is answered `{}`, which the view cannot patch a
   * row from, so it reads the replies again.
   */
  function answerPuts(answer: "row" | "nothing" = "row") {
    const routed = authFetch.getMockImplementation()!;
    const puts: string[] = [];
    let gets = 0;
    let held: Promise<void> | null = null;
    let sent: (() => void) | null = null;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).split("?")[0]!;
      if (init?.method === "PUT") {
        puts.push(path);
        sent?.();
        sent = null;
        const pending = held;
        held = null;
        if (pending) await pending;
        if (answer === "nothing") return new Response("{}", { status: 200 });
        const body = JSON.parse(String(init.body)) as { status: string };
        const guestId = decodeURIComponent(/\/guests\/([^/]+)\/rsvps\//.exec(path)![1]!);
        return new Response(
          JSON.stringify({
            rsvp: {
              guestId,
              status: body.status,
              dietary: "",
              dietaryPresets: [],
              consentSource: "organiser_attested",
            },
          }),
          { status: 200 },
        );
      }
      if (path.endsWith("/rsvps")) gets += 1;
      return routed(input, init);
    });
    return {
      puts,
      gets: () => gets,
      nextPut: () => new Promise<void>((done) => (sent = done)),
      holdNext: () => {
        let release: () => void = () => {};
        held = new Promise<void>((done) => (release = done));
        return release;
      },
    };
  }

  /** Open guest `row`'s editor, pick `status`, and wait for the form. */
  async function chooseStatus(row: Element, status: string) {
    replyButton(row).click();
    const select = await vi.waitFor(() => screen.getByRole("combobox", { name: "Status" }));
    await userEvent.selectOptions(select, status);
  }

  beforeEach(() => {
    __resetRsvpsCache();
    changeRows.value = null;
  });
  afterEach(() => {
    __resetRsvpsCache();
  });

  // ── R1 ──
  for (const [label, width, height, canEdit] of [
    ["1280, editor", 1280, 800, true],
    ["1280, viewer", 1280, 800, false],
    ["390", 390, 844, true],
  ] as const) {
    it(`at ${label}: draws a screen's worth of the replies, with the editor open too`, async () => {
      await openRsvps(width, height, canEdit);
      const elements = () => box().querySelectorAll("*").length;
      virtual[`rsvps ${label}`] = { households: replies().length, nodes: elements() };
      expectPass(
        `rsvps near ${label}: the page is as long as the whole list`,
        document.documentElement.scrollHeight > 10 * innerHeight,
      );
      const check = (when: string) => {
        expectPass(
          `rsvps near ${label} ${when}: at most 40 guests are drawn`,
          replies().length > 2 && replies().length <= 40,
          `${replies().length}`,
        );
        expectPass(
          `rsvps near ${label} ${when}: fewer than 1,200 elements are drawn`,
          elements() < 1200,
          `${elements()}`,
        );
      };
      check("at first");
      if (!canEdit) return;
      replyButton(replies()[2]!).click();
      await vi.waitFor(() =>
        expect(screen.getByRole("button", { name: "Save reply" })).toBeTruthy(),
      );
      await repliesStill();
      check("with the editor open");
    });
  }

  // ── R2, R3, R5 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: lays the replies edge to edge, each spacer the size of the rows it stands for`, async () => {
      await openRsvps(width, height);
      // Every guest drawn once, so each one's height is known and the list
      // has measured them all.
      const heights = new Map<string, number>();
      await everyDrawn((row) => {
        heights.set(row.getAttribute("data-row-key")!, rect(row).height);
      }, ROW);
      expectPass(
        `rsvps flow ${width}: every guest was drawn on the way down`,
        heights.size === ORDER.length,
        `${heights.size} of ${ORDER.length}`,
      );
      const before = (i: number) =>
        ORDER.slice(0, i).reduce((sum, _, j) => sum + (heights.get(keyOf(j)) ?? Number.NaN), 0);
      const total = before(ORDER.length);
      // Where the rows start and end in the box: its first child's top (a
      // spacer or a row) and its last child's foot, inside any border it has.
      const start = () => rect(box().firstElementChild!).top;
      const end = () => rect(box().lastElementChild!).bottom;
      for (const [where, y] of [
        ["top", 0],
        ["half", document.documentElement.scrollHeight / 2],
        ["end", document.documentElement.scrollHeight],
      ] as const) {
        window.scrollTo(0, y);
        await repliesStill();
        expectPass(`rsvps flow ${width} ${where}: rows and spacers meet`, flowing(), flowEdges());
        const foot = replyLine();
        const covered = spacers().every(
          (s) =>
            rect(s).bottom <= Math.max(foot, rect(box()).top) + 1 || rect(s).top >= innerHeight - 1,
        );
        expectPass(
          `rsvps flow ${width} ${where}: no spacer shows in the window`,
          covered,
          flowEdges(),
        );
        const first = replies()[0]!;
        const i = indexOf(first);
        expectPass(
          `rsvps flow ${width} ${where}: the first guest drawn sits as far down as the guests before it are tall`,
          Math.abs(rect(first).top - start() - before(i)) <= 1,
          `${rect(first).top - start()} vs ${before(i)} (guest ${i})`,
        );
        expectPass(
          `rsvps flow ${width} ${where}: the box is as tall as every guest`,
          Math.abs(end() - start() - total) <= 1,
          `${end() - start()} vs ${total}`,
        );
      }
    });

    it(`at ${width}: draws the last guest on screen at the end, nothing after it`, async () => {
      await openRsvps(width, height);
      window.scrollTo(0, document.documentElement.scrollHeight);
      await repliesStill();
      const last = reply(ORDER.length - 1);
      expectPass(`rsvps end ${width}: the last guest is drawn`, last !== null);
      expectPass(
        `rsvps end ${width}: the last guest is on screen`,
        last !== null && rect(last).bottom <= innerHeight + 1 && rect(last).top >= replyLine() - 1,
      );
      expectPass(
        `rsvps end ${width}: nothing is drawn after the last guest`,
        last?.nextElementSibling === null,
        `${last?.nextElementSibling?.outerHTML.slice(0, 80)}`,
      );
      if (width !== 1280) return;
      const th = document.querySelector<HTMLElement>("thead th")!;
      expectPass(
        "rsvps end 1280: the head row holds at the view bar's foot, painted",
        Math.abs(rect(th).top - rect(viewBar()).bottom) <= 1 && onTop(th),
      );
      const head = rect(document.querySelector("thead tr")!).height;
      const token = cssPx("var(--rsvp-head-h)");
      expectPass(
        "rsvps end 1280: the head row is --rsvp-head-h tall",
        token > 0 && Math.abs(head - token) <= 0.5,
        `${head} vs ${token}`,
      );
    });

    it(`at ${width}: is as long before its guests are measured as after`, async () => {
      await openRsvps(width, height);
      const laidOut = document.documentElement.scrollHeight;
      await everyDrawn(() => {}, ROW);
      const after = document.documentElement.scrollHeight;
      expectPass(
        `rsvps length ${width}: within 2% of the length once every guest is measured`,
        Math.abs(after - laidOut) / after < 0.02,
        `${laidOut} vs ${after}`,
      );
    });
  }

  // ── R4 ──
  it("at 1280: keeps each column its share of the table, top to end and after a search", async () => {
    await openRsvps(1280, 800);
    const shares = () => {
      const table = rect(document.querySelector("table")!).width;
      return [...document.querySelectorAll("thead th")]
        .map((th) => (rect(th).width / table).toFixed(3))
        .join();
    };
    const top = shares();
    for (const y of [
      document.documentElement.scrollHeight / 2,
      document.documentElement.scrollHeight,
    ]) {
      window.scrollTo(0, y);
      await repliesStill();
      expectPass(
        "rsvps columns: hold as the page scrolls",
        shares() === top,
        `${shares()} vs ${top}`,
      );
    }
    await userEvent.fill(searchbox(), "Wolfeschlegelsteinhausenbergerdorff");
    await repliesStill();
    expectPass("rsvps columns: hold after a search", shares() === top, `${shares()} vs ${top}`);
  });

  // ── R6 ──
  it("at 1280: keeps focus on a reply button whose guest scrolls away", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(150, 200);
    const button = replyButton(row);
    button.focus({ preventScroll: true });
    window.scrollBy(0, 4 * innerHeight);
    await repliesStill();
    expectPass(
      "rsvps focus: the reply button keeps focus four screens away",
      document.activeElement === button && button.isConnected,
    );
  });

  // ── R7 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: Tab and Shift+Tab walk on past the guests drawn`, async () => {
      await openRsvps(width, height);
      await bringReply(150);
      const drawnNow = replies().map(indexOf);
      const lastIndex = Math.max(...drawnNow);
      replyButton(reply(lastIndex)!).focus({ preventScroll: true });
      await frames();
      expectPass(`rsvps tab ${width}: focus draws the next guest`, reply(lastIndex + 1) !== null);
      await userEvent.keyboard("{Tab}");
      await frames();
      expectPass(
        `rsvps tab ${width}: Tab lands on the next guest's reply`,
        document.activeElement === (reply(lastIndex + 1) && replyButton(reply(lastIndex + 1)!)),
        `${document.activeElement?.getAttribute("aria-label")}`,
      );
      await bringReply(300);
      const firstIndex = Math.min(...replies().map(indexOf));
      replyButton(reply(firstIndex)!).focus({ preventScroll: true });
      await frames();
      expectPass(
        `rsvps shift-tab ${width}: focus draws the guest before`,
        reply(firstIndex - 1) !== null,
      );
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames();
      expectPass(
        `rsvps shift-tab ${width}: Shift+Tab lands on the guest before's reply`,
        document.activeElement === (reply(firstIndex - 1) && replyButton(reply(firstIndex - 1)!)),
        `${document.activeElement?.getAttribute("aria-label")}`,
      );
      // From a guest at the stack's foot, Shift+Tab reaches one under the
      // stuck stack, which the page brings out with its focus ring (2px at a
      // 2px offset) clear of the stack.
      await bringReply(150);
      replyButton(reply(150)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await frames(2);
      const ring = rect(document.activeElement!).top - 4;
      expectPass(
        `rsvps shift-tab ${width}: the focused reply's ring is below the stuck stack`,
        ring >= replyLine() - 0.5,
        `${ring} vs ${replyLine()}`,
      );
    });
  }

  // ── R8 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: opens the reply editor under its guest, the page still`, async () => {
      await openRsvps(width, height);
      const row = await bringReply(100, 120);
      await frames(1);
      const top = rect(row).top;
      const y = scrollY;
      const tops = everyFrame(() => rect(row).top - top);
      const scrolls = everyFrame(() => scrollY - y);
      replyButton(row).click();
      await frames(13);
      const moved = tops();
      const paged = scrolls();
      expectPass(
        `rsvps open ${width}: the guest and the page hold on every frame`,
        moved.every((m) => Math.abs(m) <= 1) && paged.every((m) => Math.abs(m) <= 1),
        `${moved.join(", ")} / ${paged.join(", ")}`,
      );
      const form = screen.getByRole("button", { name: "Save reply" }).closest("form")!;
      const next = reply(101)!;
      if (compactNow()) {
        expectPass(`rsvps open ${width}: the editor is in the guest's block`, row.contains(form));
        expectPass(
          `rsvps open ${width}: the next guest starts at the block's foot`,
          Math.abs(rect(next).top - rect(row).bottom) <= 1,
        );
      } else {
        const editor = editorRow()!;
        expectPass(
          `rsvps open ${width}: the editor's row is directly under the guest`,
          editor !== null &&
            editor.contains(form) &&
            Math.abs(rect(editor).top - rect(row).bottom) <= 1,
        );
        expectPass(
          `rsvps open ${width}: the next guest starts at the editor's foot`,
          editor !== null && Math.abs(rect(next).top - rect(editor).bottom) <= 1,
        );
      }
    });
  }

  // ── R9 ──
  it("at 1280: keeps the open editor, and what was typed, wherever the page goes", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(120, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    const form = notes.closest("form")!;
    searchbox().focus({ preventScroll: true });
    window.scrollBy(0, 10 * innerHeight);
    await repliesStill();
    window.scrollBy(0, -10 * innerHeight);
    await repliesStill();
    expectPass(
      "rsvps editor kept: the same form, with what was typed",
      form.isConnected &&
        screen
          .getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" })
          .value.endsWith("No onions"),
    );
  });

  it("at 1280: keeps focus and what was typed in the editor through a read the replies make", async () => {
    const read = await viaHeldRead(1280, 800);
    const row = await bringReply(40, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    read.release();
    await repliesStill();
    const now = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
    expectPass(
      "rsvps editor through a read: focus stays in the field, with what was typed",
      document.activeElement === now && now.value.endsWith("No onions"),
      `${document.activeElement?.tagName} ${now.value}`,
    );
  });

  // ── R10 ──
  it("at 1280: walks Tab into the editor and out to the next guest, also from the last guest drawn", async () => {
    await openRsvps(1280, 800);
    for (const which of ["mid-list", "last drawn"] as const) {
      await bringReply(60, 100);
      const i = which === "mid-list" ? 60 : Math.max(...replies().map(indexOf));
      replyButton(reply(i)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Enter}");
      const status = await vi.waitFor(() => screen.getByRole("combobox", { name: "Status" }));
      replyButton(reply(i)!).focus({ preventScroll: true });
      await userEvent.keyboard("{Tab}");
      expectPass(
        `rsvps editor tab ${which}: Tab from the reply goes to Status`,
        document.activeElement === status,
        `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
      );
      screen.getByRole("button", { name: "Cancel" }).focus();
      await userEvent.keyboard("{Tab}");
      await frames();
      const next = reply(i + 1);
      expectPass(
        `rsvps editor tab ${which}: Tab from Cancel goes to the next guest's reply`,
        next !== null && document.activeElement === replyButton(next),
        `${document.activeElement?.getAttribute("aria-label")}`,
      );
      screen.getByRole("button", { name: "Cancel" }).click();
      await repliesStill();
    }
  });

  // ── R11 ──
  it("at 1280: gives focus back to the guest's reply after Cancel and Save, the page still", async () => {
    await openRsvps(1280, 800);
    const net = answerPuts();
    const row = await bringReply(150, 200);
    const name = nameIn(row);
    replyButton(row).click();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy());
    screen.getByRole("button", { name: "Cancel" }).click();
    await repliesStill();
    expectPass(
      "rsvps back: Cancel gives focus to the guest's reply",
      document.activeElement === replyButton(reply(150)!),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
    await chooseStatus(reply(150)!, "declined");
    const neighbour = reply(152)!;
    const getsBefore = net.gets();
    await frames(1);
    const y = scrollY;
    const scrolls = everyFrame(() => scrollY - y);
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
    await repliesStill();
    const paged = scrolls();
    const saved = reply(150)!;
    expectPass(
      "rsvps back: Save gives focus to the guest's reply, now Edit",
      document.activeElement === replyButton(saved) &&
        replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps back: the saved guest shows the new status",
      saved.textContent?.includes("Declined") === true,
    );
    expectPass(
      "rsvps back: the page held on every frame of the save",
      paged.every((m) => Math.abs(m) <= 1),
      paged.join(", "),
    );
    expectPass(
      "rsvps back: one PUT and no read of the replies",
      net.puts.length === 1 && net.gets() === getsBefore,
      `${net.puts.length} PUT, ${net.gets() - getsBefore} GET`,
    );
    expectPass(
      "rsvps back: a guest the save did not touch is the same element",
      neighbour.isConnected && reply(152) === neighbour,
    );
    expectPass("rsvps back: rows and spacers still meet", flowing(), flowEdges());
  });

  // ── A first reply keeps its row ──
  // A first reply moves a guest from the guests still to answer into the
  // replies, which can be thousands of pixels from where the host was. The
  // guest keeps their row until the host changes the sort, so the page holds
  // and focus goes back to their reply, under every order.
  interface Order {
    name: "replied first" | "household" | "not replied first" | "guest";
    /** The phone's sort select value. */
    select: string;
    /** The table's heads to click, in turn, from the order the list is in. */
    heads: readonly string[];
  }
  const ORDERS: readonly Order[] = [
    { name: "replied first", select: "status:ascending", heads: [] },
    { name: "household", select: "household:ascending", heads: ["Household"] },
    { name: "not replied first", select: "status:descending", heads: ["Status", "Status"] },
  ];
  const BY_GUEST: Order = { name: "guest", select: "guest:ascending", heads: ["Guest"] };
  const SORT_OF: Record<Order["name"], RsvpSort> = {
    "replied first": { key: "status", direction: "ascending" },
    household: { key: "household", direction: "ascending" },
    "not replied first": { key: "status", direction: "descending" },
    guest: { key: "guest", direction: "ascending" },
  };

  /** Put the list in `order`, from the head row at 1280 or the select at 390. */
  async function orderBy(order: Order) {
    if (compactNow()) {
      const select = within(viewBar()).getByRole("combobox", { name: "Sort guests" });
      await userEvent.selectOptions(select, order.select);
    } else {
      for (const head of order.heads) {
        await userEvent.click(
          within(document.querySelector("thead")!).getByRole("button", {
            name: new RegExp(`^${head}`),
          }),
        );
      }
    }
    await repliesStill();
  }

  /** A guest still to answer, deep in the list, whose first reply moves them in `order`. */
  function movingGuest(order: Order) {
    const listed = sortRows(ORDER, SORT_OF[order.name]);
    const silent = listed.filter((r) => !r.responded);
    if (order.name === "replied first") return silent[Math.floor(silent.length / 2)]!;
    if (order.name === "not replied first") return silent[silent.length - 1]!;
    // Under Household a reply files ahead of the household's guests still to
    // answer, so a guest with one of those just above them moves.
    return listed.find(
      (r, i) =>
        i > 100 &&
        !r.responded &&
        listed[i - 1]!.familyCode === r.familyCode &&
        !listed[i - 1]!.responded,
    )!;
  }

  for (const [width, height] of SIZES) {
    for (const order of ORDERS) {
      it(`at ${width}: records a first reply ${order.name}, the page still and focus on the guest`, async () => {
        await openRsvps(width, height);
        answerPuts();
        await orderBy(order);
        const guest = movingGuest(order);
        const key = `${EVENT.id}/${guest.guestId}`;
        const drawnRow = () => document.querySelector<HTMLElement>(`[data-row-key="${key}"]`);
        const found = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
        window.scrollTo(0, scrollY + rect(found).top - replyLine() - 200);
        await repliesStill();
        const label = `rsvps first reply ${order.name} ${width}`;
        expectPass(
          `${label}: the guest is deep in the list`,
          scrollY > 2 * innerHeight,
          `${scrollY}`,
        );
        const name = nameIn(drawnRow()!);
        await chooseStatus(drawnRow()!, "attending");
        await frames(1);
        const y = scrollY;
        const scrolls = everyFrame(() => scrollY - y);
        screen.getByRole("button", { name: "Save reply" }).click();
        await vi.waitFor(() =>
          expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull(),
        );
        await repliesStill();
        const paged = scrolls();
        expectPass(
          `${label}: the page held on every frame of the save`,
          paged.every((m) => Math.abs(m) <= 1),
          [...new Set(paged)].join(", "),
        );
        const saved = drawnRow();
        expectPass(
          `${label}: focus is on the guest's reply, now Edit`,
          saved !== null &&
            document.activeElement === replyButton(saved) &&
            replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
          `${document.activeElement?.getAttribute("aria-label")}`,
        );
        expectPass(
          `${label}: the guest is on screen, below the stack`,
          saved !== null && rect(saved).top >= replyLine() - 1 && rect(saved).bottom <= innerHeight,
          saved ? `${rect(saved).top}–${rect(saved).bottom}` : "not drawn",
        );

        // Another sort and back: the guest files by their reply.
        await orderBy(BY_GUEST);
        await orderBy(order.name === "replied first" ? { ...order, heads: ["Status"] } : order);
        const after = applySavedReply(EVENT, {
          guestId: guest.guestId,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentSource: "organiser_attested",
        })!;
        const want = sortRows(mergeRows(after), SORT_OF[order.name]).findIndex(
          (r) => r.guestId === guest.guestId,
        );
        const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
        const position = compactNow()
          ? Number(placed.getAttribute("aria-posinset")) - 1
          : Number(placed.getAttribute("aria-rowindex")) - 2;
        expectPass(
          `${label}: a sort made after the save files the guest by their reply`,
          position === want,
          `at ${position}, wanted ${want}`,
        );
      });
    }
  }

  /**
   * Record a first reply for a guest still to answer, deep under the default
   * order, with a PUT answered `{}`: the view cannot fold that in, so it reads
   * the replies again, and that read answers with `body(guest)`. Hands back
   * the guest, the page's moves through the save, and the guest's row after.
   */
  async function firstReplyReadAgain(body: (guest: (typeof ORDER)[number]) => unknown) {
    await openRsvps(1280, 800);
    const routed = authFetch.getMockImplementation()!;
    let next: unknown = null;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).split("?")[0]!;
      if (next && path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify(next), { status: 200 });
      }
      return routed(input, init);
    });
    const net = answerPuts("nothing");
    const guest = movingGuest(ORDERS[0]!);
    const key = `${EVENT.id}/${guest.guestId}`;
    const found = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
    window.scrollTo(0, scrollY + rect(found).top - replyLine() - 200);
    await repliesStill();
    await chooseStatus(document.querySelector(`[data-row-key="${key}"]`)!, "attending");
    next = body(guest);
    const getsBefore = net.gets();
    await frames(1);
    const y = scrollY;
    const scrolls = everyFrame(() => scrollY - y);
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(net.gets()).toBeGreaterThan(getsBefore));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
    await repliesStill();
    return {
      guest,
      paged: scrolls(),
      row: document.querySelector<HTMLElement>(`[data-row-key="${key}"]`),
    };
  }

  const repliedAs = (guestId: string, event = EVENT) =>
    applySavedReply(event, {
      guestId,
      status: "attending",
      dietary: "",
      dietaryPresets: [],
      consentSource: "organiser_attested",
    })!;

  it("at 1280: holds the rows through the read a first reply's save makes when its answer cannot be folded in", async () => {
    const { paged, row } = await firstReplyReadAgain((guest) => ({
      events: [repliedAs(guest.guestId), ...RSVPS_300.events.slice(1)],
    }));
    expectPass(
      "rsvps save read: the page held on every frame",
      paged.every((m) => Math.abs(m) <= 1),
      [...new Set(paged)].join(", "),
    );
    expectPass(
      "rsvps save read: the guest is on screen with their reply, focus on it",
      row !== null &&
        row.textContent?.includes("Attending") === true &&
        rect(row).top >= replyLine() - 1 &&
        rect(row).bottom <= innerHeight &&
        document.activeElement === replyButton(row),
      row
        ? `${rect(row).top}–${rect(row).bottom} ${document.activeElement?.getAttribute("aria-label")}`
        : "not drawn",
    );
  });

  it("at 1280: draws the order afresh when the save's read brings a guest the list did not hold", async () => {
    // The read swaps a guest far down for one the page has never seen: the
    // same number of guests, not the same guests, so no place is held.
    const stranger = ORDER.findLast((r) => !r.responded)!.guestId;
    /** The event with `saved` replied, and the stranger swapped for a guest new to the page. */
    const readBack = (saved: string) => {
      const event = repliedAs(saved);
      const swapAt = event.unresponded.findIndex((g) => g.guestId === stranger);
      const arrival = {
        ...event.unresponded[swapAt]!,
        guestId: "gst_new_arrival",
        firstName: "Newly",
        lastName: "Arrived",
      };
      return { ...event, unresponded: event.unresponded.with(swapAt, arrival) };
    };
    const { guest } = await firstReplyReadAgain((saved) => ({
      events: [readBack(saved.guestId), ...RSVPS_300.events.slice(1)],
    }));
    const fresh = mergeRows(readBack(guest.guestId));
    for (const [id, what] of [
      ["gst_new_arrival", "the guest new to the page"],
      [guest.guestId, "the saved guest"],
    ] as const) {
      const key = `${EVENT.id}/${id}`;
      const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
      const position = Number(placed.getAttribute("aria-rowindex")) - 2;
      const want = fresh.findIndex((r) => r.guestId === id);
      expectPass(
        `rsvps save read, new guest: ${what} is where a fresh order puts them`,
        position === want,
        `at ${position}, wanted ${want}`,
      );
    }
  });

  it("at 1280: files a guest by the reply a fresh read brings, never by the order the cache drew", async () => {
    // The host comes back to rows the cache drew, with a guest still to
    // answer; the read made on the return says they have replied since. That
    // read is not a save's, so it draws the order afresh.
    const guest = movingGuest(ORDERS[0]!);
    const after = applySavedReply(EVENT, {
      guestId: guest.guestId,
      status: "declined",
      dietary: "",
      dietaryPresets: [],
      consentSource: "guest",
    })!;
    const read = await viaHeldRead(1280, 800);
    read.release({ events: [after, ...RSVPS_300.events.slice(1)] });
    const key = `${EVENT.id}/${guest.guestId}`;
    await vi.waitFor(async () => {
      const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
      expect(placed.textContent).toContain("Declined");
    });
    const placed = await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
    const want = mergeRows(after).findIndex((r) => r.guestId === guest.guestId);
    const position = Number(placed.getAttribute("aria-rowindex")) - 2;
    expectPass(
      "rsvps fresh read: the guest files with the replies",
      position === want,
      `at ${position}, wanted ${want}`,
    );
  });

  // ── R11 off screen, R20 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: brings a guest scrolled away back to the stack's foot in one move when its editor closes`, async () => {
      await openRsvps(width, height);
      const net = answerPuts();
      for (const how of ["Cancel", "Save reply"] as const) {
        const i = how === "Cancel" ? 80 : 90;
        const row = await bringReply(i, 100);
        replyButton(row).click();
        const button = await vi.waitFor(() => screen.getByRole("button", { name: how }));
        // Off screen, by keyboard: the editor's own button keeps focus, and
        // the page is three screens on.
        button.focus({ preventScroll: true });
        window.scrollBy(0, 3 * innerHeight);
        await repliesStill();
        await frames(1);
        const trail = everyFrame(() => scrollY);
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect(screen.queryByRole("button", { name: how })).toBeNull());
        await repliesStill();
        const ys = trail();
        const moves = ys.slice(1).map((y, k) => y - ys[k]!);
        const oneWay = moves.every((m) => m <= 0.5) || moves.every((m) => m >= -0.5);
        expectPass(`rsvps ${how} away ${width}: the page makes one move`, oneWay, ys.join(", "));
        const back = reply(i)!;
        expectPass(
          `rsvps ${how} away ${width}: the guest ends at the stack's foot`,
          back !== null && Math.abs(rect(back).top - replyLine()) <= 1,
          `${back ? rect(back).top : "not drawn"} vs ${replyLine()}`,
        );
        expectPass(
          `rsvps ${how} away ${width}: focus is on the guest's reply`,
          back !== null && document.activeElement === replyButton(back),
          `${document.activeElement?.getAttribute("aria-label")}`,
        );
      }
      void net;
    });
  }

  // ── R12 ──
  for (const [what, act, expected] of [
    [
      "a search",
      async () => userEvent.fill(searchbox(), "Haddad"),
      filterRows(ORDER, "Haddad", "all"),
    ],
    [
      "a reply filter",
      async () => userEvent.click(within(viewBar()).getByRole("radio", { name: /^Declined/ })),
      filterRows(ORDER, "", "declined"),
    ],
    [
      "a sort",
      async () =>
        userEvent.click(
          within(document.querySelector("thead")!).getByRole("button", { name: /^Guest/ }),
        ),
      sortRows(ORDER, { key: "guest", direction: "ascending" }),
    ],
  ] as const) {
    it(`at 1280: lands ${what} made deep at the stack's foot, first match first`, async () => {
      await openRsvps(1280, 800);
      await bringReply(300, 40);
      await act();
      await repliesStill();
      const rows = replies();
      const allowed = new Set(expected.map((r) => `${EVENT.id}/${r.guestId}`));
      expectPass(
        `rsvps deep ${what}: every guest drawn matches`,
        rows.length > 0 && rows.every((r) => allowed.has(r.getAttribute("data-row-key")!)),
      );
      expectPass(
        `rsvps deep ${what}: the first guest drawn is the first match, at the stack's foot`,
        rows[0] !== undefined &&
          rows[0].getAttribute("data-row-key") === `${EVENT.id}/${expected[0]!.guestId}` &&
          Math.abs(rect(rows[0]).top - replyLine()) <= 1,
        `${rows[0]?.getAttribute("data-row-key")} at ${rows[0] ? rect(rows[0]).top : "-"} vs ${expected[0]!.guestId} at ${replyLine()}`,
      );
      expectPass(`rsvps deep ${what}: rows and spacers meet`, flowing(), flowEdges());
    });
  }

  it("at 1280: lands another event chosen deep at the stack's foot", async () => {
    await openRsvps(1280, 800);
    await bringReply(300, 40);
    await userEvent.click(
      within(viewBar()).getByRole("tab", { name: new RegExp(`^${OTHER.name}`) }),
    );
    await repliesStill();
    const first = replies()[0]!;
    const other = mergeRows(OTHER);
    expectPass(
      "rsvps deep event: the other event's first guest is drawn first, at the stack's foot",
      first.getAttribute("data-row-key") === `${OTHER.id}/${other[0]!.guestId}` &&
        Math.abs(rect(first).top - replyLine()) <= 1,
      `${first.getAttribute("data-row-key")} at ${rect(first).top}`,
    );
  });

  /**
   * The guest across the stack's foot, and how far it has moved on each of 20
   * frames once the page scrolls up `screens` windows. With focus held in it
   * when it would otherwise leave the drawn rows.
   */
  async function scrollRepliesUp(screens = 1): Promise<number[]> {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await repliesStill();
    const line = replyLine();
    const row = replies().find((r) => rect(r).top <= line + 1 && rect(r).bottom > line + 1);
    if (!row) return [];
    if (screens > 1) replyButton(row).focus({ preventScroll: true });
    await frames();
    const top = rect(row).top;
    window.scrollBy(0, -screens * innerHeight);
    const moved: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      await frames(1);
      moved.push(row.isConnected ? Math.round((rect(row).top - top) * 10) / 10 : Number.NaN);
    }
    return moved;
  }
  const steadyBy = (moved: number[], screens: number) =>
    moved.length > 0 && moved.every((m) => Math.abs(m - screens * innerHeight) <= 1);

  // ── R13 ──
  it("at 1280: measures another event's guests afresh, so nothing jumps there", async () => {
    await openRsvps(1280, 800);
    await everyDrawn(() => {}, ROW);
    window.scrollTo(0, 0);
    await repliesStill();
    await userEvent.click(
      within(viewBar()).getByRole("tab", { name: new RegExp(`^${OTHER.name}`) }),
    );
    await repliesStill();
    const moved = await scrollRepliesUp();
    expectPass(
      "rsvps other event: the guest at the stack's foot moved by the window's height, every frame",
      steadyBy(moved, 1),
      moved.join(", "),
    );
  });

  // ── R14 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: does not jump as the page scrolls up three windows from the end, focus held, searched too`, async () => {
      await openRsvps(width, height);
      await everyDrawn(() => {}, ROW);
      const far = await scrollRepliesUp(3);
      expectPass(
        `rsvps scroll up ${width}: the focused guest moved by three windows' height, every frame`,
        steadyBy(far, 3),
        far.join(", "),
      );
      window.scrollTo(0, 0);
      await repliesStill();
      // A search that keeps about half the guests, each measured before it.
      await userEvent.fill(searchbox(), "o");
      await repliesStill();
      const searched = await scrollRepliesUp(3);
      expectPass(
        `rsvps scroll up ${width}, searched: the focused guest moved by three windows' height, every frame`,
        steadyBy(searched, 3),
        searched.join(", "),
      );
    });
  }

  // ── R15, R15b ──
  it("at 1280: marks a guest far down New, and scrolls up past guests marked after they were measured, without a jump", async () => {
    // The change rows name a guest ~400 down and five a window or two above
    // the end. They arrive with the read made on the host's return, held
    // until every guest has been measured unmarked.
    const far = ORDER[400]!;
    const nearEnd = ORDER.slice(ORDER.length - 30, ORDER.length - 25);
    const read = await viaHeldRead(1280, 800, () => {
      changeRows.value = {
        markSeq: 3,
        rows: [far, ...nearEnd].map((r) => ({ guestId: r.guestId, eventId: EVENT.id })),
      };
    });
    await everyDrawn(() => {}, ROW);
    window.scrollTo(0, 0);
    await repliesStill();
    read.release();
    await vi.waitFor(() =>
      expect(
        within(viewBar()).getByRole("tab", { name: /changed since you last looked/ }),
      ).toBeTruthy(),
    );
    expectPass("rsvps new: the event's tab says it holds changes", true);
    const row = await revealWhere(
      (r) => r.getAttribute("data-row-key") === `${EVENT.id}/${far.guestId}`,
      ROW,
    );
    expectPass(
      "rsvps new: the far guest's meta line reads New",
      row.querySelector("[data-meta]")?.textContent?.includes("New") === true,
    );
    const moved = await scrollRepliesUp(3);
    expectPass(
      "rsvps new: scrolling up past guests marked New moves the focused guest by three windows, every frame",
      steadyBy(moved, 3),
      moved.join(", "),
    );
  });

  // ── R16 ──
  it("at 1280: draws every guest for print, in the page's flow, none over another", async () => {
    await openRsvps(1280, 800);
    await commands.emulateMedia({ media: "print" });
    try {
      window.dispatchEvent(new Event("beforeprint"));
      await frames();
      const rows = replies();
      expectPass(
        "rsvps print: every guest is drawn",
        rows.length === ORDER.length,
        `${rows.length}`,
      );
      expectPass(
        "rsvps print: no spacer is drawn",
        spacers().every((s) => rect(s).height === 0 || getComputedStyle(s).display === "none"),
      );
      expectPass(
        "rsvps print: each guest starts where the one before ends",
        rows.slice(1).every((r, i) => Math.abs(rect(r).top - rect(rows[i]!).bottom) <= 1),
      );
    } finally {
      window.dispatchEvent(new Event("afterprint"));
      await commands.emulateMedia({ media: null });
    }
    await repliesStill();
    expectPass(
      "rsvps print: a screen's worth again after",
      replies().length <= 40,
      `${replies().length}`,
    );
  });

  // ── R17 ──
  it("at 1280: names the guests drawn and how many there are, the editor not counted", async () => {
    await openRsvps(1280, 800);
    const line = () => screen.getByText(/^Showing guests /);
    const read = () => {
      const m = /^Showing guests (\d+)–(\d+) of (\d+); scroll or Tab for more$/.exec(
        line().textContent?.trim() ?? "",
      );
      return m ? { first: Number(m[1]), last: Number(m[2]), of: Number(m[3]) } : null;
    };
    const check = (label: string) => {
      const got = read();
      // The run of guests drawn around the screen: a guest kept drawn far
      // from it (the one the editor is open on, or holding focus) is not.
      const drawnNow = new Set(replies().map(indexOf));
      const foot = replyLine();
      const onScreen = replies().find((r) => rect(r).bottom > foot + 1) ?? replies()[0]!;
      let low = indexOf(onScreen);
      let high = low;
      while (drawnNow.has(low - 1)) low -= 1;
      while (drawnNow.has(high + 1)) high += 1;
      const numbers = [low, high];
      expectPass(
        `rsvps range ${label}: names the guests drawn, of all of them`,
        got !== null &&
          got.of === ORDER.length &&
          got.first === Math.min(...numbers) + 1 &&
          got.last === Math.max(...numbers) + 1,
        `${line().textContent} for ${Math.min(...numbers)}–${Math.max(...numbers)}`,
      );
      return got;
    };
    const top = check("at the top");
    expectPass(
      "rsvps range: is read in place, not announced",
      line().closest("[aria-live], [role=status], [role=alert]") === null,
    );
    const row = await bringReply(10, 60);
    replyButton(row).click();
    await vi.waitFor(() =>
      expect(editorRow() ?? screen.queryByRole("button", { name: "Save reply" })).toBeTruthy(),
    );
    check("with the editor open");
    await bringReply(40, 0);
    const later = check("past the open editor");
    expectPass("rsvps range: changes as the page scrolls", later?.first !== top?.first);
  });

  // ── R18 ──
  it("at 1280: keeps the open editor and what was typed as the panel goes narrow", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(120, 100);
    replyButton(row).click();
    const notes = await vi.waitFor(() => screen.getByRole("textbox", { name: "Anything else" }));
    await userEvent.type(notes, "No onions");
    await panelTo(44 * 16);
    await repliesStill();
    const laidOut = document.documentElement.scrollHeight;
    expectPass(
      "rsvps narrow editor: the stacked replies are drawn",
      document.querySelector("tbody") === null,
    );
    const now = screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
    expectPass(
      "rsvps narrow editor: the editor is open in its guest's block, with what was typed",
      now !== null && now.value.endsWith("No onions") && now.closest(ROW) !== null,
    );
    await everyDrawn(() => {}, ROW);
    const after = document.documentElement.scrollHeight;
    expectPass(
      "rsvps narrow editor: within 2% of the length once every guest is measured",
      Math.abs(after - laidOut) / after < 0.02,
      `${laidOut} vs ${after}`,
    );
  });

  // ── R19 ──
  it("at 1280: holds the page as a reply editor opens just after a wheel up", async () => {
    await openRsvps(1280, 800);
    const row = await bringReply(200, 300);
    window.scrollBy(0, -innerHeight / 2);
    await frames(2);
    const target = reply(200) ?? row;
    await frames(1);
    const top = rect(target).top;
    const moved = everyFrame(() => rect(target).top - top);
    replyButton(target).click();
    await frames(13);
    const trail = moved();
    expectPass(
      "rsvps open after wheel: the guest holds within 2px on every frame",
      trail.every((m) => Math.abs(m) <= 2),
      trail.join(", "),
    );
  });

  // ── R21, R21b ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: holds the reader's guest when an editor far above moves or a read closes it`, async () => {
      const read = await viaHeldRead(width, height);
      // An editor open on guest 20, the host reading guest 60, who opens
      // their own: the editor moves from above the reader to under them.
      const above = await bringReply(20, 100);
      replyButton(above).click();
      await vi.waitFor(() =>
        expect(screen.getByRole("button", { name: "Save reply" })).toBeTruthy(),
      );
      const reader = await bringReply(60, 100);
      await frames(1);
      const top = rect(reader).top;
      const held = everyFrame(() => rect(reader).top - top);
      replyButton(reader).click();
      await frames(13);
      const trail = held();
      expectPass(
        `rsvps editor moves ${width}: the reader's guest holds on every frame as the editor moves to it`,
        trail.every((m) => Math.abs(m) <= 1),
        trail.join(", "),
      );
      // The editor now on guest 60, the host reading guest 100: the held
      // read lands without guest 60, which closes its editor.
      const later = await bringReply(100, 100);
      await frames(1);
      const top2 = rect(later).top;
      const held2 = everyFrame(() => rect(later).top - top2);
      const gone = ORDER[60]!.guestId;
      const without = structuredClone(RSVPS_300);
      const changed = without.events[0]!;
      changed.guests = changed.guests.filter((g) => g.guestId !== gone);
      changed.unresponded = changed.unresponded.filter((g) => g.guestId !== gone);
      read.release(without);
      await vi.waitFor(() =>
        expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull(),
      );
      await frames(13);
      const trail2 = held2();
      expectPass(
        `rsvps editor closed by a read ${width}: the reader's guest holds on every frame`,
        trail2.every((m) => Math.abs(m) <= 1),
        trail2.join(", "),
      );
    });
  }

  // ── R22 ──
  it("at 1280: numbers each guest's row for a screen reader, the editor's row counted", async () => {
    await openRsvps(1280, 800);
    const table = document.querySelector("table")!;
    const count = () => Number(table.getAttribute("aria-rowcount"));
    const indexAttr = (row: Element) => Number(row.getAttribute("aria-rowindex"));
    expectPass(
      "rsvps rows: the table counts the head row and every guest",
      count() === ORDER.length + 1,
      `${count()}`,
    );
    const mid = await bringReply(150, 100);
    expectPass(
      "rsvps rows: a guest's row is its number plus the head row",
      indexAttr(mid) === 152,
      `${indexAttr(mid)}`,
    );
    replyButton(reply(100) ?? (await bringReply(100, 100))).click();
    await vi.waitFor(() => expect(editorRow()).not.toBeNull());
    expectPass(
      "rsvps rows: an open editor's row is counted",
      count() === ORDER.length + 2,
      `${count()}`,
    );
    expectPass(
      "rsvps rows: the editor's row follows its guest's",
      indexAttr(editorRow()!) === 103,
      `${indexAttr(editorRow()!)}`,
    );
    window.scrollTo(0, document.documentElement.scrollHeight);
    await repliesStill();
    const last = reply(ORDER.length - 1)!;
    expectPass(
      "rsvps rows: the last guest's row is the last row, the editor above it counted",
      indexAttr(last) === count(),
      `${indexAttr(last)} of ${count()}`,
    );
  });

  it("at 390: numbers each guest's block in the set", async () => {
    await openRsvps(390, 844);
    const list = document.querySelector("ul[aria-label^='Replies']")!;
    expectPass("rsvps blocks: the list keeps its list role", list.getAttribute("role") === "list");
    const mid = await bringReply(150, 100);
    expectPass(
      "rsvps blocks: a guest's block says where it is in the set",
      mid.getAttribute("aria-posinset") === "151" &&
        mid.getAttribute("aria-setsize") === String(ORDER.length),
      `${mid.getAttribute("aria-posinset")} of ${mid.getAttribute("aria-setsize")}`,
    );
  });

  // ── R23 ──
  it("at 1280: under No reply, gives focus to the next guest's reply after a save, and none after a wheel", async () => {
    await openRsvps(1280, 800);
    const net = answerPuts();
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await repliesStill();
    const none = ORDER.filter((r) => r.status === "none");
    const noReply = (n: number) =>
      document.querySelector<HTMLElement>(`[data-row-key="${EVENT.id}/${none[n]!.guestId}"]`);
    const row = await revealWhere(
      (r) => r.getAttribute("data-row-key") === `${EVENT.id}/${none[30]!.guestId}`,
      ROW,
    );
    window.scrollTo(0, scrollY + rect(row).top - replyLine() - 100);
    await repliesStill();
    const reader = noReply(28)!;
    await chooseStatus(noReply(30)!, "declined");
    await frames(1);
    const top = rect(reader).top;
    const held = everyFrame(() => rect(reader).top - top);
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(noReply(30)).toBeNull());
    await repliesStill();
    const trail = held();
    expectPass(
      "rsvps no reply: focus goes to the next guest's reply",
      noReply(31) !== null && document.activeElement === replyButton(noReply(31)!),
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps no reply: the page holds on every frame",
      trail.every((m) => Math.abs(m) <= 1),
      trail.join(", "),
    );
    // The next save is held, and the host wheels the page before it lands:
    // focus is theirs, and stays where they left it.
    await chooseStatus(noReply(31)!, "declined");
    const release = net.holdNext();
    screen.getByRole("button", { name: "Save reply" }).click();
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true }));
    release();
    await vi.waitFor(() => expect(noReply(31)).toBeNull());
    await repliesStill();
    expectPass(
      "rsvps no reply: a wheel before the save lands leaves focus off every reply",
      document.activeElement?.matches("[aria-label*=' reply for ']") !== true,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  // ── R24 ──
  it("at 1280: under No reply, gives focus to the guest now last after the last one is saved", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await repliesStill();
    const none = ORDER.filter((r) => r.status === "none");
    const noReply = (n: number) =>
      document.querySelector<HTMLElement>(`[data-row-key="${EVENT.id}/${none[n]!.guestId}"]`);
    const last = none.length - 1;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await repliesStill();
    await chooseStatus(noReply(last)!, "declined");
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(noReply(last)).toBeNull());
    await repliesStill();
    expectPass(
      "rsvps no reply, last saved: focus goes to the reply of the guest now last",
      noReply(last - 1) !== null && document.activeElement === replyButton(noReply(last - 1)!),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  it("at 1280: under No reply, gives focus to the search box when the save leaves no guest", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    // A guest still to reply, found alone by their whole name and household
    // code: a whole name alone is shared in this list.
    const words = (r: (typeof ORDER)[number]) => `${r.firstName} ${r.lastName} ${r.familyCode}`;
    const only = ORDER.find(
      (r) => r.status === "none" && filterRows(ORDER, words(r), "all").length === 1,
    )!;
    await userEvent.fill(searchbox(), words(only));
    await userEvent.click(within(viewBar()).getByRole("radio", { name: /^No reply/ }));
    await vi.waitFor(() => expect(replies().map(indexOf)).toEqual([ORDER.indexOf(only)]));
    await chooseStatus(replies()[0]!, "declined");
    screen.getByRole("button", { name: "Save reply" }).click();
    await vi.waitFor(() => expect(screen.getByText("No guests match this filter.")).toBeTruthy());
    await frames();
    expectPass(
      "rsvps no reply, none left: focus goes to the search box",
      document.activeElement === searchbox(),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
  });

  // ── R25 ──
  /** Open guest `i`'s editor, focus `button` in it, and take the page three screens on. */
  async function editorAway(i: number, button: string) {
    const row = await bringReply(i, 100);
    replyButton(row).click();
    const own = await vi.waitFor(() => screen.getByRole("button", { name: button }));
    own.focus({ preventScroll: true });
    window.scrollBy(0, 3 * innerHeight);
    await repliesStill();
    return own;
  }

  it("at 1280: leaves focus in the search box, and the page still, when the host types there before a save made away lands", async () => {
    await openRsvps(1280, 800);
    const net = answerPuts();
    await editorAway(90, "Save reply");
    const release = net.holdNext();
    const sentPut = net.nextPut();
    await userEvent.keyboard("{Enter}");
    await sentPut;
    // The host goes to the search box and presses a key while the PUT is out.
    searchbox().focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowRight}");
    await frames(1);
    const line = replyLine();
    const reader = replies().find((r) => rect(r).bottom > line + 1)!;
    const top = rect(reader).top;
    const held = everyFrame(() => rect(reader).top - top);
    release();
    await vi.waitFor(() => expect(editorRow()).toBeNull());
    await repliesStill();
    const trail = held();
    expectPass(
      "rsvps typed before the save landed: focus stays in the search box",
      document.activeElement === searchbox(),
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps typed before the save landed: the guest the host reads holds on every frame",
      trail.length >= 12 && trail.every((m) => Math.abs(m) <= 1),
      trail.join(", "),
    );
  });

  it("at 1280: leaves focus and the page where the host took them when they wheel as a save brings its guest back", async () => {
    await openRsvps(1280, 800);
    answerPuts();
    const save = await editorAway(90, "Save reply");
    // Clicked from a script, which sends no pointerdown, so the frame the
    // guest is brought back in can be caught before the return settles.
    save.click();
    const back = () => {
      const row = reply(90);
      return row !== null && rect(row).top >= replyLine() - 1 && rect(row).bottom <= innerHeight;
    };
    for (let i = 0; i < 120 && !back(); i += 1) await frames(1);
    expectPass("rsvps wheel on the return: the guest is brought back on screen", back());
    // The host turns the wheel back a little as the guest arrives.
    document.documentElement.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
    );
    window.scrollBy(0, -100);
    const row = reply(90)!;
    const top = rect(row).top;
    await repliesStill();
    expectPass(
      "rsvps wheel on the return: focus goes to no reply",
      document.activeElement?.matches("[aria-label*=' reply for ']") !== true,
      `${document.activeElement?.getAttribute("aria-label")}`,
    );
    const now = reply(90);
    expectPass(
      "rsvps wheel on the return: the page stays where the host took it",
      now !== null && Math.abs(rect(now).top - top) <= 1,
      `${now ? rect(now).top : "not drawn"} vs ${top}`,
    );
  });

  // ── R26 ──
  it("at 1280: gives focus back to the guest's reply after a save the replies are read again for, the page still", async () => {
    await openRsvps(1280, 800);
    const i = 150;
    const was = ORDER[i]!;
    const status = was.status === "declined" ? "attending" : "declined";
    // What the API holds once the save lands: the guest's new reply.
    const stored = structuredClone(RSVPS_300);
    const event = stored.events[0]!;
    const replied = event.guests.find((g) => g.guestId === was.guestId);
    if (replied) replied.status = status;
    else {
      const silent = event.unresponded.find((g) => g.guestId === was.guestId)!;
      event.unresponded = event.unresponded.filter((g) => g !== silent);
      event.guests.push({
        ...silent,
        status,
        dietary: "",
        dietaryPresets: [],
        consentSource: "organiser_attested",
      });
    }
    const routed = authFetch.getMockImplementation()!;
    let landed = false;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).split("?")[0]!;
      if (landed && path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify(stored), { status: 200 });
      }
      return routed(input, init);
    });
    const net = answerPuts("nothing");
    const row = await bringReply(i, 200);
    const name = nameIn(row);
    await chooseStatus(row, status);
    const getsBefore = net.gets();
    landed = true;
    await frames(1);
    const y = scrollY;
    const scrolls = everyFrame(() => scrollY - y);
    screen.getByRole("button", { name: "Save reply" }).click();
    // Only the read that follows the save can show the new reply.
    const word = status === "declined" ? "Declined" : "Attending";
    await vi.waitFor(() => expect(reply(i)?.textContent).toContain(word));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
    await repliesStill();
    const paged = scrolls();
    const saved = reply(i)!;
    expectPass(
      "rsvps read again: Save gives focus to the guest's reply",
      document.activeElement === replyButton(saved) &&
        replyButton(saved).getAttribute("aria-label") === `Edit reply for ${name}`,
      `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`,
    );
    expectPass(
      "rsvps read again: the saved guest shows the reply read back",
      saved.textContent?.includes(word) === true,
    );
    expectPass(
      "rsvps read again: the page held on every frame of the save",
      paged.every((m) => Math.abs(m) <= 1),
      paged.join(", "),
    );
    expectPass(
      "rsvps read again: one PUT and one read of the replies",
      net.puts.length === 1 && net.gets() === getsBefore + 1,
      `${net.puts.length} PUT, ${net.gets() - getsBefore} GET`,
    );
  });

  // ── R27 ──
  for (const [width, height] of SIZES) {
    it(`at ${width}: holds the reader's guest when a read puts in a guest far above`, async () => {
      const read = await viaHeldRead(width, height);
      const reader = await bringReply(100);
      await frames(1);
      const top = rect(reader).top;
      const held = everyFrame(() => rect(reader).top - top);
      const added = structuredClone(RSVPS_300);
      const event = added.events[0]!;
      event.guests.splice(5, 0, { ...event.guests[5]!, guestId: "g_read_in", firstName: "Read" });
      expectPass(
        `rsvps read adds ${width}: the new guest is fifth from the top`,
        mergeRows(event)[5]?.guestId === "g_read_in",
      );
      read.release(added);
      await vi.waitFor(() => expect(rangeTotal()).toBe(ORDER.length + 1));
      await frames(13);
      const trail = held();
      expectPass(
        `rsvps read adds ${width}: the reader's guest holds on every frame`,
        trail.length >= 13 && trail.every((m) => Math.abs(m) <= 1),
        trail.join(", "),
      );
    });
  }

  // ── R28 ──
  it("at 1280: shows a screen reader the head row and each guest drawn, and no spacer", async () => {
    await openRsvps(1280, 800);
    await bringReply(150, 200);
    expectPass("rsvps ax: both spacers are drawn mid-list", spacers().length === 2);
    const nodes = await accessibilityTree();
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const tables = nodes.filter((n) => !n.ignored && n.role?.value === "table");
    expectPass("rsvps ax: one table", tables.length === 1, `${tables.length}`);
    const rows: AXNode[] = [];
    const walk = (n: AXNode) => {
      if (!n.ignored && n.role?.value === "row") rows.push(n);
      for (const id of n.childIds ?? []) {
        const child = byId.get(id);
        if (child) walk(child);
      }
    };
    walk(tables[0]!);
    expectPass(
      "rsvps ax: a row for the head and each guest drawn, none for a spacer",
      rows.length === replies().length + 1,
      `${rows.length} rows for ${replies().length} guests`,
    );
    // Chrome names no row; a row's words are in what it holds.
    const words = (n: AXNode): string =>
      [
        n.ignored ? "" : (n.name?.value ?? "").trim(),
        ...(n.childIds ?? []).map((id) => {
          const child = byId.get(id);
          return child ? words(child) : "";
        }),
      ]
        .filter(Boolean)
        .join(" ");
    const empty = rows.filter((r) => words(r) === "");
    expectPass(
      "rsvps ax: every row holds words",
      empty.length === 0,
      `${empty.length} of ${rows.length} rows hold none`,
    );
  });
});

// ── Headers for assistive technology ─────────────────────────────────────────
interface AXNode {
  nodeId: string;
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  childIds?: string[];
}
interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

describe("the households' heads, as Chrome exposes them", () => {
  it("names four column heads in every household table, and none in the strip", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const tables = document.querySelectorAll("[role=group] table").length;
    const nodes = await accessibilityTree();
    const heads = nodes.filter((n) => !n.ignored && n.role?.value === "columnheader");
    const names = new Set(heads.map((n) => n.name?.value));
    expectPass(
      "ax: one head per column per household",
      heads.length === tables * 4,
      `${heads.length}`,
    );
    expectPass(
      "ax: the heads are named",
      names.size === 4 && ["Guest", "Events", "Plus-one", "Code"].every((n) => names.has(n)),
    );
  });
});

// ── Where each view goes narrow ──────────────────────────────────────────────
/** Size the page so the module panel is `target` px wide. */
async function panelTo(target: number) {
  const main = document.querySelector<HTMLElement>("main")!;
  const panel = () => document.querySelector(".\\@container\\/panel")!;
  for (let i = 0; i < 4; i += 1) {
    const now = rect(panel()).width;
    if (Math.abs(now - target) < 0.25) return;
    const width = rect(main).width + (target - now);
    main.style.setProperty("--page-max", `${width}px`);
    await frames(3);
  }
}

describe("each view goes narrow at its own line", () => {
  it("draws the households' tables down to 47rem, and every action stays reachable", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const firstBar = () => document.querySelector("[data-household-bar]")!;
    await panelTo(47 * 16 + 1);
    expectPass(
      "narrow households: wide just above the line",
      document.querySelector("[data-head-strip]") !== null,
    );
    const actions = [...firstBar().querySelectorAll("button")];
    expectPass("narrow households: the bar has its icons", actions.length >= 3);
    expectPass("narrow households: every action is reachable", actions.every(reachable));
    // The confirmation takes the icons' place in the same row.
    await userEvent.click(
      within(firstBar() as HTMLElement).getByRole("button", { name: "Deactivate" }),
    );
    const confirm = within(firstBar() as HTMLElement).getByRole("button", { name: "Confirm" });
    const cancel = within(firstBar() as HTMLElement).getByRole("button", { name: "Cancel" });
    expectPass(
      "narrow households: the confirmation is reachable",
      reachable(confirm) && reachable(cancel),
    );
    expectPass(
      "narrow households: the bar keeps its height while it asks",
      Math.abs(rect(firstBar()).height - cssPx("var(--hh-bar-h)")) <= 0.5,
    );
    await userEvent.click(cancel);
    await panelTo(47 * 16 - 1);
    expectPass(
      "narrow households: narrow just below the line",
      document.querySelector("[data-head-strip]") === null,
    );
    const menu = within(firstBar() as HTMLElement).getByRole("button", { name: /^Actions for / });
    expectPass("narrow households: the menu is reachable", reachable(menu));
    // Back across the line by a pixel is not enough: a rem of room first.
    await panelTo(47 * 16 + 1);
    expectPass(
      "narrow households: stays narrow a pixel above",
      document.querySelector("[data-head-strip]") === null,
    );
    await panelTo(48 * 16 + 1);
    expectPass(
      "narrow households: wide again a rem above",
      document.querySelector("[data-head-strip]") !== null,
    );
  });

  it("draws the RSVP table down to 45rem for an editor, every button on screen", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "rsvps" });
    await loaded("rsvps");
    await panelTo(45 * 16 + 1);
    expectPass("narrow rsvps: wide just above the line", document.querySelector("table") !== null);
    const buttons = [...document.querySelectorAll<HTMLElement>("tbody button")].filter(
      (b) => rect(b).bottom > rect(viewBar()).bottom && rect(b).bottom < innerHeight,
    );
    expectPass(
      "narrow rsvps: every reply button on screen is reachable",
      buttons.length > 0 && buttons.every(reachable),
    );
    await panelTo(45 * 16 - 1);
    expectPass(
      "narrow rsvps: stacked just below the line",
      document.querySelector("table") === null,
    );
  });
});

// ── Other modules ────────────────────────────────────────────────────────────
describe("the invite builder's two tiers in the view bar", () => {
  /**
   * A window whose module panel clears `SAME_ROW_REM` (58rem) with a classic
   * scrollbar's gutter taken: the portal's root always reserves one
   * (`scrollbar-gutter: stable`), 15px where scrollbars are classic, as on CI,
   * and a 1280px window leaves the panel less than that above the line.
   */
  const SAME_ROW_WINDOW = 1296;
  const views = () => screen.getByRole("tablist", { name: "Views", hidden: true });
  const sections = () => screen.getByRole("tablist", { name: "Invite sections" });

  async function openInvite(width: number, sub: string, height = 800) {
    await page.viewport(width, height);
    render({ module: "invite", sub }, { customisation: EMPTY_CUSTOMISATION });
    await vi.waitFor(() => screen.getByText("Save invite"), { timeout: 10_000 });
    await frames();
  }

  async function shoot(name: string) {
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await frames();
      await screenshotWindow(`${name}-${theme}`);
    }
    delete document.documentElement.dataset.theme;
  }

  it("draws the sections only under Content", async () => {
    await openInvite(1280, "template");
    expectPass(
      "tiers: no section strip on Template",
      screen.queryByRole("tablist", { name: "Invite sections" }) === null,
    );
    await userEvent.click(within(views()).getByRole("tab", { name: "Content" }));
    await vi.waitFor(() => sections());
    expectPass("tiers: the section strip is in the view bar", viewBar().contains(sections()));
  });

  it("fades the sections in and out on the views' row, as Content is chosen and left", async () => {
    await openInvite(SAME_ROW_WINDOW, "template");
    // This block's measurements run with no transitions; this one watches
    // them, slowed tenfold so a frame lands mid-way whatever the machine.
    const still = document.querySelector("style[data-no-transitions]")!;
    still.remove();
    document.documentElement.style.setProperty("--motion-scale", "10");
    try {
      const track = () => document.querySelector<HTMLElement>("[data-section-track]")!;
      const moving = () =>
        track()
          .getAnimations()
          .map((a) => (a as CSSTransition).transitionProperty)
          .toSorted()
          .join(",");
      // A transition that another replaces rejects its `finished`, so this
      // waits for none to be left rather than for each to finish.
      const settle = async () => {
        await vi.waitFor(() => expect(track().getAnimations()).toHaveLength(0), {
          timeout: 10_000,
        });
        await frames();
      };
      expectPass(
        "tiers motion: kept off Content, drawing nothing",
        track() !== null && track().hidden && rect(track()).width === 0,
      );
      await userEvent.click(within(views()).getByRole("tab", { name: "Content" }));
      await frames(1);
      expectPass(
        "tiers motion: the sections fade and slide in",
        moving().includes("opacity") && moving().includes("translate"),
        moving(),
      );
      expectPass(
        "tiers motion: from below full opacity",
        parseFloat(getComputedStyle(track()).opacity) < 1,
      );
      await settle();
      expectPass(
        "tiers motion: in, and at rest",
        getComputedStyle(track()).opacity === "1" &&
          getComputedStyle(track()).translate === "none" &&
          onTop(sections()),
      );
      await userEvent.click(within(views()).getByRole("tab", { name: "Style" }));
      await frames(1);
      expectPass(
        "tiers motion: still drawn while they fade out",
        rect(track()).width > 0 && moving().includes("opacity"),
        moving(),
      );
      await settle();
      expectPass(
        "tiers motion: gone once faded",
        rect(track()).width === 0 &&
          screen.queryByRole("tablist", { name: "Invite sections" }) === null,
      );
    } finally {
      document.documentElement.style.removeProperty("--motion-scale");
      document.head.append(still);
    }
  });

  it("puts the sections on the views' row on a wide window, held under the top bar as the page scrolls", async () => {
    await openInvite(SAME_ROW_WINDOW, "content", 400);
    expectPass(
      "tiers wide: one row",
      Math.abs(rect(sections()).top - rect(views()).top) <= 1,
      `${rect(sections()).top} vs ${rect(views()).top}`,
    );
    for (const strip of [views(), sections()]) {
      expectPass("tiers wide: each strip is 28px", Math.abs(rect(strip).height - 28) <= 0.5);
    }
    window.scrollTo(0, 2000);
    await frames();
    expectPass(
      "tiers wide: the bar holds under the top bar",
      Math.abs(rect(viewBar()).top - rect(topBar()).bottom) <= 1,
    );
    expectPass("tiers wide: the sections are painted", onTop(sections()));
    await shoot("invite-tiers-wide");
  });

  it("gives the sections a row of their own on a narrower panel", async () => {
    await openInvite(1024, "content");
    expectPass(
      "tiers 1024: the sections sit below the views",
      rect(sections()).top >= rect(views()).bottom - 0.5,
    );
    expectPass("tiers 1024: the sections are in the bar", viewBar().contains(sections()));
  });

  it("draws one pill and its menu on a phone, in place of both strips", async () => {
    await openInvite(390, "content");
    expectPass("tiers 390: the views strip is hidden", rect(views()).width === 0);
    expectPass(
      "tiers 390: no section strip",
      screen.queryByRole("tablist", { name: "Invite sections" }) === null,
    );
    const place = screen.getByRole("button", { name: /Choose a view or section/ });
    expectPass("tiers 390: the pill is in the bar", viewBar().contains(place));
    expectPass("tiers 390: the pill is 28px", Math.abs(rect(place).height - 28) <= 0.5);
    // Its word and its chevron each on their own glass, which is translucent:
    // what they sit on is the glass over the bar's ground. The chevron turns
    // gold under the pointer, so it is read at rest and hovered.
    const [word, chevron] = [...place.children] as HTMLElement[];
    const reads = (el: HTMLElement) => {
      const ground = backdrop(el);
      return contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
    };
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      await frames();
      expectPass(
        `tiers 390: the pill's word reads on its glass, ${theme}`,
        reads(word!) >= WCAG_TEXT_MIN,
        `${reads(word!)}`,
      );
      expectPass(
        `tiers 390: the chevron reads on its glass, ${theme}`,
        reads(chevron!) >= WCAG_TEXT_MIN,
        `${reads(chevron!)}`,
      );
      await userEvent.hover(place);
      await frames();
      expectPass(
        `tiers 390: the hovered chevron reads on its glass, ${theme}`,
        reads(chevron!) >= WCAG_TEXT_MIN,
        `${reads(chevron!)}`,
      );
      await userEvent.unhover(place);
    }
    delete document.documentElement.dataset.theme;
    await shoot("invite-phone-390");

    await userEvent.click(place);
    const welcome = await vi.waitFor(() => screen.getByRole("menuitemradio", { name: "Welcome" }));
    await shoot("invite-phone-menu-390");
    await userEvent.click(welcome);
    await vi.waitFor(() =>
      expectPass(
        "tiers 390: the chosen section shows",
        document.getElementById("invite-welcome")?.hidden === false,
      ),
    );
    expectPass(
      "tiers 390: the pill names it",
      place.isConnected &&
        place.getAttribute("aria-label") === "Invite: Welcome. Choose a view or section",
    );
  });

  it("keeps the module's strip on a phone while the invite loads, and when its read fails", async () => {
    await page.viewport(390, 844);
    let finish: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => (finish = resolve));
    render({ module: "invite", sub: "content" }, { customisation: () => pending });
    await frames();
    const place = () => screen.queryByRole("button", { name: /Choose a view or section/ });
    expectPass("tiers loading: the views strip shows", rect(views()).width > 0);
    expectPass("tiers loading: no pill yet", place() === null);
    finish(new Response("{}", { status: 500 }));
    await wait(300);
    await frames();
    expectPass("tiers failed: the views strip still shows", rect(views()).width > 0);
    expectPass("tiers failed: no pill", place() === null);
    // The builder says its read failed, rather than loading for ever.
    expectPass(
      "tiers failed: the builder says so",
      screen.queryByRole("alert")?.textContent?.includes("Could not load the invite") === true,
    );
  });

  it("leaves no --bar-h behind on a move to a module with no bar", async () => {
    await page.viewport(1280, 400);
    const view = render(
      { module: "guests", sub: "list", canManage: false },
      { ...FULL, customisation: EMPTY_CUSTOMISATION },
    );
    await loaded("list");
    const shell = viewBar().closest<HTMLElement>(".\\@container\\/shell")!;
    expectPass(
      "bar-h gone: set while Guests has its bar",
      shell.style.getPropertyValue("--bar-h") !== "",
    );
    view.setModule("checklist");
    view.setSub("index");
    await frames();
    expectPass(
      "bar-h gone: Checklist draws no bar",
      document.querySelector("[data-view-bar]") === null,
    );
    expectPass(
      "bar-h gone: the property is removed",
      shell.style.getPropertyValue("--bar-h") === "",
    );
  });
});

// ── What the stuck layers cost ───────────────────────────────────────────────
/**
 * Layout and style time over a scripted scroll through the 300 households,
 * with the stuck layers and with them forced static, and the script time of
 * the stuck runs: the list draws the households near the screen as it scrolls. Read from Chrome's own
 * counters (`Performance.getMetrics`), which a headless run still keeps. The
 * numbers vary by machine, so they are printed and written beside the results,
 * not asserted; `NEW-FEAT.md` and the pull request carry what was measured.
 * A measurement, not a test, so it runs only when asked:
 * `VITE_GUESTS_STACK_BENCH=1 bun run --cwd cire/host test:browser
 * tests/components/GuestsStack.browser.test.tsx`.
 */
describe.runIf(import.meta.env.VITE_GUESTS_STACK_BENCH === "1")("the stuck layers' cost", () => {
  it("records layout and style time over a scroll, stuck and unstuck", async () => {
    await page.viewport(1280, 800);
    render({ module: "guests", sub: "list" });
    await loaded("list");
    const session = cdp();
    await session.send("Performance.enable");
    const metric = async () => {
      const { metrics } = (await session.send("Performance.getMetrics")) as {
        metrics: { name: string; value: number }[];
      };
      const get = (n: string) => metrics.find((m) => m.name === n)?.value ?? 0;
      return {
        layout: get("LayoutDuration") + get("RecalcStyleDuration"),
        // The list draws the households near the screen as the page scrolls,
        // so scrolling now runs script: counted beside the layout it saves.
        script: get("ScriptDuration"),
      };
    };
    const run = async () => {
      window.scrollTo(0, 0);
      await frames();
      const start = await metric();
      const end = document.documentElement.scrollHeight - innerHeight;
      for (let y = 0; y <= end; y += 400) {
        window.scrollTo(0, y);
        await frames(1);
      }
      const done = await metric();
      return { layout: done.layout - start.layout, script: done.script - start.script };
    };
    await run(); // warm-up
    const stuck: number[] = [];
    const unstuck: number[] = [];
    const scripted: number[] = [];
    const style = document.createElement("style");
    style.dataset.unstick = "";
    style.textContent =
      "[data-view-bar], [data-head-strip], [data-household-bar] { position: static !important; }";
    for (let round = 0; round < 3; round += 1) {
      const held = await run();
      stuck.push(held.layout);
      scripted.push(held.script);
      document.head.append(style);
      unstuck.push((await run()).layout);
      style.remove();
    }
    const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[1]!;
    const cost = {
      stuckMs: Math.round(median(stuck) * 1000 * 10) / 10,
      unstuckMs: Math.round(median(unstuck) * 1000 * 10) / 10,
      ratio: Math.round((median(stuck) / median(unstuck)) * 100) / 100,
      scriptMs: Math.round(median(scripted) * 1000 * 10) / 10,
      steps: Math.ceil((document.documentElement.scrollHeight - innerHeight) / 400),
    };
    // oxlint-disable-next-line no-console -- the measurement is this test's output.
    console.log(`STICKY-COST ${JSON.stringify(cost)}`);
    await commands.writeFile(
      ".vitest/guests-stack/sticky-cost.json",
      `${JSON.stringify(cost, null, 2)}\n`,
    );
    expect(cost.steps).toBeGreaterThan(100);
  }, 180_000);
});
