import type { Loose, Piece } from "../../../src/components/setup/scene/catalogue";
import { random } from "./sunlight";

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function noise(cells: number, seed: number): (u: number, v: number) => number {
  const next = random(seed);
  const grid = Float32Array.from({ length: cells * cells }, next);
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  return (u, v) => {
    const ix = Math.floor(u);
    const iy = Math.floor(v);
    const fx = (u - ix) ** 2 * (3 - 2 * (u - ix));
    const fy = (v - iy) ** 2 * (3 - 2 * (v - iy));
    const g = (i: number, j: number) => grid[wrap(iy + j) * cells + wrap(ix + i)]!;
    return (
      (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy
    );
  };
}

interface Surface {
  half: (t: number) => number;
  notch?: number;
  height: (t: number, v: number, s: number) => number;
  colour: (t: number, v: number, s: number) => Rgb;
  thin: number;
  stalk?: { long: number; wide: number; colour: Rgb };
}

const BLUSH: readonly [Rgb, Rgb, Rgb][] = [
  [
    [0.86, 0.44, 0.54],
    [0.98, 0.77, 0.82],
    [1, 0.92, 0.93],
  ],
  [
    [0.84, 0.4, 0.51],
    [0.97, 0.71, 0.78],
    [1, 0.87, 0.9],
  ],
  [
    [0.9, 0.56, 0.62],
    [0.99, 0.86, 0.88],
    [1, 0.95, 0.95],
  ],
];
const ROSE: readonly [Rgb, Rgb, Rgb][] = [
  [
    [0.97, 0.88, 0.72],
    [0.97, 0.76, 0.75],
    [0.92, 0.58, 0.62],
  ],
  [
    [0.98, 0.91, 0.78],
    [0.99, 0.85, 0.83],
    [0.96, 0.71, 0.73],
  ],
  [
    [0.95, 0.82, 0.68],
    [0.93, 0.65, 0.67],
    [0.84, 0.44, 0.52],
  ],
];
const FALL: readonly [Rgb, Rgb, Rgb, Rgb][] = [
  [
    [0.68, 0.6, 0.29],
    [0.81, 0.62, 0.29],
    [0.66, 0.41, 0.19],
    [0.87, 0.76, 0.5],
  ],
  [
    [0.79, 0.57, 0.28],
    [0.73, 0.4, 0.19],
    [0.5, 0.22, 0.13],
    [0.87, 0.67, 0.43],
  ],
  [
    [0.6, 0.29, 0.17],
    [0.52, 0.18, 0.13],
    [0.33, 0.12, 0.1],
    [0.75, 0.47, 0.33],
  ],
  [
    [0.5, 0.56, 0.31],
    [0.71, 0.65, 0.34],
    [0.67, 0.49, 0.24],
    [0.75, 0.74, 0.52],
  ],
  [
    [0.47, 0.35, 0.23],
    [0.41, 0.29, 0.2],
    [0.27, 0.18, 0.13],
    [0.6, 0.48, 0.36],
  ],
];
const GLOSSY: readonly [Rgb, Rgb, Rgb, Rgb][] = [
  [
    [0.3, 0.44, 0.2],
    [0.22, 0.38, 0.17],
    [0.15, 0.29, 0.13],
    [0.68, 0.73, 0.42],
  ],
  [
    [0.42, 0.52, 0.24],
    [0.34, 0.47, 0.2],
    [0.27, 0.38, 0.16],
    [0.76, 0.78, 0.48],
  ],
  [
    [0.68, 0.42, 0.3],
    [0.6, 0.33, 0.25],
    [0.46, 0.25, 0.2],
    [0.86, 0.66, 0.5],
  ],
];
const CROCUS: readonly [Rgb, Rgb, Rgb, Rgb][] = [
  [
    [0.68, 0.6, 0.72],
    [0.74, 0.65, 0.84],
    [0.87, 0.81, 0.93],
    [0.5, 0.38, 0.64],
  ],
  [
    [0.75, 0.69, 0.78],
    [0.84, 0.78, 0.9],
    [0.94, 0.91, 0.97],
    [0.62, 0.52, 0.74],
  ],
];
const PAPERY: readonly [Rgb, Rgb, Rgb][] = [
  [
    [0.62, 0.13, 0.38],
    [0.79, 0.25, 0.5],
    [0.87, 0.45, 0.63],
  ],
  [
    [0.76, 0.33, 0.22],
    [0.89, 0.52, 0.38],
    [0.94, 0.7, 0.57],
  ],
  [
    [0.8, 0.55, 0.24],
    [0.92, 0.73, 0.42],
    [0.96, 0.85, 0.62],
  ],
];

function surfaceOf(p: Piece): Surface {
  const next = random(p.seed * 7919);
  const n = noise(16, p.seed + 3);
  const curl = p.curl ?? 1;
  const lean = (next() - 0.5) * 0.9;
  if (p.kind === "blossom") {
    const [base, mid, tip] = BLUSH[p.shade]!;
    return {
      half: (t) => 0.43 * Math.sin(Math.PI * t ** 1.18) ** 0.62 * (0.5 + 0.5 * step(0, 0.4, t)),
      notch: 0.12 + next() * 0.05,
      height: (t, v, s) =>
        curl * (0.34 * v * v * (1 + lean * Math.sign(v)) * 3 + 0.12 * (t - 0.4) ** 2) +
        0.004 * Math.sin(Math.atan2(v, t + 0.12) * 34) +
        0.02 * n(t * 4, v * 5 + 4) +
        0.02 * s ** 6,
      colour: (t, v) =>
        mix(
          mix(base, mid, step(0, 0.3, t)),
          tip,
          step(0.25, 0.95, t + (n(t * 5 + 3, v * 6 + 9) - 0.5) * 0.3),
        ),
      thin: 1,
    };
  }
  if (p.kind === "crocus") {
    const [base, mid, tip, vein] = CROCUS[p.shade]!;
    return {
      half: (t) => 0.27 * Math.sin(Math.PI * t ** 0.9) ** 0.74 * (0.62 + 0.38 * step(0, 0.35, t)),
      height: (t, v, s) =>
        curl * (1.1 * v * v * (1 + lean * Math.sign(v)) + 0.24 * (t - 0.4) ** 2) +
        0.045 * n(t * 3, v * 4 + 5) +
        0.01 * s * s,
      colour: (t, v) => {
        const lines = 0.5 + 0.5 * Math.sin(Math.atan2(v, t + 0.55) * 92 + n(t * 5, v * 9) * 2.4);
        return mix(
          mix(mix(base, mid, step(0, 0.3, t)), tip, step(0.3, 1, t)),
          vein,
          0.42 * lines ** 5 * (1 - step(0.35, 0.95, t)),
        );
      },
      thin: 0.85,
    };
  }
  if (p.kind === "rose") {
    const [base, mid, tip] = ROSE[p.shade]!;
    const wave = next() * 6;
    const side = next() < 0.5 ? 1 : -1;
    const wide = 0.5 + next() * 0.06;
    return {
      half: (t) =>
        wide *
        1.12 *
        t ** 0.54 *
        Math.sqrt(Math.max(0, 1 - t ** 4)) *
        (1 + 0.022 * Math.sin(t * 9 + wave)),
      notch: 0.035,
      height: (t, v, s) => {
        const rim = step(0.62, 1, Math.hypot(v * 1.55, Math.max(0, t - 0.42) * 1.5));
        return (
          curl * (0.42 * v * v * (1 + lean * Math.sign(v)) + 0.2 * (t - 0.4) ** 2) -
          0.075 * rim * (0.55 + 0.45 * Math.tanh(v * side * 7)) +
          0.02 * rim * Math.sin(Math.atan2(v, t - 0.3) * 5 + wave) +
          0.055 * n(t * 2.2, v * 2.4 + 7) +
          0.0007 * Math.sin(Math.atan2(v, t + 0.1) * 44) +
          0.004 * s * s
        );
      },
      colour: (t, v) => {
        const out = Math.hypot(v * 1.3, t * 0.9);
        const c = mix(
          mix(base, mid, step(0.02, 0.42, t)),
          tip,
          0.85 * step(0.45, 1.02, out + (n(t * 3, v * 4 + 2) - 0.5) * 0.4),
        );
        return mix(
          c,
          tip,
          0.1 * (0.5 + 0.5 * Math.sin(Math.atan2(v, t + 0.14) * 58 + n(t * 6, v * 6) * 3)),
        );
      },
      thin: 1,
    };
  }
  const veins = (t: number, v: number, many: number, slope: number) => {
    const a = Math.abs(v);
    const at =
      (t - a * slope - a * a * 1.1 + (n(t * 3, 11) - 0.5) * 0.07) * many + (v > 0 ? 0.42 : 0);
    const off = at - Math.floor(at) - 0.5;
    return { line: Math.exp(-((off / 0.045) ** 2)), swell: Math.cos(off * Math.PI) };
  };
  if (p.kind === "bract") {
    const [deep, mid, pale] = PAPERY[p.shade]!;
    return {
      half: (t) =>
        0.4 *
        Math.sin(Math.PI * t ** 0.74) ** 0.86 *
        (1 - 0.18 * t) *
        (1 + 0.03 * Math.sin(t * 19)),
      height: (t, v, s) => {
        const w = veins(t, v, 5, 0.7);
        return (
          curl * (0.55 * v * v * (1 + lean * Math.sign(v)) + 0.26 * (t - 0.45) ** 2) -
          0.0035 * w.line +
          0.004 * w.swell -
          0.008 * Math.exp(-((v / 0.012) ** 2)) +
          0.085 * n(t * 3.6, v * 5 + 3) +
          0.012 * n(t * 11, v * 13) +
          0.01 * s * s
        );
      },
      colour: (t, v, s) => {
        const w = veins(t, v, 5, 0.7);
        const body = mix(
          mid,
          pale,
          0.8 * step(0.1, 0.95, Math.abs(s)) * (0.4 + n(t * 5, v * 6)) + 0.25 * n(t * 9, v * 11),
        );
        return mix(
          body,
          deep,
          Math.min(
            1,
            0.3 * w.line * (1 - Math.abs(s) * 0.6) +
              0.5 * Math.exp(-((v / 0.009) ** 2)) +
              0.5 * step(0.28, 0, t),
          ),
        );
      },
      thin: 0.75,
    };
  }
  if (p.kind === "mango") {
    const [rib, mid, edge, vein] = GLOSSY[p.shade]!;
    const wave = next() * 6;
    return {
      half: (t) => 0.142 * Math.sin(Math.PI * t ** 0.86) ** 0.78 * (1 - 0.34 * step(0.66, 1, t)),
      height: (t, v, s) => {
        const w = veins(t, v, 13, 0.36);
        return (
          curl * (0.95 * v * v * (1 + lean * Math.sign(v)) + 0.26 * (t - 0.4) ** 2) +
          0.011 * s * s * Math.sin(t * 17 + wave) +
          0.0032 * w.swell -
          0.016 * Math.exp(-((v / 0.012) ** 2)) +
          0.022 * n(t * 3, v * 5)
        );
      },
      colour: (t, v, s) => {
        const w = veins(t, v, 13, 0.36);
        const c = mix(
          mix(rib, mid, step(0.05, 0.6, Math.abs(s))),
          edge,
          0.7 * step(0.55, 1, Math.abs(s)) + 0.3 * n(t * 5, v * 7) - 0.15,
        );
        return mix(
          c,
          vein,
          0.26 * w.line * (1 - Math.abs(s) * 0.4) + 0.75 * Math.exp(-((v / 0.0075) ** 2)),
        );
      },
      thin: 0.3,
      stalk: { long: 0.12, wide: 0.02, colour: mix(vein, edge, 0.35) },
    };
  }
  const [rib, mid, edge, vein] = FALL[p.shade]!;
  const teeth = (t: number) => {
    const saw = (x: number) => 1 - (x - Math.floor(x));
    return 1 - 0.06 * saw(t * 15 + 0.2) * (0.6 + n(t * 9, 2)) - 0.03 * saw(t * 47);
  };
  const width = 0.29 + next() * 0.05;
  const patch = next() * 9;
  return {
    half: (t) =>
      width * Math.sin(Math.PI * t ** 0.7) ** 0.82 * (1 - 0.3 * t) * 1.16 * teeth(t) + 0.002,
    height: (t, v, s) => {
      const w = veins(t, v, 8.4, 0.46);
      return (
        curl *
          (0.7 * v * v * (1 + lean * Math.sign(v)) +
            0.3 * (t - 0.35) ** 2 +
            0.06 * s ** 4 * n(t * 5 + 2, 3)) +
        0.0026 * w.line +
        0.0062 * w.swell * (1 - Math.abs(s) * 0.5) * (0.5 + n(t * 7 + 1, v * 6)) -
        0.011 * Math.exp(-((v / 0.014) ** 2)) +
        0.06 * n(t * 3.4, v * 4.4) +
        0.012 * n(t * 10, v * 12) +
        0.0022 * n(t * 40, v * 44)
      );
    },
    colour: (t, v, s) => {
      const w = veins(t, v, 8.4, 0.46);
      const worn = n(t * 4.4 + patch, v * 6 + patch) * 0.6 + n(t * 12, v * 14 + patch) * 0.4;
      let c = mix(
        rib,
        mid,
        step(0.05, 0.62, Math.abs(s) + (worn - 0.5) * 1.1 - 0.1 * (1 - w.swell)),
      );
      c = mix(c, edge, step(0.5, 1.15, Math.abs(s) * 0.72 + t * 0.2 + (worn - 0.42) * 1.05));
      c = mix(c, edge, 0.5 * step(0.74, 0.92, n(t * 19 + 5, v * 21 + 8)));
      c = mix(
        c,
        vein,
        0.34 * w.line * (1 - Math.abs(s) * 0.55) + 0.62 * Math.exp(-((v / 0.0085) ** 2)),
      );
      return mix(
        c,
        [edge[0] * 0.6, edge[1] * 0.6, edge[2] * 0.6],
        step(0.93, 1, Math.abs(s)) * 0.45,
      );
    },
    thin: 0.42,
    stalk: { long: 0.36, wide: 0.021, colour: mix(vein, edge, 0.45) },
  };
}

const FINE = 12;
const canvas = (w: number, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

interface Lie {
  turn: number;
  long: number;
  flat?: number;
  bend?: number;
}
const heldAt = (f: Surface) => (f.stalk ? 0.36 : 0.5);

function render(f: Surface, lie: Lie): HTMLCanvasElement {
  const long = lie.long * FINE;
  const size = Math.ceil(long * (f.stalk ? 1.5 : 1.16)) + 2;
  const c = canvas(size);
  const ctx = c.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const cos = Math.cos(lie.turn);
  const sin = Math.sin(lie.turn);
  const flat = lie.flat ?? 1;
  const shift = heldAt(f);
  const bend = lie.bend ?? 0;
  const place = (x: number, y: number) => {
    const dx = (x - size / 2) / long;
    const dy = (y - size / 2) / long;
    const t = dx * cos + dy * sin + shift;
    return { t, v: (-dx * sin + dy * cos) / flat - bend * (t - 0.5) ** 2 };
  };
  let widest = 0;
  for (let i = 1; i < 24; i++) widest = Math.max(widest, f.half(i / 24));
  widest = widest * 1.08 + 3 / long;
  const rise = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const { t, v } = place(x, y);
      if (t < -0.02 || t > 1.02 || Math.abs(v) > widest) continue;
      const on = Math.min(0.999, Math.max(0.001, t));
      const h = f.half(on);
      if (Math.abs(v) < h + 3 / long)
        rise[y * size + x] = f.height(on, v, Math.max(-1, Math.min(1, v / h)));
    }
  const at = (x: number, y: number) =>
    rise[Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x))]!;
  const sun = [-0.46, -0.58, 0.67] as const;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const { t, v } = place(x, y);
      const o = (y * size + x) * 4;
      let cover = 0;
      let c3: Rgb = [0, 0, 0];
      if (t > 0 && t < 1 && Math.abs(v) < widest) {
        const h = f.half(t);
        const tip = f.notch ? 1 - f.notch * Math.exp(-((v / 0.075) ** 2)) - t : 1;
        cover = Math.min(1, Math.max(0, Math.min((h - Math.abs(v)) * long * flat, tip * long)));
        if (cover > 0) {
          const s = Math.max(-1, Math.min(1, v / h));
          c3 = f.colour(t, v, s);
        }
      }
      if (cover < 1 && f.stalk && t <= 0.03 && t > -f.stalk.long) {
        const k = -t / f.stalk.long;
        const sv = v - 0.09 * k * k * (bend > 0 ? 1 : -1);
        const w = f.stalk.wide * (0.55 + 0.45 * k) * 0.5;
        const on = Math.min(1, Math.max(0, (w - Math.abs(sv)) * long * flat + 0.5));
        if (on > cover) {
          cover = on;
          const round = 0.72 + 0.5 * -(sv / w) * (cos > 0 ? 1 : -1) * 0.6;
          c3 = [f.stalk.colour[0] * round, f.stalk.colour[1] * round, f.stalk.colour[2] * round];
        }
      }
      if (cover <= 0) continue;
      const gx = ((at(x + 1, y) - at(x - 1, y)) * long) / 2;
      const gy = ((at(x, y + 1) - at(x, y - 1)) * long) / 2;
      const len = Math.hypot(gx, gy, 1);
      const lambert = Math.max(0, (-gx * sun[0] - gy * sun[1] + sun[2]) / len);
      const lit = 0.5 + 0.7 * lambert + f.thin * 0.42 * (1 - lambert);
      const shine = Math.max(0, (-gx * -0.28 - gy * -0.36 + 0.89) / len) ** 16 * 0.035;
      for (let k = 0; k < 3; k++) image.data[o + k] = Math.min(255, 255 * (c3[k]! * lit + shine));
      image.data[o + 3] = cover * 255;
    }
  ctx.putImageData(image, 0, 0);
  return c;
}

function put(
  ctx: CanvasRenderingContext2D,
  f: Surface,
  x: number,
  y: number,
  lie: Lie,
  under = 0.4,
): void {
  const c = render(f, lie);
  const held = heldAt(f) * lie.long;
  const left = (x + Math.cos(lie.turn) * held) * FINE - c.width / 2;
  const top = (y + Math.sin(lie.turn) * held) * FINE - c.height / 2;
  if (under > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.shadowColor = `rgb(0 0 0 / ${under})`;
    ctx.shadowBlur = 0.7 * FINE;
    ctx.shadowOffsetX = 4000 + 0.22 * FINE;
    ctx.shadowOffsetY = 0.36 * FINE;
    ctx.drawImage(c, left - 4000, top);
    ctx.restore();
  }
  ctx.drawImage(c, left, top);
}

function stem(
  ctx: CanvasRenderingContext2D,
  points: readonly (readonly [number, number])[],
  from: number,
  to: number,
  colour: Rgb,
): void {
  const tone = (k: number) =>
    `rgb(${colour.map((v) => Math.min(255, v * k * 255).toFixed(0)).join(" ")})`;
  ctx.save();
  ctx.lineCap = "round";
  for (const [k, thick, off] of [
    [0.62, 1, 0],
    [1, 0.7, -0.12],
    [1.32, 0.26, -0.24],
  ] as const)
    for (let i = 1; i < points.length; i++) {
      const w = from + ((to - from) * i) / points.length;
      ctx.strokeStyle = tone(k);
      ctx.lineWidth = w * thick * FINE;
      ctx.beginPath();
      ctx.moveTo((points[i - 1]![0] + off * w) * FINE, (points[i - 1]![1] + off * w) * FINE);
      ctx.lineTo((points[i]![0] + off * w) * FINE, (points[i]![1] + off * w) * FINE);
      ctx.stroke();
    }
  ctx.restore();
}
function bow(
  x: number,
  y: number,
  turn: number,
  long: number,
  by: number,
  count: number,
): [x: number, y: number, turn: number][] {
  const out: [number, number, number][] = [[x, y, turn]];
  for (let i = 1; i <= count; i++) {
    const a = turn + (by * i) / count;
    x += (Math.cos(a) * long) / count;
    y += (Math.sin(a) * long) / count;
    out.push([x, y, a]);
  }
  return out;
}
const xy = (points: readonly (readonly [number, number, number])[]) =>
  points.map(([x, y]) => [x, y] as const);

function made(p: Piece): HTMLCanvasElement {
  const next = random(p.seed * 104729);
  const size = p.long * 1.24;
  const c = canvas(Math.ceil(size * FINE));
  const ctx = c.getContext("2d")!;
  const n = noise(16, p.seed + 40);
  const mid = size / 2;
  const [cos, sin] = [Math.cos(p.turn), Math.sin(p.turn)];
  const start = [mid - (cos * p.long) / 2, mid - (sin * p.long) / 2] as const;

  if (p.kind === "daisy") {
    const r = p.long * 0.235;
    const [fx, fy] = [mid + (cos * p.long) / 2 - cos * r, mid + (sin * p.long) / 2 - sin * r];
    const line = bow(start[0], start[1], p.turn - 0.16, p.long * 0.72, 0.3, 14);
    const dx = fx - line.at(-1)![0];
    const dy = fy - line.at(-1)![1];
    stem(
      ctx,
      line.map(([x, y], i) => [x + (dx * i) / 14, y + (dy * i) / 14] as const),
      0.5,
      0.42,
      [0.45, 0.55, 0.28],
    );
    const ray = (seed: number): Surface => {
      const w = 0.098 + random(seed)() * 0.022;
      const g = random(seed + 9)() * 5;
      return {
        half: (t) =>
          w *
          (0.5 + 0.5 * step(0, 0.4, t)) *
          Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.84) / 0.165) ** 2)),
        height: (t, v) =>
          0.0045 * Math.cos((v / w) * 6.2) +
          1.6 * v * v +
          0.1 * (t - 0.3) ** 2 +
          0.03 * n(t * 3 + g, v * 9 + g),
        colour: (t) => mix([0.88, 0.89, 0.74], [0.985, 0.98, 0.96], step(0, 0.32, t)),
        thin: 0.9,
      };
    };
    const count = 19;
    for (const layer of [0, 1])
      for (let i = 0; i < count; i++) {
        if (i % 2 !== layer) continue;
        const a = (i / count) * Math.PI * 2 + (next() - 0.5) * 0.16;
        put(
          ctx,
          ray(p.seed * 50 + i),
          fx + Math.cos(a) * r * 0.2,
          fy + Math.sin(a) * r * 0.2,
          { turn: a, long: r * (0.76 + next() * 0.12), bend: (next() - 0.5) * 0.24 },
          0.3,
        );
      }
    const er = r * 0.27 * FINE;
    ctx.save();
    ctx.shadowColor = "rgb(60 50 20 / 0.45)";
    ctx.shadowBlur = 0.5 * FINE;
    ctx.shadowOffsetY = 0.2 * FINE;
    ctx.fillStyle = "rgb(196 142 34)";
    ctx.beginPath();
    ctx.arc(fx * FINE, fy * FINE, er, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    for (let i = 150; i > 0; i--) {
      const a = i * 2.39996;
      const q = Math.sqrt(i / 150);
      const x = Math.cos(a) * q * er * 0.96;
      const y = Math.sin(a) * q * er * 0.96;
      const facing = 0.72 + 0.34 * (-(x * 0.5 + y * 0.62) / er) + 0.16 * (1 - q);
      const g = q < 0.36 ? [206, 178, 62] : [236, 178, 44];
      ctx.fillStyle = `rgb(${g.map((v) => Math.min(255, v * facing * (0.92 + next() * 0.16)).toFixed(0)).join(" ")})`;
      ctx.beginPath();
      ctx.arc(fx * FINE + x, fy * FINE + y, er * 0.085, 0, Math.PI * 2);
      ctx.fill();
    }
    return c;
  }

  if (p.kind === "wheat") {
    const line = bow(start[0], start[1], p.turn - 0.14, p.long * 0.78, 0.34, 26);
    stem(ctx, xy(line), 0.62, 0.4, [0.79, 0.64, 0.36]);
    const ear = line.slice(12);
    ctx.save();
    ctx.lineCap = "round";
    ear.forEach(([x, y, a], i) => {
      for (const side of [-1, 1]) {
        const lean = a + side * (0.2 + next() * 0.12);
        const reach = p.long * (0.24 + next() * 0.08) * (0.7 + (0.3 * i) / ear.length);
        const [ex, ey] = [
          x + Math.cos(lean - side * 0.06) * reach,
          y + Math.sin(lean - side * 0.06) * reach,
        ];
        for (const [tone, w, off] of [
          ["rgb(150 112 52)", 0.2, 0.06],
          ["rgb(232 201 132)", 0.12, 0],
        ] as const) {
          ctx.strokeStyle = tone;
          ctx.lineWidth = w * FINE;
          ctx.beginPath();
          ctx.moveTo(x * FINE, (y + off) * FINE);
          ctx.quadraticCurveTo(
            (x + Math.cos(lean) * reach * 0.5) * FINE,
            (y + Math.sin(lean) * reach * 0.5 + off) * FINE,
            ex * FINE,
            (ey + off) * FINE,
          );
          ctx.stroke();
        }
      }
    });
    ctx.restore();
    const grain = (seed: number): Surface => {
      const warm = random(seed)();
      return {
        half: (t) => 0.225 * Math.sin(Math.PI * t ** 0.78) ** 0.78,
        height: (t, v) =>
          -2.1 * v * v -
          0.5 * (t - 0.45) ** 2 -
          0.03 * Math.exp(-(((v - 0.03) / 0.022) ** 2)) +
          0.05 * n(t * 6 + seed, v * 9),
        colour: (t, v, s) =>
          mix(
            mix([0.76 - warm * 0.06, 0.56, 0.28], [0.93, 0.77, 0.46], step(0.05, 0.75, t)),
            [0.64, 0.44, 0.2],
            step(0.7, 1, Math.abs(s)) * 0.55,
          ),
        thin: 0.25,
      };
    };
    for (let i = ear.length - 1; i >= 0; i--) {
      const [x, y, a] = ear[i]!;
      const fat = 0.7 + 0.3 * Math.sin(Math.PI * (0.15 + (0.8 * i) / ear.length));
      for (const side of i % 2 ? [-1, 1] : [1, -1])
        put(
          ctx,
          grain(p.seed * 9 + i * 2 + side),
          x - Math.cos(a) * 0.6,
          y - Math.sin(a) * 0.6,
          { turn: a + side * (0.4 - (0.12 * i) / ear.length), long: p.long * 0.15 * fat },
          0.45,
        );
      if (i % 2 === 0)
        put(
          ctx,
          grain(p.seed * 9 + i * 2 + 50),
          x,
          y,
          { turn: a + (next() - 0.5) * 0.12, long: p.long * 0.135 * fat, flat: 0.86 },
          0.4,
        );
    }
    return c;
  }

  if (p.kind === "rosemary") {
    const line = bow(start[0], start[1], p.turn - 0.18, p.long * 0.86, 0.4, 40);
    const needle = (seed: number, pale: number): Surface => {
      const under = random(seed * 13)() < 0.26;
      return {
        half: (t) =>
          0.052 *
          Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.9) / 0.105) ** 2)) *
          (0.66 + 0.34 * step(0, 0.24, t)),
        height: (t, v) =>
          (under ? 3 : -4.4) * v * v + 0.2 * (t - 0.25) ** 2 + 0.03 * n(t * 4 + seed, v * 20),
        colour: (t, v, s) =>
          under
            ? mix([0.71, 0.75, 0.68], [0.5, 0.58, 0.47], Math.exp(-((s / 0.16) ** 2)) * 0.8)
            : mix(
                mix([0.34, 0.43, 0.34], [0.52, 0.6, 0.48], pale + 0.2 * t),
                [0.76, 0.8, 0.72],
                0.75 * step(0.66, 1, Math.abs(s)),
              ),
        thin: 0.35,
      };
    };
    const whorls = [5, 9, 13, 17, 21, 25, 29, 33, 36, 39];
    for (const layer of [0, 1]) {
      if (layer === 1) stem(ctx, xy(line), 0.95, 0.42, [0.5, 0.42, 0.32]);
      whorls.forEach((at, w) => {
        const [x, y, a] = line[at]!;
        const near = at / line.length;
        const many = layer === 0 ? 2 : 1;
        for (const side of w % 2 ? [-1, 1] : [1, -1])
          for (let k = 0; k < many; k++) {
            const spread =
              (layer === 0 ? 0.62 + k * 0.42 : 0.36) * (1 - 0.35 * near) + (next() - 0.5) * 0.2;
            const long =
              p.long * (0.185 - 0.075 * near) * (0.84 + next() * 0.3) * (layer === 0 ? 1 : 0.82);
            put(
              ctx,
              needle(
                p.seed * 7 + at * 3 + layer * 5 + k + side,
                0.15 + layer * 0.3 + next() * 0.35,
              ),
              x,
              y,
              { turn: a + side * spread, long, bend: side * -0.34, flat: 0.8 + next() * 0.4 },
              0.36,
            );
          }
      });
    }
    const [x, y, a] = line.at(-1)!;
    for (const spread of [-0.3, 0.26, -0.04])
      put(
        ctx,
        needle(p.seed + 90 + spread * 10, 0.62),
        x,
        y,
        { turn: a + spread, long: p.long * 0.095 },
        0.3,
      );
    return c;
  }

  const silver = p.kind === "eucalyptus";
  const line = bow(
    start[0],
    start[1],
    p.turn - 0.2,
    p.long * (silver ? 0.86 : 0.8),
    0.4,
    silver ? 24 : 30,
  );
  if (silver) {
    const coin = (seed: number): Surface => ({
      half: (t) => 0.47 * Math.sin(Math.PI * Math.min(1, t * 0.96 + 0.02) ** 0.94) ** 0.56,
      height: (t, v, s) =>
        0.34 * v * v * (1 + 0.6 * Math.sign(v)) +
        0.16 * (t - 0.4) ** 2 -
        0.008 * Math.exp(-((v / 0.016) ** 2)) +
        0.05 * n(t * 3 + seed, v * 3) +
        0.01 * s ** 4,
      colour: (t, v, s) => {
        const a = Math.abs(v);
        const at = (t - a * 0.6 - a * a * 0.5) * 6;
        const line2 = Math.exp(-(((at - Math.floor(at) - 0.5) / 0.05) ** 2));
        const bloom = n(t * 4 + seed, v * 5 + 2) * 0.6 + n(t * 13, v * 14) * 0.4;
        const c1 = mix(
          mix([0.47, 0.57, 0.53], [0.68, 0.75, 0.73], bloom),
          [0.78, 0.82, 0.78],
          0.22 * line2 + 0.5 * Math.exp(-((v / 0.012) ** 2)),
        );
        return mix(c1, [0.62, 0.45, 0.44], step(0.93, 1, Math.max(Math.abs(s), t)) * 0.55);
      },
      thin: 0.45,
    });
    const pairs = [3, 7, 11, 15, 18, 21];
    const big = (i: number) => p.long * (0.27 - 0.0066 * i);
    for (const i of pairs) {
      const [x, y, a] = line[i]!;
      put(ctx, coin(p.seed + i), x, y, {
        turn: a - 1.05 + (next() - 0.5) * 0.3,
        long: big(i),
        flat: 0.74 + next() * 0.24,
      });
    }
    stem(ctx, xy(line), 0.8, 0.36, [0.56, 0.42, 0.36]);
    for (const i of pairs) {
      const [x, y, a] = line[i]!;
      put(ctx, coin(p.seed + i + 40), x, y, {
        turn: a + 1.02 + (next() - 0.5) * 0.3,
        long: big(i) * 0.96,
        flat: 0.72 + next() * 0.24,
      });
    }
    const [x, y, a] = line.at(-1)!;
    put(ctx, coin(p.seed + 90), x, y, { turn: a + 0.1, long: p.long * 0.12, flat: 0.8 });
    return c;
  }

  const blade = (seed: number): Surface => ({
    half: (t) => 0.062 * Math.sin(Math.PI * Math.min(1, 0.05 + t * 0.95) ** 0.62) ** 0.8,
    height: (t, v) =>
      -0.62 * Math.abs(v) +
      0.12 * (t - 0.2) ** 2 +
      0.02 * n(t * 4 + seed, v * 12) +
      0.0012 * Math.sin(v * 420),
    colour: (t, v) =>
      mix(
        mix([0.3, 0.46, 0.2], [0.5, 0.62, 0.3], step(0.1, 1, t) * 0.8 + 0.2 * n(t * 6, seed)),
        [0.72, 0.76, 0.46],
        0.6 * Math.exp(-((v / 0.006) ** 2)),
      ),
    thin: 0.5,
  });
  for (const side of [-1, 1])
    line.forEach(([x, y, a], i) => {
      if (i < 5 || i % 2) return;
      const near = (i - 5) / (line.length - 5);
      const reach = p.long * 0.46 * Math.sin(Math.PI * (0.2 + 0.66 * near));
      put(
        ctx,
        blade(p.seed + i + side),
        x,
        y,
        {
          turn: a + side * (0.98 - 0.5 * near + (next() - 0.5) * 0.1),
          long: reach,
          bend: side * 0.16,
        },
        0.38,
      );
    });
  stem(ctx, xy(line), 0.7, 0.26, [0.6, 0.64, 0.34]);
  const [x, y, a] = line.at(-1)!;
  put(ctx, blade(p.seed + 77), x, y, { turn: a, long: p.long * 0.2 }, 0.3);
  return c;
}

const MADE = new Set<Loose>(["daisy", "wheat", "rosemary", "eucalyptus", "palm"]);
const lay = (p: Piece) =>
  MADE.has(p.kind)
    ? made(p)
    : render(surfaceOf(p), {
        turn: p.turn,
        long: p.long,
        flat: p.flat,
        bend: (random(p.seed * 31)() - 0.5) * 0.3,
      });

function shadowOf(piece: HTMLCanvasElement, long: number): HTMLCanvasElement {
  const pad = Math.ceil(3.4 * FINE);
  const c = canvas(piece.width + pad * 2);
  const ctx = c.getContext("2d")!;
  const cast = (blur: number, dx: number, dy: number, alpha: number) => {
    ctx.shadowColor = `rgb(0 0 0 / ${alpha})`;
    ctx.shadowBlur = blur * FINE;
    ctx.shadowOffsetX = c.width * 2 + dx * FINE;
    ctx.shadowOffsetY = dy * FINE;
    ctx.drawImage(piece, pad - c.width * 2, pad);
  };
  const lift = 0.35 + Math.min(long, 26) * 0.028;
  cast(0.35, 0.12, 0.22, 0.5);
  cast(1.6 * lift, 0.7 * lift, 1.1 * lift, 0.4);
  return c;
}

export interface Laid {
  piece: HTMLCanvasElement;
  shadow: HTMLCanvasElement;
  /** Widths in hundredths of the card. */
  wide: number;
  shadowWide: number;
}
export function layOut(p: Piece): Laid {
  const piece = lay(p);
  const shadow = shadowOf(piece, p.long);
  return { piece, shadow, wide: piece.width / FINE, shadowWide: shadow.width / FINE };
}
