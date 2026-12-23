import { random } from "./sunlight";

const canvas = (w: number, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

function noise(cells: number, seed: number): (u: number, v: number) => number {
  const next = random(seed);
  const grid = Float32Array.from({ length: cells * cells }, next);
  return (u, v) => {
    const gx = u * cells;
    const gy = v * cells;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = (gx - ix) ** 2 * (3 - 2 * (gx - ix));
    const fy = (gy - iy) ** 2 * (3 - 2 * (gy - iy));
    const g = (i: number, j: number) =>
      grid[
        ((((iy + j) % cells) + cells) % cells) * cells + ((((ix + i) % cells) + cells) % cells)
      ]!;
    return (
      (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy
    );
  };
}

/** Plain weave, thread over thread, each a little thicker or paler than its neighbour, with the slubs linen has. */
export function weave(size = 576, pitch = 6): HTMLCanvasElement {
  const threads = size / pitch;
  const next = random(19);
  const thread = () => ({
    wide: 0.8 + next() * 0.34,
    tone: (next() - 0.5) * 1.5,
    at: next(),
    slub: next() < 0.14 ? 0.3 + next() * 0.4 : 0,
  });
  const warp = Array.from({ length: threads }, thread);
  const weft = Array.from({ length: threads }, thread);
  const drift = noise(9, 5);
  const lumps = noise(32, 6);
  const swell = (t: { at: number; slub: number }, along: number) => {
    const d = Math.abs(((along - t.at + 1.5) % 1) - 0.5);
    return t.slub * Math.exp(-((d / 0.07) ** 2));
  };
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const gx = x + (drift(u, v) - 0.5) * 5;
      const gy = y + (drift(v + 0.37, u + 0.61) - 0.5) * 5;
      const i = Math.floor(gx / pitch);
      const j = Math.floor(gy / pitch);
      const a = warp[(i + threads) % threads]!;
      const b = weft[(j + threads) % threads]!;
      const s = (gx / pitch - i) * 2 - 1;
      const t = (gy / pitch - j) * 2 - 1;
      const sa = a.wide + swell(a, v);
      const sb = b.wide + swell(b, u);
      const over = ((i + j) & 1) === 0;
      const round = over
        ? Math.max(0, 1 - (s / sa) ** 2) ** 0.5
        : Math.max(0, 1 - (t / sb) ** 2) ** 0.5;
      const bend = over ? Math.cos((t * Math.PI) / 2.3) : Math.cos((s * Math.PI) / 2.3);
      const k = y * size + x;
      height[k] = round * (0.45 + 0.55 * bend) * (over ? sa : sb) + lumps(u, v) * 0.7;
      tone[k] =
        (over ? a.tone : b.tone) * 0.5 +
        (over ? swell(a, v) : swell(b, u)) * 0.4 -
        (1 - round) * 0.55;
    }
  const c = canvas(size);
  const ctx = c.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const inks = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      const slope =
        height[((y + 1) % size) * size + ((x + 1) % size)]! -
        height[((y - 1 + size) % size) * size + ((x - 1 + size) % size)]!;
      inks[k] = -slope * 0.62 + tone[k]! * 0.42;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = (i: number, j: number) =>
        inks[((y + j + size) % size) * size + ((x + i + size) % size)]!;
      const ink = at(0, 0) * 0.4 + (at(1, 0) + at(-1, 0) + at(0, 1) + at(0, -1)) * 0.15;
      const o = (y * size + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = ink > 0 ? 255 : 0;
      image.data[o + 3] = Math.min(255, Math.abs(ink) * 58);
    }
  ctx.putImageData(image, 0, 0);
  return c;
}

/** Where the cloth was folded and never quite lay flat again. Each fold is a line it bends along, softer at its ends. */
export function folds(w = 420, h = 300): HTMLCanvasElement {
  const wander = noise(5, 31);
  const small = noise(11, 32);
  const lines = [
    { x: -0.02, y: 0.34, turn: -0.62, wide: 0.13, high: 0.9, long: 0.6 },
    { x: 0.04, y: 1.0, turn: -0.42, wide: 0.12, high: 1, long: 0.62 },
    { x: 0.52, y: -0.02, turn: 1.25, wide: 0.12, high: 0.8, long: 0.42 },
    { x: 0.62, y: 0.9, turn: 0.4, wide: 0.13, high: 0.8, long: 0.4 },
    { x: 0.16, y: 0.0, turn: 0.35, wide: 0.1, high: 0.7, long: 0.4 },
  ];
  const height = new Float32Array((w + 2) * (h + 2));
  const wideness = w / h;
  for (let y = 0; y < h + 2; y++)
    for (let x = 0; x < w + 2; x++) {
      const u = x / w;
      const v = y / h;
      const px = (u + (wander(u * 0.9, v * 0.9) - 0.5) * 0.22) * wideness;
      const py = v + (wander(v * 0.9 + 0.4, u * 0.9 + 0.2) - 0.5) * 0.22;
      let sum = small(u * 0.8, v * 0.8) * 0.1;
      for (const l of lines) {
        const dx = px - l.x * wideness;
        const dy = py - l.y;
        const along = dx * Math.cos(l.turn) + dy * Math.sin(l.turn);
        const off = -dx * Math.sin(l.turn) + dy * Math.cos(l.turn);
        const width = l.wide * (1 + Math.max(0, along) * 1.6);
        sum +=
          l.high * Math.exp(-((off / width) ** 2)) * Math.exp(-((along / l.long) ** 2)) * width * 9;
      }
      height[y * (w + 2) + x] = sum;
    }
  const c = canvas(w, h);
  const ctx = c.getContext("2d")!;
  const image = ctx.createImageData(w, h);
  const next = random(8);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (i: number, j: number) => height[(y + 1 + j) * (w + 2) + x + 1 + i]!;
      const slope = (at(1, 0) - at(-1, 0)) * 0.75 + (at(0, 1) - at(0, -1));
      const o = (y * w + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = slope < 0 ? 255 : 0;
      image.data[o + 3] = Math.min(70, Math.abs(slope) * (slope < 0 ? 620 : 520)) + next();
    }
  ctx.putImageData(image, 0, 0);
  return c;
}
