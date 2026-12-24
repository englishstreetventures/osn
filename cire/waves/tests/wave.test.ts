import { describe, expect, it } from "vitest";

import {
  dustAt,
  dustCount,
  handoverAt,
  maskAt,
  outlineAt,
  type Pill,
  type Stage,
  WAVE,
  type WaveFrame,
  waveAt,
} from "../src/gilded/wave";

const LAUNCH = WAVE.anticipation / WAVE.duration;
const ROUND_IT = Array.from({ length: 48 }, (_, i) => i / 48);

const stageOf = (
  [W, H]: readonly [number, number],
  [x, y, w, h]: readonly [number, number, number, number],
  lean = 0,
) => {
  const pill: Pill = { x, y, half: (w - h) / 2, round: h / 2 };
  const plain: Stage = { W, H, vTop: 0, dpr: 1, src: [x + lean * w * 0.3, y], tilt: 0 };
  return { plain, stage: { ...plain, pill }, pill };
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
  it("pulses along the button's outline, as far from it all the way round, and closes on it", () => {
    const gaps = [0, 0.04, 0.08, 0.12, 0.16, LAUNCH].map((p) => {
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
    for (const p of [0.03, 0.09, 0.15]) {
      expect(waveAt(stage, p).band).toBe(waveAt(plain, p).band);
      expect(waveAt(stage, p).gathered).toBe(waveAt(plain, p).gathered);
    }
  });

  it("cuts nothing off setup until the front leaves the outline, and then from there", () => {
    for (const p of [0, 0.1, LAUNCH - 1e-6]) expect(maskAt(stage, p).r).toBe(0);
    const { x, y, half, r, inner, outer } = maskAt(stage, LAUNCH + 1e-9);
    expect([x, y, half]).toEqual([pill.x, pill.y, pill.half].map((v) => expect.closeTo(v, 3)));
    expect(r).toBeCloseTo(pill.round, 3);
    expect(inner + outer).toBeLessThan(0.01);
  });

  it("never draws its front back, and has the plain wave's circle before the page is uncovered", () => {
    let before = waveAt(stage, LAUNCH);
    for (let p = LAUNCH; p < 0.6; p += 0.0005) {
      const w = waveAt(stage, p);
      expect(w.x + w.half + w.radius).toBeGreaterThanOrEqual(
        before.x + before.half + before.radius,
      );
      expect(w.x - w.half - w.radius).toBeLessThanOrEqual(before.x - before.half - before.radius);
      expect(w.radius).toBeGreaterThanOrEqual(before.radius);
      before = w;
    }
    const uncovered = handoverAt(stage);
    expect(uncovered).toBe(handoverAt(plain));
    const { outer, ...cut } = maskAt(stage, uncovered);
    const { outer: usual, ...circle } = maskAt(plain, uncovered);
    expect(cut).toEqual(circle);
    expect(outer).toBeGreaterThan(usual);
  });

  it("gathers its dust on every side of the button, none of it farther off than the pulse", () => {
    const w = waveAt(stage, 0.12);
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

  it.each(["gentle", "full"] as const)(
    "is a fold on the front the mask follows, and two behind it that settle: %s",
    (folds) => {
      const cloth = { ...stage, folds };
      expect(waveAt(cloth, LAUNCH - 1e-6).folds).toEqual([]);
      const seen: WaveFrame[] = [];
      for (let p = LAUNCH + 1e-6; p <= 1; p += 0.004) {
        const w = waveAt(cloth, p);
        expect(w.folds).toHaveLength(3);
        expect(w.folds[0]!.radius).toBe(maskAt(cloth, p).r);
        expect(w.folds[1]!.radius).toBeLessThanOrEqual(w.folds[0]!.radius);
        expect(w.folds[2]!.radius).toBeLessThanOrEqual(w.folds[1]!.radius);
        seen.push(w);
      }
      const tallest = [0, 1, 2].map((i) => Math.max(...seen.map((w) => w.folds[i]!.height)));
      expect(tallest[1]).toBeLessThan(tallest[0]!);
      expect(tallest[2]).toBeLessThan(tallest[1]!);
      for (const i of [1, 2]) {
        const steps = seen.slice(1).map((w, j) => w.folds[i]!.radius - seen[j]!.folds[i]!.radius);
        const fastest = steps.indexOf(Math.max(...steps));
        for (let j = fastest + 1; j < steps.length; j++) {
          expect(steps[j]).toBeLessThan(steps[j - 1]!);
        }
        const last = seen.at(-1)!.folds[i]!;
        expect(last.height).toBeLessThan(tallest[i]! * 0.25);
        expect(last.breadth).toBeGreaterThan(seen[0]!.folds[i]!.breadth);
      }
      expect(seen.at(-1)!.sheet).toBe(0);
    },
  );

  it("has clearly more fold when it is told full than gentle, and gentle when told nothing", () => {
    for (const p of [0.2, 0.3, 0.45]) {
      const [gentle, full] = (["gentle", "full"] as const).map((folds) =>
        waveAt({ ...stage, folds }, p),
      );
      expect(waveAt(stage, p)).toEqual(gentle);
      expect(full!.stray).toBeGreaterThan(gentle!.stray * 1.3);
      expect(full!.folds[0]!.height).toBeGreaterThan(gentle!.folds[0]!.height * 1.5);
      expect(full!.radius).toBe(gentle!.radius);
    }
  });

  it("throws its dust up as the front leaves, and lets it float down after", () => {
    const level = (p: number) => {
      const w = waveAt(stage, p);
      const dust = dustAt(stage, w, new Float32Array(dustCount(stage) * 4));
      let sum = 0;
      for (let i = 0; i < dustCount(stage); i++) sum += dust[i * 4 + 1]!;
      return sum / dustCount(stage);
    };
    const [ground, up, down] = [level(LAUNCH), level(0.32), level(0.8)];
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
    expect(w.folds).toEqual([]);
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
});
