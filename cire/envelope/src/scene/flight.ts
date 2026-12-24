import { Euler, Vector3 } from "three";

import { DEPTH, type EnvelopeLayout } from "./envelope";
import {
  BREAK_S,
  clamp01,
  FILL_S,
  FLAP_S,
  lerp,
  RELEASE_S,
  SLIDE_S,
  smooth,
  swell,
} from "./timeline";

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

/** What the flight is measured against: the viewport, and the envelope in it. */
export interface Air {
  readonly width: number;
  readonly height: number;
  readonly layout: EnvelopeLayout;
}

const LEAN = -0.13;
const STEP_S = 1 / 240;
const TURN = Math.PI * 2;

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
    W * (0.013 * wave(t, 6.7, 0.4) + 0.006 * wave(t, 3.1, 2)),
    H * (0.013 * wave(t, 4.1, 0) + 0.004 * wave(t, 2.3, 1)),
    H * 0.02 * wave(t, 8.3, 1.2),
    0.05 * wave(t, 5.2, 2.2),
    0.15 * wave(t, 7.1, 0.9) + 0.05 * wave(t, 3.3, 0),
    0.04 * wave(t, 5.9, 1.7) + 0.012 * wave(t, 2.6, 0),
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
  const turned: Stance = [0, 0, 0, 0.55 * swing, 0.95 * swing, -0.62 * swing];
  return plus(plus(plus(still, away), turned), drift(air, t), lift);
}

/**
 * The envelope `t` seconds after the tap, up to the moment the card leaves it:
 * the snap of the wax knocks it, it sinks and tips back as the flap comes up,
 * gathers itself, and kicks down as the card shoots out.
 */
export function opening(air: Air, t: number): Stance {
  const { width: W, height: H, layout } = air;
  const up = smooth((t - BREAK_S * 0.8) / (FLAP_S + 0.12));
  const launch = BREAK_S + FLAP_S;
  const gather = swell(t, launch - 0.24, launch + 0.16);
  const kick = smooth((t - launch - 0.05) / SLIDE_S);
  const knock = Math.exp(-7 * t) * Math.sin(21 * t);
  return plus(
    [
      -W * 0.02 * up,
      lerp(layout.restY, layout.openY, up) + H * (0.018 * gather - 0.045 * kick),
      -H * (0.02 * swell(t, 0, 0.34) + 0.03 * kick),
      lerp(LEAN, -0.24, up) + 0.09 * gather - 0.06 * knock,
      0.07 * up,
      0.05 * knock - 0.045 * up,
    ],
    drift(air, t + 0.8),
    0.5,
  );
}

/** The emptied envelope, `t` seconds after the card has left it: it turns over and sinks away. */
export function sinking(air: Air, t: number): Stance {
  const { width: W, height: H } = air;
  const gone = t * t;
  return plus(opening(air, RELEASE_S + t), [
    -W * 0.3 * gone,
    -H * 0.95 * gone,
    -H * 0.3 * gone,
    -0.75 * gone,
    -0.5 * gone,
    0.62 * gone,
  ]);
}

/** How far out of the pocket the card is, 0 to 1, over the part `u` of the launch. Still moving at 1. */
export function launched(u: number): number {
  const x = clamp01(u);
  return x * x * (3 - 2 * x) + 0.62 * x * x * (x - 1);
}

/** The card's centre above the envelope's, for the part of the launch gone by. */
export function pocketHeight(layout: EnvelopeLayout, u: number): number {
  return lerp(layout.cardRestY, layout.cardClearY, launched(u));
}

const reach = new Vector3();
const turn = new Euler();

/** The card while the envelope still has hold of it, in line with the envelope. */
export function riding(air: Air, envelope: Stance, u: number): Stance {
  const [x, y, z, pitch, yaw, roll] = envelope;
  reach.set(0, pocketHeight(air.layout, u), DEPTH.CARD).applyEuler(turn.set(pitch, yaw, roll));
  return [x + reach.x, y + reach.y, z + reach.z, pitch, yaw, roll];
}

const leaving = (air: Air, before: number) =>
  riding(air, opening(air, RELEASE_S - before), 1 - before / SLIDE_S);

const LEVEL: Stance = [0, 0, 0, 0, 0, 0];

/**
 * The card in the air, for the part `f` of its flight gone by. It keeps the
 * speed it left the pocket with, swoops out to the right and back, banking as
 * it turns, comes past the screen towards the viewer and settles level on it.
 * At 1 it is exactly the viewport.
 */
export function flying(air: Air, f: number): Stance {
  if (f >= 1) return LEVEL;
  const { width: W, height: H } = air;
  const from = leaving(air, 0);
  const speed = each(from, leaving(air, STEP_S), (now, before) => (now - before) / STEP_S);
  const rest = (1 - f) * (1 - f);
  const path = each(from, speed, (start, v) => rest * ((1 + 2 * f) * start + f * FILL_S * v));
  const out = swell(f, -0.05, 0.68) * smooth(f / 0.2);
  const back = swell(f, 0.36, 1);
  return plus(path, [
    W * (0.17 * out - 0.07 * back),
    -H * 0.03 * back,
    (H * 0.07 + air.layout.cardWidth * 0.38) * out + H * 0.2 * swell(f, 0.3, 1),
    0.42 * swell(f, 0.2, 0.92),
    -0.78 * out + 0.34 * back,
    -0.3 * out + 0.12 * back,
  ]);
}

/** How much of the screen the flying card has grown to fill, 0 its size in the pocket and 1 the viewport. */
export function grown(f: number): number {
  return smooth((f - 0.12) / 0.88);
}
