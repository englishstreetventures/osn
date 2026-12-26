import { describe, expect, it } from "vitest";

import touchIcon from "../../public/apple-touch-icon.png?inline";
import ico from "../../public/favicon.ico?inline";
import drawing from "../../public/favicon.svg?raw";

const SIZES = [16, 32, 48] as const;
const GOLD = "rgb(200, 168, 107)";

async function pixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const image = new Image(size, size);
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

async function icoImages(): Promise<Map<number, string>> {
  const buffer = await (await fetch(ico)).arrayBuffer();
  const view = new DataView(buffer);
  const images = new Map<number, string>();
  for (let i = 0; i < view.getUint16(4, true); i++) {
    const entry = 6 + 16 * i;
    const length = view.getUint32(entry + 8, true);
    const offset = view.getUint32(entry + 12, true);
    const png = new Blob([buffer.slice(offset, offset + length)], { type: "image/png" });
    images.set(view.getUint8(entry), URL.createObjectURL(png));
  }
  return images;
}

describe("public/favicon.svg", () => {
  it("paints every shape of the mark in the icon's gold", () => {
    const host = document.createElement("div");
    host.innerHTML = drawing;
    document.body.append(host);
    const shapes = [...host.querySelectorAll("svg svg path")];
    expect(shapes.length).toBeGreaterThan(0);
    expect([...new Set(shapes.map((shape) => getComputedStyle(shape).fill))]).toEqual([GOLD]);
    host.remove();
  });
});

describe("public/favicon.ico", () => {
  it("holds favicon.svg drawn at 16, 32 and 48px", async () => {
    const svg = drawing.trim();
    const drawn = await icoImages();
    expect([...drawn.keys()]).toEqual([...SIZES]);
    for (const size of SIZES) {
      const sized = svg.replace("<svg", `<svg width="${size}" height="${size}"`);
      const want = await pixels(
        URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" })),
        size,
      );
      const got = await pixels(drawn.get(size)!, size);
      const off = want.reduce((sum, value, i) => sum + Math.abs(value - got[i]!), 0) / want.length;
      expect(off, `${size}px: mean difference per channel, of 255`).toBeLessThan(1);
    }
  });
});

describe("public/apple-touch-icon.png", () => {
  it("holds favicon.svg drawn at 180px on a square ground", async () => {
    const sized = drawing
      .trim()
      .replace("<svg", '<svg width="180" height="180"')
      .replace(' rx="7"', "");
    expect(sized).not.toContain("rx=");
    const want = await pixels(
      URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" })),
      180,
    );
    const got = await pixels(touchIcon, 180);
    const off = want.reduce((sum, value, i) => sum + Math.abs(value - got[i]!), 0) / want.length;
    expect(off, "mean difference per channel, of 255").toBeLessThan(1);
  });
});
