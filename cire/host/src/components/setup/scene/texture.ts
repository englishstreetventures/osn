function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const canvas = (w: number, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

/** A tile of cotton paper: soft lumps and short fibres, lit from the upper left. Drawn once and kept as a
 *  picture; empty where the browser lends no canvas. */
export function paperTile(
  strength: number,
  lumps: readonly (readonly [number, number])[],
  size = 256,
): string {
  const c = canvas(size);
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const next = random(7);
  const height = new Float32Array(size * size);
  const at = (x: number, y: number) => ((y + size) % size) * size + ((x + size) % size);
  for (const [cells, amount] of lumps) {
    const grid = Float32Array.from({ length: cells * cells }, next);
    const step = cells / size;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const gx = x * step;
        const gy = y * step;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const fx = (gx - ix) ** 2 * (3 - 2 * (gx - ix));
        const fy = (gy - iy) ** 2 * (3 - 2 * (gy - iy));
        const g = (i: number, j: number) => grid[((iy + j) % cells) * cells + ((ix + i) % cells)]!;
        height[at(x, y)]! +=
          amount *
          ((g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) +
            (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy);
      }
  }
  for (let f = 0; f < 420; f++) {
    let x = next() * size;
    let y = next() * size;
    let turn = next() * Math.PI * 2;
    const long = 6 + next() * 16;
    for (let i = 0; i < long; i++) {
      height[at(Math.floor(x), Math.floor(y))]! += 0.22;
      turn += (next() - 0.5) * 0.5;
      x += Math.cos(turn);
      y += Math.sin(turn);
    }
  }
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const slope = height[at(x + 1, y + 1)]! - height[at(x - 1, y - 1)]!;
      const i = at(x, y) * 4;
      const ink = slope < 0 ? 255 : 40;
      image.data[i] = ink;
      image.data[i + 1] = ink;
      image.data[i + 2] = ink;
      image.data[i + 3] = Math.min(120, Math.abs(slope) * 95 * strength);
    }
  ctx.putImageData(image, 0, 0);
  return c.toDataURL();
}
