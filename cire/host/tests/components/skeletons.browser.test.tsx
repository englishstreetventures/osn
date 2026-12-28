import Loading from "@cire/ui/loading";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_amy" }),
}));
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
  fetchRsvpChangeRows: async () => null,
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

import type { Module } from "../../src/lib/dashboard-route";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import type { RsvpAnswersView } from "../../src/lib/rsvp-answers-api";
import type { RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import { EVENTS_300, GUESTS_300, HOUSEHOLDS_300, RSVPS_300 } from "../test-support/guests-300";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { resetViewCaches } from "../test-support/view-caches";

const NOW = Date.parse(EVENTS_300[0]!.startAt) - 7 * 24 * 60 * 60 * 1000;

const HOSTS = [
  { hostId: "whost_amy", osnProfileId: "usr_amy", handle: "amy", role: "owner", createdAt: 0 },
  { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "helper", createdAt: 2 },
  { hostId: "whost_cy", osnProfileId: "usr_cy", handle: "cy", role: "editor", createdAt: 3 },
];

type Read = "rsvps" | "guests" | "events" | "households" | "hosts" | "questions" | "answers";

const QUESTIONS: readonly RsvpQuestion[] = ["Which dish?", "Which song?"].map((prompt, i) => ({
  id: `rqu_${i}`,
  eventId: EVENTS_300[0]!.id,
  kind: "text",
  scope: "person",
  prompt,
  sortOrder: i,
  rev: 0,
  retired: false,
  answerCount: 3,
  retiredSelections: 0,
  options: [],
}));

const DISHES = ["Lamb", "Pie"];
const DINNER: RsvpQuestion = {
  ...QUESTIONS[0]!,
  id: "rqu_dinner",
  kind: "meal",
  prompt: "Dinner?",
  options: DISHES.map((label, sortOrder) => ({
    id: label,
    label,
    sortOrder,
    retired: false,
    chosen: false,
    shownCount: 0,
  })),
};
const ANSWERS: RsvpAnswersView = {
  answers: [],
  complete: true,
  meal: {
    questionId: DINNER.id,
    attending: 1,
    confirmed: DISHES.map((label) => ({ optionId: label, label, count: 0 })),
    needsReview: [],
    noChoice: [{ guestId: "g_1", firstName: "Cy", lastName: "Okoro", familyName: "Okoro" }],
  },
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function serve(held: Read, fail = false): () => void {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const read = async (name: Read, body: unknown) => {
    if (name !== held) return json(body);
    await gate;
    return fail ? new Response("{}", { status: 500 }) : json(body);
  };
  authFetch.mockImplementation(async (input: unknown) => {
    const url = String(input);
    const path = url.split("?")[0]!;
    if (url.includes("/invite?include=faqs")) return json({});
    if (path.endsWith("/rsvps")) return read("rsvps", RSVPS_300);
    if (path.endsWith("/guests")) return read("guests", GUESTS_300);
    if (path.endsWith("/events")) return read("events", EVENTS_300);
    if (path.endsWith("/rsvp-questions"))
      return read("questions", { questions: [...QUESTIONS, DINNER] });
    if (path.endsWith("/rsvp-answers")) return read("answers", ANSWERS);
    if (path.endsWith("/households")) return read("households", HOUSEHOLDS_300);
    if (path.endsWith("/hosts")) {
      return read("hosts", { hosts: HOSTS, total: HOSTS.length, peopleLimit: null });
    }
    if (path.endsWith("/invite")) return json({ inviteMessage: null });
    if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
    if (path.endsWith("/tasks")) return json({ tasks: [] });
    if (path.endsWith("/settings")) {
      return json({ wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: null } });
    }
    if (path.endsWith("/budget")) {
      return json({ items: [], payments: [], budgetTotalMinor: null, currency: "AUD" });
    }
    if (path.endsWith("/vendors")) return json({ vendors: [] });
    return json({});
  });
  return open;
}

const results: Record<string, "pass" | "fail"> = {};
const measured: Record<string, number> = {};

function expectPass(name: string, ok: boolean, detail = "") {
  results[name] = ok ? "pass" : "fail";
  expect(ok, `${name}${detail ? ` — ${detail}` : ""}`).toBe(true);
}

beforeAll(async () => {
  await commands.emulateMedia({ reducedMotion: "reduce" });
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  resetViewCaches();
  vi.useRealTimers();
  cleanup();
  authFetch.mockReset();
  __resetGuestsCache();
  __resetEventsCache();
  __resetHouseholdsCache();
  delete document.documentElement.dataset.theme;
});

const sorted = (record: Record<string, unknown>) =>
  `${JSON.stringify(
    Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b))),
    null,
    2,
  )}\n`;

afterAll(async () => {
  await commands.emulateMedia({ reducedMotion: "no-preference" });
  await commands.writeFile(".vitest/skeletons/results.json", sorted(results));
  await commands.writeFile(".vitest/skeletons/measurements.json", sorted(measured));
});

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });

const rect = (el: Element) => el.getBoundingClientRect();
const panel = (module: Module) => document.getElementById(`subpanel-${module}`)!;
const viewBar = () => document.querySelector<HTMLElement>("[data-view-bar]")!;
const round = (n: number) => Math.round(n * 10) / 10;

const blocks = (scope: Element) =>
  [...scope.querySelectorAll('[class*="animate-[pulse"]')].filter(
    (el) => !el.hasAttribute("data-skeleton-outline"),
  );

const outlineIn = (scope: Element) => scope.querySelector<HTMLElement>("[data-skeleton-outline]");

const barOutline = () =>
  document.querySelector<HTMLElement>("[data-view-bar] [data-skeleton-outline]");

function firstLine(root: Element): DOMRect | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!/[\p{L}\p{N}]/u.test(node.textContent ?? "") || !parent) continue;
    if (!parent.checkVisibility({ visibilityProperty: true }) || parent.closest(".sr-only"))
      continue;
    const box = rect(parent);
    if (box.width <= 1 || box.height <= 1) continue;
    range.selectNodeContents(node);
    const line = range.getClientRects()[0];
    if (line && line.width > 0) return line;
  }
  return null;
}

async function screenshots(name: string) {
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(frame);
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.dataset.theme = theme;
    await frames();
    await page.screenshot({
      path: `__screenshots__/skeletons.browser.test.tsx/${name}-${theme}.png`,
      element: frame,
    });
  }
  delete document.documentElement.dataset.theme;
  frame.remove();
}

const gapBetween = (a: Element, b: Element) => rect(b).top - rect(a).bottom;

async function settle() {
  await document.fonts.ready;
  await frames();
}

function checkUnreachable(name: string, busy: Element | undefined) {
  const hidden = (el: Element) => {
    const outline = el.closest("[data-skeleton-outline]");
    return (
      outline !== null &&
      busy?.contains(outline) === true &&
      outline.getAttribute("aria-hidden") === "true" &&
      (outline as HTMLElement).inert
    );
  };
  const readable = [
    ...(busy?.querySelectorAll("h1, h2, h3, form, [role=alert], [role=status]") ?? []),
  ];
  expectPass(
    `${name}: the busy region holds no heading, form or live region a reader can reach`,
    readable.every(hidden),
    `${readable.filter((el) => !hidden(el)).length} reachable`,
  );
  const controls = [
    ...(busy?.querySelectorAll<HTMLElement>(
      "button, input, select, textarea, a[href], [tabindex]",
    ) ?? []),
  ];
  expectPass(
    `${name}: no control in the busy region is reachable`,
    controls.every((control) => {
      control.focus();
      return hidden(control) && document.activeElement !== control;
    }),
    `${controls.length} controls`,
  );
}

const introActions = (scope: Element) => [
  ...scope.querySelectorAll<HTMLElement>("[data-intro-actions] button"),
];

function checkHeldActions(name: string, scope: Element, want: number) {
  const actions = introActions(scope);
  expectPass(
    `${name}: the intro holds its actions while loading`,
    actions.length === want,
    `${actions.length} held`,
  );
  expectPass(
    `${name}: a held action cannot be seen or focused`,
    actions.every((button) => {
      button.focus();
      return (
        !button.checkVisibility({ visibilityProperty: true }) && document.activeElement !== button
      );
    }),
  );
  return actions.length;
}

function checkLanded(name: string, scope: Element, actions: number) {
  expectPass(
    `${name}: no busy region once loaded`,
    document.querySelector('[aria-busy="true"]') === null,
  );
  expectPass(
    `${name}: the intro's actions are drawn once loaded`,
    introActions(scope).length === actions &&
      introActions(scope).every((button) => button.checkVisibility({ visibilityProperty: true })),
  );
}

interface Hollow {
  width: 1440 | 1400 | 1280 | 390;
  module: Module;
  sub: string;
  held: Read;
  actions?: number;
  arrived: (scope: Element) => boolean;
  barCount?: boolean;
  grounds: readonly string[];
  stack?: (root: Element) => Element | null | undefined;
}

const EDGES = ["border-top-color", "border-bottom-color", "background-color"] as const;

function edgesOf(root: Element, selector: string): string[] | null {
  const el = root.querySelector(selector);
  if (!el) return null;
  const style = getComputedStyle(el);
  return EDGES.map((property) => style.getPropertyValue(property));
}

const linesOf = (stack: Element) =>
  [...stack.children].map((line) => {
    const { top, height } = rect(line);
    return { top: round(top - rect(stack).top), height: round(height) };
  });

const HOLLOW: Record<string, Hollow> = {
  overview: {
    width: 1280,
    module: "overview",
    sub: "",
    held: "rsvps",
    arrived: (scope) => scope.querySelector(".overview-body") !== null,
    grounds: [".overview-side > *", "ul.grid > li"],
    stack: (root) =>
      within(root as HTMLElement)
        .queryByText("Countdown")
        ?.closest("div"),
  },
  households: {
    width: 1440,
    module: "guests",
    sub: "list",
    held: "guests",
    actions: 1,
    arrived: (scope) => scope.querySelector("[role=group][aria-labelledby]") !== null,
    barCount: true,
    grounds: [
      "div:has(> [data-head-strip])",
      "[data-head-strip]",
      "[data-household-bar]",
      "[role=group]",
    ],
  },
  "rsvp table": {
    width: 1400,
    module: "guests",
    sub: "rsvps",
    held: "rsvps",
    arrived: (scope) => scope.querySelector("tbody > tr") !== null,
    grounds: ["div:has(> table)", "thead th", "tbody td"],
  },
  questions: {
    width: 1280,
    module: "guests",
    sub: "questions",
    held: "questions",
    arrived: (scope) => scope.querySelector("[data-question]") !== null,
    grounds: ["ul > li"],
  },
};
HOLLOW.answers = {
  width: 1280,
  module: "guests",
  sub: "answers",
  held: "answers",
  arrived: (scope) => scope.querySelector("[data-answer-edit]") !== null,
  grounds: ["details, section > div > div > div"],
};
HOLLOW["answers, before its events"] = { ...HOLLOW.answers, held: "events" };
HOLLOW["answers, phone"] = { ...HOLLOW.answers, width: 390 };
HOLLOW["questions, phone"] = { ...HOLLOW.questions!, width: 390 };
HOLLOW["households, narrow"] = { ...HOLLOW.households!, width: 1280, barCount: false };
HOLLOW["overview, phone"] = {
  ...HOLLOW.overview!,
  width: 390,
  stack: (root) => root.querySelector("[data-overview-strip]"),
};
HOLLOW["households, phone"] = {
  ...HOLLOW.households!,
  width: 390,
  barCount: false,
  grounds: ["[data-household-list]", "[data-household-bar]", "[role=group]"],
};
HOLLOW["rsvp list, phone"] = {
  ...HOLLOW["rsvp table"]!,
  width: 390,
  arrived: (scope) => scope.querySelector('ul[aria-label^="Replies"] > li') !== null,
  grounds: ['ul[aria-label^="Replies"]', 'ul[aria-label^="Replies"] > li'],
};
HOLLOW["rsvp list beside the column"] = { ...HOLLOW["rsvp list, phone"]!, width: 1280 };

interface View {
  width?: 390;
  module: Module;
  sub: string;
  held: Read;
  content: (scope: Element) => Element[];
  gaps: [number, number][];
  sized?: boolean;
  actions?: number;
}

const VIEWS: Record<string, View> = {
  "event cards": {
    module: "events",
    sub: "list",
    held: "events",
    content: (scope) => [...scope.querySelectorAll("ul.auto-grid > li")].slice(0, 4),
    gaps: [[0, 2]],
    actions: 1,
  },
  "events editor": {
    module: "events",
    sub: "edit",
    held: "events",
    content: (scope) => [...scope.querySelectorAll("ul > li")].slice(0, 3),
    gaps: [[0, 1]],
    actions: 1,
  },
  "guests editor": {
    module: "guests",
    sub: "edit",
    held: "households",
    content: (scope) => [...scope.querySelectorAll("[data-edit-card]")].slice(0, 3),
    gaps: [[0, 1]],
  },
  "co-hosts": {
    module: "settings",
    sub: "hosts",
    held: "hosts",
    content: (scope) => [...scope.querySelectorAll("ul > li")].slice(0, 2),
    gaps: [[0, 1]],
  },
};

for (const name of ["event cards", "events editor", "guests editor"]) {
  VIEWS[`${name}, phone`] = { ...VIEWS[name]!, width: 390, sized: false };
}

describe("loading placeholders", () => {
  for (const [name, view] of Object.entries(HOLLOW)) {
    it(`${name}: the outline stands where its content lands, its first bar on the first line`, async () => {
      await page.viewport(view.width, view.width === 390 ? 844 : 800);
      const open = serve(view.held);
      renderOrganiserPage({ module: view.module, sub: view.sub });
      const scope = () => panel(view.module);
      const busyRegions = () => [...scope().querySelectorAll('[aria-busy="true"]')];
      await vi.waitFor(
        () => expect(busyRegions()[0] && outlineIn(busyRegions()[0]!)).toBeTruthy(),
        {
          timeout: 10_000,
        },
      );
      await settle();

      const slug = `${name.replaceAll(/[ ,]+/g, "-")}-${view.width}`;
      await screenshots(`${slug}-loading`);
      const busy = busyRegions();
      const region = busy[0];
      const outline = outlineIn(region!)!;
      const box = rect(outline);
      const bar = firstLine(outline);
      const heads = [...outline.querySelectorAll("[data-head-strip] th")].length;
      const groundsLoading = view.grounds.map((selector) => edgesOf(outline, selector));
      const stackLoading = view.stack?.(outline);
      const linesLoading = stackLoading ? linesOf(stackLoading) : [];
      const barCount = view.barCount ? barOutline() : null;
      const barCountLine = barCount ? firstLine(barCount) : null;
      expectPass(
        `${name}: the view bar draws the count line hollow, or has none to draw`,
        view.barCount ? barCountLine !== null : barOutline() === null,
      );

      expectPass(`${name}: one busy region while loading`, busy.length === 1);
      expectPass(`${name}: the busy region holds the outline`, region?.contains(outline) === true);
      expectPass(
        `${name}: the outline is inert and hidden from a screen reader`,
        outline.inert && outline.getAttribute("aria-hidden") === "true",
      );
      expectPass(`${name}: the outline draws a bar`, bar !== null);
      checkUnreachable(name, region);
      const actions = checkHeldActions(name, scope(), view.actions ?? 0);

      open();
      await vi.waitFor(() => expect(outlineIn(scope())).toBeNull(), { timeout: 10_000 });
      await vi.waitFor(() => expect(view.arrived(scope())).toBe(true), { timeout: 10_000 });
      await settle();
      await screenshots(`${slug}-loaded`);
      checkLanded(name, scope(), actions);
      expectPass(`${name}: no outline is left in the view bar`, barOutline() === null);
      if (barCountLine) {
        const count = [...viewBar()!.querySelectorAll("p")].find((p) =>
          /guests? across/.test(p.textContent ?? ""),
        );
        const countLine = count ? firstLine(count) : null;
        measured[`${name} bar count bar top`] = round(barCountLine.top);
        measured[`${name} bar count line top`] = round(countLine?.top ?? Number.NaN);
        expectPass(
          `${name}: the view bar's count bar stands on the count line`,
          countLine !== null && Math.abs(barCountLine.top - countLine.top) <= 2,
          `${barCountLine.top} against ${countLine?.top}`,
        );
      }

      view.grounds.forEach((selector, i) => {
        const before = groundsLoading[i];
        const after = region ? edgesOf(region, selector) : null;
        expectPass(
          `${name}: the outline keeps ${selector}'s edges and ground`,
          before !== null && after !== null && before.join() === after.join(),
          `${before?.join(" / ")} against ${after?.join(" / ")}`,
        );
      });
      if (view.stack) {
        const landed = view.stack(region!);
        const lines = landed ? linesOf(landed) : [];
        expectPass(
          `${name}: the outline's countdown has the lines that land, each in its place`,
          lines.length > 0 &&
            lines.length === linesLoading.length &&
            lines.every(
              (line, i) =>
                line.height > 0 &&
                Math.abs(line.top - linesLoading[i]!.top) <= 2 &&
                Math.abs(line.height - linesLoading[i]!.height) <= 2,
            ),
          `${JSON.stringify(linesLoading)} against ${JSON.stringify(lines)}`,
        );
      }
      expectPass(
        `${name}: the outline draws the loaded list's columns`,
        heads === [...scope().querySelectorAll("[data-head-strip] th")].length,
        `${heads} heads`,
      );
      const content = [...(region?.children ?? [])].find((el) => rect(el).height > 0);
      const landed = content ? rect(content) : null;
      const line = content ? firstLine(content) : null;
      measured[`${name} outline top`] = round(box.top);
      measured[`${name} outline left`] = round(box.left);
      measured[`${name} outline width`] = round(box.width);
      measured[`${name} content top`] = round(landed?.top ?? Number.NaN);
      measured[`${name} first bar top`] = round(bar?.top ?? Number.NaN);
      measured[`${name} first bar left`] = round(bar?.left ?? Number.NaN);
      measured[`${name} first line top`] = round(line?.top ?? Number.NaN);
      measured[`${name} first line left`] = round(line?.left ?? Number.NaN);
      expectPass(
        `${name}: the outline stands where its content lands`,
        landed !== null &&
          Math.abs(box.top - landed.top) <= 2 &&
          Math.abs(box.left - landed.left) <= 2 &&
          Math.abs(box.width - landed.width) <= 2,
        `${box.top},${box.left},${box.width} against ${landed?.top},${landed?.left},${landed?.width}`,
      );
      expectPass(
        `${name}: the first bar stands on the content's first line`,
        bar !== null &&
          line !== null &&
          Math.abs(bar.top - line.top) <= 2 &&
          Math.abs(bar.left - line.left) <= 2,
        `${bar?.top},${bar?.left} against ${line?.top},${line?.left}`,
      );
    });
  }

  for (const [name, view] of Object.entries(VIEWS)) {
    it(`${name}: each placeholder is the size of what it stands for`, async () => {
      await page.viewport(view.width ?? 1280, view.width === 390 ? 844 : 800);
      const open = serve(view.held);
      renderOrganiserPage({ module: view.module, sub: view.sub });
      const scope = () => panel(view.module);
      await vi.waitFor(() => expect(blocks(scope()).length).toBeGreaterThan(0), {
        timeout: 10_000,
      });
      await settle();

      const slug = `${name.replaceAll(/[ ,]+/g, "-")}-${view.width ?? 1280}`;
      await screenshots(`${slug}-loading`);
      const held = blocks(scope());
      const heights = held.map((el) => rect(el).height);
      const top = rect(held[0]!).top;
      const gaps = view.gaps.map(([a, b]) => gapBetween(held[a]!, held[b]!));

      const busy = [...scope().querySelectorAll('[aria-busy="true"]')];
      expectPass(`${name}: one busy region while loading`, busy.length === 1);
      expectPass(
        `${name}: the busy region holds every placeholder`,
        held.every((el) => busy[0]?.contains(el)),
      );
      checkUnreachable(name, busy[0]);
      const actions = checkHeldActions(name, scope(), view.actions ?? 0);

      open();
      await vi.waitFor(() => expect(blocks(scope())).toEqual([]), { timeout: 10_000 });
      await vi.waitFor(() => expect(view.content(scope()).length).toBe(held.length), {
        timeout: 10_000,
      });
      await settle();

      const content = view.content(scope());
      await screenshots(`${slug}-loaded`);
      checkLanded(name, scope(), actions);
      const lands = rect(content[0]!).top;
      measured[`${name} top content`] = round(lands);
      measured[`${name} top placeholder`] = round(top);
      expectPass(
        `${name}: the first placeholder stands where its content lands`,
        Math.abs(top - lands) <= 2,
        `${top} against ${lands}`,
      );
      content.forEach((item, i) => {
        measured[`${name} ${i} content`] = round(rect(item).height);
        measured[`${name} ${i} placeholder`] = heights[i]!;
      });
      if (view.sized === false) return;
      content.forEach((_, i) => {
        const want = rect(content[0]!).height;
        expectPass(
          `${name}: placeholder ${i} is the height of the item it stands for`,
          Math.abs(heights[i]! - want) <= 2,
          `${heights[i]} against ${want}`,
        );
      });
      view.gaps.forEach(([a, b], i) => {
        const want = gapBetween(content[a]!, content[b]!);
        measured[`${name} gap ${a}-${b} content`] = round(want);
        measured[`${name} gap ${a}-${b} placeholder`] = gaps[i]!;
        expectPass(
          `${name}: placeholders ${a} and ${b} are spaced as their content`,
          Math.abs(gaps[i]! - want) <= 1.5,
          `${gaps[i]} against ${want}`,
        );
      });
    });
  }

  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ] as const) {
    it(`holds the view bar's height and its divider while the replies load, ${width}`, async () => {
      await page.viewport(width, height);
      const open = serve("rsvps");
      renderOrganiserPage({ module: "guests", sub: "rsvps" });
      await vi.waitFor(() => expect(blocks(viewBar()).length).toBeGreaterThan(0), {
        timeout: 10_000,
      });
      await settle();
      await screenshots(`rsvp-bar-${width}-loading`);
      const barWhileLoading = rect(viewBar()).height;
      const divider = viewBar().querySelector("[data-bar-divider]");
      const dividerLeft = divider ? rect(divider).left : Number.NaN;

      open();
      await vi.waitFor(() => expect(blocks(viewBar())).toEqual([]), { timeout: 10_000 });
      await vi.waitFor(() => expect(viewBar().querySelectorAll("[role=tablist]").length).toBe(2), {
        timeout: 10_000,
      });
      await settle();
      const loadedDividers = viewBar().querySelectorAll("[data-bar-divider]");
      expectPass(`bar ${width}: a divider stands before the placeholder`, divider !== null);
      expectPass(
        `bar ${width}: the divider stands where the loaded one does`,
        loadedDividers.length === 1 && Math.abs(rect(loadedDividers[0]!).left - dividerLeft) <= 0.5,
      );
      expectPass(
        `bar ${width}: the bar keeps its height when the replies land`,
        Math.abs(rect(viewBar()).height - barWhileLoading) <= 0.5,
        `${barWhileLoading} then ${rect(viewBar()).height}`,
      );
    });
  }

  it("takes no room when a failed read leaves the busy region empty", async () => {
    await page.viewport(1280, 800);
    const open = serve("events", true);
    renderOrganiserPage({ module: "events", sub: "edit" });
    await vi.waitFor(() => expect(blocks(panel("events")).length).toBeGreaterThan(0), {
      timeout: 10_000,
    });
    const region = panel("events").querySelector('[aria-busy="true"]')!;
    open();
    await vi.waitFor(() => expect(panel("events").querySelector('[role="alert"]')).toBeTruthy(), {
      timeout: 10_000,
    });
    await settle();
    expectPass(
      "failed read: the busy region holds nothing",
      region.children.length === 0 && region.textContent === "",
    );
    expectPass(
      "failed read: the empty region is not laid out",
      getComputedStyle(region).display === "none",
    );
  });
});

describe("the loaders' pulse", () => {
  afterEach(() => commands.emulateMedia({ reducedMotion: "no-preference" }));

  const ms = (duration: string) =>
    duration.endsWith("ms") ? Number.parseFloat(duration) : Number.parseFloat(duration) * 1000;

  function pulses(): string {
    render(() => (
      <div>
        <Skeleton class="h-7 w-40" />
        <Loading label="Loading guests" />
        <SkeletonOutline>
          <p>Ceremony</p>
        </SkeletonOutline>
      </div>
    ));
    const block = blocks(document.body)[0]!;
    const bar = document.querySelector("[data-skeleton-run]")!;
    const timings = [block, screen.getByRole("status"), bar].map((el) => {
      const style = getComputedStyle(el);
      return [style.animationName, ms(style.animationDuration), style.animationIterationCount];
    });
    cleanup();
    return JSON.stringify(timings);
  }

  it("runs without end for 2s at the desk, and stops after one 0.01ms run under reduced motion", async () => {
    await commands.emulateMedia({ reducedMotion: "no-preference" });
    const desk = pulses();
    expectPass(
      "pulse: a block, a line and a bar run for 2s without end",
      desk ===
        JSON.stringify([
          ["pulse", 2000, "infinite"],
          ["pulse", 2000, "infinite"],
          ["pulse", 2000, "infinite"],
        ]),
      desk,
    );

    await commands.emulateMedia({ reducedMotion: "reduce" });
    const reduced = pulses();
    expectPass(
      "pulse: under reduced motion a block, a line and a bar stop after one 0.01ms run",
      reduced ===
        JSON.stringify([
          ["pulse", 0.01, "1"],
          ["pulse", 0.01, "1"],
          ["pulse", 0.01, "1"],
        ]),
      reduced,
    );
  });
});
