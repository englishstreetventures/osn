import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import { GildedWave, holdGilded, releaseGilded } from "../src/gilded/gilded";
import { maskAt, WAVE, waveAt } from "../src/gilded/wave";

type MediaPreference = { reducedMotion?: "reduce" | "no-preference" };
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

const root = document.documentElement;
const MASK = "--cire-gilded-mask";
const DUR = "--cire-gilded-dur";

let frame: HTMLElement;
let source: HTMLButtonElement;
let wave: GildedWave;
let handovers: boolean[];
let finishes: boolean[];
const extra: Element[] = [];

const mask = () => root.style.getPropertyValue(MASK);
const overlayCanvas = () => document.querySelector("canvas[data-gilded-fx]");

function expectCleared() {
  expect(root.classList.contains("cire-gilded")).toBe(false);
  expect(mask()).toBe("");
  expect(root.style.getPropertyValue(DUR)).toBe("");
  expect(frame.style.viewTransitionName).toBe("");
  const canvas = overlayCanvas() as HTMLCanvasElement | null;
  expect(canvas?.style.viewTransitionName ?? "").toBe("");
}

function flip(revealed: boolean) {
  wave.update({
    revealed,
    source,
    onHandover: (r) => handovers.push(r),
    onFinish: (r) => finishes.push(r),
  });
}

beforeEach(() => {
  document.body.style.margin = "0";
  source = document.createElement("button");
  source.textContent = "Preview";
  source.style.cssText = "position:fixed;top:64px;right:16px;height:28px;width:88px";
  frame = document.createElement("section");
  frame.hidden = true;
  frame.style.cssText =
    "position:fixed;top:120px;left:0;right:0;bottom:0;z-index:30;background:#f3ecdf;overflow:auto";
  frame.textContent = "The invite";
  document.body.append(source, frame);
  handovers = [];
  finishes = [];
  wave = new GildedWave(frame);
  flip(false);
});

afterEach(async () => {
  releaseGilded();
  wave.destroy();
  frame.remove();
  source.remove();
  for (const el of extra.splice(0)) el.remove();
  vi.restoreAllMocks();
  await emulateMedia({ reducedMotion: "no-preference" });
});

describe("GildedWave", () => {
  it("swaps with a fade on the panel-swap step where there is no startViewTransition", async () => {
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
    try {
      flip(true);
      expect(frame.hidden).toBe(false);
      const fades = frame.getAnimations();
      expect(fades).toHaveLength(1);
      expect(fades[0]!.effect?.getComputedTiming().duration).toBe(200);
      await vi.waitFor(() => expect(finishes).toEqual([true]));
      expect(handovers).toEqual([true]);
      expect(wave.debug.mode).toBeNull();

      flip(false);
      await vi.waitFor(() => expect(finishes).toEqual([true, false]));
      expect(frame.hidden).toBe(true);
    } finally {
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    }
  });

  it("still swaps and clears its names and variables when the transition's ready rejects", async () => {
    const decoy = document.createElement("div");
    decoy.style.cssText = "view-transition-name:cire-gilded-frame;width:10px;height:10px";
    document.body.append(decoy);
    extra.push(decoy);

    flip(true);
    await vi.waitFor(() => expect(finishes).toEqual([true]), { timeout: 5000 });
    expect(frame.hidden).toBe(false);
    expect(handovers).toEqual([true]);
    expectCleared();
  });

  it("runs the transition with its mask and no canvas where there is no WebGL 2", async () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (type === "webgl2") return null;
      return (getContext as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext);

    await holdGilded(0.3);
    flip(true);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(root.classList.contains("cire-gilded")).toBe(true);
    expect(frame.style.viewTransitionName).toBe("cire-gilded-frame");
    expect(wave.debug.overlay).toBe(false);
    expect(overlayCanvas()).toBeNull();

    releaseGilded();
    await vi.waitFor(() => expect(finishes).toEqual([true]));
    expect(frame.hidden).toBe(false);
    expectCleared();
  });

  it("crossfades and starts no transition under reduced motion", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    const start = vi.spyOn(document, "startViewTransition");

    flip(true);
    expect(start).not.toHaveBeenCalled();
    expect(frame.hidden).toBe(false);
    expect(frame.getAnimations()).toHaveLength(1);
    await vi.waitFor(() => expect(finishes).toEqual([true]));
    expect(handovers).toEqual([true]);
    expect(overlayCanvas()).toBeNull();
  });

  it("runs the transition without its overlay when the shader does not compile", async () => {
    vi.spyOn(WebGL2RenderingContext.prototype, "getShaderParameter").mockReturnValue(false);

    await holdGilded(0.3);
    flip(true);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(wave.debug.overlay).toBe(false);
    expect(overlayCanvas()).toBeNull();

    releaseGilded();
    await vi.waitFor(() => expect(finishes).toEqual([true]));
    expect(frame.hidden).toBe(false);
    expectCleared();
  });

  it("clears its class, variables and names when another transition skips it", async () => {
    await holdGilded(0.3);
    flip(true);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(root.classList.contains("cire-gilded")).toBe(true);

    const other = document.startViewTransition(() => {});
    await other.finished;
    await vi.waitFor(() => expect(handovers).toEqual([true]));
    expect(frame.hidden).toBe(false);
    expectCleared();

    releaseGilded();
    await vi.waitFor(() => expect(finishes).toEqual([true]));
  });

  it("cuts the mask on the front the overlay draws, from the same function", async () => {
    const p = 0.45;
    await holdGilded(p);
    flip(true);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(wave.debug.overlay).toBe(true);
    await page.screenshot();

    const stage = wave.debug.stage!;
    const front = waveAt(stage, p);
    const cut = maskAt(stage, p);
    const parsed =
      /circle at ([\d.-]+)px ([\d.-]+)px, #000 ([\d.]+)px, transparent ([\d.]+)px/.exec(mask());
    expect(parsed).not.toBeNull();
    const [, x, y, inner, outer] = parsed!.map(Number);
    const from = source.getBoundingClientRect();
    const box = frame.getBoundingClientRect();
    expect(x).toBeCloseTo(from.left + from.width / 2 - box.left, 0);
    expect(y).toBeCloseTo(from.top + from.height / 2 - box.top, 0);
    expect(inner! * stage.dpr + cut.inner).toBeCloseTo(front.radius, 0);
    expect(outer! * stage.dpr - cut.outer).toBeCloseTo(front.radius, 0);
    expect(cut.inner).toBeLessThan(0.05 * front.reach);
    expect(cut.outer).toBeLessThan(0.06 * front.reach);
  });

  it("leans to where it is told the source was pressed, however long ago, and else to a recent press", async () => {
    const box = source.getBoundingClientRect();
    const pressAt = (clientX: number) =>
      source.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX }));
    const tiltOf = async (pressedX?: number | null) => {
      await holdGilded(0.3);
      wave.update({ revealed: true, source, pressedX });
      const { tilt } = wave.debug.stage!;
      wave.destroy();
      releaseGilded();
      wave = new GildedWave(frame);
      flip(false);
      return tilt;
    };
    pressAt(box.right - 6);
    expect(await tiltOf(box.left + 6)).toBeLessThan(-0.2);
    pressAt(box.right - 6);
    expect(await tiltOf(null)).toBe(0);
    pressAt(box.right - 6);
    expect(await tiltOf()).toBeGreaterThan(0.2);
    pressAt(box.right - 6);
    const later = performance.now() + 2_001;
    vi.spyOn(performance, "now").mockReturnValue(later);
    expect(await tiltOf()).toBe(0);
  });

  it("ends a run whose frames stop, by its deadline", async () => {
    const asked = new Promise<void>((resolve) => {
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => {
        resolve();
        return 0;
      });
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      flip(true);
      await asked;
      expect(wave.debug.mode).toBe("wave");
      vi.advanceTimersByTime(50);

      vi.advanceTimersByTime(WAVE.duration * 1000);
      expect(finishes).toEqual([]);
      expect(wave.debug.mode).toBe("wave");

      vi.advanceTimersByTime(2500);
      expect(finishes).toEqual([true]);
      expect(wave.debug.mode).toBeNull();
      expect(frame.hidden).toBe(false);
      expectCleared();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GildedWave's onSwap", () => {
  let events: string[];
  let atMutation: string[];
  let watching: MutationObserver;

  const swap = (revealed: boolean) =>
    wave.update({
      revealed,
      source,
      onSwap: (r) => events.push(`swap ${r}, hidden ${frame.hidden}`),
      onHandover: (r) => events.push(`handover ${r}`),
      onFinish: (r) => events.push(`finish ${r}`),
    });

  beforeEach(() => {
    events = [];
    atMutation = [];
    let hidden = frame.hidden;
    watching = new MutationObserver(() => {
      if (frame.hidden === hidden) return;
      hidden = frame.hidden;
      atMutation.push(events.at(-1) ?? "nothing");
    });
    watching.observe(frame, { attributeFilter: ["hidden"] });
  });

  afterEach(() => watching.disconnect());

  it("says nothing when the frame is first placed, shown or hidden", () => {
    for (const revealed of [true, false]) {
      const placed = document.createElement("section");
      const onSwap = vi.fn();
      const first = new GildedWave(placed);
      first.update({ revealed, onSwap });
      expect(placed.hidden).toBe(!revealed);
      expect(onSwap).not.toHaveBeenCalled();
      first.destroy();
    }
  });

  it("comes once a wave, in the turn the frame shows or hides, ahead of the handover", async () => {
    swap(true);
    await vi.waitFor(() => expect(events.at(-1)).toBe("finish true"), { timeout: 5000 });
    expect(events).toEqual(["swap true, hidden false", "handover true", "finish true"]);
    expect(atMutation).toEqual(["swap true, hidden false"]);

    events.length = 0;
    atMutation.length = 0;
    swap(false);
    await vi.waitFor(() => expect(events.at(-1)).toBe("finish false"), { timeout: 5000 });
    expect(events).toEqual(["swap false, hidden true", "handover false", "finish false"]);
    expect(atMutation).toEqual(["swap false, hidden true"]);
  });

  it("comes as a fade in begins and as a fade out ends, when the frame shows and hides", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    swap(true);
    expect(events).toEqual(["swap true, hidden false"]);
    await vi.waitFor(() => expect(events.at(-1)).toBe("finish true"));
    expect(events).toEqual(["swap true, hidden false", "handover true", "finish true"]);

    events.length = 0;
    swap(false);
    expect(events).toEqual([]);
    await vi.waitFor(() => expect(events.at(-1)).toBe("finish false"));
    expect(events).toEqual(["swap false, hidden true", "handover false", "finish false"]);
  });

  const startAt = (revealed: boolean) => {
    wave.destroy();
    wave = new GildedWave(frame);
    swap(revealed);
    expect(events).toEqual([]);
  };
  const whole = (to: boolean) => [`swap ${to}, hidden ${!to}`, `handover ${to}`, `finish ${to}`];

  it.each([true, false])("comes for each side of a fade to %s turned back part-way", async (to) => {
    await emulateMedia({ reducedMotion: "reduce" });
    startAt(!to);
    swap(to);
    expect(wave.debug.mode).toBe("fade");
    swap(!to);
    await vi.waitFor(() => expect(events.at(-1)).toBe(`finish ${!to}`));
    expect(events).toEqual([...whole(to), ...whole(!to)]);
    expect(frame.hidden).toBe(to);
  });

  it.each([true, false])("comes for each side of a wave to %s turned back part-way", async (to) => {
    startAt(!to);
    await holdGilded(0.3);
    swap(to);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(events).toEqual([`swap ${to}, hidden ${!to}`]);
    swap(!to);
    await vi.waitFor(() => expect(frame.hidden).toBe(to));
    releaseGilded();
    await vi.waitFor(() => expect(events.at(-1)).toBe(`finish ${!to}`));
    expect(events).toEqual([...whole(to), ...whole(!to)]);
    expect(frame.hidden).toBe(to);
  });

  it("says nothing more once a fade out is destroyed, and leaves the frame hidden", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    startAt(true);
    swap(false);
    const faded = frame.getAnimations()[0]!.finished;
    wave.destroy();
    expect(frame.hidden).toBe(true);
    await expect(faded).rejects.toMatchObject({ name: "AbortError" });
    expect(events).toEqual([]);
  });

  it("says nothing when the wave is destroyed before the frame changes", async () => {
    swap(true);
    wave.destroy();
    expect(frame.hidden).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(events).toEqual([]);
  });
});
