import type { Leaves } from "../../../src/components/setup/scene/catalogue";

const GROWTH = {
  bare: { keep: 0, size: 0, wood: 1, flowers: 0 },
  bud: { keep: 0.12, size: 0.34, wood: 0.92, flowers: 0.62 },
  young: { keep: 0.82, size: 0.62, wood: 0.72, flowers: 0.2 },
  full: { keep: 1, size: 1, wood: 0.6, flowers: 0 },
  turning: { keep: 0.58, size: 0.96, wood: 0.86, flowers: 0 },
  last: { keep: 0.17, size: 0.88, wood: 1, flowers: 0 },
} satisfies Record<
  Exclude<Leaves, "palm" | "bamboo">,
  { keep: number; size: number; wood: number; flowers: number }
>;

const N = 640;
const HALF = N / 2;

export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const canvas = (w: number, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

function smear(from: Float32Array, to: Float32Array, r: number): void {
  const share = 1 / (2 * r + 1);
  for (let y = 0; y < N; y++) {
    const row = y * N;
    let sum = from[row]! * (r + 1);
    for (let i = 1; i <= r; i++) sum += from[row + Math.min(N - 1, i)]!;
    for (let x = 0; x < N; x++) {
      to[x * N + y] = sum * share;
      sum += from[row + Math.min(N - 1, x + r + 1)]! - from[row + Math.max(0, x - r)]!;
    }
  }
}
function soften(p: Float32Array, sigma: number): Float32Array {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let a = p;
  let b = new Float32Array(p.length);
  for (let pass = 0; pass < 6; pass++) {
    smear(a, b, r);
    [a, b] = [b, a];
  }
  return a;
}

function plane(draw: (ctx: CanvasRenderingContext2D) => void, sigma: number): Float32Array {
  const c = canvas(N);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.translate(HALF, HALF);
  ctx.scale(HALF, HALF);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  draw(ctx);
  const from = ctx.getImageData(0, 0, N, N).data;
  const p = new Float32Array(N * N);
  for (let i = 0; i < p.length; i++) p[i] = from[i * 4 + 3]! / 255;
  return soften(p, sigma);
}

interface Site {
  x: number;
  y: number;
  turn: number;
  size: number;
  roll: number;
  hold: number;
}
interface Tree {
  wood: [x: number, y: number, x2: number, y2: number, wide: number][];
  sites: Site[];
}

const overWords = (x: number, y: number) => (x / 0.385) ** 2 + (y / 0.305) ** 2 < 1;

function grow(
  seed: number,
  boughs: readonly (readonly [x: number, y: number, turn: number, long: number, wide: number])[],
  leaf: number,
): Tree {
  const next = random(seed);
  const tree: Tree = { wood: [], sites: [] };
  const site = (x: number, y: number, turn: number, size: number) => {
    const s: Site = {
      x,
      y,
      turn,
      size: size * (0.72 + next() * 0.5),
      roll: 0.34 + next() * 0.66,
      hold: next(),
    };
    if (!overWords(x + Math.cos(turn) * s.size * 0.7, y + Math.sin(turn) * s.size * 0.7))
      tree.sites.push(s);
  };
  const limb = (
    x0: number,
    y0: number,
    turn0: number,
    long: number,
    wide: number,
    depth: number,
  ) => {
    const step = 0.038;
    const count = Math.max(3, Math.round(long / step));
    let [x, y, turn] = [x0, y0, turn0];
    let side = next() < 0.5 ? 1 : -1;
    const bow = (next() - 0.5) * 0.9;
    let since = 0;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      turn += bow / count + (next() - 0.5) * 0.2;
      const nx = x + Math.cos(turn) * step;
      const ny = y + Math.sin(turn) * step;
      if (overWords(nx, ny)) return;
      tree.wood.push([x, y, nx, ny, wide * (1 - t * 0.78)]);
      [x, y] = [nx, ny];
      since++;
      const gap = depth === 0 ? 3 : 2;
      if (depth < 2 && since >= gap && t > 0.08) {
        since = 0;
        side = -side;
        limb(
          x,
          y,
          turn + side * (0.55 + next() * 0.4),
          Math.max(0.09, long * (0.44 - depth * 0.06) * (1 - t * 0.62)),
          wide * (1 - t * 0.7) * 0.56,
          depth + 1,
        );
      } else if (depth > 0 || t > 0.6)
        site(x, y, turn + (i % 2 ? 1 : -1) * (0.5 + next() * 0.55), leaf);
    }
    site(x, y, turn + (next() - 0.5) * 0.3, leaf);
  };
  for (const b of boughs) limb(b[0], b[1], b[2], b[3], b[4], 0);
  return tree;
}

let trees: { near: Tree; far: Tree } | undefined;
const outside = () =>
  (trees ??= {
    near: grow(
      41,
      [
        [-1.04, -0.78, 0.2, 1.16, 0.021],
        [1.06, -0.9, 2.62, 0.72, 0.018],
        [-1.02, 0.84, -0.3, 0.74, 0.016],
      ],
      0.086,
    ),
    far: grow(
      97,
      [
        [1.08, 0.56, 3.42, 0.62, 0.02],
        [-0.32, -1.08, 1.1, 0.5, 0.02],
        [0.34, 1.1, -1.25, 0.42, 0.018],
      ],
      0.112,
    ),
  });

function leafAt(ctx: CanvasRenderingContext2D, s: Site, grown: number): void {
  const long = s.size * grown;
  const wide = long * 0.36 * s.roll;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.turn);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(long * 0.12, -wide * 1.15, long * 0.58, -wide * 1.2, long, 0);
  ctx.bezierCurveTo(long * 0.58, wide * 1.2, long * 0.12, wide * 1.15, 0, 0);
  ctx.fill();
  ctx.restore();
}

function flowerAt(ctx: CanvasRenderingContext2D, s: Site, next: () => number): void {
  const many = 1 + Math.floor(next() * 3);
  for (let f = 0; f < many; f++) {
    const x = s.x + (next() - 0.5) * 0.05;
    const y = s.y + (next() - 0.5) * 0.05;
    const r = 0.0135 + next() * 0.007;
    const flat = 0.45 + next() * 0.55;
    const turn = next() * 6.3;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(1, flat);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, r * 0.86, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawTree(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  kind: Exclude<Leaves, "palm" | "bamboo">,
): void {
  const { keep, size, wood, flowers } = GROWTH[kind];
  for (const [x, y, x2, y2, wide] of tree.wood) {
    ctx.lineWidth = Math.max(0.0032, wide * wood);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  const next = random(5);
  for (const s of tree.sites) {
    if (s.hold < keep) leafAt(ctx, s, size);
    else if (s.hold < keep + flowers) flowerAt(ctx, s, next);
  }
}

function drawFrond(
  ctx: CanvasRenderingContext2D,
  seed: number,
  x0: number,
  y0: number,
  turn: number,
  long: number,
  bow: number,
): void {
  const next = random(seed);
  const count = 34;
  let [x, y, heading] = [x0, y0, turn];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const nx = x + (Math.cos(heading) * long) / count;
    const ny = y + (Math.sin(heading) * long) / count;
    ctx.lineWidth = 0.014 * (1 - t * 0.85);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    if (t > 0.1) {
      const reach =
        long * 0.44 * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.8)) * (0.88 + next() * 0.2);
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(nx, ny);
        ctx.rotate(heading + side * (1.12 - t * 0.62 + (next() - 0.5) * 0.12));
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(reach * 0.45, side * reach * -0.045, reach, side * reach * 0.13);
        ctx.quadraticCurveTo(reach * 0.45, side * reach * 0.075, 0, 0);
        ctx.fill();
        ctx.restore();
      }
    }
    [x, y] = [nx, ny];
    heading += bow / count;
  }
}

function drawBamboo(
  ctx: CanvasRenderingContext2D,
  seed: number,
  canes: readonly (readonly [x: number, y: number, x2: number, y2: number, wide: number])[],
  leaf: number,
): void {
  const next = random(seed);
  const blade = (x: number, y: number, turn: number, long: number, wide: number) => {
    if (overWords(x + Math.cos(turn) * long * 0.8, y + Math.sin(turn) * long * 0.8)) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(long * 0.1, -wide, long * 0.42, -wide * 1.05, long, wide * 0.5);
    ctx.bezierCurveTo(long * 0.5, wide * 0.95, long * 0.1, wide * 0.9, 0, 0);
    ctx.fill();
    ctx.restore();
  };
  for (const [x0, y0, x1, y1, wide] of canes) {
    const long = Math.hypot(x1 - x0, y1 - y0);
    const heading = Math.atan2(y1 - y0, x1 - x0);
    const joints = Math.round(long / 0.15);
    let side = next() < 0.5 ? 1 : -1;
    const at = (t: number) => {
      const sag = Math.sin(t * Math.PI) * 0.05;
      return [
        x0 + (x1 - x0) * t - Math.sin(heading) * sag,
        y0 + (y1 - y0) * t + Math.cos(heading) * sag,
      ] as const;
    };
    for (let i = 0; i < joints; i++) {
      const [ax, ay] = at(i / joints);
      const [bx, by] = at((i + 0.965) / joints);
      ctx.lineWidth = wide * (1 - (0.6 * i) / joints);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      if (i === 0) continue;
      const twigs = next() < 0.55 ? 2 : 1;
      for (let k = 0; k < twigs; k++) {
        side = -side;
        let turn = heading + side * (0.55 + next() * 0.45);
        let [x, y] = [ax, ay];
        const reach = 3 + Math.floor(next() * 4);
        for (let q = 0; q < reach; q++) {
          const nx = x + Math.cos(turn) * 0.036;
          const ny = y + Math.sin(turn) * 0.036;
          if (overWords(nx, ny)) break;
          ctx.lineWidth = 0.0042;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          [x, y] = [nx, ny];
          turn += (next() - 0.4) * 0.22;
          if (q > 0)
            blade(
              x,
              y,
              turn + (q % 2 ? 0.7 : -0.6) * (0.7 + next() * 0.5),
              leaf * (0.72 + next() * 0.4),
              leaf * 0.082,
            );
        }
        const many = 3 + Math.floor(next() * 3);
        for (let m = 0; m < many; m++)
          blade(
            x,
            y,
            turn + (m / (many - 1) - 0.5) * 1.5 + (next() - 0.5) * 0.2,
            leaf * (0.8 + next() * 0.5),
            leaf * 0.09,
          );
      }
    }
  }
}

function planes(kind: Leaves): Float32Array[] {
  if (kind === "palm")
    return [
      plane((c) => {
        drawFrond(c, 3, -1.03, -0.57, -0.18, 1, 0.9);
        drawFrond(c, 8, 1.06, -0.72, 2.72, 0.86, -0.9);
      }, 2.1),
      plane((c) => {
        drawFrond(c, 12, -0.98, 0.98, -0.62, 0.86, 0.55);
        drawFrond(c, 21, 1.04, 0.72, 3.3, 0.72, 0.7);
      }, 5.4),
    ];
  if (kind === "bamboo")
    return [
      plane(
        (c) =>
          drawBamboo(
            c,
            14,
            [
              [-0.96, 0.7, -0.36, -1.02, 0.017],
              [-1.04, -0.62, 0.1, -0.56, 0.012],
              [0.98, -0.98, 0.5, 0.3, 0.015],
            ],
            0.19,
          ),
        2.2,
      ),
      plane(
        (c) =>
          drawBamboo(
            c,
            33,
            [
              [-0.62, 1.04, -0.92, -0.3, 0.018],
              [1.04, 0.86, 0.1, 0.62, 0.015],
              [0.2, -1.04, 0.62, -0.42, 0.015],
            ],
            0.23,
          ),
        5.4,
      ),
    ];
  const { near, far } = outside();
  return [plane((c) => drawTree(c, near, kind), 2.3), plane((c) => drawTree(c, far, kind), 5.6)];
}

let frame: Float32Array | undefined;
const wall = () =>
  (frame ??= plane((c) => {
    c.fillRect(-1, -1, 2, 2);
    c.globalCompositeOperation = "destination-out";
    c.transform(1, 0.05, -0.2, 1, 0, 0);
    for (const [x, x2] of [
      [-0.98, -0.52],
      [-0.49, 0.462],
      [0.492, 1.5],
    ] as const)
      for (const [y, y2] of [
        [-0.93, -0.4],
        [-0.368, 0.412],
        [0.444, 0.93],
      ] as const)
        c.fillRect(x, y, x2 - x, y2 - y);
  }, 4.6));

const drawn = new Map<Leaves, HTMLCanvasElement>();
export function sunThrough(kind: Leaves): HTMLCanvasElement {
  const known = drawn.get(kind);
  if (known) return known;
  const stops = [wall(), ...planes(kind)];
  const through = [1, 0.86, 0.74];
  const c = canvas(N);
  const ctx = c.getContext("2d")!;
  const image = ctx.createImageData(N, N);
  const next = random(3);
  for (let i = 0; i < N * N; i++) {
    let light = 1;
    for (let p = 0; p < stops.length; p++) light *= 1 - stops[p]![i]! * through[p]!;
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = 255;
    image.data[i * 4 + 3] = light * 254 + next();
  }
  ctx.putImageData(image, 0, 0);
  drawn.set(kind, c);
  return c;
}
