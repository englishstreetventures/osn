import { cleanup, screen } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, expect, type Mock, vi } from "vitest";
import { cdp, commands, page } from "vitest/browser";

import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { EVENTS_300, GUESTS_300, HOUSEHOLDS_300, RSVPS_300 } from "./guests-300";
import {
  type PageOptions,
  type PageRoutes,
  renderOrganiserPage,
  routeFetch,
  topBar,
} from "./organiser-page";
import { frames } from "./reveal";

export const SIZES = [
  [1280, 800],
  [390, 844],
] as const;
export const LIMIT = { 1280: 220, 390: 200 } as const;
export const TABS = [
  ["list", "Households"],
  ["edit", "Edit"],
  ["rsvps", "RSVPs"],
] as const;

export const FULL: PageRoutes = {
  rsvps: RSVPS_300,
  guests: GUESTS_300,
  events: EVENTS_300,
  households: HOUSEHOLDS_300,
};

export const EMPTY_CUSTOMISATION = {
  frameId: "classic",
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

const results: Record<string, "pass" | "fail"> = {};
/** How many households and nodes a list drew, by case; written beside the results. */
export const virtual: Record<string, { households: number; nodes: number }> = {};

/** Record a check's pass or fail for the file's results, then assert it. */
export function expectPass(name: string, ok: boolean, detail = "") {
  results[name] = ok ? "pass" : "fail";
  expect(ok, `${name}${detail ? ` — ${detail}` : ""}`).toBe(true);
}

let fetchMock: Mock | undefined;

/** The `authFetch` mock the file handed to `useGuestsStack`. */
export function stackFetch(): Mock {
  if (!fetchMock) throw new Error("call useGuestsStack first");
  return fetchMock;
}

/**
 * Set a Guests stack file up: transitions off, the page put back after each
 * test, and the file's checks written to `.vitest/guests-stack/results-<part>.json`
 * (and the list counts to `virtual-<part>.json`) once it ends. `authFetch` is
 * the file's own mock; its `vi.mock` blocks stay in the file.
 */
export function useGuestsStack(part: string, authFetch: Mock): void {
  fetchMock = authFetch;

  beforeAll(() => {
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
      `.vitest/guests-stack/results-${part}.json`,
      `${JSON.stringify(sorted, null, 2)}\n`,
    );
    if (Object.keys(virtual).length > 0) {
      await commands.writeFile(
        `.vitest/guests-stack/virtual-${part}.json`,
        `${JSON.stringify(virtual, null, 2)}\n`,
      );
    }
  });
}

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export { frames };

export function everyFrame(read: () => number): () => number[] {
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

/** Render the organiser page with every request answered from `routes`. */
export function render(opts: PageOptions, routes: PageRoutes = FULL) {
  routeFetch(stackFetch(), routes);
  return renderOrganiserPage(opts);
}

export async function loaded(sub: string) {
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

export const drawn = () => [
  ...document.querySelectorAll<HTMLElement>("[role=group][aria-labelledby]"),
];

export const nameOf = (group: Element) =>
  document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent ?? "";

export const numberOf = (group: Element) => Number(/(\d+)$/.exec(nameOf(group))?.[1] ?? Number.NaN);

export const household = (n: number) => drawn().find((g) => numberOf(g) === n);

export const cards = () => [...document.querySelectorAll<HTMLElement>("[data-edit-card]")];

export const cardName = (card: Element) =>
  card.querySelector<HTMLInputElement>("input[aria-label='Household name']")?.value ?? "";

export const cardNumber = (card: Element) =>
  Number(/(\d+)$/.exec(cardName(card))?.[1] ?? Number.NaN);

export const cardFor = (n: number) => cards().find((c) => cardNumber(c) === n);

export const editLine = (scope: Element) =>
  cssPx("calc(var(--chrome-h) + var(--bar-h, 0px))", scope);

/** Scroll until the part numbered `n` is drawn, jumping by the size of the parts drawn, and return it. */
export async function jumpTo(
  n: number,
  parts: () => HTMLElement[],
  number: (part: Element) => number,
): Promise<HTMLElement> {
  const find = () => parts().find((part) => number(part) === n);
  for (let i = 0; i < 60 && find() === undefined; i += 1) {
    const all = parts();
    const first = all
      .filter((part) => rect(part).bottom > 0 && rect(part).top < innerHeight)
      .toSorted((a, b) => rect(a).top - rect(b).top)[0];
    if (first) {
      const across = new Set(all.map((part) => Math.round(rect(part).left))).size;
      const each = all.reduce((sum, part) => sum + rect(part).height, 0) / all.length / across;
      const by = rect(first).top + (n - number(first)) * each;
      window.scrollBy(0, Math.sign(by) * Math.max(innerHeight / 2, Math.abs(by)));
    }
    await frames(2);
  }
  const found = find();
  if (!found)
    throw new Error(`number ${n} is not drawn after 60 tries: is the list whole and in order?`);
  return found;
}

/** Scroll to card `n`. The list must be whole and in number order, not searched. */
export async function bringCard(n: number, above = 0): Promise<HTMLElement> {
  const found = await jumpTo(n, cards, cardNumber);
  window.scrollTo(0, scrollY + rect(found).top - editLine(found) + above);
  await whenStill();
  return cardFor(n)!;
}

export const saveBar = () =>
  screen
    .queryByRole("button", { name: /^(Save changes|Working…)$/ })
    ?.closest<HTMLElement>(".fixed") ?? null;

/** Scroll to household `n`. The list must be whole and in number order, not searched. */
export async function bringHousehold(n: number, below = 0): Promise<HTMLElement> {
  const group = await jumpTo(n, drawn, numberOf);
  window.scrollTo(0, scrollY + rect(group).top - rowLine(group) + below);
  await whenStill();
  return household(n)!;
}

export async function whenStill() {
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

export const tabStops = (scope: Element) =>
  [
    ...scope.querySelectorAll<HTMLElement>(
      "button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
    ),
  ].filter((el) => el.getClientRects().length > 0);

export const rect = (el: Element) => el.getBoundingClientRect();

export const drawnDown = () => drawn().toSorted((a, b) => rect(a).top - rect(b).top);

export const edgeToEdge = (rows: readonly Element[]) =>
  rows.slice(1).every((g, i) => Math.abs(rect(g).top - rect(rows[i]!).bottom) <= 1);
export const edges = (rows: readonly Element[]) =>
  rows.map((g) => `${numberOf(g)}: ${rect(g).top}–${rect(g).bottom}`).join(", ");
export const viewBar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;

export const at = (els: Iterable<Element>, y: number) =>
  [...els].find((el) => Math.abs(rect(el).top - y) <= 1);

export function layers(sub: string, compact: boolean): { name: string; el: Element | undefined }[] {
  const out: { name: string; el: Element | undefined }[] = [
    { name: "top bar", el: topBar() },
    { name: "view bar", el: viewBar() },
  ];
  const foot = rect(viewBar()).bottom;
  if (sub === "rsvps" && document.querySelector("tbody")) {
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

export function rowLine(scope: Element): number {
  return cssPx("calc(var(--chrome-h) + var(--bar-h, 0px) + var(--heads-h, 0px))", scope);
}

export async function scrollMid(sub = "rsvps") {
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

export async function screenshotWindow(name: string) {
  const file = expect.getState().testPath?.split("/").pop();
  if (!file) throw new Error("screenshotWindow runs inside a test");
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(frame);
  await page.screenshot({
    path: `__screenshots__/${file}/${name}.png`,
    element: frame,
  });
  frame.remove();
}

export function onTop(el: Element): boolean {
  const r = rect(el);
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit !== null && el.contains(hit);
}

export function reachable(el: Element): boolean {
  const r = rect(el);
  return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && onTop(el);
}

export function cssPx(value: string, scope: Element = document.querySelector("main")!): number {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;height:${value}`;
  scope.append(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}

export const tipPanel = () => document.querySelector<HTMLElement>("[data-tip-panel]");

export interface AXNode {
  nodeId: string;
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  childIds?: string[];
}
export interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

export async function accessibilityTree(): Promise<AXNode[]> {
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

/** Hold the panel to `target` px. The window has to have room for it. */
export async function panelTo(target: number) {
  const main = document.querySelector<HTMLElement>("main")!;
  main.style.setProperty("--shell-measure", `${target}px`);
  await frames(3);
  const panel = rect(document.querySelector('[class*="@container/panel"]')!).width;
  if (Math.abs(panel - target) > 0.5) {
    throw new Error(`the panel is ${panel}px wide, not the ${target}px asked for`);
  }
}
