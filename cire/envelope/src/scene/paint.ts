import { CanvasTexture, LinearFilter, RepeatWrapping, SRGBColorSpace } from "three";

import { SEAL_WAX } from "../seal/colours";

/** The card's paper edge, a shade brighter than the envelope. */
export const CARD_PAPER = "#fbf8f1";

/** World units one tile of the paper's surface covers. */
export const PAPER_TILE = 150;

const PAPER = "#f5f0e6";
const TILE_TEXELS = 256;
const RELIEF_TEXELS = 256;
const MATCAP_TEXELS = { pressed: 128, broken: 48 } as const;

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function surface(width: number, height: number, read = false): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { willReadFrequently: read });
  if (!ctx) throw new Error("envelope: no 2D context");
  return ctx;
}

type Holds = "colour" | "data";

function texture(canvas: HTMLCanvasElement, holds: Holds): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  if (holds === "colour") tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function normalMap(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const ctx = surface(size, size, true);
  const image = ctx.createImageData(size, size);
  const last = size - 1;
  for (let y = 0; y < size; y++) {
    const up = (y === 0 ? last : y - 1) * size;
    const down = (y === last ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const left = x === 0 ? last : x - 1;
      const right = x === last ? 0 : x + 1;
      const dx = (height[y * size + left]! - height[y * size + right]!) * strength;
      const dy = (height[down + x]! - height[up + x]!) * strength;
      const scale = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
      const at = (y * size + x) * 4;
      image.data[at] = 127.5 + dx * scale;
      image.data[at + 1] = 127.5 + dy * scale;
      image.data[at + 2] = 127.5 + scale;
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

function addNoise(height: Float32Array, size: number, cell: number, amount: number, seed: number) {
  const rand = seeded(seed);
  const cells = size / cell;
  const lattice = Float32Array.from({ length: cells * cells }, () => rand() - 0.5);
  const soft = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = y / cell;
    const y0 = Math.floor(gy);
    const ty = soft(gy - y0);
    const rowA = y0 * cells;
    const rowB = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const gx = x / cell;
      const x0 = Math.floor(gx);
      const x1 = (x0 + 1) % cells;
      const tx = soft(gx - x0);
      const a = lattice[rowA + x0]! * (1 - tx) + lattice[rowA + x1]! * tx;
      const b = lattice[rowB + x0]! * (1 - tx) + lattice[rowB + x1]! * tx;
      height[y * size + x]! += (a * (1 - ty) + b * ty) * amount;
    }
  }
}

function drawFibres(ctx: CanvasRenderingContext2D, size: number, count: number, seed: number) {
  const rand = seeded(seed);
  ctx.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const [x, y] = [rand() * size, rand() * size];
    const angle = rand() * Math.PI * 2;
    const length = 8 + rand() * 26;
    const bow = (rand() - 0.5) * length * 0.7;
    const [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length];
    ctx.strokeStyle = `rgba(255,255,255,${0.12 + rand() * 0.3})`;
    ctx.lineWidth = 0.7 + rand() * 0.9;
    const reach = length + Math.abs(bow);
    const wraps = (at: number) => (at < reach ? [0, size] : at > size - reach ? [-size, 0] : [0]);
    for (const ox of wraps(x)) {
      for (const oy of wraps(y)) {
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(
          x + ox + dx / 2 - dy * (bow / length),
          y + oy + dy / 2 + dx * (bow / length),
          x + ox + dx,
          y + oy + dy,
        );
        ctx.stroke();
      }
    }
  }
}

let paperTile: { colour: HTMLCanvasElement; normal: HTMLCanvasElement } | null = null;

function drawPaperTile() {
  const size = TILE_TEXELS;
  const fibres = surface(size, size, true);
  fibres.fillStyle = "#000";
  fibres.fillRect(0, 0, size, size);
  drawFibres(fibres, size, 400, 23);
  const strands = fibres.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  addNoise(height, size, 64, 1.6, 3);
  addNoise(height, size, 16, 0.9, 5);
  const grain = seeded(7);
  for (let i = 0; i < height.length; i++) {
    height[i]! += (strands[i * 4]! / 255) * 1.1 + (grain() - 0.5) * 0.5;
  }

  const colour = surface(size, size, true);
  colour.fillStyle = PAPER;
  colour.fillRect(0, 0, size, size);
  const image = colour.getImageData(0, 0, size, size);
  for (let i = 0; i < height.length; i++) {
    const shift = height[i]! * 5;
    image.data[i * 4]! += shift;
    image.data[i * 4 + 1]! += shift;
    image.data[i * 4 + 2]! += shift;
  }
  colour.putImageData(image, 0, 0);
  return { colour: colour.canvas, normal: normalMap(height, size, 0.55) };
}

/** The two maps of a paper tile. */
export interface PaperTextures {
  readonly map: CanvasTexture;
  readonly normal: CanvasTexture;
}

/** Cotton paper as a tile that repeats: its colour, and the tooth and fibres light picks out. */
export function paperTextures(): PaperTextures {
  paperTile ??= drawPaperTile();
  const map = texture(paperTile.colour, "colour");
  const normal = texture(paperTile.normal, "data");
  for (const tex of [map, normal]) {
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
  }
  return { map, normal };
}

/** The couple's colours on the liner, as CSS colours. */
export interface LinerColours {
  readonly ground: string;
  readonly ink: string;
}

/** The liner's colour, and where its foil is. */
export interface LinerTextures {
  readonly map: CanvasTexture;
  readonly foil: CanvasTexture;
}

/**
 * The liner: the invite's raised surface colour under a fine diagonal hatch in
 * its gold, inside a margin of bare paper along the edges `trim` traces. The
 * second map says where the foil is: metal and smooth there, matt elsewhere.
 */
export function linerTextures(
  width: number,
  height: number,
  scale: number,
  colours: LinerColours,
  trim: (ctx: CanvasRenderingContext2D) => void,
): LinerTextures {
  const draw = (paper: string, ground: string, ink: string) => {
    const ctx = surface(width * scale, height * scale);
    ctx.scale(scale, scale);
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    ctx.beginPath();
    trim(ctx);
    ctx.clip();
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let x = -height; x < width; x += 8) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height, height);
    }
    ctx.stroke();
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    trim(ctx);
    ctx.stroke();
    return ctx.canvas;
  };
  return {
    map: texture(draw(PAPER, colours.ground, colours.ink), "colour"),
    foil: texture(draw("rgb(0,240,0)", "rgb(0,215,0)", "rgb(0,120,255)"), "data"),
  };
}

/** How much wider than the envelope its contact shadow is drawn. */
export const CONTACT_SPREAD = 1.36;

/** The soft dark round the envelope where the table is close, on a sheet {@link CONTACT_SPREAD} times its size. */
export function contactTexture(width: number, height: number): CanvasTexture {
  const scale = 256 / (Math.max(width, height) * CONTACT_SPREAD);
  const [w, h] = [width * scale, height * scale];
  const ctx = surface(w * CONTACT_SPREAD, h * CONTACT_SPREAD);
  const [x, y] = [(ctx.canvas.width - w) / 2, (ctx.canvas.height - h) / 2];
  for (const [blur, alpha] of [
    [10.5, 0.36],
    [4, 0.3],
  ] as const) {
    ctx.filter = `blur(${blur}px)`;
    ctx.fillStyle = `rgba(24,14,6,${alpha})`;
    ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  }
  const tex = texture(ctx.canvas, "colour");
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/**
 * The dark a flap leaves on the paper it lies on, close along its edge: an
 * ambient-occlusion map of the whole front, `flap` tracing the flap's outline
 * from the front's top-left corner.
 */
export function creaseTexture(
  width: number,
  height: number,
  flap: (ctx: CanvasRenderingContext2D) => void,
): CanvasTexture {
  const ctx = surface(width, height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  for (const [blur, alpha] of [
    [9, 0.5],
    [2.2, 0.75],
  ] as const) {
    ctx.filter = `blur(${blur}px)`;
    ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    ctx.beginPath();
    flap(ctx);
    ctx.closePath();
    ctx.fill();
  }
  return texture(ctx.canvas, "data");
}

const toLinear = (byte: number) => (byte / 255) ** 2.2;
const toByte = (linear: number) => 255 * Math.min(1, Math.max(0, linear)) ** (1 / 2.2);

type WaxSurface = "pressed" | "broken";

const matcaps = new Map<WaxSurface, HTMLCanvasElement>();

function drawWaxMatcap(finish: WaxSurface): HTMLCanvasElement {
  const size = MATCAP_TEXELS[finish];
  const ctx = surface(size, size, true);
  const image = ctx.createImageData(size, size);
  const wax = [1, 3, 5].map((i) => toLinear(Number.parseInt(SEAL_WAX.slice(i, i + 2), 16)));
  const pane = (value: number, centre: number, half: number, blur: number) =>
    1 / (1 + Math.exp((Math.abs(value - centre) - half) / blur));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 2 - 1;
      const y = 1 - ((py + 0.5) / size) * 2;
      const r = Math.min(0.999, Math.sqrt(x * x + y * y));
      const z = Math.sqrt(1 - r * r);
      const key = Math.max(0, -0.36 * x + 0.68 * y + 0.64 * z);
      const [rx, ry] = [2 * x * z, 2 * y * z];
      const front = 1 / (1 + Math.exp((0.42 - z) / 0.05));
      const sheen =
        (finish === "broken" ? 0.08 : 1) *
        (front * 0.5 * pane(rx, -0.4, 0.2, 0.075) * pane(ry, 0.66, 0.16, 0.075) +
          0.05 * pane(rx, 0.78, 0.1, 0.09) * pane(ry, -0.1, 0.5, 0.1));
      const edge = (1 - z) ** 3;
      const body = 0.16 + 1.1 * key ** 1.25;
      const glow = 0.05 * (1 - key);
      const at = (py * size + px) * 4;
      const haze = 0.05 * edge;
      image.data[at] = toByte(wax[0]! * body + glow + sheen + haze);
      image.data[at + 1] = toByte(wax[1]! * body + glow * 0.12 + sheen * 0.9 + haze);
      image.data[at + 2] = toByte(wax[2]! * body + glow * 0.1 + sheen * 0.86 + haze);
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

/** How wax takes the room's light, by the way each part of it faces: glossy where pressed, dull where broken. */
export function waxMatcap(finish: WaxSurface): CanvasTexture {
  const drawn = matcaps.get(finish) ?? drawWaxMatcap(finish);
  matcaps.set(finish, drawn);
  const tex = texture(drawn, "colour");
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** The die's mark: its relief as a normal map, and a tint that darkens the hollows it left. */
export interface DieMark {
  readonly relief: CanvasTexture;
  readonly tint: CanvasTexture;
}

interface DrawnDie {
  readonly relief: HTMLCanvasElement;
  readonly tint: HTMLCanvasElement;
}

const dies = new Map<string, DrawnDie>();

/**
 * What the die pressed into the wax, across the whole seal: a fine ring, the
 * letter raised inside it, and the wax's own slight unevenness. The
 * placeholder die is a "C" in the invite's display face.
 */
export function dieMark(letter: string, font: string): DieMark {
  const key = `${letter} ${font}`;
  const drawn = dies.get(key) ?? drawDie(letter, font);
  dies.set(key, drawn);
  return { relief: texture(drawn.relief, "data"), tint: texture(drawn.tint, "colour") };
}

function drawDie(letter: string, font: string): DrawnDie {
  const size = RELIEF_TEXELS;
  const c = size / 2;
  const stamp = (blur: number) => {
    const ctx = surface(size, size, true);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.filter = `blur(${blur}px)`;
    ctx.strokeStyle = "#a0a0a0";
    ctx.lineWidth = size * 0.014;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.282, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = size * 0.008;
    ctx.font = `600 ${Math.round(size * 0.58)}px ${font}`;
    ctx.textAlign = "center";
    const box = ctx.measureText(letter);
    const drop = (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
    ctx.fillText(letter, c, c + drop);
    ctx.strokeText(letter, c, c + drop);
    return ctx.getImageData(0, 0, size, size).data;
  };
  const crisp = stamp(size * 0.0057);
  const wide = stamp(size * 0.018);
  const height = new Float32Array(size * size);
  addNoise(height, size, 32, 1.6, 31);
  addNoise(height, size, 8, 0.2, 37);
  const tint = surface(size, size, true);
  const image = tint.createImageData(size, size);
  for (let i = 0; i < height.length; i++) {
    const raised = crisp[i * 4]! / 255;
    height[i]! += raised * 6;
    const shade = 236 + 19 * raised - 95 * Math.max(0, wide[i * 4]! / 255 - raised);
    image.data[i * 4] = shade;
    image.data[i * 4 + 1] = shade;
    image.data[i * 4 + 2] = shade;
    image.data[i * 4 + 3] = 255;
  }
  tint.putImageData(image, 0, 0);
  return { relief: normalMap(height, size, 0.5), tint: tint.canvas };
}
