/** CSS `cubic-bezier()`, solved by halving. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  return (x) => {
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 24; i++) {
      t = (lo + hi) / 2;
      const cx = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3;
      if (cx < x) lo = t;
      else hi = t;
    }
    return 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
  };
}

/** GLSL's `smoothstep(a, b, x)`. */
export function smooth(a: number, b: number, x: number): number {
  const k = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return k * k * (3 - 2 * k);
}

const FRONT_EASE = bezier(0.22, 1, 0.36, 1);
const RIM_EASE = bezier(0.42, 0, 0.58, 1);

const PHASES = {
  anticipation: 0.42,
  travel: 1.9,
  linger: -0.3,
  rimFade: 2.0,
  hairLinger: 0.45,
  hairFade: 1.9,
  dustLife: 1.9,
  dust: 64,
  pillDust: 104,
  faceFrom: 0,
  faceGone: 0.11,
} as const;

export const WAVE = {
  ...PHASES,
  /** The whole run: the anticipation, then the longest of what follows it. */
  duration:
    PHASES.anticipation +
    Math.max(
      PHASES.travel * 0.6,
      PHASES.linger + PHASES.rimFade,
      PHASES.linger + PHASES.hairLinger + PHASES.hairFade,
      PHASES.dustLife,
    ),
} as const;

/** A pill lying on its side, in canvas pixels. */
export interface Pill {
  /** Its middle. */
  readonly x: number;
  readonly y: number;
  /** Half the length of its straight edges. */
  readonly half: number;
  /** The radius of its ends. */
  readonly round: number;
}

/** How much fold a wave from behind its source has. */
export type Folds = "gentle" | "full";

/** Where a wave runs, in the overlay canvas's device pixels. */
export interface Stage {
  /** The canvas. */
  readonly W: number;
  readonly H: number;
  /** Where the frame starts below the canvas's top; above it is the bar. */
  readonly vTop: number;
  /** Device pixels per CSS pixel. */
  readonly dpr: number;
  /** The wave's centre: the source, leaned toward where it was pressed. */
  readonly src: readonly [number, number];
  /** The lean, in radians. */
  readonly tilt: number;
  /** The source's outline, for a wave that leaves from behind it. */
  readonly pill?: Pill;
  /** How much fold that wave has: "gentle" where it is left out. */
  readonly folds?: Folds;
}

/** One soft fold of the cloth a wave from behind its source runs through. */
export interface Fold {
  /** Its crest, as a radius round the front's own middle line. */
  readonly radius: number;
  /** Its breadth. */
  readonly breadth: number;
  /** How far it stands up, which is how hard it is lit and shaded. */
  readonly height: number;
  /** How much gold it carries. */
  readonly gold: number;
}

export interface WaveFrame {
  /** Seconds into the run, and since the front left. */
  readonly t: number;
  readonly since: number;
  /** 0–1: the dust gathered round the source before the front leaves. */
  readonly gathered: number;
  /** The front is a pill round `x`, `y`: `half` is half its straight edges, and 0
   *  for a circle. A wave from behind its source starts on the source's outline and
   *  is a circle once it has gone some way. */
  readonly x: number;
  readonly y: number;
  readonly half: number;
  /** How far the gold reaches from the front, against a full band. */
  readonly tight: number;
  /** 0–1: how much of the gold fades out by the window's edges. */
  readonly hem: number;
  /** 0–1: how much of the source still lies over the wave it leaves from. */
  readonly face: number;
  /** The folds of a wave from behind its source, the front first; else none. */
  readonly folds: readonly Fold[];
  /** How far the folds stray from their radius, along their length. */
  readonly stray: number;
  /** 0–1: the gold that lies behind the front until the cloth has settled. */
  readonly sheet: number;
  /** The front's radius, and the distance it must cover. */
  readonly radius: number;
  readonly reach: number;
  readonly launchR: number;
  readonly swell: number;
  readonly band: number;
  readonly rimOn: number;
  /** Where the rim and the hairline have cleared to. */
  readonly clearR: number;
  readonly hairR: number;
}

function farthest(s: Stage): number {
  const [sx, sy] = s.src;
  const corners: [number, number][] = [
    [0, s.vTop],
    [s.W, s.vTop],
    [0, s.H],
    [s.W, s.H],
  ];
  return Math.max(...corners.map(([cx, cy]) => Math.hypot(cx - sx, cy - sy)));
}

const PULSE_TIGHT = 0.3;

const CLOTH = {
  gentle: {
    height: 0.7,
    stray: 0.055,
    after: [
      { lag: 0.1, height: 0.9, gold: 0.06, breadth: 1.1 },
      { lag: 0.42, height: 0.6, gold: 0.03, breadth: 1.35 },
    ],
  },
  full: {
    height: 1.35,
    stray: 0.08,
    after: [
      { lag: 0.1, height: 0.95, gold: 0.1, breadth: 1 },
      { lag: 0.42, height: 0.6, gold: 0.04, breadth: 1.25 },
    ],
  },
} as const;
const FOLD_RATE = 1.75;

function foldsOf(s: Stage, w: Moving, radius: number): Fold[] {
  const { height, after } = CLOTH[s.folds ?? "gentle"];
  const broad = (r: number) => w.reach * (0.045 + 0.075 * smooth(0, 0.6 * w.reach, r));
  const sunk = (r: number) => 1 - 0.5 * smooth(0.15 * w.reach, w.reach, r);
  const start = smooth(0, 0.03, w.moved);
  const front = {
    radius,
    breadth: broad(radius),
    height: height * start * sunk(radius),
    gold: 1.9 * start * (1 - 0.35 * smooth(0.2 * w.reach, w.reach, radius)),
  };
  const behind = after.map((one) => {
    const since = Math.max(w.since - one.lag, 0);
    const r = s.pill!.round + 1.3 * w.reach * (1 - Math.exp(-since * FOLD_RATE));
    const up =
      smooth(0.12 * w.reach, 0.5 * w.reach, r) *
      sunk(r) *
      (1 - smooth(0.75 * w.reach, 1.25 * w.reach, r));
    return {
      radius: r,
      breadth: broad(r) * one.breadth,
      height: height * one.height * up,
      gold: one.gold * up,
    };
  });
  return [front, ...behind];
}

function frontOf(s: Stage, w: Moving) {
  const { pill } = s;
  if (!pill) {
    return {
      x: s.src[0],
      y: s.src[1],
      half: 0,
      radius: w.radius,
      tight: 1,
      hem: 0,
      face: 0,
      folds: [],
      stray: 0,
      sheet: 0,
    };
  }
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
    face: 1 - smooth(WAVE.faceFrom, WAVE.faceGone, w.since),
    folds: w.since < 0 ? [] : foldsOf(s, w, radius),
    stray: CLOTH[s.folds ?? "gentle"].stray * w.reach * smooth(0, 0.3, w.moved),
    sheet: smooth(0, 0.1, w.moved) * (1 - smooth(0.1, 0.6, w.since)),
  };
}

interface Moving {
  readonly since: number;
  readonly gathered: number;
  readonly moved: number;
  readonly radius: number;
  readonly launchR: number;
  readonly reach: number;
}

/** The whole wave at progress `p` (0–1). */
export function waveAt(s: Stage, p: number): WaveFrame {
  const t = Math.min(Math.max(p, 0), 1) * WAVE.duration;
  const since = t - WAVE.anticipation;
  const gathered = smooth(0, WAVE.anticipation, t);
  const x = Math.min(Math.max(since / WAVE.travel, 0), 1);
  const moved = FRONT_EASE(x);
  const reach = farthest(s) / 0.92;
  const launchR = 14 * s.dpr;
  const over = 0.09 * reach;
  const cover = 0.22 * reach;
  const radius =
    since < 0
      ? launchR * (0.4 + 0.6 * (1 - gathered))
      : launchR + (reach + cover + over - launchR) * moved;
  const fin = 1 - smooth(0.9, 1, t / WAVE.duration);
  const clearAt = (lag: number, fade: number) =>
    launchR + (reach + over) * RIM_EASE(Math.min(Math.max((since - lag) / fade, 0), 1));
  return {
    t,
    since,
    gathered,
    ...frontOf(s, { since, gathered, moved, radius, launchR, reach }),
    reach,
    launchR,
    swell: 0.02 * reach * smooth(0, 0.3, moved),
    band: since < 0 ? gathered * 0.33 : (0.33 + 0.67 * smooth(0, 0.015, x)) * fin,
    rimOn: smooth(0, 0.02, x) * fin,
    clearR: clearAt(WAVE.linger, WAVE.rimFade),
    hairR: clearAt(WAVE.linger + WAVE.hairLinger, WAVE.hairFade),
  };
}

/** The View Transition's mask at `p`: the front, opaque `inner` behind it and clear
 *  `outer` ahead of it. Canvas pixels. A wave from behind its source cuts nothing
 *  until the front leaves the source, and then has a crisp edge that softens. */
export interface Cut {
  readonly x: number;
  readonly y: number;
  readonly half: number;
  readonly r: number;
  readonly inner: number;
  readonly outer: number;
}

export function maskAt(s: Stage, p: number): Cut {
  const w = waveAt(s, p);
  const { x, y, half } = w;
  if (s.pill && w.since < 0) return { x, y, half: 0, r: 0, inner: 0, outer: 0 };
  const soft = s.pill ? w.reach * (1 - w.hem) : w.reach;
  return { x, y, half, r: w.radius, inner: 0.035 * soft, outer: (s.pill ? 0.08 : 0.05) * soft };
}

/** The first progress at which the mask has uncovered the whole frame: the
 *  transition holds that long, and the live page is the new view from then on. */
export function handoverAt(s: Stage): number {
  const far = farthest(s);
  const done = (p: number) => {
    const m = maskAt(s, p);
    return m.r - m.inner >= far;
  };
  if (!done(1)) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (done(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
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

/** How many points of dust a wave there has. */
export const dustCount = (s: Stage): number => (s.pill ? WAVE.pillDust : WAVE.dust);

function pillDustAt(s: Stage, pill: Pill, w: WaveFrame, out: Float32Array): Float32Array {
  for (let i = 0; i < WAVE.pillDust; i++) {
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
    const life = WAVE.dustLife * (0.6 + 0.4 * h3);
    const flung = 1 - Math.exp(-fly * (2.6 + 1.6 * h3));
    const far = w.reach * (0.06 + 0.5 * h2 * h2);
    const rise = (50 + 90 * h3) * (1 - Math.exp(-fly * 5)) - (60 + 60 * h2) * fly * fly;
    const sway = Math.sin(fly * 3 + h1 * 6.28) * 10 * s.dpr * smooth(0, 0.5, fly);
    const [gx, gy] = [edge.x + edge.nx * off, edge.y + edge.ny * off];
    out[i * 4] = gx + dx * far * flung + sway;
    out[i * 4 + 1] = gy + dy * far * flung - rise * s.dpr;
    out[i * 4 + 2] =
      (w.since < 0 ? w.gathered : 1) * (0.45 + 0.55 * h3) * (1 - smooth(life * 0.45, life, fly));
    out[i * 4 + 3] = (2.2 + 2.2 * h1) * s.dpr;
  }
  return out;
}

/**
 * The dust at `w`: `dustCount` points as x, y, alpha and size, written into
 * `out`. It gathers round the source while the wave winds up, then flies out
 * behind the front and fades.
 */
export function dustAt(s: Stage, w: WaveFrame, out: Float32Array): Float32Array {
  if (s.pill) return pillDustAt(s, s.pill, w, out);
  const [sx, sy] = s.src;
  const head = Math.atan2(s.H * 0.6 - sy, s.W * 0.45 - sx);
  for (let i = 0; i < WAVE.dust; i++) {
    const h1 = (i * 0.6180339) % 1;
    const h2 = (i * 0.7548777) % 1;
    const h3 = (i * 0.5698403) % 1;
    const ang = head + (h1 - 0.5) * Math.PI * 1.25 + s.tilt * 0.8;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const r0 = (34 + 64 * h2) * s.dpr;
    const hops = w.t / (0.2 + 0.12 * h3) + h2;
    const along = hops % 1;
    const hop = smooth(0, 0.25, along) * (1 - smooth(0.55, 1, along));
    const fly = Math.max(w.since, 0);
    const life = WAVE.dustLife * (0.6 + 0.4 * h3);
    const gatherDist = r0 * (1 - 0.6 * w.gathered) - hop * 5 * s.dpr;
    const flyDist = w.launchR + (w.radius - w.launchR) * (0.45 + 0.5 * h2);
    const dist =
      w.since < 0 ? gatherDist : gatherDist + (flyDist - gatherDist) * smooth(0, 0.35, fly);
    const sway = Math.sin(fly * 4 + h1 * 6.28) * 9 * s.dpr * smooth(0, 0.3, fly);
    const alpha =
      (w.since < 0 ? w.gathered : 1) * (0.45 + 0.55 * h3) * (1 - smooth(life * 0.55, life, fly));
    out[i * 4] = sx + dx * dist - dy * sway;
    out[i * 4 + 1] = sy + dy * dist + dx * sway;
    out[i * 4 + 2] = alpha;
    out[i * 4 + 3] = (2.2 + 2.2 * h1) * s.dpr;
  }
  return out;
}
