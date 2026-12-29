import {
  bezier,
  ROUND,
  roundHole,
  smooth,
  WAVE,
  type Fold,
  type Hole,
  type Moving,
  type Pill,
  type Stage,
  type WaveFrame,
} from "./wave";

const PULSE_TIGHT = 0.3;

const CLOTH = {
  travel: 2.9,
  dustLife: 2.5,
  dust: 104,
  faceGone: 0.11,
  duration: WAVE.anticipation + 2.5,
} as const;
const CLOTH_EASE = bezier(0.12, 0.42, 0.52, 1);

function foldOf(w: Moving, radius: number): Fold {
  const far = radius / w.reach;
  const start = smooth(0, 0.03, w.moved);
  const spent = 1 - smooth(0.88, 1.2, far);
  return {
    breadth: w.reach * (0.045 + 0.075 * smooth(0, 0.6, far)),
    height: 0.75 * start * (1 - 0.4 * smooth(0.15, 1, far)) * spent,
    gold: 2.3 * start * (1 - 0.25 * smooth(0.2, 1, far)) * spent,
    stray: 0.055 * w.reach * smooth(0, 0.3, w.moved),
  };
}

function frontOf(pill: Pill, s: Stage, w: Moving) {
  const grown =
    w.since < 0
      ? w.launchR * 0.6 * (1 - w.gathered)
      : w.radius - w.launchR * (1 - smooth(0, 0.3, w.moved));
  const lean = s.src[0] - pill.x;
  const room = Math.max(0.4 * w.reach, 2 * (pill.half + pill.round + Math.abs(lean)));
  const k = w.since < 0 ? 0 : smooth(0, room, grown);
  const radius = pill.round * (1 - k) + grown;
  return {
    x: pill.x + lean * k,
    y: pill.y,
    half: pill.half * (1 - k),
    radius,
    tight: PULSE_TIGHT + (1 - PULSE_TIGHT) * smooth(0, 0.06, w.moved),
    hem: 1 - smooth(0, 0.06, w.moved),
    face: 1 - smooth(0, CLOTH.faceGone, w.since),
    fold: w.since < 0 ? undefined : foldOf(w, radius),
  };
}

/** The point a share `f` (0–1) of the way round a pill, from its right end toward
 *  its lower edge, and the way out from there. */
export function outlineAt(pill: Pill, f: number): { x: number; y: number; nx: number; ny: number } {
  const { half, round } = pill;
  const arc = Math.PI * round;
  const straight = 2 * half;
  const u = (((f % 1) + 1) % 1) * 2 * (arc + straight);
  const at = (side: number, turn: number) => {
    const nx = Math.cos(turn);
    const ny = Math.sin(turn);
    return { x: pill.x + side * half + nx * round, y: pill.y + ny * round, nx, ny };
  };
  const along = (x: number, ny: number) => ({ x: pill.x + x, y: pill.y + ny * round, nx: 0, ny });
  if (u < arc / 2) return at(1, u / round);
  if (u < arc / 2 + straight) return along(half - (u - arc / 2), 1);
  if (u < arc * 1.5 + straight) return at(-1, (u - straight) / round);
  if (u < arc * 1.5 + 2 * straight) return along(u - arc * 1.5 - straight - half, -1);
  return at(1, (u - 2 * straight) / round);
}

function dustAt(pill: Pill, s: Stage, w: WaveFrame, out: Float32Array): Float32Array {
  for (let i = 0; i < CLOTH.dust; i++) {
    const h1 = (i * 0.6180339) % 1;
    const h2 = (i * 0.7548777) % 1;
    const h3 = (i * 0.5698403) % 1;
    const edge = outlineAt(pill, h1);
    const dx = Math.cos(h1 * 2 * Math.PI);
    const dy = Math.sin(h1 * 2 * Math.PI);
    const along = (w.t / (0.2 + 0.12 * h3) + h2) % 1;
    const hop = smooth(0, 0.25, along) * (1 - smooth(0.55, 1, along));
    const off = (10 + 46 * h2) * s.dpr * (1 - 0.6 * w.gathered) - hop * 5 * s.dpr;
    const fly = Math.max(w.since, 0);
    const life = CLOTH.dustLife * (0.6 + 0.4 * h3);
    const pace = fly * (WAVE.dustLife / CLOTH.dustLife);
    const flung = 1 - Math.exp(-pace * (2.6 + 1.6 * h3));
    const far = w.reach * (0.06 + 0.5 * h2 * h2);
    const rise = (50 + 90 * h3) * (1 - Math.exp(-pace * 5)) - (60 + 60 * h2) * pace * pace;
    const sway = Math.sin(pace * 3 + h1 * 6.28) * 10 * s.dpr * smooth(0, 0.5, fly);
    const [gx, gy] = [edge.x + edge.nx * off, edge.y + edge.ny * off];
    out[i * 4] = gx + dx * far * flung + sway;
    out[i * 4 + 1] = gy + dy * far * flung - rise * s.dpr;
    out[i * 4 + 2] =
      (w.since < 0 ? w.gathered : 1) * (0.45 + 0.55 * h3) * (1 - smooth(life * 0.45, life, fly));
    out[i * 4 + 3] = (2.2 + 2.2 * h1) * s.dpr;
  }
  return out;
}

function holeMask(cut: Hole, width: number): string {
  const { x, y, half, a, b } = cut;
  if (half < 0.5) return roundHole(cut);
  const ends = `transparent ${a.toFixed(1)}px, #000 ${b.toFixed(1)}px`;
  const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  const [from, to] = [snap(x - half), snap(x + half)];
  const at = (v: number) => `${(y + v).toFixed(1)}px`;
  const strip = `#000 ${at(-b)}, transparent ${at(-a)}, transparent ${at(a)}, #000 ${at(b)}`;
  return [
    `${ROUND} ${from}px ${at(0)}, ${ends}) 0 0 / ${from}px 100% no-repeat`,
    `linear-gradient(${strip}) ${from}px 0 / ${to - from}px 100% no-repeat`,
    `${ROUND} 0px ${at(0)}, ${ends}) ${to}px 0 / ${width - to}px 100% no-repeat`,
  ].join(", ");
}

/** The part of a stage that sets a wave off from behind the source outlined by `pill`.
 *  Its mask cuts nothing until the front leaves the source, and then has a crisp edge
 *  that softens. */
export const behind = (pill: Pill): Pick<Stage, "pill" | "moves"> => ({
  pill,
  moves: {
    duration: CLOTH.duration,
    travel: CLOTH.travel,
    ease: CLOTH_EASE,
    front: (s, w) => frontOf(pill, s, w),
    softness: (w) => {
      if (w.since < 0) return null;
      const soft = w.reach * (1 - w.hem);
      return [0.035 * soft, 0.06 * soft];
    },
    hole: holeMask,
    dust: CLOTH.dust,
    dustAt: (s, w, out) => dustAt(pill, s, w, out),
  },
});
