import { canvas, noise } from "./brush";

const SIZE = 256;
const STRENGTH = 0.17;
const LUMPS = [60, 124];
const FIBRES = 420;

const dice = () => {
  let s = 7;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/** A tile of cotton paper: soft lumps and short fibres, lit from the upper left. */
export function grain(): HTMLCanvasElement {
  const next = dice();
  const height = new Float32Array(SIZE * SIZE);
  const at = (x: number, y: number) => ((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE);
  for (const cells of LUMPS) {
    const lumps = noise(cells, next);
    const step = cells / SIZE;
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) height[at(x, y)]! += lumps(x * step, y * step);
  }
  for (let f = 0; f < FIBRES; f++) {
    let x = next() * SIZE;
    let y = next() * SIZE;
    let turn = next() * Math.PI * 2;
    const long = 6 + next() * 16;
    for (let i = 0; i < long; i++) {
      height[at(Math.floor(x), Math.floor(y))]! += 0.22;
      turn += (next() - 0.5) * 0.5;
      x += Math.cos(turn);
      y += Math.sin(turn);
    }
  }
  const c = canvas(SIZE);
  const ctx = c.getContext("2d")!;
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const slope = height[at(x + 1, y + 1)]! - height[at(x - 1, y - 1)]!;
      const o = at(x, y) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = slope < 0 ? 255 : 40;
      image.data[o + 3] = Math.min(120, Math.abs(slope) * 95 * STRENGTH);
    }
  ctx.putImageData(image, 0, 0);
  return c;
}
