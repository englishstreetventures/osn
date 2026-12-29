import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetEventsCache } from "../../../src/lib/events-store";
import { SEATING_SWAP_CLASS } from "../../../src/lib/seating-swap";
import { renderOrganiserPage } from "../../test-support/organiser-page";
import { NO_BUDGET } from "../../test-support/vendor-budget-server";
import { resetViewCaches } from "../../test-support/view-caches";

const ARTIFACTS = "../../../.vitest/attachments/seating";

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 800 },
  { name: "390", width: 390, height: 844 },
] as const;

const PARTS = {
  event: "cire-seating-event",
  plan: "cire-seating-plan",
  summary: "cire-seating-summary",
  status: "cire-seating-status",
  review: "cire-seating-review",
  unseated: "cire-seating-unseated",
  main: "cire-seating-main",
} as const;

const EVENT = {
  id: "e_rec",
  name: "Reception",
  slug: "reception",
  sortOrder: 0,
  startAt: "2027-03-01T18:00",
  endAt: "",
  timezone: "UTC",
  address: null,
  description: "",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};

const table = (id: string, sortOrder: number) => ({
  id,
  name: id,
  capacity: 8,
  sortOrder,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
});

const guest = (id: string, firstName: string, fields: Record<string, unknown> = {}) => ({
  id,
  firstName,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: null,
  seat: null,
  householdId: null,
  ...fields,
});

const CHART = {
  event: { id: "e_rec", name: "Reception" },
  plans: [
    {
      id: "p1",
      name: "Plan 1",
      selected: true,
      room: { ratio: "3:2", widthCm: null, lengthCm: null },
    },
  ],
  planId: "p1",
  tables: [table("Table 1", 0), table("Table 2", 1)],
  guests: [
    guest("g_ada", "Ada", { tableId: "Table 1", seat: 0 }),
    guest("g_bo", "Bo", { tableId: "Table 1", seat: 1, rsvp: "declined" }),
    guest("g_cy", "Cy"),
    guest("g_dee", "Dee", { rsvp: null }),
  ],
  features: [],
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const LONG_CHART = {
  ...CHART,
  tables: Array.from({ length: 12 }, (_, i) => table(`Table ${i + 1}`, i)),
  guests: Array.from({ length: 36 }, (_, i) =>
    guest(`g_${i}`, `Guest${i}`, i < 26 ? { tableId: `Table ${(i % 12) + 1}` } : {}),
  ),
};

function route(chart: object = CHART) {
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.includes("/seating")) return json(chart);
    if (path.endsWith("/budget")) return json(NO_BUDGET);
    if (path.endsWith("/events")) return json([EVENT]);
    if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
    return json({});
  });
}

async function openList() {
  route();
  const shown = renderOrganiserPage({ module: "seating", sub: "list" });
  await screen.findByRole("button", { name: "Add table" });
  await screen.findByText(/^Needs review/);
  await document.fonts.ready;
  return shown;
}

const floorPlan = () => document.querySelector("[data-floor-frame]");
const tab = (name: "List" | "Floor") => screen.getByRole("tab", { name: new RegExp(name) });
const root = () => document.documentElement;
const part = (name: keyof typeof PARTS) =>
  document.querySelector<HTMLElement>(`[data-seating-part="${name}"]`)!;
const nameOf = (el: Element) => getComputedStyle(el).viewTransitionName;

function resolved(property: "animationDuration" | "animationTimingFunction", token: string) {
  const probe = document.createElement("div");
  probe.style[property] = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

function transitionAnimations() {
  return document
    .getAnimations()
    .filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-"));
}

// WARNING: hold a switch at its first frame before reading it: on a busy machine a click can return after the switch has ended.
function holdNextSwitch() {
  const real = document.startViewTransition.bind(document);
  return vi.spyOn(document, "startViewTransition").mockImplementationOnce((update) => {
    const transition = real(update as () => void);
    const hold = async () => {
      await transition.ready;
      for (const a of transitionAnimations()) a.pause();
    };
    void hold();
    return transition;
  });
}

const pseudo = (selector: string) => getComputedStyle(root(), selector);

function keyframesOf(animations: Animation[], name: string) {
  const group = animations.find(
    (a) => (a.effect as KeyframeEffect).pseudoElement === `::view-transition-group(${name})`,
  );
  return (group!.effect as KeyframeEffect).getKeyframes();
}

function slides(animations: Animation[], name: string): boolean {
  const run = keyframesOf(animations, name);
  return run[0]!.transform !== run.at(-1)!.transform;
}

function shift(animations: Animation[], name: string): [number, number] {
  const run = keyframesOf(animations, name);
  const from = new DOMMatrix(String(run[0]!.transform));
  const to = new DOMMatrix(String(run.at(-1)!.transform));
  return [to.e - from.e, to.f - from.f];
}

async function unhandledRejections(body: () => Promise<void>): Promise<unknown[]> {
  const caught: unknown[] = [];
  const onRejection = (event: PromiseRejectionEvent) => {
    caught.push(event.reason);
    event.preventDefault();
  };
  window.addEventListener("unhandledrejection", onRejection);
  try {
    await body();
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    window.removeEventListener("unhandledrejection", onRejection);
  }
  return caught;
}

// WARNING: load both views first: on a busy machine a cold load takes longer than the tests wait for the page.
beforeAll(async () => {
  await import("../../../src/components/SeatingView");
  await import("../../../src/components/seating/FloorView");
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const a of transitionAnimations()) a.finish();
  resetViewCaches();
  cleanup();
  __resetEventsCache();
  authFetch.mockReset();
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("the List ↔ Floor switch", () => {
  for (const viewport of VIEWPORTS) {
    it(`names the shared parts only while it runs, and times it on the tokens, at ${viewport.name}`, async () => {
      await page.viewport(viewport.width, viewport.height);
      await openList();
      const bar = document.querySelector("[data-view-bar]")!;
      const tabBar = document.querySelector("nav[data-tab-bar]");
      expect(tabBar !== null).toBe(viewport.width < 600);
      for (const key of Object.keys(PARTS) as (keyof typeof PARTS)[]) {
        expect([key, nameOf(part(key))]).toEqual([key, "none"]);
      }
      expect(nameOf(bar)).toBe("none");

      const start = holdNextSwitch();
      await userEvent.click(tab("Floor"));
      await waitFor(() => expect(start).toHaveBeenCalledOnce());
      const transition = start.mock.results[0]!.value as ViewTransition;
      await transition.ready;

      expect(root().classList.contains(SEATING_SWAP_CLASS)).toBe(true);
      expect(floorPlan(), "the new picture is the room, not the loading row").not.toBeNull();
      for (const [key, name] of Object.entries(PARTS)) {
        expect([key, nameOf(part(key as keyof typeof PARTS))]).toEqual([key, name]);
      }
      expect(nameOf(bar)).toBe("cire-seating-bar");
      expect(tabBar && nameOf(tabBar)).toBe(tabBar ? "cire-seating-tab-bar" : null);

      const baseMs = parseFloat(resolved("animationDuration", "--dur-base")) * 1000;
      const inOut = resolved("animationTimingFunction", "--ease-in-out");
      const out = resolved("animationTimingFunction", "--ease-out");
      const running = transitionAnimations();
      const groups = running.filter((a) =>
        (a.effect as KeyframeEffect).pseudoElement!.startsWith("::view-transition-group("),
      );
      const names = groups.map((a) => (a.effect as KeyframeEffect).pseudoElement);
      for (const name of [...Object.values(PARTS), "root"]) {
        expect(names).toContain(`::view-transition-group(${name})`);
        expect(pseudo(`::view-transition-group(${name})`).animationTimingFunction).toBe(inOut);
      }
      for (const name of ["root", PARTS.unseated, PARTS.event]) {
        for (const side of ["old", "new"]) {
          expect(pseudo(`::view-transition-${side}(${name})`).animationTimingFunction).toBe(out);
        }
      }
      for (const a of running) {
        expect(a.effect!.getComputedTiming().duration).toBe(baseMs);
      }
      const ends = running.map((a) => Number(a.effect!.getComputedTiming().endTime));
      expect(Math.max(...ends)).toBe(baseMs);

      expect(slides(running, PARTS.unseated), "Not seated slides up as the form goes").toBe(true);
      const [rowX, rowY] = shift(running, PARTS.unseated);
      const [mainX, mainY] = shift(running, PARTS.main);
      expect(
        [Math.abs(mainX - rowX) <= 1, Math.abs(mainY - rowY) <= 1],
        "the column beside Not seated moves with it, one row",
      ).toEqual([true, true]);
      expect(slides(running, PARTS.event), "the event picker holds its place").toBe(false);

      for (const name of ["cire-seating-bar", ...(tabBar ? ["cire-seating-tab-bar"] : [])]) {
        expect(pseudo(`::view-transition-old(${name})`).display).toBe("none");
        expect(pseudo(`::view-transition-new(${name})`).animationName).toBe("none");
        expect(pseudo(`::view-transition-group(${name})`).zIndex).toBe("1");
      }

      for (const a of running) {
        a.pause();
        a.currentTime = baseMs / 2;
      }
      await page.screenshot({ path: `${ARTIFACTS}/swap-halfway-${viewport.name}.png` });
      for (const a of running) a.play();

      await transition.finished;
      expect(root().classList.contains(SEATING_SWAP_CLASS)).toBe(false);
      for (const key of Object.keys(PARTS) as (keyof typeof PARTS)[]) {
        expect([key, nameOf(part(key))]).toEqual([key, "none"]);
      }
      expect(nameOf(bar)).toBe("none");
      expect(screen.queryByRole("button", { name: "Add table" })).toBeNull();
    });
  }

  it("starts no switch when List is asked for again before the room is ready", async () => {
    await page.viewport(1280, 800);
    const shell = await openList();
    await userEvent.click(tab("Floor"));
    await waitFor(() => expect(floorPlan()).not.toBeNull());
    await userEvent.click(tab("List"));
    await waitFor(() => expect(floorPlan()).toBeNull());
    await waitFor(() => expect(root().classList.contains(SEATING_SWAP_CLASS)).toBe(false));

    const start = vi.spyOn(document, "startViewTransition");
    for (const view of ["floor", "list"] as const) {
      shell.setSub(view);
      flush();
    }
    await userEvent.click(tab("Floor"));
    await waitFor(() => expect(floorPlan()).not.toBeNull());
    expect(start).toHaveBeenCalledOnce();
  });

  it("starts one switch when Floor, List and Floor are asked for before the room has loaded", async () => {
    await page.viewport(1280, 800);
    const shell = await openList();
    const start = vi.spyOn(document, "startViewTransition");
    for (const view of ["floor", "list", "floor"] as const) {
      shell.setSub(view);
      flush();
    }
    await waitFor(() => expect(floorPlan()).not.toBeNull());
    await waitFor(() => expect(root().classList.contains(SEATING_SWAP_CLASS)).toBe(false));
    expect(start).toHaveBeenCalledOnce();
  });

  it("lands on the last of two quick switches, and the skipped one raises nothing", async () => {
    await page.viewport(1280, 800);
    await openList();
    const start = vi.spyOn(document, "startViewTransition");

    const rejections = await unhandledRejections(async () => {
      await userEvent.click(tab("Floor"));
      await waitFor(() => expect(start).toHaveBeenCalledOnce());
      expect(document.activeElement).toBe(tab("Floor"));
      await userEvent.keyboard("{ArrowLeft}{Enter}");
      expect(tab("List").getAttribute("aria-selected")).toBe("true");
      await waitFor(() => expect(root().classList.contains(SEATING_SWAP_CLASS)).toBe(false));
      await Promise.all(start.mock.results.map((r) => (r.value as ViewTransition).finished));
    });

    expect(rejections).toEqual([]);
    expect(floorPlan()).toBeNull();
    expect(screen.getByRole("button", { name: "Add table" })).toBeTruthy();
  });

  it("lands on List when List is asked for before the Floor change has run", async () => {
    await page.viewport(1280, 800);
    const shell = await openList();
    const real = document.startViewTransition.bind(document);
    const start = vi.spyOn(document, "startViewTransition").mockImplementationOnce((update) => {
      const transition = real(update as () => void);
      shell.setSub("list");
      flush();
      return transition;
    });

    await userEvent.click(tab("Floor"));
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    await (start.mock.results[0]!.value as ViewTransition).finished;

    expect(start).toHaveBeenCalledOnce();
    expect(floorPlan()).toBeNull();
    expect(screen.getByRole("button", { name: "Add table" })).toBeTruthy();
  });
});

describe("the List ↔ Floor switch with no transition", () => {
  it("switches at once under reduced motion", async () => {
    await page.viewport(1280, 800);
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await openList();
    const start = vi.spyOn(document, "startViewTransition");
    const classes: boolean[] = [];
    const watch = new MutationObserver(() =>
      classes.push(root().classList.contains(SEATING_SWAP_CLASS)),
    );
    watch.observe(root(), { attributes: true, attributeFilter: ["class"] });

    await userEvent.click(tab("Floor"));
    await waitFor(() => expect(floorPlan()).not.toBeNull());
    watch.disconnect();

    expect(start).not.toHaveBeenCalled();
    expect(transitionAnimations()).toEqual([]);
    expect(classes).not.toContain(true);
  });

  it("switches at once, with no error, where the browser has no view transitions", async () => {
    await page.viewport(1280, 800);
    await openList();
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      if (!event.message.includes("ResizeObserver loop")) errors.push(event.message);
    };
    window.addEventListener("error", onError);
    try {
      await userEvent.click(tab("Floor"));
      await waitFor(() => expect(floorPlan()).not.toBeNull());
      expect(screen.queryByRole("button", { name: "Add table" })).toBeNull();
    } finally {
      window.removeEventListener("error", onError);
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    }
    expect(errors).toEqual([]);
  });
});

describe("the seating page under the stuck view bar", () => {
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
  };
  const rect = (el: Element) => el.getBoundingClientRect();

  for (const viewport of VIEWPORTS) {
    for (const view of ["list", "floor"] as const) {
      it(`leaves no focused control under the bar, ${view} at ${viewport.name}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        route(LONG_CHART);
        renderOrganiserPage({ module: "seating", sub: view });
        await screen.findByText(/^Needs review/);
        await waitFor(() =>
          expect(
            view === "list" ? screen.queryByRole("button", { name: "Add table" }) : floorPlan(),
          ).not.toBeNull(),
        );
        await document.fonts.ready;
        const room = document.createElement("div");
        room.style.height = "100vh";
        document.body.append(room);
        onTestFinished(() => room.remove());
        const bar = document.querySelector("[data-view-bar]")!;
        const targets = [
          ...document.querySelectorAll<HTMLElement | SVGElement>(
            view === "list"
              ? "[data-seating-part='unseated'] button, section[data-table-id] button"
              : "[data-floor-frame] [role='button']",
          ),
        ];
        window.scrollTo(0, 244);
        await frames();
        const foot = rect(bar).bottom;
        const target = targets.find((t) => rect(t).top > foot + 40);
        expect(target, "a control below the bar").toBeDefined();
        window.scrollTo(0, scrollY + rect(target!).top - (foot - 12));
        await frames();
        expect(rect(target!).top, "the control starts under the bar").toBeLessThan(foot);

        target!.focus();
        await frames();
        expect(document.activeElement).toBe(target);
        expect(rect(target!).top, "the focused control clears the bar").toBeGreaterThanOrEqual(
          rect(bar).bottom - 1,
        );
      });
    }
  }
});
