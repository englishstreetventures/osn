import { Euler, Quaternion, Vector3 } from "three";

import { DEPTH, type EnvelopeLayout } from "./envelope";
import { BREAK_S, clamp01, FLAP_S, lerp, RELEASE_S, SLIDE_S, smooth, swell } from "./timeline";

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

const WHIP = 1.5;
const FIRST_LANDS_S = 0.58;
const LAST_LANDS_S = 1.05;
const LAST_WIDENS_S = 0.64;
const CORNER_FIRST_S = 0.07;
const STRAIGHTER = 0.45;

/** How far the card has been pulled up out of the pocket, `t` seconds after it starts to leave. */
export function pulled(layout: EnvelopeLayout, t: number): number {
  if (t <= 0) return 0;
  return (layout.cardHeight + layout.height / 2 - layout.cardTopY) * (t / SLIDE_S) ** WHIP;
}

const seat = new Vector3();
const low = new Vector3();
const high = new Vector3();
const turn = new Euler();
const facing = new Quaternion();

/**
 * Where the card's paper is, `t` seconds after it starts to leave the pocket:
 * a peel run backwards. Each line across the card rides the pocket until it is
 * out of the mouth, then goes to its own place on the screen, bowed towards the
 * viewer on the way. The top line lands first and the bottom one last, a corner
 * ahead of each, so the card sticks to the screen from the top down. It is
 * larger there than in the pocket, and grows as it goes. The part out of the
 * pocket is drawn `STRAIGHTER` of the way to a straight sheet between its two
 * ends, which softens the ripple and leaves the path alone. From
 * `LAST_LANDS_S` on, and a little more for the last corner, it is exactly the
 * viewport.
 */
export function sticking(air: Air, envelope: Stance, t: number) {
  const { width: W, height: H, layout } = air;
  const [ex, ey, ez, pitch, yaw, roll] = envelope;
  facing.setFromEuler(turn.set(pitch, yaw, roll));
  const mouth = layout.height / 2;
  const slack = mouth - layout.cardTopY;
  const pull = pulled(layout, t);
  const bow = Math.min(W, H) * 0.15;
  const coast = H * 0.16;
  const peeled = (u: number, v: number, out: Vector3) => {
    const x = u - 0.5;
    const below = (1 - v) * layout.cardHeight + slack;
    const past = pull - below;
    const y = past > 0 ? mouth + coast * (1 - Math.exp(-past / coast)) : mouth + past;
    seat.set(x * layout.cardWidth, Math.max(layout.pocketY, y), DEPTH.CARD).applyQuaternion(facing);
    const leaves = SLIDE_S * (below / (layout.cardHeight + slack)) ** (1 / WHIP);
    const lands = lerp(LAST_LANDS_S, FIRST_LANDS_S, v) + CORNER_FIRST_S * x;
    const gone = clamp01((t - leaves) / (lands - leaves));
    const there = smooth(gone / 0.9) ** 0.8;
    const wide = smooth((t - leaves) / (lerp(LAST_WIDENS_S, FIRST_LANDS_S, v) - leaves));
    out.set(
      lerp(ex + seat.x, x * W, wide),
      lerp(ey + seat.y, (v - 0.5) * H, there),
      lerp(ez + seat.z, 0, there) + bow * swell(gone, 0, 1),
    );
  };
  const fold = 1 - clamp01((pull - slack) / layout.cardHeight);
  return (u: number, v: number, out: Vector3) => {
    peeled(u, v, out);
    if (v <= fold || fold >= 1) return;
    peeled(u, fold, low);
    peeled(u, 1, high);
    out.lerp(low.lerp(high, (v - fold) / (1 - fold)), STRAIGHTER);
  };
}
