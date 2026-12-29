import { page } from "vitest/browser";

/** An opaque sRGB colour, 0 to 255 a channel. */
export type Rgb = readonly [number, number, number];

/** A screenshot, read a pixel at a time. */
export interface Pixels {
  width: number;
  height: number;
  at: (x: number, y: number) => Rgb;
}

interface Point {
  x: number;
  y: number;
}

/** How far apart two colours are. */
export const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** `colour`, any CSS colour, as painted over `ground`. */
export function rgbOver(colour: string, ground: string): Rgb {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of [ground, colour]) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

/** What `element` looks like on screen, or the whole page without one; kept at `path` when given. */
export async function shot(element?: Element, path?: string): Promise<Pixels> {
  const taken: unknown = await page.screenshot({
    element,
    path,
    save: path !== undefined,
    base64: true,
  });
  const image = new Image();
  image.src = `data:image/png;base64,${typeof taken === "string" ? taken : (taken as { base64: string }).base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const at = (x: number, y: number): Rgb => {
    const i = (y * image.width + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  return { width: image.width, height: image.height, at };
}

/** The part of `img`, a picture of `whole`, that holds `part`, with 2px round it. */
export function around(img: Pixels, whole: Element, part: Element): Pixels {
  const from = whole.getBoundingClientRect();
  const box = part.getBoundingClientRect();
  const x0 = Math.floor(box.left) - Math.floor(from.left) - 2;
  const y0 = Math.floor(box.top) - Math.floor(from.top) - 2;
  return {
    width: Math.ceil(box.right) - Math.floor(box.left) + 4,
    height: Math.ceil(box.bottom) - Math.floor(box.top) + 4,
    at: (x, y) => img.at(x0 + x, y0 + y),
  };
}

function crossing(values: number[], fromEnd: boolean): number {
  const order = fromEnd ? values.map((_, i) => values.length - 1 - i) : values.map((_, i) => i);
  for (let k = 1; k < order.length; k += 1) {
    const a = values[order[k - 1]!]!;
    const b = values[order[k]!]!;
    if (a < 0.5 && b >= 0.5) {
      const t = (0.5 - a) / (b - a);
      return order[k - 1]! + (fromEnd ? -t : t) + 0.5;
    }
  }
  return Number.NaN;
}

/** The middle of the disc painted in `img`, from where its rim meets `ground`. */
export function discCentre(img: Pixels, ground: Rgb, fill: Rgb): Point {
  const weight = (rgb: Rgb) => Math.min(1, distance(rgb, ground) / distance(fill, ground));
  const mids = (count: number, line: (k: number) => number[]) => {
    const found: number[] = [];
    for (let k = Math.round(count / 3); k < Math.round((2 * count) / 3); k += 1) {
      const values = line(k);
      found.push((crossing(values, false) + crossing(values, true)) / 2);
    }
    return found.reduce((a, b) => a + b, 0) / found.length;
  };
  return {
    x: mids(img.height, (j) => Array.from({ length: img.width }, (_, i) => weight(img.at(i, j)))),
    y: mids(img.width, (i) => Array.from({ length: img.height }, (_, j) => weight(img.at(i, j)))),
  };
}

/**
 * The middle of a glyph's painted outline: halfway between its first and last
 * column of ink, and its first and last row, each counted by how much of the
 * pixel is inked. Ink further than `reach` from `middle` is left out, so the
 * disc's own edge is never read as glyph.
 */
export function outlineCentre(
  img: Pixels,
  look: { fill: Rgb; ink: Rgb; middle: Point; reach: number },
): Point {
  const { fill, ink, middle, reach } = look;
  const full = distance(ink, fill) ** 2;
  const across = Array.from({ length: img.width }, () => 0);
  const down = Array.from({ length: img.height }, () => 0);
  for (let j = 0; j < img.height; j += 1) {
    for (let i = 0; i < img.width; i += 1) {
      if (Math.hypot(i + 0.5 - middle.x, j + 0.5 - middle.y) > reach) continue;
      const rgb = img.at(i, j);
      const along = rgb.reduce((sum, v, c) => sum + (v - fill[c]!) * (ink[c]! - fill[c]!), 0);
      const inked = Math.min(1, along / full);
      if (inked < 0.12) continue;
      across[i] = Math.max(across[i]!, inked);
      down[j] = Math.max(down[j]!, inked);
    }
  }
  const halfway = (line: number[]) => {
    const first = line.findIndex((v) => v > 0);
    const last = line.findLastIndex((v) => v > 0);
    return (first + 1 - line[first]! + last + line[last]!) / 2;
  };
  return { x: halfway(across), y: halfway(down) };
}

/** The middle of what a glyph draws, in its own 24-unit box; (12, 12) is centred. */
export function glyphMiddle(glyph: Element): Point {
  const boxes = [
    ...glyph.querySelectorAll<SVGGraphicsElement>("path, circle, line, rect, polyline"),
  ].map((shape) => shape.getBBox());
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** Each shadow an element paints, as its geometry and its colour over `ground`. */
export function shadowsOf(element: Element, ground: string): { shape: string; colour: string }[] {
  const value = getComputedStyle(element).boxShadow;
  if (value === "none") return [];
  return value.split(/,(?![^(]*\))/).flatMap((shadow) => {
    const [, colour, shape] = /^\s*([\w-]+\([^)]*\)|#\w+|\w+)\s+(.*?)\s*$/.exec(shadow)!;
    const drawn = shape!.split(/\s+/).some((part) => parseFloat(part) !== 0 && part !== "inset");
    if (!drawn) return [];
    const [r, g, b] = rgbOver(colour!, ground);
    return [{ shape: shape!, colour: `rgb(${r}, ${g}, ${b})` }];
  });
}
