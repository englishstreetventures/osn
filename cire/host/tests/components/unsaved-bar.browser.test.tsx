import { cleanup, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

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

import EventsEditor from "../../src/components/EventsEditor";
import GuestsEditor from "../../src/components/GuestsEditor";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";

const EVENT = {
  id: "evt_1",
  name: "Ceremony",
  slug: "ceremony",
  sortOrder: 0,
  startAt: "2026-11-14T15:00:00+11:00",
  endAt: "2026-11-14T16:00:00+11:00",
  timezone: "Australia/Sydney",
  venueName: "The Glasshouse",
  address: "124 Sample Avenue, Exampleville NSW 2001",
  description: "",
  runOfShow: [],
  gettingThere: null,
  childrenPolicy: "adults_only",
  plusOnePolicy: "welcome",
  guestPolicyNote: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const EIGHT_EVENTS = Array.from({ length: 8 }, (_, i) => ({
  ...EVENT,
  id: `evt_${i + 1}`,
  name: `Event ${i + 1}`,
  slug: `event-${i + 1}`,
  sortOrder: i,
}));

const EDITORS = [
  {
    name: "the events editor",
    slug: "events",
    mount: () => render(() => <EventsEditor weddingId="wed_1" />),
    edit: "Add event",
    async makeLongAndDirty() {
      routeLoads(EIGHT_EVENTS);
      render(() => <EventsEditor weddingId="wed_1" />);
      (await editControl("Add event")).click();
      (await screen.findByRole("button", { name: "Close" })).click();
      await vi.waitFor(() => {
        if (screen.queryByRole("dialog")) throw new Error("the drawer is still open");
      });
    },
  },
  {
    name: "the guests editor",
    slug: "guests",
    mount: () => render(() => <GuestsEditor weddingId="wed_1" />),
    edit: "Add household",
    async makeLongAndDirty() {
      routeLoads();
      render(() => <GuestsEditor weddingId="wed_1" />);
      for (let i = 0; i < 6; i++) (await editControl("Add household")).click();
    },
  },
] as const;

function routeLoads(events: readonly (typeof EVENT)[] = [EVENT]) {
  authFetch.mockImplementation(async (url: unknown) => {
    const u = String(url);
    if (u.endsWith("/changes/head")) return json({ revision: "rev_1" });
    if (u.endsWith("/events")) return json(events);
    if (u.endsWith("/guests")) return json([]);
    if (u.endsWith("/households")) return json([]);
    return json({});
  });
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const SHOTS = "../../../../e2e-artifacts/cire-host/unsaved-bar";

const FOCUSABLE =
  "button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex]:not([tabindex='-1'])";

const discard = () => screen.queryByRole("button", { name: "Discard changes", hidden: true });

function findBar(): HTMLElement {
  for (let el: HTMLElement | null = discard(); el; el = el.parentElement) {
    if (getComputedStyle(el).position === "fixed") return el;
  }
  throw new Error("no fixed bar round Discard changes");
}

async function editControl(name: string) {
  const [first] = await screen.findAllByRole("button", { name });
  return first!;
}

const drop = (bar: HTMLElement) => bar.getBoundingClientRect().bottom - window.innerHeight;

const AFTER_END = 6;

const MOST_FRAMES = 600;

async function editAndWatch(edit: HTMLElement) {
  edit.click();
  flush();
  const el = findBar();
  const height = el.getBoundingClientRect().height;
  const span = Math.max(
    0,
    ...el.getAnimations().map((a) => Number(a.effect?.getComputedTiming().endTime)),
  );
  const drops: number[] = [];
  let ended = -1;
  while (ended < 0 || drops.length < ended + AFTER_END) {
    if (drops.length >= MOST_FRAMES) throw new Error("the bar's transition never ended");
    await nextFrame();
    if (ended < 0 && el.getAnimations().length === 0) ended = drops.length;
    drops.push(drop(el));
  }
  return { bar: el, height, drops, ended, span };
}

function slowMotion() {
  const root = document.documentElement.style;
  root.setProperty("--motion-scale", "3");
  onTestFinished(() => {
    root.removeProperty("--motion-scale");
  });
}

afterEach(async () => {
  cleanup();
  window.scrollTo(0, 0);
  __resetEventsCache();
  __resetGuestsCache();
  __resetHouseholdsCache();
  authFetch.mockReset();
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe.each(EDITORS)("the unsaved-changes bar in $name", (editor) => {
  it("rises from the window's foot by its own height, and comes to rest", async () => {
    slowMotion();
    await page.viewport(1280, 800);
    routeLoads();
    editor.mount();
    const edit = await editControl(editor.edit);

    const { bar, height, drops } = await editAndWatch(edit);
    expect(height).toBeGreaterThan(30);
    expect(drops[0]).toBeGreaterThan(height / 2);
    expect(drops[0]).toBeLessThanOrEqual(height + 0.5);
    expect(drops.filter((d) => d > 1 && d < height - 1).length).toBeGreaterThan(2);
    for (let i = 1; i < drops.length; i++) {
      expect(drops[i]).toBeLessThanOrEqual(drops[i - 1]! + 0.5);
    }
    expect(drops.at(-1)).toBeCloseTo(0, 0);
    expect(getComputedStyle(bar).translate).toBe("none");
  });

  it("goes at once when the edits are discarded", async () => {
    await page.viewport(1280, 800);
    routeLoads();
    editor.mount();
    const edit = await editControl(editor.edit);
    edit.click();
    flush();
    const shown = findBar();

    discard()!.click();
    flush();
    expect(shown.isConnected).toBe(false);
    await nextFrame();
    expect(discard()).toBeNull();
  });

  it("comes to rest under reduced motion on no frame partway", async () => {
    slowMotion();
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await page.viewport(390, 844);
    routeLoads();
    editor.mount();
    const edit = await editControl(editor.edit);

    const { height, drops, ended, span } = await editAndWatch(edit);
    expect(drops.filter((d) => d > 1 && d < height - 1)).toEqual([]);
    expect(span).toBeLessThan(1);
    const rest = drops.findIndex((d) => Math.abs(d) < 0.5);
    expect(rest).toBeGreaterThanOrEqual(0);
    expect(rest).toBeLessThanOrEqual(ended);
    for (const d of drops.slice(rest)) expect(d).toBeCloseTo(0, 0);
  });

  it("keeps a control Tab reaches at the window's foot above it, on a phone", async () => {
    await page.viewport(390, 844);
    await editor.makeLongAndDirty();
    const bar = findBar();
    await Promise.all(bar.getAnimations().map((a) => a.finished));

    window.scrollTo(0, 0);
    await nextFrame();
    const controls = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !bar.contains(el) && el.checkVisibility(),
    );
    const at = controls.findIndex((el) => el.getBoundingClientRect().top > window.innerHeight);
    expect(at).toBeGreaterThan(0);
    const target = controls[at]!;
    window.scrollTo(
      0,
      window.scrollY + target.getBoundingClientRect().bottom - (window.innerHeight - 10),
    );
    await nextFrame();
    expect(target.getBoundingClientRect().bottom).toBeGreaterThan(bar.getBoundingClientRect().top);

    controls[at - 1]!.focus({ preventScroll: true });
    await userEvent.tab();
    await nextFrame();
    await nextFrame();
    expect(document.activeElement).toBe(target);
    const barBox = bar.getBoundingClientRect();
    expect(target.getBoundingClientRect().bottom).toBeLessThanOrEqual(barBox.top + 0.5);
    expect(parseFloat(getComputedStyle(target).scrollMarginBottom)).toBeCloseTo(
      barBox.height + 8,
      1,
    );
    await page.screenshot({ path: `${SHOTS}/${editor.slug}-tab-at-foot-390.png` });
  });
});
