import { Euler, Quaternion, Vector3 } from "three";

import { DEPTH, type EnvelopeLayout } from "./envelope";
import { BREAK_S, clamp01, FLAP_S, lerp, RELEASE_S, smooth, swell } from "./timeline";

/**
 * Where a sheet hangs in the air: its centre in world units, then its turn in
 * radians. `pitch` tips the top towards the viewer, `yaw` turns the right edge
 * away, `roll` leans it to the left.
 */
export type Stance = readonly [
  x: number,
  y: number,
  z: number,
  pitch: number,
  yaw: number,
  roll: number,
];

/** What the movements are measured against: the viewport, and the envelope in it. */
export interface Air {
  readonly width: number;
  readonly height: number;
  readonly layout: EnvelopeLayout;
}

const LEAN = -0.13;
const PULL_S = 0.4;
const PULL_PAST = 1.25;
const GROWS_S = 0.24;
const LANDS_S = 0.86;
const STEP_BACK_S = 0.08;
const TURN = Math.PI * 2;

const settle = (t: number) => {
  const x = clamp01(t);
  return x * x * (6 - x * (8 - 3 * x));
};

const each = (a: Stance, b: Stance, f: (a: number, b: number, i: number) => number): Stance => [
  f(a[0], b[0], 0),
  f(a[1], b[1], 1),
  f(a[2], b[2], 2),
  f(a[3], b[3], 3),
  f(a[4], b[4], 4),
  f(a[5], b[5], 5),
];

const plus = (a: Stance, b: Stance, scale = 1) => each(a, b, (x, y) => x + y * scale);

/** Any part of the way from one stance to another. */
export function blend(a: Stance, b: Stance, t: number): Stance {
  return each(a, b, (x, y) => lerp(x, y, t));
}

const wave = (t: number, period: number, phase: number) => Math.sin((t / period) * TURN + phase);

function drift({ width: W, height: H }: Air, t: number): Stance {
  return [
    W * (0.009 * wave(t, 6.7, 0.4) + 0.003 * wave(t, 3.1, 2)),
    H * (0.009 * wave(t, 4.6, 0) + 0.002 * wave(t, 2.9, 1)),
    H * 0.012 * wave(t, 8.3, 1.2),
    0.03 * wave(t, 5.6, 2.2),
    0.08 * wave(t, 7.1, 0.9) + 0.02 * wave(t, 3.9, 0),
    0.022 * wave(t, 5.9, 1.7) + 0.005 * wave(t, 3.1, 0),
  ];
}

/** How long the envelope takes to arrive, to within a pixel. */
export const ARRIVE_S = 2;

/**
 * The sealed envelope, `t` seconds after it is shown: it sails in from above
 * and to the right, swings as it slows, and hangs there. `lift` is how far it
 * floats about that place, 0 not at all and 1 fully.
 */
export function hovering(air: Air, t: number, lift: number): Stance {
  const { width: W, height: H, layout } = air;
  const left = (1 + 4.6 * t) * Math.exp(-4.6 * t);
  const swing = Math.exp(-3.1 * t) * Math.cos(5.4 * t);
  const still: Stance = [0, layout.restY, 0, LEAN, 0, 0];
  const away: Stance = [W * 0.5 * left, H * 0.8 * left, -H * 0.3 * left, 0, 0, 0];
  const turned: Stance = [0, 0, 0, 0.4 * swing, 0.6 * swing, -0.4 * swing];
  return plus(plus(plus(still, away), turned), drift(air, t), lift);
}

/**
 * The envelope `t` seconds after the tap, up to the moment the card leaves it:
 * the snap of the wax knocks it, it sinks and tips back as the flap comes up,
 * gathers itself, then squares up to the viewer and slides down off the card,
 * far enough that a card taller than it stands clear below the top of the screen.
 */
export function opening(air: Air, t: number): Stance {
  const { width: W, height: H, layout } = air;
  const up = smooth((t - BREAK_S * 0.8) / (FLAP_S + 0.12));
  const launch = BREAK_S + FLAP_S;
  const gather = swell(t, launch - 0.24, launch + 0.16);
  const slide = settle((t - launch) / PULL_S);
  const square = 1 - 0.85 * slide;
  const drop = Math.max(
    H * 0.045,
    layout.openY + layout.height / 2 + layout.cardHeight * PULL_PAST - H / 2,
  );
  const knock = Math.exp(-7 * t) * Math.sin(21 * t);
  return plus(
    [
      -W * 0.02 * up * square,
      lerp(layout.restY, layout.openY, up) + H * 0.018 * gather - drop * slide,
      -H * 0.02 * swell(t, 0, 0.34),
      (lerp(LEAN, -0.24, up) + 0.09 * gather) * square - 0.06 * knock,
      0.07 * up * square,
      0.05 * knock - 0.045 * up * square,
    ],
    drift(air, t + 0.8),
    0.5 * square,
  );
}

/**
 * The emptied envelope, `t` seconds after the card has left it: it steps back
 * at once, so the card passes in front of it, and sinks away.
 */
export function sinking(air: Air, t: number): Stance {
  const { height: H } = air;
  return plus(opening(air, RELEASE_S + t), [
    0,
    -0.5 * H * t * t,
    -0.09 * H * smooth(t / STEP_BACK_S),
    0,
    0,
    0,
  ]);
}

/** How far the card has been pulled up out of the pocket, `t` seconds after it starts to leave. */
export function pulled(layout: EnvelopeLayout, t: number): number {
  return (layout.cardHeight + layout.height / 2 - layout.cardTopY) * PULL_PAST * settle(t / PULL_S);
}

const seat = new Vector3();
const turn = new Euler();
const facing = new Quaternion();

/**
 * Where the card is, `t` seconds after it starts to leave the pocket of an
 * envelope that stands at `envelope`: one flat sheet, as wide at the bottom as
 * at the top at every moment. It rides the pocket until it is clear, then grows
 * evenly to its place on the screen. From `LANDS_S` on it is exactly the
 * viewport.
 */
export function settling(air: Air, envelope: Stance, t: number) {
  const { width: W, height: H, layout } = air;
  const [ex, ey, ez, pitch, yaw, roll] = envelope;
  facing.setFromEuler(turn.set(pitch, yaw, roll));
  const top = layout.cardTopY + pulled(layout, t);
  const there = settle((t - GROWS_S) / (LANDS_S - GROWS_S));
  return (u: number, v: number, out: Vector3) => {
    const y = Math.max(layout.pocketY, top - (1 - v) * layout.cardHeight);
    seat.set((u - 0.5) * layout.cardWidth, y, DEPTH.CARD).applyQuaternion(facing);
    out.set(
      lerp(ex + seat.x, (u - 0.5) * W, there),
      lerp(ey + seat.y, (v - 0.5) * H, there),
      lerp(ez + seat.z, 0, there),
    );
  };
}
