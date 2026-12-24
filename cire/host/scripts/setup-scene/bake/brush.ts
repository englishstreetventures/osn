/** A run of numbers from 0 to 1, the same for the same seed. */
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

/** An empty canvas, square unless it is given a height. */
export function canvas(w: number, h = w): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Soft lumps, one to a cell, that repeat after `cells` of them. */
export function noise(cells: number, next: () => number): (x: number, y: number) => number {
  const grid = Float32Array.from({ length: cells * cells }, next);
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = (x - ix) ** 2 * (3 - 2 * (x - ix));
    const fy = (y - iy) ** 2 * (3 - 2 * (y - iy));
    const g = (i: number, j: number) => grid[wrap(iy + j) * cells + wrap(ix + i)]!;
    return (
      (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy
    );
  };
}
