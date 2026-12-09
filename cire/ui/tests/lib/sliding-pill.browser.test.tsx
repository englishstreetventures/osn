import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";

import SegmentedTabs, { type SegmentedItem } from "../../src/segmented-tabs";

import hostCss from "../../../host/src/styles/global.css?raw";
import "../test-support/tailwind.css";

type MediaPreference = { reducedMotion?: "reduce" | "no-preference" };
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  await emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
});

function token(name: string, kind: "linear" | "cubic-bezier"): string {
  const found = new RegExp(`${name}:\\s*(${kind}\\([^)]*\\))`).exec(hostCss);
  if (!found) throw new Error(`no ${kind} ${name} in cire/host/src/styles/global.css`);
  return found[1]!.replace(/\s+/g, " ");
}

const CLOCK = "1600ms";
const portal = (glide: "linear" | "cubic-bezier"): JSX.CSSProperties => ({
  "--dur-base": CLOCK,
  "--dur-slow": CLOCK,
  "--ease-out": token("--ease-out", "cubic-bezier"),
  "--ease-spring": token("--ease-spring", "linear"),
  "--ease-glide": token("--ease-glide", glide),
});

const FIVE: SegmentedItem<string>[] = [
  { value: "hero", label: "Hero" },
  { value: "story", label: "Our story" },
  { value: "welcome", label: "Welcome" },
  { value: "events", label: "Events" },
  { value: "closing", label: "Closing" },
];

function Strip(props: { initial: string; style: JSX.CSSProperties }) {
  const [value, setValue] = createSignal(props.initial);
  return (
    <div class="bg-ui-ground p-4" style={props.style}>
      <SegmentedTabs
        items={FIVE}
        value={value()}
        onChange={setValue}
        label="Sections"
        semantics="tabs"
      />
    </div>
  );
}

const glass = () => document.querySelector<HTMLElement>("[data-segmented-glass]")!;
const tab = (name: string) => screen.getByRole("tab", { name });

interface Box {
  x: number;
  width: number;
  height: number;
}

function boxOf(el: HTMLElement): Box {
  const track = glass().parentElement!.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { x: r.left - track.left, width: r.width, height: r.height };
}

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

async function film(ms: number): Promise<Box[]> {
  const frames: Box[] = [];
  const start = await frame();
  for (let now = start; now - start < ms; now = await frame()) frames.push(boxOf(glass()));
  return frames;
}

const RUN = 1900;

const MIN_SIZE_CHANGE = 8;

async function placed() {
  await frame();
  await frame();
}

function overshoot(frames: Box[], from: number, to: number): number {
  const travel = to - from;
  return Math.max(...frames.map((f) => ((f.x - to) * Math.sign(travel)) / Math.abs(travel)));
}

describe("the glass's place", () => {
  for (const glide of ["linear", "cubic-bezier"] as const) {
    it(`springs under 4% past the choice, and settles on it, on the ${glide} curve`, async () => {
      render(() => <Strip initial="hero" style={portal(glide)} />);
      await placed();
      const from = boxOf(glass()).x;
      tab("Closing").click();
      const frames = await film(RUN);
      const to = boxOf(tab("Closing")).x;
      const past = overshoot(frames, from, to);
      expect(past).toBeLessThan(0.04);
      expect(past).toBeGreaterThan(0.01);
      expect(Math.abs(frames.at(-1)!.x - to)).toBeLessThan(0.5);
    });
  }
});

function sizeOvershoot(frames: Box[], low: number, high: number): number {
  const widths = frames.map((f) => f.width);
  return Math.max(Math.max(...widths) - high, low - Math.min(...widths)) / (high - low);
}

describe("the glass's size", () => {
  for (const [from, to] of [
    ["Hero", "Our story"],
    ["Our story", "Hero"],
  ] as const) {
    it(`never passes the choice's, ${from} to ${to}`, async () => {
      const initial = FIVE.find((item) => item.label === from)!.value;
      render(() => <Strip initial={initial} style={portal("linear")} />);
      await placed();
      const start = boxOf(glass());
      tab(to).click();
      const frames = await film(RUN);
      const end = boxOf(tab(to));
      const [low, high] = [Math.min(start.width, end.width), Math.max(start.width, end.width)];
      expect(high - low).toBeGreaterThan(MIN_SIZE_CHANGE);
      expect(sizeOvershoot(frames, low, high)).toBeLessThan(0.005);
      for (const f of frames) expect(Math.abs(f.height - end.height)).toBeLessThan(0.5);
    });
  }
});

describe("a second tap mid-move", () => {
  it("picks up from where the glass is, with no jump", async () => {
    render(() => <Strip initial="hero" style={portal("linear")} />);
    await placed();
    tab("Closing").click();
    const before = await film(500);
    const last = boxOf(glass());
    tab("Our story").click();
    const first = boxOf(glass());
    expect(last.x).not.toBe(before[0]!.x);
    expect(Math.abs(first.x - last.x)).toBeLessThan(1);
    expect(Math.abs(first.width - last.width)).toBeLessThan(1);
    const steps = before.slice(1).map((f, i) => Math.abs(f.x - before[i]!.x));
    const next = boxOf(glass());
    await frame();
    expect(Math.abs(boxOf(glass()).x - next.x)).toBeLessThanOrEqual(Math.max(...steps) + 0.5);
    await film(RUN);
    expect(Math.abs(boxOf(glass()).x - boxOf(tab("Our story")).x)).toBeLessThan(0.5);
  });
});

describe("a reader who turned motion down", () => {
  it("sees the glass on the choice at once", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    render(() => <Strip initial="hero" style={portal("linear")} />);
    await placed();
    tab("Closing").click();
    await frame();
    const to = boxOf(tab("Closing"));
    const now = boxOf(glass());
    expect(Math.abs(now.x - to.x)).toBeLessThan(0.5);
    expect(Math.abs(now.width - to.width)).toBeLessThan(0.5);
  });
});
