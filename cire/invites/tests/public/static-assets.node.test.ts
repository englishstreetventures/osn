import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";

import monogram from "@cire/ui/brand/monogram.svg?raw";
import { API } from "typescript/sync";
import { describe, expect, it } from "vitest";

import { LINK_PREVIEW_IMAGE_PATH, LINK_PREVIEW_IMAGE_SIZE } from "../../src/lib/link-preview";

const appRoot = resolve(import.meta.dirname, "../..");
const publicDir = join(appRoot, "public");

describe("public/robots.txt", () => {
  const file = join(publicDir, "robots.txt");

  it("lets every crawler fetch every path and disallows nothing", () => {
    const rules = readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.replace(/#.*/, "").trim())
      .filter(Boolean);
    expect(rules).toEqual(["User-agent: *", "Allow: /"]);
  });
});

interface IcoImage {
  width: number;
  height: number;
  data: Buffer;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readIco(bytes: Buffer): IcoImage[] {
  if (bytes.length < 6) throw new Error("shorter than an ICO header");
  if (bytes.readUInt16LE(0) !== 0) throw new Error("reserved header field is not 0");
  if (bytes.readUInt16LE(2) !== 1) throw new Error("image type is not 1 (icon)");
  const count = bytes.readUInt16LE(4);
  if (count === 0) throw new Error("holds no images");
  const images: IcoImage[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = 6 + i * 16;
    if (entry + 16 > bytes.length) throw new Error(`directory entry ${i} runs past the file`);
    const size = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (offset + size > bytes.length) throw new Error(`image ${i} runs past the file`);
    images.push({
      width: bytes[entry] || 256,
      height: bytes[entry + 1] || 256,
      data: bytes.subarray(offset, offset + size),
    });
  }
  return images;
}

function pngRows(png: Buffer): { rows: Buffer[]; channels: number } {
  const width = png.readUInt32BE(16);
  const bitDepth = png[24];
  const colourType = png[25];
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 0;
  if (bitDepth !== 8 || channels === 0) throw new Error("not an 8-bit RGB or RGBA PNG");
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows: Buffer[] = [];
  for (let row = 0; row < png.readUInt32BE(20); row += 1) {
    const start = row * (stride + 1);
    const filter = raw[start];
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    const above = rows[row - 1] ?? Buffer.alloc(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? line[i - channels] : 0;
      const up = above[i];
      const upLeft = i >= channels ? above[i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      line[i] = (line[i] + predictor) & 0xff;
    }
    rows.push(line);
  }
  return { rows, channels };
}

function pngPixel(png: Buffer, x: number, y: number): string {
  const { rows, channels } = pngRows(png);
  const at = x * channels;
  return `#${[0, 1, 2].map((i) => rows[y][at + i].toString(16).padStart(2, "0")).join("")}`;
}

function svgGround(svg: string): string {
  const fill = /<rect\b[^>]*\bfill="(#[0-9a-f]{6})"/i.exec(svg)?.[1];
  if (!fill) throw new Error("favicon.svg has no <rect> with a hex fill");
  return fill.toLowerCase();
}

function oklchBgHex(css: string): string {
  const m = /--color-bg:\s*oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/.exec(css);
  if (!m) throw new Error("--color-bg is not a literal oklch(L% C H)");
  const l = Number(m[1]) / 100;
  const c = Number(m[2]);
  const h = (Number(m[3]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
  return `#${linear
    .map((v) => {
      const x = Math.min(1, Math.max(0, v));
      const encoded = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

const drawingIn = (svg: string) => /<svg\b[^>]*>(.*)<\/svg>/s.exec(svg)?.[1]?.trim() ?? "";
const cropOf = (svg: string) => /<svg\b[^>]*\sviewBox="([^"]+)"/.exec(svg)?.[1];

describe("public/favicon.svg", () => {
  it("fills the guest site's page background, --color-bg", () => {
    const css = readFileSync(join(appRoot, "src/styles/global.css"), "utf8");
    const svg = readFileSync(join(publicDir, "favicon.svg"), "utf8");
    expect(svgGround(svg)).toBe(oklchBgHex(css));
  });

  it("draws @cire/ui's whole monogram, as `bun run --cwd cire/invites favicon` writes it", () => {
    const mark = drawingIn(monogram);
    expect(mark).toContain("<path");
    expect(readFileSync(join(publicDir, "favicon.svg"), "utf8")).toContain(mark);
  });

  it("crops it as that file does", () => {
    const placed = readFileSync(join(publicDir, "favicon.svg"), "utf8").split("<rect")[1]!;
    expect(cropOf(monogram)).toMatch(/^0 0 /);
    expect(cropOf(placed)).toBe(cropOf(monogram));
  });

  it.each(["landing", "host", "vendor"])("is the same file as cire/%s's", (site) => {
    const theirs = readFileSync(join(appRoot, "..", site, "public/favicon.svg"), "utf8");
    expect(theirs).toBe(readFileSync(join(publicDir, "favicon.svg"), "utf8"));
  });
});

describe("public/favicon.ico", () => {
  const file = join(publicDir, "favicon.ico");

  it("is an ICO of PNG images whose sizes match the directory", () => {
    const images = readIco(readFileSync(file));
    for (const image of images) {
      expect(image.data.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
      expect([image.data.readUInt32BE(16), image.data.readUInt32BE(20)]).toEqual([
        image.width,
        image.height,
      ]);
    }
  });

  it("paints the colour favicon.svg fills, at an edge of the 32 px image", () => {
    const svg = readFileSync(join(publicDir, "favicon.svg"), "utf8");
    const image = readIco(readFileSync(file)).find((i) => i.width === 32);
    if (!image) throw new Error("no 32 px image");
    expect(pngPixel(image.data, 0, 16)).toBe(svgGround(svg));
  });

  it("holds the 16 and 32 px images tabs and bookmarks use", () => {
    const sizes = readIco(readFileSync(file)).map((image) => image.width);
    expect(sizes).toEqual(expect.arrayContaining([16, 32]));
  });
});

describe.each(["apple-touch-icon.png", "apple-touch-icon-precomposed.png"])("public/%s", (name) => {
  const read = () => readFileSync(join(publicDir, name));

  it("is a 180 px PNG", () => {
    const png = read();
    expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
  });

  it("has no transparent pixel", () => {
    const { rows, channels } = pngRows(read());
    const clear = rows.flatMap((row) =>
      channels === 4 ? [...row].filter((value, i) => i % 4 === 3 && value !== 255) : [],
    );
    expect(clear).toHaveLength(0);
  });

  it("is square to its corners in the colour favicon.svg fills", () => {
    const ground = svgGround(readFileSync(join(publicDir, "favicon.svg"), "utf8"));
    const png = read();
    const corners = [
      [0, 0],
      [179, 0],
      [0, 179],
      [179, 179],
    ].map(([x, y]) => pngPixel(png, x!, y!));
    expect(corners).toEqual([ground, ground, ground, ground]);
  });
});

describe("public/apple-touch-icon-precomposed.png", () => {
  it("is the same image as apple-touch-icon.png", () => {
    const icon = readFileSync(join(publicDir, "apple-touch-icon.png"));
    const precomposed = readFileSync(join(publicDir, "apple-touch-icon-precomposed.png"));
    expect(precomposed.equals(icon)).toBe(true);
  });
});

describe("public/link-preview.png", () => {
  const png = readFileSync(join(publicDir, LINK_PREVIEW_IMAGE_PATH));

  it("is a PNG of the size the og:image:width and og:image:height tags state", () => {
    expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual(
      LINK_PREVIEW_IMAGE_SIZE,
    );
  });

  it("stays under the 300 KB messaging apps fetch for a preview", () => {
    expect(png.length).toBeLessThan(300 * 1024);
  });
});

describe("the asset layer answers before the Worker", () => {
  it("wrangler.jsonc does not run the Worker ahead of static assets", () => {
    const path = join(appRoot, "wrangler.jsonc");
    using api = new API({ cwd: appRoot });
    const { config, error } = api.readConfigFile(path);
    expect(error).toBeUndefined();
    const { assets } = config as { assets?: { run_worker_first?: boolean } };
    expect(assets?.run_worker_first ?? false).toBe(false);
  });

  it("public/ has no .assetsignore that could leave either file out of the upload", () => {
    expect(
      existsSync(join(publicDir, ".assetsignore")),
      "a public/.assetsignore must not list robots.txt or an icon; check it, then change this test",
    ).toBe(false);
  });
});
