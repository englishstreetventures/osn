const BAND_COEFFICIENT = 0.55;

/**
 * How far a view moves for a finger `x` past its edge, on a view `d` long:
 * `c·x·d / (d + c·x)`, UIKit's rubber band. It starts at `c` of the finger's
 * travel and gives less the further the finger goes, never reaching `d`, so a
 * pull past an edge is felt rather than stopped dead. Odd: the sign is the
 * finger's.
 */
export function rubberBand(x: number, d: number, c = BAND_COEFFICIENT): number {
  const pull = Math.abs(x);
  return (Math.sign(x) * c * pull * d) / (d + c * pull);
}

/**
 * How fast the view moves per unit of finger at `x` past the edge — the
 * rubber band's slope, `c / (1 + c·|x|/d)²`. A release from the band hands
 * the spring the view's speed, which is this share of the finger's.
 */
export function bandSlope(x: number, d: number, c = BAND_COEFFICIENT): number {
  return c / (1 + (c * Math.abs(x)) / d) ** 2;
}

const SETTLE_OMEGA = (2 * Math.PI) / 0.3;
const REST_PX = 1;
const REST_SPEED = 30;
const MAX_SETTLE_S = 2;
const SAMPLE_TOLERANCE_PX = 0.35;
const PROBES = [0.25, 0.5, 0.75];
const MIN_GAP_S = 0.0005;
const MAX_STOPS = 64;
const TANGENT_S = 0.001;
const FALLBACK_X1 = 0.17;
const FALLBACK_X2 = 0.04;

/** A release's settle, as a CSS transition runs it. */
export interface SettleCurve {
  /** How long it runs, in ms. */
  duration: number;
  /** The spring, sampled into a CSS `linear()` easing. */
  easing: string;
  /**
   * For an engine without `linear()` (Chrome before 113, Safari before
   * 17.2): one `cubic-bezier()` that leaves at the same speed, never passes
   * the rest, and runs no further the wrong way than the spring.
   */
  fallback: string;
}

function short(n: number, places: number): string {
  return String(Number(n.toFixed(places)));
}

function lowestY1(floor: number): number {
  let y1 = -Infinity;
  for (let i = 1; i < 1000; i++) {
    const s = i / 1000;
    y1 = Math.max(y1, (floor - s * s * (3 - 2 * s)) / (3 * s * (1 - s) ** 2));
  }
  return y1;
}

/** How a settle may end sooner than at rest. */
export interface SettleOptions {
  /**
   * End the curve the first millisecond the spring is within this many px of
   * its target, however fast it still moves; the last of it snaps there. A
   * sheet leaving the screen ends this way, since nobody watches its last few
   * pixels go.
   */
  endWithinPx?: number;
}

/**
 * The settle of something released at `from` px, bound for `to`, moving at
 * `velocity` px per ms — or null when it is already there.
 *
 * A critically damped spring with a 0.3s response, started at the finger's
 * speed, which a fixed-length ease cannot: a flick carries on rather than
 * braking, and a slow release does not jump. It is sampled into `linear()`
 * stops that keep it under 0.4px off the spring from any release a finger
 * makes (up to 10px/ms), and its first stop is the spring's tangent a
 * millisecond in, so the first frame after release moves at the speed the
 * finger had. A release far faster strays further, since that tangent alone
 * does, and so does a curve that would need more than 64 stops, which is
 * sampled again more loosely. It ends at rest, within a pixel of its target
 * and under 30px/s, or with `endWithinPx` once that close. A full 366px from
 * rest settles in about 0.4s, 95% of the
 * way by about 0.23s. A flick faster than the spring can bring to rest would
 * pass its target and come back; the curve ends where it reaches the target
 * instead, so nothing shows beyond the rest.
 */
export function settleCurve(
  from: number,
  to: number,
  velocity: number,
  options: SettleOptions = {},
): SettleCurve | null {
  const distance = to - from;
  if (distance === 0) return null;
  const w = SETTLE_OMEGA;
  const d0 = -distance;
  const v0 = velocity * 1000;
  const b = v0 + w * d0;
  const offset = (t: number) => (d0 + b * t) * Math.exp(-w * t);
  const speed = (t: number) => (v0 - w * b * t) * Math.exp(-w * t);
  const progress = (t: number) => 1 - offset(t) / d0;

  const crossing = b * d0 < 0 ? -d0 / b : Infinity;
  let end = MAX_SETTLE_S;
  for (let ms = 1; ms < MAX_SETTLE_S * 1000; ms++) {
    const t = ms / 1000;
    if (t >= crossing) {
      end = crossing;
      break;
    }
    const left = Math.abs(offset(t));
    if (options.endWithinPx !== undefined && left <= options.endWithinPx) {
      end = t;
      break;
    }
    if (left <= REST_PX && Math.abs(speed(t)) <= REST_SPEED) {
      end = t;
      break;
    }
  }

  const first = Math.min(TANGENT_S, end / 2);
  const sample = (tolerancePx: number): [number, number][] => {
    const stops: [number, number][] = [[first, (v0 / distance) * first]];
    const tolerance = tolerancePx / Math.abs(distance);
    const refine = (a: number, pa: number, z: number, pz: number) => {
      const strays = PROBES.some(
        (u) => Math.abs(progress(a + (z - a) * u) - (pa + (pz - pa) * u)) > tolerance,
      );
      if (strays && z - a > MIN_GAP_S) {
        const m = (a + z) / 2;
        const pm = progress(m);
        refine(a, pa, m, pm);
        refine(m, pm, z, pz);
      } else {
        stops.push([z, pz]);
      }
    };
    refine(first, stops[0]![1], end, progress(end));
    stops.pop();
    return stops;
  };
  let stops = sample(SAMPLE_TOLERANCE_PX);
  for (let loose = 2; stops.length + 2 > MAX_STOPS; loose *= 2) {
    stops = sample(SAMPLE_TOLERANCE_PX * loose);
  }
  const easing = `linear(0, ${stops
    .map(([t, p]) => `${short(p, 5)} ${short((t / end) * 100, 3)}%`)
    .join(", ")}, 1)`;

  const slope = (v0 * end) / distance;
  let x1 = slope > 1 / FALLBACK_X1 ? 1 / slope : FALLBACK_X1;
  if (slope < 0) x1 = Math.min(x1, lowestY1(progress(1 / w - d0 / b)) / slope);
  const fallback = `cubic-bezier(${short(x1, 4)}, ${short(slope * x1, 4)}, ${FALLBACK_X2}, 1)`;

  return { duration: end * 1000, easing, fallback };
}

/**
 * Whether this engine reads a `linear()` easing; Chrome before 113 and Safari
 * before 17.2 do not. Asked when a settle starts, never at import, so a
 * server render that imports this module reads no `CSS`.
 */
export function readsLinearEasing(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("transition-timing-function", "linear(0, 1)")
  );
}
