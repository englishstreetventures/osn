import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";

import { unlockRevealSequence as atelierReveal } from "../../src/frames/atelier/UnlockReveal.motion";
import { unlockRevealSequence as classicReveal } from "../../src/frames/classic/UnlockReveal.motion";
import { unlockRevealSequence as galaReveal } from "../../src/frames/gala/UnlockReveal.motion";
import { wearFrame } from "../test-support/frame-sheet";

const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

const ARTIFACTS = "../../e2e-artifacts/cire-invites/unlock-reveal";

const FRAME_MS = 17;
const OPACITY_SLACK = 0.02;
const PX_SLACK = 0.5;

type Curve = (x: number) => number;

function bezier(x1: number, y1: number, x2: number, y2: number): Curve {
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

const EASE_IN_OUT = bezier(0.42, 0, 0.58, 1);
const HOUSE_OUT = bezier(0.23, 1, 0.32, 1);

interface Tween {
  duration: number;
  delay?: number;
  ease: Curve;
  opacity: readonly number[];
  y?: readonly [number, number];
}

interface PackModel {
  welcome: Tween;
  shimmer: Tween;
  section: Tween;
  card: (index: number) => Tween;
  beatMs: number;
}

const MODELS: Record<"classic" | "gala" | "atelier", PackModel> = {
  classic: {
    welcome: { duration: 500, ease: HOUSE_OUT, opacity: [0, 1], y: [16, 0] },
    shimmer: { duration: 1200, ease: EASE_IN_OUT, opacity: [0.4, 1, 0.85, 1] },
    section: { duration: 500, ease: HOUSE_OUT, opacity: [0, 1], y: [32, 0] },
    card: (i) => ({
      duration: 450,
      delay: 150 + 120 * i,
      ease: HOUSE_OUT,
      opacity: [0, 1],
      y: [24, 0],
    }),
    beatMs: 200,
  },
  gala: {
    welcome: { duration: 400, ease: HOUSE_OUT, opacity: [0, 1], y: [10, 0] },
    shimmer: { duration: 1000, ease: EASE_IN_OUT, opacity: [0.5, 1, 0.9, 1] },
    section: { duration: 400, ease: HOUSE_OUT, opacity: [0, 1], y: [20, 0] },
    card: (i) => ({
      duration: 350,
      delay: 100 + 80 * i,
      ease: HOUSE_OUT,
      opacity: [0, 1],
      y: [16, 0],
    }),
    beatMs: 150,
  },
  atelier: {
    welcome: { duration: 460, ease: HOUSE_OUT, opacity: [0, 1], y: [14, 0] },
    shimmer: { duration: 1100, ease: EASE_IN_OUT, opacity: [0.45, 1, 0.88, 1] },
    section: { duration: 460, ease: HOUSE_OUT, opacity: [0, 1], y: [26, 0] },
    card: (i) => ({
      duration: 400,
      delay: 120 + 100 * i,
      ease: HOUSE_OUT,
      opacity: [0, 1],
      y: [20, 0],
    }),
    beatMs: 180,
  },
};

function progress(tween: Tween, elapsed: number): number {
  const active = (elapsed - (tween.delay ?? 0)) / tween.duration;
  return tween.ease(Math.min(1, Math.max(0, active)));
}

function opacityAt(tween: Tween, elapsed: number): number {
  const values = tween.opacity;
  const p = progress(tween, elapsed) * (values.length - 1);
  const i = Math.min(values.length - 2, Math.floor(p));
  return values[i]! + (values[i + 1]! - values[i]!) * (p - i);
}

function yAt(tween: Tween, elapsed: number): number {
  const [from, to] = tween.y ?? [0, 0];
  return from + (to - from) * progress(tween, elapsed);
}

function rangeOf(value: (elapsed: number) => number, elapsed: number): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let k = -4; k <= 4; k++) {
    const v = value(elapsed + (k * FRAME_MS) / 4);
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return [min, max];
}

function translateY(transform: string): number {
  if (transform === "none") return 0;
  const values = transform
    .slice(transform.indexOf("(") + 1, -1)
    .split(",")
    .map(Number);
  return transform.startsWith("matrix3d") ? values[13]! : values[5]!;
}

interface Sample {
  opacity: number;
  y: number;
  display: string;
  start: number | null;
}

interface Frame {
  t: number;
  els: Record<string, Sample>;
}

function sample(el: HTMLElement): Sample {
  const cs = getComputedStyle(el);
  const starts = el
    .getAnimations()
    .map((a) => a.startTime)
    .filter((s): s is number => typeof s === "number");
  return {
    opacity: Number.parseFloat(cs.opacity),
    y: translateY(cs.transform),
    display: cs.display,
    start: starts.length > 0 ? Math.min(...starts) : null,
  };
}

const CARD_COUNT = 3;

function mount() {
  const root = document.createElement("div");
  root.innerHTML = `
    <div data-part="form"><input aria-label="Invitation code" /></div>
    <div data-part="welcome" style="display: none"><h2>Welcome, Sharma family</h2></div>
    <section data-part="section" class="opacity-0">
      ${Array.from({ length: CARD_COUNT }, () => `<div data-event-card><p>An event</p></div>`).join("")}
    </section>`;
  document.body.append(root);
  const part = (name: string) => root.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
  const form = part("form");
  const welcome = part("welcome");
  const heading = welcome.querySelector("h2")!;
  const section = part("section");
  const cards = [...section.querySelectorAll<HTMLElement>("[data-event-card]")];
  const onFormHidden = () => {
    form.style.display = "none";
    welcome.style.display = "";
  };
  const els: Record<string, HTMLElement> = { form, welcome, heading, section };
  cards.forEach((card, i) => (els[`card${i}`] = card));
  return { root, form, welcome, heading, section, cards, els, onFormHidden };
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const PACKS = [
  ["classic", classicReveal],
  ["gala", galaReveal],
  ["atelier", atelierReveal],
] as const;

afterEach(async () => {
  document.body.replaceChildren();
  await emulate({ reducedMotion: "no-preference" });
});

describe.each(PACKS)("the %s unlock reveal", (pack, reveal) => {
  const model = MODELS[pack];
  beforeAll(() => wearFrame(pack));

  it("plays every frame on the pack's timing model", async () => {
    const m = mount();
    const frames: Frame[] = [];
    const record = (t: number) => {
      const els: Record<string, Sample> = {};
      for (const [name, el] of Object.entries(m.els)) els[name] = sample(el);
      frames.push({ t, els });
    };

    record(await nextFrame());
    let settled = false;
    const run = reveal(m.welcome, m.section, { onFormHidden: m.onFormHidden }).finally(() => {
      settled = true;
    });
    const deadline = performance.now() + 6000;
    while (performance.now() < deadline) {
      const t = await nextFrame();
      record(t);
      const running = Object.values(m.els).some((el) => el.getAnimations().length > 0);
      if (settled && !running) break;
    }
    await run;
    for (let i = 0; i < 3; i++) record(await nextFrame());

    const starts: Record<string, number | null> = {};
    for (const name of Object.keys(m.els)) {
      starts[name] = frames.find((f) => f.els[name]!.start !== null)?.els[name]!.start ?? null;
    }

    const tweens: Record<string, Tween> = {
      welcome: model.welcome,
      heading: model.shimmer,
      section: model.section,
    };
    for (let i = 0; i < CARD_COUNT; i++) tweens[`card${i}`] = model.card(i);

    const misses: string[] = [];
    const worst: Record<string, { opacity: number; y: number }> = {};
    for (const [name, tween] of Object.entries(tweens)) {
      const start = starts[name];
      if (start === null || start === undefined) {
        misses.push(`${name} never animated`);
        continue;
      }
      const end = start + (tween.delay ?? 0) + tween.duration;
      worst[name] = { opacity: 0, y: 0 };
      for (const frame of frames) {
        const s = frame.els[name]!;
        if (s.start === null || frame.t > end) continue;
        const elapsed = frame.t - start;
        const [oMin, oMax] = rangeOf((e) => opacityAt(tween, e), elapsed);
        const [yMin, yMax] = rangeOf((e) => yAt(tween, e), elapsed);
        const oOff = Math.max(0, oMin - s.opacity, s.opacity - oMax);
        const yOff = Math.max(0, yMin - s.y, s.y - yMax);
        worst[name] = {
          opacity: Math.max(worst[name]!.opacity, oOff),
          y: Math.max(worst[name]!.y, yOff),
        };
        if (oOff > OPACITY_SLACK) {
          misses.push(`${name} opacity ${s.opacity} at ${elapsed.toFixed(1)}ms`);
        }
        if (yOff > PX_SLACK) misses.push(`${name} translateY ${s.y} at ${elapsed.toFixed(1)}ms`);
      }
    }

    await commands.writeFile(
      `${ARTIFACTS}/${pack}.json`,
      JSON.stringify({ pack, starts, worst, misses, frames }, null, 2),
    );
    expect(misses).toEqual([]);

    const [before, first] = frames;
    expect(before!.els.form!.display).not.toBe("none");
    expect(first!.els.form!.display).toBe("none");
    const formShown = frames.map((f) => f.els.form!).filter((form) => form.display !== "none");
    for (const form of formShown) expect(form).toMatchObject({ opacity: 1, y: 0, start: null });
    const risingOverForm = frames.filter(
      (f) => f.els.welcome!.start !== null && f.els.form!.display !== "none",
    );
    expect(risingOverForm.map((f) => f.t)).toEqual([]);

    const at = (name: string) => starts[name]!;
    expect(Math.abs(at("heading") - at("welcome"))).toBeLessThanOrEqual(FRAME_MS);
    expect(at("section") - at("welcome")).toBeGreaterThan(model.beatMs - FRAME_MS);
    expect(at("section") - at("welcome")).toBeLessThan(2 * model.beatMs);
    for (let i = 0; i < CARD_COUNT; i++) {
      expect(Math.abs(at(`card${i}`) - at("section"))).toBeLessThanOrEqual(FRAME_MS);
    }

    for (const frame of frames) {
      if (frame.els.section!.start !== null) break;
      expect(frame.els.section!.opacity, `the events showed at ${frame.t}`).toBe(0);
    }

    const last = frames.at(-1)!.els;
    expect(last.form!.display).toBe("none");
    expect(last.welcome!).toMatchObject({ opacity: 1, y: 0 });
    expect(last.heading!.opacity).toBe(1);
    expect(last.section!).toMatchObject({ opacity: 1, y: 0 });
    for (let i = 0; i < CARD_COUNT; i++)
      expect(last[`card${i}`]!).toMatchObject({ opacity: 1, y: 0 });
    for (const el of Object.values(m.els)) expect(el.getAnimations()).toHaveLength(0);
  });

  it("lands on the end state at once under reduced motion", async () => {
    await emulate({ reducedMotion: "reduce" });
    const m = mount();
    await reveal(m.welcome, m.section, { onFormHidden: m.onFormHidden });

    for (let i = 0; i < 5; i++) {
      await nextFrame();
      expect(getComputedStyle(m.form).display).toBe("none");
      expect(sample(m.welcome)).toMatchObject({ opacity: 1, y: 0, start: null });
      expect(sample(m.heading)).toMatchObject({ opacity: 1, start: null });
      expect(sample(m.section)).toMatchObject({ opacity: 1, y: 0, start: null });
      for (const card of m.cards)
        expect(sample(card)).toMatchObject({ opacity: 1, y: 0, start: null });
    }
    for (const el of Object.values(m.els)) expect(el.getAnimations()).toHaveLength(0);
  });
});
