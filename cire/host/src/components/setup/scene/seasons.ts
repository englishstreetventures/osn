import { fourSeasons, type Year } from "./calendar";
import type { Leaves, Scatter } from "./catalogue";

/** OKLCH: lightness 0 to 1, chroma, hue. */
export type Lch = readonly [l: number, c: number, h: number];

/** One month on the desk: a linen dyed for the season, and the sun that month sends across it. */
export interface Light {
  /** The cloth where the sun falls fullest, the cloth itself, and the cloth away from the window. */
  sun: Lch;
  cloth: Lch;
  deep: Lch;
  /** What the shade is made of. It multiplies whatever it lies on, so paper in the sun stays the colour of paper. */
  shade: Lch;
  leaves: Leaves;
  /** What has come down on the cloth. */
  loose?: Scatter;
  /** Where the sun stands: -1 to 1 across the window, and 0 at its highest to 1 at its lowest. */
  across: number;
  low: number;
}
type Dye = Pick<Light, "sun" | "cloth" | "deep" | "shade" | "leaves" | "loose">;
const dye = (
  leaves: Leaves,
  sun: Lch,
  cloth: Lch,
  deep: Lch,
  shade: Lch,
  loose?: Scatter,
): Dye => ({ leaves, sun, cloth, deep, shade, loose });

const NORTH: readonly Dye[] = [
  dye(
    "bare",
    [0.955, 0.012, 235],
    [0.845, 0.032, 245],
    [0.7, 0.05, 254],
    [0.77, 0.034, 262],
    "eucalyptus",
  ),
  dye(
    "bare",
    [0.945, 0.022, 78],
    [0.81, 0.026, 312],
    [0.67, 0.038, 300],
    [0.78, 0.022, 295],
    "crocus",
  ),
  dye(
    "bud",
    [0.955, 0.03, 40],
    [0.86, 0.048, 14],
    [0.735, 0.06, 6],
    [0.79, 0.026, 345],
    "first blossom",
  ),
  dye(
    "young",
    [0.965, 0.04, 108],
    [0.87, 0.062, 126],
    [0.74, 0.076, 136],
    [0.79, 0.018, 130],
    "blossom",
  ),
  dye(
    "full",
    [0.955, 0.07, 110],
    [0.8, 0.105, 124],
    [0.63, 0.105, 134],
    [0.75, 0.024, 138],
    "late blossom",
  ),
  dye(
    "full",
    [0.95, 0.058, 100],
    [0.72, 0.088, 140],
    [0.53, 0.082, 150],
    [0.72, 0.024, 150],
    "roses",
  ),
  dye(
    "full",
    [0.97, 0.056, 98],
    [0.875, 0.102, 90],
    [0.75, 0.114, 82],
    [0.77, 0.014, 160],
    "daisies",
  ),
  dye("full", [0.955, 0.04, 92], [0.8, 0.07, 82], [0.66, 0.08, 72], [0.74, 0.02, 60], "wheat"),
  dye(
    "full",
    [0.935, 0.066, 78],
    [0.755, 0.114, 63],
    [0.59, 0.112, 51],
    [0.72, 0.026, 40],
    "first leaves",
  ),
  dye(
    "turning",
    [0.88, 0.082, 66],
    [0.62, 0.128, 44],
    [0.46, 0.108, 35],
    [0.68, 0.028, 25],
    "leaves",
  ),
  dye(
    "last",
    [0.8, 0.045, 50],
    [0.49, 0.066, 356],
    [0.36, 0.06, 348],
    [0.65, 0.03, 340],
    "last leaves",
  ),
  dye(
    "bare",
    [0.76, 0.034, 85],
    [0.47, 0.052, 256],
    [0.33, 0.056, 262],
    [0.64, 0.034, 268],
    "rosemary",
  ),
];

const WARM: readonly Dye[] = [
  dye(
    "palm",
    [0.97, 0.056, 98],
    [0.875, 0.088, 90],
    [0.75, 0.1, 82],
    [0.77, 0.018, 170],
    "pink bracts",
  ),
  dye(
    "palm",
    [0.96, 0.062, 88],
    [0.83, 0.102, 77],
    [0.69, 0.108, 67],
    [0.75, 0.022, 60],
    "coral bracts",
  ),
  dye(
    "palm",
    [0.95, 0.056, 76],
    [0.765, 0.098, 60],
    [0.61, 0.104, 49],
    [0.73, 0.024, 45],
    "gold bracts",
  ),
  dye(
    "palm",
    [0.94, 0.05, 60],
    [0.72, 0.094, 42],
    [0.56, 0.1, 34],
    [0.72, 0.026, 30],
    "mixed bracts",
  ),
  dye(
    "palm",
    [0.93, 0.044, 40],
    [0.68, 0.088, 22],
    [0.52, 0.092, 15],
    [0.71, 0.028, 10],
    "warm roses",
  ),
  dye(
    "palm",
    [0.93, 0.036, 20],
    [0.66, 0.072, 350],
    [0.5, 0.076, 342],
    [0.71, 0.028, 335],
    "mixed bracts",
  ),
  dye(
    "bamboo",
    [0.95, 0.024, 110],
    [0.76, 0.05, 206],
    [0.59, 0.058, 214],
    [0.74, 0.026, 220],
    "palm",
  ),
  dye(
    "bamboo",
    [0.95, 0.032, 112],
    [0.74, 0.058, 180],
    [0.56, 0.062, 186],
    [0.73, 0.026, 195],
    "mango leaves",
  ),
  dye(
    "bamboo",
    [0.95, 0.044, 110],
    [0.68, 0.07, 158],
    [0.5, 0.068, 163],
    [0.72, 0.026, 168],
    "palm and leaves",
  ),
  dye(
    "bamboo",
    [0.95, 0.054, 108],
    [0.7, 0.08, 140],
    [0.52, 0.076, 147],
    [0.72, 0.026, 155],
    "copper leaves",
  ),
  dye(
    "bamboo",
    [0.96, 0.06, 106],
    [0.785, 0.09, 124],
    [0.62, 0.09, 132],
    [0.75, 0.024, 145],
    "pink bracts",
  ),
  dye(
    "bamboo",
    [0.965, 0.056, 102],
    [0.85, 0.086, 106],
    [0.7, 0.094, 108],
    [0.77, 0.02, 150],
    "mixed bracts",
  ),
];

const MILD: readonly Dye[] = [
  dye(
    "full",
    [0.96, 0.036, 84],
    [0.865, 0.055, 70],
    [0.735, 0.066, 62],
    [0.78, 0.018, 60],
    "warm roses",
  ),
  dye(
    "full",
    [0.965, 0.042, 72],
    [0.85, 0.068, 48],
    [0.72, 0.08, 40],
    [0.77, 0.02, 40],
    "coral bracts",
  ),
  dye(
    "full",
    [0.955, 0.03, 48],
    [0.84, 0.06, 18],
    [0.71, 0.072, 10],
    [0.77, 0.024, 10],
    "pink bracts",
  ),
  dye(
    "full",
    [0.945, 0.026, 40],
    [0.815, 0.05, 345],
    [0.685, 0.062, 337],
    [0.77, 0.026, 335],
    "mixed bracts",
  ),
];

const OPEN: readonly Dye[] = (
  [
    [0.84, 0.03, 60],
    [0.82, 0.045, 30],
    [0.8, 0.055, 10],
    [0.79, 0.07, 48],
    [0.82, 0.075, 82],
    [0.8, 0.065, 112],
    [0.78, 0.055, 140],
    [0.77, 0.045, 172],
    [0.77, 0.045, 220],
    [0.75, 0.045, 255],
    [0.74, 0.045, 290],
    [0.74, 0.045, 335],
  ] as const
).map((cloth) =>
  dye(
    "full",
    [0.955, 0.035, 90],
    cloth,
    [cloth[0] - 0.16, cloth[1] * 1.15, cloth[2]],
    [0.76, 0.024, cloth[2]],
  ),
);

const DESERT: readonly Dye[] = [
  dye(
    "palm",
    [0.965, 0.036, 104],
    [0.865, 0.048, 112],
    [0.735, 0.06, 110],
    [0.78, 0.018, 140],
    "mixed bracts",
  ),
  dye(
    "palm",
    [0.965, 0.042, 92],
    [0.845, 0.062, 82],
    [0.715, 0.072, 76],
    [0.77, 0.02, 70],
    "coral bracts",
  ),
  dye(
    "palm",
    [0.95, 0.05, 74],
    [0.765, 0.082, 57],
    [0.62, 0.09, 49],
    [0.74, 0.024, 45],
    "gold bracts",
  ),
  dye(
    "palm",
    [0.96, 0.044, 86],
    [0.815, 0.066, 78],
    [0.68, 0.076, 71],
    [0.76, 0.02, 65],
    "pink bracts",
  ),
];

const SEASON = new Map([
  ["W", [NORTH[11]!, NORTH[0]!, NORTH[1]!]],
  ["P", NORTH.slice(2, 5)],
  ["S", NORTH.slice(5, 8)],
  ["A", NORTH.slice(8, 11)],
  ["C", MILD],
  ["G", DESERT.slice(0, 2)],
  ["H", WARM.slice(0, 4)],
  ["N", DESERT.slice(2, 4)],
  ["K", MILD],
  ["T", WARM.slice(0, 4)],
  ["M", WARM.slice(6, 10)],
  ["F", WARM.slice(10, 12)],
  ["R", WARM.slice(6, 12)],
  ["D", WARM.slice(0, 6)],
]);
const mix = (a: Lch, b: Lch, t: number): Lch => {
  const turn = ((b[2] - a[2] + 540) % 360) - 180;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] + turn * t + 360) % 360];
};
function dyeAt(dyes: readonly Dye[], i: number, n: number): Dye {
  const at = n === 1 ? (dyes.length - 1) / 2 : (i / (n - 1)) * (dyes.length - 1);
  const [one, two, t] = [dyes[Math.floor(at)]!, dyes[Math.ceil(at)]!, at % 1];
  if (t === 0) return one;
  const near = t < 0.5 ? one : two;
  return {
    leaves: near.leaves,
    loose: near.loose,
    sun: mix(one.sun, two.sun, t),
    cloth: mix(one.cloth, two.cloth, t),
    deep: mix(one.deep, two.deep, t),
    shade: mix(one.shade, two.shade, t),
  };
}
const LEAFY: readonly Scatter[] = ["palm", "mango leaves", "palm and leaves", "copper leaves"];
const PETALS: readonly Scatter[] = [
  "coral bracts",
  "gold bracts",
  "pink bracts",
  "mixed bracts",
  "warm roses",
];
function dyesOf(row: string): readonly Dye[] {
  const same = (a: number, b: number) => row[(a + 12) % 12] === row[(b + 12) % 12];
  const dyes = Array.from({ length: 12 }, (_, m) => {
    let into = 0;
    while (into < 11 && same(m - into - 1, m)) into++;
    let left = 0;
    while (left < 11 && same(m + left + 1, m)) left++;
    return dyeAt(SEASON.get(row[m]!.toUpperCase())!, into, into + left + 1);
  });
  dyes.forEach((d, m) => {
    const [before, after] = [dyes[(m + 11) % 12]!.loose, dyes[(m + 1) % 12]!.loose];
    if (!d.loose || d.loose !== before) return;
    const kin = LEAFY.includes(d.loose) ? LEAFY : PETALS;
    dyes[m] = { ...d, loose: kin.find((k) => k !== before && k !== after) };
  });
  return dyes;
}

const sunIn = (
  dyes: readonly Dye[],
  { from = 0, tall = 1, reach = 1, south = false },
): readonly Light[] =>
  dyes.map((d, i) => {
    const t = ((i + 0.8 + (south ? 6 : 0)) / 12) * Math.PI * 2;
    const across = -Math.sin(t) * reach;
    return {
      ...d,
      across: d.leaves === "palm" ? Math.min(across, 0) : across,
      low: from + tall * (0.5 + 0.5 * Math.cos(t)),
    };
  });

const made = new Map<Year, readonly Light[]>();
/** The twelve lights of one year. */
export function lightsOf(year: Year): readonly Light[] {
  let lights = made.get(year);
  if (!lights) {
    const south = year.endsWith("-");
    lights =
      year === "open"
        ? sunIn(OPEN, { from: 0.3, tall: 0, reach: 0.7 })
        : fourSeasons(year)
          ? sunIn(dyesOf(year.slice(0, 12)), { south })
          : sunIn(dyesOf(year.slice(0, 12)), { tall: 0.16, reach: 0.7, south });
    made.set(year, lights);
  }
  return lights;
}

export type Tone = "light" | "dark";
const css = ([l, c, h]: Lch) => `oklch(${(l * 100).toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(0)})`;

const night = (l: Light) => {
  const amber = (h: number) => h - 15 * Math.exp(-(((h - 94) / 18) ** 2));
  return {
    sun: [0.29 + 0.38 * l.sun[0], l.sun[1] * 1.1 + 0.02, amber(l.sun[2])] as Lch,
    cloth: [0.12 + 0.37 * l.cloth[0], l.cloth[1] * 0.9 + 0.014, amber(l.cloth[2])] as Lch,
    deep: [0.1 + 0.2 * l.deep[0], l.deep[1] * 0.7 + 0.008, amber(l.deep[2])] as Lch,
    shade: [l.shade[0] * 0.7, l.shade[1], l.shade[2]] as Lch,
  };
};

/** The relative luminance WCAG measures contrast by. */
export function luminance([l, c, h]: Lch): number {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  return (
    0.2126 * clip(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S) +
    0.7152 * clip(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S) +
    0.0722 * clip(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)
  );
}
const INK: Lch = [0.25, 0.018, 340];
const CREAM: Lch = [0.97, 0.012, 90];
const contrast = (one: Lch, other: Lch) => {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
function swatch(now: Pick<Light, "cloth" | "deep">) {
  const lab = ([l, c, h]: Lch) =>
    [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
  const [one, two] = [lab(now.cloth), lab(now.deep)];
  const [l, a, b] = one.map((v, i) => v * 0.62 + two[i]! * 0.38) as [number, number, number];
  let tile: Lch = [l, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
  const on = contrast(INK, tile) > contrast(CREAM, tile) ? INK : CREAM;
  while (contrast(on, tile) < 5) tile = [tile[0] + (on === INK ? 0.005 : -0.005), tile[1], tile[2]];
  return { tile, on };
}

/** The custom properties one light sets, read by the desk, the page and the month tiles alike. */
export function lightVars(l: Light, tone: Tone) {
  const now = tone === "dark" ? night(l) : l;
  const air: Lch =
    tone === "dark"
      ? [0.2, Math.min(0.045, l.cloth[1] * 0.5), l.cloth[2]]
      : [0.9, Math.min(0.036, 0.006 + l.cloth[1] * 0.34), l.cloth[2]];
  const { tile, on } = swatch(now);
  return {
    "--lit": css(now.sun),
    "--cloth": css(now.cloth),
    "--deep": css(now.deep),
    "--tint": css(now.shade),
    "--air": css(air),
    "--tile": css(tile),
    "--on": css(on),
  };
}
