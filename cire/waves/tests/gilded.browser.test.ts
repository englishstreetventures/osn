import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import { behind, outlineAt } from "../src/gilded/behind";
import { CLOTH } from "../src/gilded/cloth";
import { readColours } from "../src/gilded/colours";
import { GildedWave, holdGilded, releaseGilded } from "../src/gilded/gilded";
import { createOverlay } from "../src/gilded/overlay";
import { durationOf, maskAt, type Stage, WAVE, waveAt } from "../src/gilded/wave";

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

function watchTimers(): () => Promise<void> {
  const begin = window.setTimeout.bind(window);
  const callOff = window.clearTimeout.bind(window);
  const out = new Set<number>();
  vi.spyOn(window, "setTimeout").mockImplementation(((work: () => void, ms?: number) => {
    const id = begin(() => {
      out.delete(id);
      work();
    }, ms);
    out.add(id);
    return id;
  }) as typeof window.setTimeout);
  vi.spyOn(window, "clearTimeout").mockImplementation((id) => {
    out.delete(id as number);
    callOff(id);
  });
  const frameDrawn = () => new Promise(requestAnimationFrame);
  return async () => {
    do {
      // oxlint-disable-next-line no-await-in-loop
      await frameDrawn().then(frameDrawn);
    } while (out.size > 0);
  };
}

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

describe("a wave from behind its source", () => {
  const FACE = "--cire-gilded-face";
  const PILL = { x: 210, y: 420, half: 70, round: 20 };
  const BEHIND: Stage = {
    W: 800,
    H: 600,
    vTop: 0,
    dpr: 1,
    src: [210, 420],
    tilt: 0,
    ...behind(PILL),
  };
  const launched = (seconds: number) => (WAVE.anticipation + seconds) / durationOf(BEHIND);
  let inside: HTMLButtonElement;

  const leaveFrom = async (at: string, p: number) => {
    inside.style.cssText = `position:absolute;${at};width:180px;height:40px;border:0;border-radius:999px;background:#8a6a2f;color:#8a6a2f`;
    wave.destroy();
    wave = new GildedWave(frame);
    wave.update({ revealed: true, source: inside });
    const boxes = { box: inside.getBoundingClientRect(), edge: frame.getBoundingClientRect() };
    await holdGilded(p);
    wave.update({
      revealed: false,
      source: inside,
      fromBehind: CLOTH,
      onFinish: (r) => finishes.push(r),
    });
    await vi.waitFor(() => expect(mask()).toContain("radial-gradient("));
    return boxes;
  };

  const pixels = async () => {
    const screenful = document.createElement("div");
    screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
    document.body.append(screenful);
    extra.push(screenful);
    const shot = (await page.screenshot({ element: screenful, save: false })) as unknown as string;
    const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const seen = canvas.getContext("2d")!;
    seen.drawImage(picture, 0, 0);
    const scale = picture.width / innerWidth;
    return (x: number, y: number) => [
      ...seen.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data,
    ];
  };
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

  beforeEach(() => {
    inside = document.createElement("button");
    inside.textContent = "Go";
    frame.append(inside);
  });

  it("pulses on every side of the button, which stays whole over it, and is cut by no edge", async () => {
    const { box, edge } = await leaveFrom("left:120px;bottom:12px", 0);
    const still = await pixels();
    await holdGilded(launched(-0.05));
    const now = await pixels();
    const moved = (x: number, y: number) => apart(still(x, y), now(x, y));
    for (let x = box.left + 3; x < box.right - 3; x += 6) {
      expect(moved(x, box.top + 20)).toBeLessThanOrEqual(1);
    }
    const [middle, level] = [box.left + 90, box.top + 20];
    for (const [x, y] of [
      [box.left - 5, level],
      [box.right + 5, level],
      [middle, box.top - 5],
      [middle, box.bottom + 4],
    ] as const) {
      expect(moved(x, y)).toBeGreaterThan(8);
    }
    expect(moved(middle, edge.bottom - 1)).toBeLessThan(6);
  });

  it.each([0.15, 0.3, 0.65, 0.85])(
    "spreads the pulse's colours along the outline: the first is %s of the way round it",
    (share) => {
      const pill = { x: 400, y: 300, half: 140, round: 20 };
      const stage: Stage = { ...BEHIND, ...behind(pill), src: [400, 300] };
      const canvas = document.createElement("canvas");
      const overlay = createOverlay(canvas, CLOTH)!;
      const dark = [0.2, 0, 0];
      const colours = {
        ...readColours(frame, false),
        palette: [1, 0, 0, ...dark, ...dark, ...dark, ...dark],
      };
      const now = {
        ...waveAt(stage, launched(-0.2)),
        gathered: 0,
        t: ((1.38 - share) % 1) / 0.13,
      };
      expect(overlay.isBuilt()).toBe(true);
      overlay.resize(stage);
      overlay.draw(stage, now, colours);
      const gl = canvas.getContext("webgl2")!;
      const px = new Uint8Array(4);
      const front = { x: now.x, y: now.y, half: now.half, round: now.radius };
      const places = Array.from({ length: 200 }, (_, i) => outlineAt(front, i / 200));
      const bright = places.map(({ x, y }) => {
        gl.readPixels(Math.round(x), stage.H - Math.round(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px[0]!;
      });
      const at = places[bright.indexOf(Math.max(...bright))]!;
      const meant = outlineAt(front, share);
      expect(Math.hypot(at.x - meant.x, at.y - meant.y)).toBeLessThan(14);
      overlay.dispose();
    },
  );

  it("draws no line on its front: one soft gradient from the button outward", async () => {
    const { box, edge } = await leaveFrom("left:120px;top:400px", launched(0.05));
    const now = await pixels();
    const ways = [
      [0, -1],
      [-0.6, -0.8],
      [0.6, -0.8],
      [0, 1],
    ] as const;
    for (const [dx, dy] of ways) {
      const pastDust = (r: number) => {
        const [x, y] = [box.left + 90 + dx * r, box.top + 20 + dy * r];
        if (x < edge.left + 10 || x > edge.right - 11 || y > edge.bottom - 11) return null;
        const row = [-9, -6, -3, 0, 3, 6, 9].map((k) => now(x - dy * k, y + dx * k));
        return [0, 1, 2].map((c) => row.map((px) => px[c]!).toSorted((a, b) => a - b)[3]!);
      };
      const from = pastDust(40)!;
      let [ridge, spread] = [0, 0];
      for (let r = 46; r < 340; r++) {
        const [near, here, far] = [pastDust(r - 5), pastDust(r), pastDust(r + 5)];
        if (!near || !here || !far) break;
        const beside = near.map((v, c) => (v + far[c]!) / 2);
        ridge = Math.max(ridge, apart(here, beside));
        spread = Math.max(spread, apart(here, from));
      }
      expect(ridge).toBeLessThan(16);
      expect(spread).toBeGreaterThan(20);
    }
  });

  it("takes its gold with it: the page is clear where the fold has passed, then all over", async () => {
    const { box, edge } = await leaveFrom("left:120px;top:400px", launched(-0.05));
    await holdGilded(launched(1.3));
    const passed = await pixels();
    await holdGilded(1);
    const settled = await pixels();
    const gold = (now: typeof passed, x: number, y: number) => {
      const all = [-8, -4, 0, 4, 8].map((k) => apart(now(x + k, y), [255, 255, 255, 255]));
      return all.toSorted((a, b) => a - b)[2]!;
    };
    expect(gold(passed, box.left + 90, box.top + 20)).toBeLessThan(40);
    expect(gold(passed, edge.left + 20, edge.top + 20)).toBeGreaterThan(80);
    for (const x of [edge.left + 20, edge.right - 20]) {
      for (const y of [edge.top + 20, edge.bottom - 20]) {
        expect(gold(settled, x, y)).toBeLessThan(4);
      }
    }
  });

  it("cuts the frame on that outline as the front leaves, in parts that meet", async () => {
    await leaveFrom("left:120px;top:200px", launched(-0.05));
    expect(mask()).toMatch(
      /^radial-gradient\(circle at [\d.]+px [\d.]+px, transparent 0\.0px, #000 1\.0px\)$/,
    );
    await holdGilded(launched(0.015));
    const [left, strip, right] = mask().split(/, (?=(?:linear|radial)-gradient)/);
    const front = waveAt(wave.debug.stage!, launched(0.015));
    const [, from] = /circle at ([\d.]+)px.* 0 0 \/ \1px 100% no-repeat$/.exec(left!)!;
    const [, start, across] = /\) ([\d.]+)px 0 \/ ([\d.]+)px 100% no-repeat$/.exec(strip!)!;
    const [, to] = /^radial-gradient\(circle at 0px .*\) ([\d.]+)px 0 \//.exec(right!)!;
    expect(Number(start)).toBe(Number(from));
    expect(Number(start) + Number(across)).toBe(Number(to));
    const { dpr } = wave.debug.stage!;
    expect(Number(from) * dpr).toBeCloseTo(front.x - front.half, -0.5);
    expect(Number(to) * dpr).toBeCloseTo(front.x + front.half, -0.5);
    expect(front.half).toBeGreaterThan(20);
  });

  it("leaves nothing on the button or the page once it has gone, and runs with no WebGL 2", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    await leaveFrom("left:120px;top:200px", launched(-0.05));
    const layer = "::view-transition-group(cire-gilded-source)";
    expect(getComputedStyle(root, layer).zIndex).toBe("1");
    expect(root.style.getPropertyValue(FACE)).toBe("1.000");
    releaseGilded();
    await vi.waitFor(() => expect(finishes).toEqual([false]));
    expect(inside.style.viewTransitionName).toBe("");
    expect(root.style.getPropertyValue(FACE)).toBe("");
    expectCleared();
  });

  it("is only for a source in a frame that leaves", async () => {
    await holdGilded(0.1);
    wave.update({ revealed: true, source, fromBehind: CLOTH });
    expect(wave.debug.stage!.pill).toBeUndefined();
    releaseGilded();
    await holdGilded(0.1);
    wave.update({ revealed: false, source, fromBehind: CLOTH });
    expect(wave.debug.stage!.pill).toBeUndefined();
  });

  it("leaves from the middle of the frame, as any other, when its source has no size", async () => {
    inside.style.display = "none";
    wave.update({ revealed: true, source: inside });
    releaseGilded();
    await vi.waitFor(() => expect(wave.debug.mode).toBeNull(), { timeout: 5000 });
    await holdGilded(0.1);
    wave.update({ revealed: false, source: inside, fromBehind: CLOTH });
    expect(wave.debug.stage!.pill).toBeUndefined();
    expect(inside.style.viewTransitionName).toBe("");
  });

  it.each(["its colours are read", "the transition is asked for"])(
    "leaves no class, variable or name when it throws as %s",
    (at) => {
      wave.destroy();
      wave = new GildedWave(frame);
      wave.update({ revealed: true, source: inside });
      if (at === "the transition is asked for") {
        vi.spyOn(document, "startViewTransition").mockImplementation(() => {
          throw new Error("no transition");
        });
      } else {
        const read = window.getComputedStyle.bind(window);
        vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
          if (root.classList.contains("cire-gilded")) throw new Error("no style");
          return read(el, pseudo);
        });
      }
      expect(() => wave.update({ revealed: false, source: inside, fromBehind: CLOTH })).toThrow(
        /^no (?:style|transition)$/,
      );
      expectCleared();
      expect(root.style.getPropertyValue(FACE)).toBe("");
      expect(inside.style.viewTransitionName).toBe("");
      expect((overlayCanvas() as HTMLCanvasElement).style.display).toBe("none");
      expect(wave.debug.mode).toBeNull();
    },
  );
});

describe("the two kinds of wave", () => {
  const CLOTH_ONLY = "halfLen";
  const BAND_ONLY = "barLum";
  let inside: HTMLButtonElement;

  beforeEach(() => {
    inside = document.createElement("button");
    inside.style.cssText = "position:absolute;left:20px;top:20px;width:120px;height:40px";
    frame.append(inside);
  });

  const reveal = async () => {
    await holdGilded(0.3);
    wave.update({ revealed: true, source, onFinish: (r) => finishes.push(r) });
    await vi.waitFor(() => expect(mask()).toContain("radial-gradient("));
    const drawn = wave.debug.overlay;
    releaseGilded();
    await vi.waitFor(() => expect(finishes).toEqual([true]));
    return drawn;
  };
  const leave = async () => {
    await holdGilded(0.3);
    wave.update({ revealed: false, source: inside, fromBehind: CLOTH });
    await vi.waitFor(() => expect(mask()).toContain("radial-gradient("));
    return wave.debug.overlay;
  };
  const sources = () => {
    const set = vi.spyOn(WebGL2RenderingContext.prototype, "shaderSource");
    return () => {
      const all = set.mock.calls.map(([, text]) => text).join("\n");
      return { band: all.includes(BAND_ONLY), cloth: all.includes(CLOTH_ONLY) };
    };
  };

  it("each compile their own shader, as they are first run", async () => {
    const compiled = sources();
    await reveal();
    expect(compiled()).toEqual({ band: true, cloth: false });
    await leave();
    expect(compiled()).toEqual({ band: true, cloth: true });
  });

  it("are each made ready by themselves", () => {
    const compiled = sources();
    wave.prepare({ fromBehind: CLOTH });
    expect(compiled()).toEqual({ band: false, cloth: true });
    wave.prepare();
    expect(compiled()).toEqual({ band: true, cloth: true });
  });

  it.each([
    ["the cloth", CLOTH_ONLY, [true, false]],
    ["the band", BAND_ONLY, [false, true]],
  ] as const)("lose only their own gold when %s does not compile", async (_which, one, drawn) => {
    const { shaderSource } = WebGL2RenderingContext.prototype;
    vi.spyOn(WebGL2RenderingContext.prototype, "shaderSource").mockImplementation(function (
      this: WebGL2RenderingContext,
      shader,
      text,
    ) {
      shaderSource.call(this, shader, text.includes(one) ? "not a shader" : text);
    });
    expect([await reveal(), await leave()]).toEqual(drawn);
  });

  it("smooth their edges only for the band, since the cloth has none", async () => {
    const contexts = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const smoothed = () =>
      contexts.mock.calls.map(([, options]) => (options as { antialias: boolean }).antialias);
    await reveal();
    expect(smoothed()).toEqual([true]);
    await leave();
    expect(smoothed()).toEqual([true, false]);
  });
});

describe("a wave prepared ahead of its press", () => {
  const seen = () => {
    const gl = WebGL2RenderingContext.prototype;
    const { drawArrays } = gl;
    const drawn = vi.spyOn(gl, "drawArrays");
    const draws = new Promise<void>((resolve) => {
      drawn.mockImplementation(function (this: WebGL2RenderingContext, ...args) {
        drawArrays.apply(this, args);
        resolve();
      });
    });
    return {
      contexts: vi.spyOn(HTMLCanvasElement.prototype, "getContext"),
      compiled: vi.spyOn(gl, "compileShader"),
      drawn,
      draws,
    };
  };

  it("has its overlay made, compiled and drawn once, unseen, and makes nothing more as it runs", async () => {
    const { contexts, compiled, draws } = seen();
    wave.prepare();
    expect(compiled).toHaveBeenCalled();
    await draws;
    expect((overlayCanvas() as HTMLCanvasElement).style.display).toBe("none");
    expect(frame.hidden).toBe(true);
    expectCleared();
    wave.prepare();
    const gl = (overlayCanvas() as HTMLCanvasElement).getContext("webgl2")!;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const made = [contexts.mock.calls.length, compiled.mock.calls.length];
    await holdGilded(0.3);
    flip(true);
    await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
    expect(wave.debug.overlay).toBe(true);
    expect([contexts.mock.calls.length, compiled.mock.calls.length]).toEqual(made);
  });

  describe("where shaders compile beside the page", () => {
    const COMPLETION = 0x91b1;
    let done: boolean;
    let asked: number[];
    let lookedAgain: Promise<void>;

    beforeEach(() => {
      let looks = 0;
      let seenEnough = () => {};
      lookedAgain = new Promise((resolve) => {
        seenEnough = resolve;
      });
      done = false;
      asked = [];
      const gl = WebGL2RenderingContext.prototype;
      const { getExtension, getProgramParameter, getShaderParameter } = gl;
      vi.spyOn(gl, "getExtension").mockImplementation(function (
        this: WebGL2RenderingContext,
        name: string,
      ) {
        if (name === "KHR_parallel_shader_compile") return { COMPLETION_STATUS_KHR: COMPLETION };
        return (getExtension as (n: string) => unknown).call(this, name);
      } as typeof getExtension);
      vi.spyOn(gl, "getProgramParameter").mockImplementation(function (
        this: WebGL2RenderingContext,
        program,
        name,
      ) {
        if (name === COMPLETION) {
          looks += 1;
          if (looks === 3) seenEnough();
          return done;
        }
        asked.push(name);
        return getProgramParameter.call(this, program, name) as unknown;
      });
      vi.spyOn(gl, "getShaderParameter").mockImplementation(function (
        this: WebGL2RenderingContext,
        shader,
        name,
      ) {
        asked.push(name);
        return getShaderParameter.call(this, shader, name) as unknown;
      });
    });

    it("waits for them without holding the page, then draws once", async () => {
      const { drawn, draws } = seen();
      wave.prepare();
      await lookedAgain;
      expect(asked).toEqual([]);
      expect(drawn).not.toHaveBeenCalled();
      done = true;
      await draws;
    });

    it("leaves a wave that began in the meantime as it is", async () => {
      const settled = watchTimers();
      wave.prepare();
      await holdGilded(0.3);
      flip(true);
      await vi.waitFor(() => expect(mask()).toMatch(/^radial-gradient\(/));
      expect(wave.debug.overlay).toBe(true);
      done = true;
      await settled();
      expect((overlayCanvas() as HTMLCanvasElement).width).toBe(wave.debug.stage!.W);
    });

    it("draws nothing once it is destroyed", async () => {
      const settled = watchTimers();
      const { drawn } = seen();
      wave.prepare();
      wave.destroy();
      done = true;
      await settled();
      expect(drawn).not.toHaveBeenCalled();
    });
  });

  it("makes nothing where a fade stands in for the wave, or once it is destroyed", async () => {
    const { contexts } = seen();
    await emulateMedia({ reducedMotion: "reduce" });
    wave.prepare();
    await emulateMedia({ reducedMotion: "no-preference" });
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
    try {
      wave.prepare();
    } finally {
      Reflect.deleteProperty(document, "startViewTransition");
    }
    wave.destroy();
    wave.prepare();
    expect(contexts).not.toHaveBeenCalled();
    expect(overlayCanvas()).toBeNull();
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
    const settled = watchTimers();
    const moves = vi.spyOn(document, "startViewTransition");
    swap(true);
    wave.destroy();
    expect(frame.hidden).toBe(false);
    await Promise.allSettled(
      moves.mock.results.map(({ value }) => (value as ViewTransition).finished),
    );
    await settled();
    expect(events).toEqual([]);
  });
});
