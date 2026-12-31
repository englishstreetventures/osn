import Disclosure from "@cire/ui/disclosure";
import { AUTO_SIZE_CAP, createAutoSize } from "@cire/ui/lib/auto-size";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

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

import { __resetEventsCache } from "../../src/lib/events-store";
import { renderOrganiserPage } from "../test-support/organiser-page";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

const VIEWPORTS = [
  { name: "1280", width: 1280, height: 800 },
  { name: "390", width: 390, height: 844 },
] as const;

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

const CHART = {
  event: { id: "e_rec", name: "Reception" },
  tables: [
    { id: "t1", name: "Table 1", capacity: 8, sortOrder: 0 },
    { id: "t2", name: "Table 2", capacity: 8, sortOrder: 1 },
  ],
  guests: [],
};

function settleMs(): number {
  const probe = document.createElement("span");
  document.body.append(probe);
  const ms = (token: string) => {
    probe.style.transitionDuration = `var(${token})`;
    return Number.parseFloat(getComputedStyle(probe).transitionDuration) * 1000;
  };
  const total = ms("--dur-slow") + ms("--dur-base") + 100;
  probe.remove();
  return total;
}

interface Frame {
  over: number;
  box: number;
  inlineHeight: string;
}

const PARTS = [0, 0.1, 0.2, 0.4, 0.6];

const readFrame = (frame: HTMLElement, content: HTMLElement, box: Element): Frame => ({
  over: content.getBoundingClientRect().bottom - frame.getBoundingClientRect().bottom,
  box: box.getBoundingClientRect().height,
  inlineHeight: frame.style.height,
});

function sampleFrames(frame: HTMLElement, content: HTMLElement, box: Element) {
  const frames: Frame[] = [];
  let running = true;
  const read = () => {
    if (!running) return;
    frames.push(readFrame(frame, content, box));
    requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
  return {
    frames,
    stop: () => {
      running = false;
    },
  };
}

async function twoFrames(): Promise<void> {
  await nextFrame();
  await nextFrame();
}

// WARNING: `getAnimations()` does not list a `::details-content` transition, so DevTools holds and seeks it.
async function holdTimeline() {
  const session = cdp();
  const started: { id: string; name: string; source?: { delay: number; duration: number } }[] = [];
  const note = (event: { animation: (typeof started)[number] }) => {
    started.push(event.animation);
  };
  onTestFinished(async () => {
    session.off("Animation.animationStarted", note);
    await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await session.send("Animation.disable");
  });
  await session.send("Animation.enable");
  session.on("Animation.animationStarted", note);
  await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
  return {
    started,
    seek: async (currentTime: number) => {
      await session.send("Animation.seekAnimations", {
        animations: started.map((a) => a.id),
        currentTime,
      });
      await twoFrames();
    },
    play: () => session.send("Animation.setPlaybackRate", { playbackRate: 1 }),
  };
}

async function openByItsClock(summary: HTMLElement, read: () => Frame): Promise<Frame[]> {
  const timeline = await holdTimeline();
  timeline.started.length = 0;
  await userEvent.click(summary);
  await vi.waitFor(
    () =>
      expect(
        timeline.started.map((a) => a.name),
        "transitions started by the opening",
      ).toContain("height"),
    { timeout: 10_000 },
  );
  await twoFrames();
  const end = Math.max(
    ...timeline.started.map((a) => (a.source?.delay ?? 0) + (a.source?.duration ?? 0)),
  );
  const readings: Frame[] = [];
  for (const part of PARTS) {
    await timeline.seek(part * end);
    readings.push(read());
  }
  await timeline.seek(end);
  await timeline.play();
  return readings;
}

function expectRising(heights: number[]): void {
  const steps = heights.slice(1).map((h, i) => h - heights[i]!);
  expect(Math.min(...steps), `heights ${heights.join(", ")}`).toBeGreaterThan(0.5);
}

function expectGrowth(from: number, passed: number[], to: number): void {
  expect(passed[0], `at the start, of ${passed.join(", ")}`).toBeCloseTo(from, 0);
  expectRising([...passed, to]);
}

async function settle(): Promise<void> {
  const until = performance.now() + settleMs();
  while (performance.now() < until) await nextFrame();
}

const held = (frame: HTMLElement) => [
  frame.style.height,
  frame.style.overflow,
  frame.style.contain,
];

const lines = () => (
  <>
    <p>Drag a table to move it.</p>
    <p>Tables keep their order on the printed plan.</p>
    <p>A table's number follows its place in the list.</p>
  </>
);

function Framed(props: { onFrame: (el: HTMLElement) => void; children: JSX.Element }) {
  const size = createAutoSize();
  return (
    <div
      ref={(el) => {
        props.onFrame(el);
        size.frame(el);
      }}
      style={{ width: "360px" }}
    >
      <div ref={size.content} class="flow-root">
        {props.children}
      </div>
    </div>
  );
}

afterEach(() => {
  resetViewCaches();
  cleanup();
  __resetEventsCache();
});

describe("a disclosure growing inside the panel's auto-sized frame", () => {
  it("is never cut by the frame in a panel under the cap, and leaves nothing held", async () => {
    let frame!: HTMLElement;
    render(() => (
      <Framed onFrame={(el) => (frame = el)}>
        <p>Two tables.</p>
        <Disclosure summary="Arrange tables">{lines()}</Disclosure>
        <p>Not seated: nobody.</p>
      </Framed>
    ));
    for (let i = 0; i < 5; i++) await nextFrame();
    const content = frame.firstElementChild as HTMLElement;
    const details = frame.querySelector("details")!;
    const closed = details.getBoundingClientRect().height;

    const sampler = sampleFrames(frame, content, details);
    const partway = await openByItsClock(screen.getByText("Arrange tables"), () =>
      readFrame(frame, content, details),
    );
    await settle();
    sampler.stop();

    const open = details.getBoundingClientRect().height;
    expect(content.getBoundingClientRect().height).toBeLessThan(AUTO_SIZE_CAP);
    expectGrowth(
      closed,
      partway.map((f) => f.box),
      open,
    );
    const seen = [...partway, ...sampler.frames];
    expect(seen.filter((f) => f.over > 1)).toEqual([]);
    expect(seen.filter((f) => f.inlineHeight !== "")).toEqual([]);
    expect(held(frame)).toEqual(["", "", ""]);
  });

  it("still moves between two views when one holds a disclosure open", async () => {
    let frame!: HTMLElement;
    const [view, setView] = createSignal<"list" | "guide">("list");
    const [more, setMore] = createSignal(false);
    render(() => (
      <Framed onFrame={(el) => (frame = el)}>
        <Show when={view() === "guide"} fallback={<p>No file chosen.</p>}>
          <Disclosure summary="How to structure your sheet" open>
            <div style={{ height: "100.33px" }} />
          </Disclosure>
          <Show when={more()}>{lines()}</Show>
        </Show>
      </Framed>
    ));
    for (let i = 0; i < 5; i++) await nextFrame();

    async function moves(change: () => void): Promise<void> {
      const before = frame.getBoundingClientRect().height;
      const passed: number[] = [];
      // WARNING: the frame lets go of its height after 800ms of wall time, so hold and read its transition in the task that starts it.
      const observer = new MutationObserver(() => {
        if (frame.style.height === "") return;
        const run = frame
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === "height");
        if (!run) return;
        observer.disconnect();
        run.pause();
        const lasts = Number(run.effect!.getComputedTiming().duration);
        for (const part of PARTS) {
          run.currentTime = part * lasts;
          passed.push(frame.getBoundingClientRect().height);
        }
        run.finish();
      });
      observer.observe(frame, { attributeFilter: ["style"] });
      change();
      await settle();
      observer.disconnect();
      const after = frame.getBoundingClientRect().height;
      expect(after - before).toBeGreaterThan(20);
      expect(after).toBeLessThan(AUTO_SIZE_CAP);
      expect(passed, "heights the frame passed on its way").toHaveLength(PARTS.length);
      expectGrowth(before, passed, after);
      expect(held(frame)).toEqual(["", "", ""]);
    }

    await moves(() => setView("guide"));
    const details = frame.querySelector("details")!;
    const shown = Number.parseFloat(getComputedStyle(details, "::details-content").height);
    const body = details.lastElementChild!.getBoundingClientRect().height;
    expect(body - shown).toBeGreaterThan(0);
    expect(body - shown).toBeLessThan(0.01);
    await moves(() => setMore(true));
  });
});

describe("Arrange tables in the real module panel", () => {
  beforeAll(async () => {
    await import("../../src/components/SeatingView");
  });

  for (const viewport of VIEWPORTS) {
    it(`grows with the panel's foot uncut and nothing held after, at ${viewport.name}`, async () => {
      await page.viewport(viewport.width, viewport.height);
      authFetch.mockImplementation(async (input: unknown) => {
        const path = String(input).split("?")[0]!;
        if (path.includes("/seating")) return json(CHART);
        if (path.endsWith("/budget")) return json(NO_BUDGET);
        if (path.endsWith("/events")) return json([EVENT]);
        if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
        return json({});
      });

      renderOrganiserPage({ module: "seating", sub: "list" });
      const summary = await screen.findByText("Arrange tables", undefined, { timeout: 10_000 });
      await document.fonts.ready;
      for (let i = 0; i < 5; i++) await nextFrame();
      const frame = document.getElementById("subpanel-seating")!;
      expect(frame.getAttribute("role")).toBe("tabpanel");
      expect(screen.getByRole("tab", { name: /List/ }).getAttribute("aria-selected")).toBe("true");
      const content = frame.firstElementChild as HTMLElement;
      const details = summary.closest("details")!;
      const closed = details.getBoundingClientRect().height;

      await settle();

      const sampler = sampleFrames(frame, content, details);
      const partway = await openByItsClock(summary, () => readFrame(frame, content, details));
      await settle();
      sampler.stop();
      await page.screenshot({
        path: `__screenshots__/ModuleShell.disclosure/arrange-tables-${viewport.name}.png`,
      });

      const open = details.getBoundingClientRect().height;
      expect(details.open).toBe(true);
      expect(open).toBeGreaterThan(closed + 40);
      expectGrowth(
        closed,
        partway.map((f) => f.box),
        open,
      );
      expect([...partway, ...sampler.frames].filter((f) => f.over > 1)).toEqual([]);
      expect(held(frame)).toEqual(["", "", ""]);
    });
  }
});
