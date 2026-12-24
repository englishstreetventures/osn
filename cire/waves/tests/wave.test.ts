import { describe, expect, it } from "vitest";

import { behind, outlineAt } from "../src/gilded/behind";
import {
  dustAt,
  dustCount,
  durationOf,
  type Fold,
  handoverAt,
  maskAt,
  type Pill,
  type Stage,
  WAVE,
  type WaveFrame,
  waveAt,
} from "../src/gilded/wave";

const ROUND_IT = Array.from({ length: 48 }, (_, i) => i / 48);

const stageOf = (
  [W, H]: readonly [number, number],
  [x, y, w, h]: readonly [number, number, number, number],
  lean = 0,
) => {
  const pill: Pill = { x, y, half: (w - h) / 2, round: h / 2 };
  const plain: Stage = { W, H, vTop: 0, dpr: 1, src: [x + lean * w * 0.3, y], tilt: 0 };
  return { plain, stage: { ...plain, ...behind(pill) }, pill };
};

const PLACES = {
  "the plan page's button": stageOf([1440, 900], [338, 865, 196, 38]),
  "that button, pressed at its left end": stageOf([1440, 900], [338, 865, 196, 38], -1),
  "a phone's wide button": stageOf([390, 844], [195, 809, 342, 46]),
  "a phone's wide button, pressed at its right end": stageOf([390, 844], [195, 809, 342, 46], 1),
};

const past = (w: WaveFrame, x: number, y: number) => {
  const dx = x - w.x;
  return Math.hypot(dx - Math.min(Math.max(dx, -w.half), w.half), y - w.y) - w.radius;
};

describe.each(Object.entries(PLACES))("a wave from behind %s", (_name, { stage, plain, pill }) => {
  const LAUNCH = WAVE.anticipation / durationOf(stage);
  it("pulses along the button's outline, as far from it all the way round, and closes on it", () => {
    const gaps = [0, 0.2, 0.4, 0.6, 0.9, 1].map((part) => {
      const p = part * LAUNCH;
      const w = waveAt(stage, p);
      const off = ROUND_IT.map((f) => {
        const { x, y } = outlineAt(pill, f);
        return -past(w, x, y);
      });
      expect(Math.max(...off) - Math.min(...off)).toBeLessThan(1e-6);
      return off[0]!;
    });
    expect(gaps[0]).toBeCloseTo(8.4, 5);
    for (const [i, gap] of gaps.slice(1).entries()) expect(gap).toBeLessThan(gaps[i]!);
    expect(gaps[5]).toBeCloseTo(0, 2);
  });

  it("pulses as hard, and at the same moments, as any other", () => {
    for (const seconds of [0.07, 0.22, 0.37]) {
      const [here, usual] = [stage, plain].map((s) => waveAt(s, seconds / durationOf(s)));
      expect(here!.band).toBeCloseTo(usual!.band, 9);
      expect(here!.gathered).toBeCloseTo(usual!.gathered, 9);
    }
  });

  it("cuts nothing off setup until the front leaves the outline, and then from there", () => {
    for (const p of [0, LAUNCH / 2, LAUNCH - 1e-6]) expect(maskAt(stage, p).r).toBe(0);
    const { x, y, half, r, inner, outer } = maskAt(stage, LAUNCH + 1e-9);
    expect([x, y, half]).toEqual([pill.x, pill.y, pill.half].map((v) => expect.closeTo(v, 3)));
    expect(r).toBeCloseTo(pill.round, 3);
    expect(inner + outer).toBeLessThan(0.01);
  });

  it("never draws its front back, and is a circle on the point pressed before the page is uncovered", () => {
    let before = waveAt(stage, LAUNCH);
    for (let p = LAUNCH; p < 0.7; p += 0.0005) {
      const w = waveAt(stage, p);
      expect(w.x + w.half + w.radius).toBeGreaterThanOrEqual(
        before.x + before.half + before.radius,
      );
      expect(w.x - w.half - w.radius).toBeLessThanOrEqual(before.x - before.half - before.radius);
      expect(w.radius).toBeGreaterThanOrEqual(before.radius);
      before = w;
    }
    const cut = maskAt(stage, handoverAt(stage));
    expect([cut.x, cut.y, cut.half]).toEqual([...stage.src, 0]);
    const corners = [0, stage.W].flatMap((x) => [0, stage.H].map((y) => [x, y] as const));
    for (const [x, y] of corners) {
      expect(Math.hypot(x - cut.x, y - cut.y)).toBeLessThanOrEqual(cut.r - cut.inner + 1);
    }
  });

  it("gathers its dust on every side of the button, none of it farther off than the pulse", () => {
    const w = waveAt(stage, LAUNCH * 0.7);
    const dust = dustAt(stage, w, new Float32Array(dustCount(stage) * 4));
    const sides = { left: 0, right: 0, above: 0, below: 0 };
    for (let i = 0; i < dustCount(stage); i++) {
      const [x, y] = [dust[i * 4]!, dust[i * 4 + 1]!];
      expect(past(waveAt(stage, LAUNCH), x, y)).toBeLessThan(40);
      if (x < pill.x - pill.half) sides.left += 1;
      else if (x > pill.x + pill.half) sides.right += 1;
      else if (y < pill.y) sides.above += 1;
      else sides.below += 1;
    }
    expect(Math.abs(sides.above - sides.below)).toBeLessThan(6);
    expect(Math.abs(sides.left - sides.right)).toBeLessThan(6);
    expect(Math.min(...Object.values(sides))).toBeGreaterThan(5);
  });

  it("is one fold on the front the mask follows, which rises once, spreads and is gone by the end", () => {
    expect(waveAt(stage, LAUNCH - 1e-6).fold).toBeUndefined();
    const seen: Fold[] = [];
    for (let p = LAUNCH + 1e-6; p <= 1; p += 0.002) {
      const w = waveAt(stage, p);
      expect(w.radius).toBe(maskAt(stage, p).r);
      seen.push(w.fold!);
    }
    for (const part of ["height", "gold"] as const) {
      const all = seen.map((f) => f[part]);
      const top = all.indexOf(Math.max(...all));
      expect(top).toBeLessThan(40);
      for (let i = top + 1; i < all.length; i++) expect(all[i]).toBeLessThanOrEqual(all[i - 1]!);
      expect(all.at(-1)).toBeLessThan(all[top]! * 0.01);
    }
    expect(seen.at(-1)!.breadth).toBeGreaterThan(seen[0]!.breadth * 2);
  });

  it("takes from 1.2 to 1.4 s to uncover the page, quick off the button and slower all the way after", () => {
    const seconds = (p: number) => p * durationOf(stage) - WAVE.anticipation;
    expect(seconds(handoverAt(stage))).toBeGreaterThan(1.2);
    expect(seconds(handoverAt(stage))).toBeLessThan(1.4);
    const at = (s: number) => waveAt(stage, (WAVE.anticipation + s) / durationOf(stage)).radius;
    const steps = Array.from({ length: 13 }, (_, i) => at(i * 0.1 + 0.1) - at(i * 0.1));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]!);
    expect(steps[0]).toBeGreaterThan(steps[11]! * 1.5);
  });

  it("throws its dust up as the front leaves, and lets it float down after", () => {
    const level = (p: number) => {
      const w = waveAt(stage, p);
      const dust = dustAt(stage, w, new Float32Array(dustCount(stage) * 4));
      let sum = 0;
      for (let i = 0; i < dustCount(stage); i++) sum += dust[i * 4 + 1]!;
      return sum / dustCount(stage);
    };
    const [ground, up, down] = [level(LAUNCH), level(LAUNCH + 0.16), level(0.8)];
    expect(up).toBeLessThan(ground - 30);
    expect(down).toBeGreaterThan(up + 60);
  });

  it("holds the button whole until the front has left it, and lets it go before the page is uncovered", () => {
    expect(waveAt(stage, LAUNCH).face).toBe(1);
    expect(waveAt(stage, handoverAt(stage) - 0.05).face).toBe(0);
  });
});

it("draws a wave that is not from behind its source as it always has", () => {
  const stage: Stage = { W: 780, H: 1460, vTop: 96, dpr: 2, src: [660, 48], tilt: 0.12 };
  const drawn = [0.05, 0.16, 0.18, 0.3, 0.7].map((p) => {
    const w = waveAt(stage, p);
    const m = maskAt(stage, p);
    const d = dustAt(stage, w, new Float32Array(dustCount(stage) * 4));
    expect([w.x, w.y, w.half, w.tight, w.hem]).toEqual([660, 48, 0, 1, 0]);
    expect(w.fold).toBeUndefined();
    return [w.radius, w.band, w.swell, w.clearR, m.inner, m.outer, d[0]!, d[1]!, d[254]!];
  });
  const was = [
    [24.4965, 0.0688, 0, 28.0107, 59.2959, 84.7084, 710.0073, 51.0283, 0.1971],
    [11.3688, 0.3267, 0, 97.9465, 59.2959, 84.7084, 687.4774, 49.6639, 0.9355],
    [155.3054, 0.9658, 3.3197, 126.1513, 59.2959, 84.7084, 678.4461, 49.1508, 0.945],
    [1349.8318, 1, 33.8834, 399.0246, 59.2959, 84.7084, 1268.9323, 102.1711, 0.945],
    [2204.922, 1, 33.8834, 1730.7431, 59.2959, 84.7084, 1666.7147, 93.346, 0.6492],
  ];
  expect(drawn).toEqual(was.map((row) => row.map((v) => expect.closeTo(v, 3))));
  expect(handoverAt(stage)).toBeCloseTo(0.344319, 6);
  expect(durationOf(stage)).toBe(WAVE.duration);
});
