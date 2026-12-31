import { cleanup, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import BudgetView from "../../src/components/BudgetView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { PanelShell } from "../test-support/panel-shell";

const MOTION_SCALE = 4;

const item = (id: string, name: string, sortOrder: number) => ({
  id,
  weddingId: "wed_1",
  category: "venue",
  name,
  estimateMinor: 1_200_000,
  quotedMinor: null,
  actualMinor: null,
  notes: null,
  sortOrder,
  createdAt: 1,
  updatedAt: 1,
  unitPriceMinor: null,
  eventIds: null,
  headcount: null,
});

const SNAPSHOT = {
  items: [item("hall", "Reception venue", 0), item("chapel", "Ceremony venue", 1)],
  payments: [
    {
      id: "pay_1",
      budgetItemId: "hall",
      label: "Deposit",
      amountMinor: 300_000,
      dueAt: "2027-01-15",
      paidAt: null,
      createdAt: 2,
    },
  ],
  budgetTotalMinor: null,
  currency: "AUD",
  events: [
    { id: "evt_ceremony", name: "Ceremony" },
    { id: "evt_reception", name: "Reception" },
  ],
  rsvpsClosed: false,
};

const LONG_WORD = "Benachrichtigungseinstellungen".repeat(3).slice(0, 80);

const PER_HEAD = {
  ...SNAPSHOT,
  items: [
    {
      ...item("hall", "Reception venue", 0),
      estimateMinor: null,
      unitPriceMinor: 15_000,
      headcount: { expected: 80, confirmed: 40 },
    },
    item("chapel", "Ceremony venue", 1),
  ],
  payments: [
    ...SNAPSHOT.payments,
    {
      id: "pay_2",
      budgetItemId: "hall",
      label: LONG_WORD,
      amountMinor: 100_000,
      dueAt: null,
      paidAt: null,
      createdAt: 3,
    },
  ],
  events: [...SNAPSHOT.events, { id: "evt_long", name: LONG_WORD }],
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const settle = async () => {
  await nextFrame();
  await nextFrame();
};

const row = (name: string) => screen.getByRole("button", { name });
const line = (name: string) => row(name).closest("li")!;

function reveals(li: HTMLElement): HTMLElement[] {
  return [...li.querySelectorAll<HTMLElement>(":scope > div > div > div > div")].filter(
    (el) => getComputedStyle(el).display === "grid",
  );
}
const details = (name: string) => reveals(line(name))[0]!;

function takenHeight(reveal: HTMLElement): number {
  const s = getComputedStyle(reveal);
  return (
    reveal.getBoundingClientRect().height + parseFloat(s.marginTop) + parseFloat(s.marginBottom)
  );
}

function longestTransitionMs(el: HTMLElement): number {
  return Math.max(
    ...getComputedStyle(el)
      .transitionDuration.split(",")
      .map((d) => parseFloat(d) * (d.trim().endsWith("ms") ? 1 : 1000)),
  );
}

interface Frame {
  height: number;
  belowMoved: number;
  panelHasFocus: boolean;
  pending: boolean;
}

const readOpening = (reveal: HTMLElement, below: HTMLElement, belowTop: number): Frame => ({
  height: takenHeight(reveal),
  belowMoved: below.getBoundingClientRect().top - belowTop,
  panelHasFocus: reveal.contains(document.activeElement),
  pending: reveal.getAnimations().some((a) => a.pending),
});

async function sampleOpening(
  toggle: HTMLElement,
  reveal: HTMLElement,
  below: HTMLElement,
): Promise<Frame[]> {
  const belowTop = below.getBoundingClientRect().top;
  const runMs = longestTransitionMs(reveal);
  toggle.focus();
  toggle.click();
  const start = performance.now();
  const frames: Frame[] = [];
  do {
    await nextFrame();
    frames.push(readOpening(reveal, below, belowTop));
  } while (performance.now() - start < runMs + 120 || reveal.getAnimations().length > 0);
  return frames;
}

const PARTS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const PARTWAY_COUNT = 5;

async function openByItsClock(
  toggle: HTMLElement,
  reveal: HTMLElement,
  below: HTMLElement,
): Promise<Frame[]> {
  const belowTop = below.getBoundingClientRect().top;
  toggle.focus();
  toggle.click();
  flush();
  const runs = reveal.getAnimations();
  expect(
    runs.map((run) => (run as CSSTransition).transitionProperty),
    "the opening's transitions",
  ).toContain("grid-template-rows");
  for (const run of runs) run.pause();
  const lasts = Math.max(...runs.map((run) => Number(run.effect!.getComputedTiming().endTime)));
  const frames: Frame[] = [];
  for (const part of PARTS) {
    for (const run of runs) run.currentTime = part * lasts;
    await settle();
    frames.push(readOpening(reveal, below, belowTop));
  }
  for (const run of runs) run.finish();
  await settle();
  frames.push(readOpening(reveal, below, belowTop));
  return frames;
}

async function opened(li: HTMLElement) {
  await settle();
  await vi.waitFor(() => {
    for (const reveal of reveals(li)) expect(reveal.getAnimations(), "a panel opening").toEqual([]);
  });
}

async function mount(snapshot: typeof SNAPSHOT | typeof PER_HEAD = SNAPSHOT) {
  authFetch.mockImplementation(() => Promise.resolve(json(snapshot)));
  setCachedBudget("wed_1", snapshot);
  render(() => (
    <PanelShell>
      <BudgetView weddingId="wed_1" canEdit={true} canManage={true} />
    </PanelShell>
  ));
  await screen.findByText("Ceremony venue");
  await settle();
}

async function mountOpen() {
  await commands.emulateMedia({ reducedMotion: "reduce" });
  await mount(PER_HEAD);
  row("Reception venue").click();
  await settle();
  screen.getByRole("button", { name: "Change the price per head" }).click();
  await settle();
  screen.getByLabelText("Only these events").click();
  await opened(line("Reception venue"));
}

const rect = (el: Element) => el.getBoundingClientRect();

function clipsRound(el: Element): Element[] {
  const clips: Element[] = [];
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") clips.push(a);
  }
  return clips;
}

function paddingEdge(el: Element) {
  const r = rect(el);
  const s = getComputedStyle(el);
  return {
    top: r.top + parseFloat(s.borderTopWidth),
    bottom: r.bottom - parseFloat(s.borderBottomWidth),
    left: r.left + parseFloat(s.borderLeftWidth),
    right: r.right - parseFloat(s.borderRightWidth),
  };
}

beforeEach(async () => {
  await page.viewport(700, 900);
  document.documentElement.style.setProperty("--motion-scale", String(MOTION_SCALE));
});

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetBudgetCache();
  document.documentElement.style.removeProperty("--motion-scale");
  await commands.emulateMedia({ colorScheme: "no-preference", reducedMotion: "no-preference" });
});

describe("an item's details under its row, as they open", () => {
  it("grow from nothing and move the next line with them", async () => {
    await mount();
    const toggle = row("Reception venue");
    const reveal = details("Reception venue");
    expect(takenHeight(reveal)).toBe(0);

    const frames = await openByItsClock(toggle, reveal, line("Ceremony venue"));
    const full = frames.at(-1)!.height;
    const heights = frames.map((f) => f.height.toFixed(1)).join(", ");

    expect(full, "open height").toBeGreaterThan(200);
    expect(frames[0]!.height, `at the start, of ${heights}`).toBeLessThan(0.5);
    for (const [i, f] of frames.slice(1, 1 + PARTWAY_COUNT).entries()) {
      expect(f.height, `partway ${i}, of ${heights}`).toBeGreaterThan(frames[i]!.height + 0.5);
      expect(f.height, `partway ${i}, of ${heights}`).toBeLessThan(full - 0.5);
    }
    frames.slice(1).forEach((f, i) => {
      expect(f.height, `step ${i + 1} of ${heights}`).toBeGreaterThanOrEqual(
        frames[i]!.height - 0.01,
      );
    });
    for (const [i, f] of frames.entries()) {
      expect(f.belowMoved, `next line at step ${i}`).toBeCloseTo(f.height, 0);
      expect(f.panelHasFocus, `focus inside the details at step ${i}`).toBe(false);
    }
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("close on the next frame and put the next line back", async () => {
    await mount();
    const below = line("Ceremony venue");
    const belowTop = below.getBoundingClientRect().top;
    const toggle = row("Reception venue");
    const reveal = details("Reception venue");
    await sampleOpening(toggle, reveal, below);
    expect(takenHeight(reveal)).toBeGreaterThan(200);
    toggle.click();
    await nextFrame();
    expect(takenHeight(reveal)).toBe(0);
    expect(below.getBoundingClientRect().top).toBeCloseTo(belowTop, 1);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("open at full height on the first frame when reduced motion is asked for", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await mount();
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches, "reduced motion asked for").toBe(
      true,
    );
    const frames = await sampleOpening(
      row("Reception venue"),
      details("Reception venue"),
      line("Ceremony venue"),
    );
    const heights = frames
      .map((f) => `${f.height.toFixed(1)}${f.pending ? " (not started)" : ""}`)
      .join(", ");
    const first = frames.findIndex((f) => !f.pending);
    expect(first, `a frame with the opening started, of ${heights}`).toBeGreaterThanOrEqual(0);
    for (const f of frames.slice(0, first)) {
      expect(f.height, `a frame before the start, of ${heights}`).toBe(0);
    }
    expect(frames[first]!.height, `first frame of ${heights}`).toBeGreaterThan(200);
    expect(frames[first]!.height, `first frame of ${heights}`).toBeCloseTo(
      frames.at(-1)!.height,
      1,
    );
  });
});

describe("an item's details, open", () => {
  for (const [width, height, where] of [
    [1280, 900, "beside the list"],
    [390, 844, "under the row"],
  ] as const) {
    it(`keep every control's focus ring whole ${where}, at ${width}px`, async () => {
      await page.viewport(width, height);
      const root = getComputedStyle(document.documentElement);
      const ring =
        parseFloat(root.getPropertyValue("--focus-ring-width")) +
        parseFloat(root.getPropertyValue("--focus-ring-offset"));
      expect(ring).toBe(4);
      await mountOpen();
      const beside = screen.getByLabelText("Notes").closest("aside") !== null;
      expect(beside).toBe(where === "beside the list");
      const holder = screen.getByLabelText("Notes").closest("aside, li")!;
      const controls = [
        ...holder.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]"),
      ].filter((el) => el.getClientRects().length > 0 && !el.hasAttribute("data-pick"));
      expect(controls.length, "controls").toBeGreaterThan(12);
      for (const el of controls) {
        const box = rect(el);
        const what = el.getAttribute("aria-label") ?? el.id ?? el.textContent?.trim();
        for (const clip of clipsRound(el)) {
          const edge = paddingEdge(clip);
          expect(box.left - ring, `${what} left`).toBeGreaterThanOrEqual(edge.left - 0.5);
          expect(box.right + ring, `${what} right`).toBeLessThanOrEqual(edge.right + 0.5);
          if (clip.scrollHeight > clip.clientHeight) continue;
          expect(box.top - ring, `${what} top`).toBeGreaterThanOrEqual(edge.top - 0.5);
          expect(box.bottom + ring, `${what} bottom`).toBeLessThanOrEqual(edge.bottom + 0.5);
        }
      }
    });
  }

  it("wrap a long unbroken payment label and event name at 390px", async () => {
    await page.viewport(390, 844);
    await mountOpen();
    const paymentText = screen
      .getByRole("checkbox", { name: `${LONG_WORD} paid` })
      .closest("[data-payment]")!
      .querySelector<HTMLElement>("span.flex-1")!;
    const eventText = screen.getByText(LONG_WORD, { selector: "label *" }).parentElement!;
    const edge = rect(details("Reception venue").firstElementChild!).right + 0.5;
    for (const [what, text] of [
      ["payment label", paymentText],
      ["event name", eventText],
    ] as const) {
      expect(text.textContent).toContain(LONG_WORD);
      expect(text.scrollWidth, `${what} runs past its box`).toBeLessThanOrEqual(text.clientWidth);
      expect(rect(text).right, `${what} past the details`).toBeLessThanOrEqual(edge);
    }
  });
});
