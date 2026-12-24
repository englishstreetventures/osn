import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { chromium } from "playwright";

const SIZES = [16, 32, 48] as const;
const TOUCH_SIZE = 180;
const TOUCH_ICONS = ["apple-touch-icon.png", "apple-touch-icon-precomposed.png"];
const MARK = "@cire/ui/brand/monogram.svg";
const GROUND = "#0b1a0d";
const GOLD = "#c8a86b";
const VIEW = 32;
const INSET = 1;

const appRoot = resolve(import.meta.dirname, "..");
const mark = readFileSync(createRequire(import.meta.url).resolve(MARK), "utf8");

const [, viewBox, drawing] =
  /^<svg\b[^>]*\sviewBox="([^"]+)"[^>]*>(.*)<\/svg>\s*$/s.exec(mark) ?? [];
if (!viewBox || !drawing)
  throw new Error(
    `${MARK} is not one plain <svg>: cire/ui/tests/brand.node.test.ts says what to take out`,
  );

const side = VIEW - 2 * INSET;
const svgOn = (
  corners: string,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}">
  <rect width="${VIEW}" height="${VIEW}"${corners} fill="${GROUND}" />
  <svg x="${INSET}" y="${INSET}" width="${side}" height="${side}" viewBox="${viewBox}" color="${GOLD}" fill="currentColor">${drawing}</svg>
</svg>
`;
const svg = svgOn(' rx="7"');
const squareSvg = svgOn("");

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function pngOf(size: number, rgba: Buffer): Buffer {
  const head = Buffer.from([0, 0, 0, size, 0, 0, 0, size, 8, 6, 0, 0, 0]);
  const rows = Array.from({ length: size }, (_, y) =>
    Buffer.concat([Buffer.of(0), rgba.subarray(y * size * 4, (y + 1) * size * 4)]),
  );
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function ico(images: readonly { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    head.writeUInt8(size, entry);
    head.writeUInt8(size, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

for (const site of ["invites", "landing", "host", "vendor"]) {
  writeFileSync(join(appRoot, "..", site, "public/favicon.svg"), svg);
  process.stdout.write(`wrote cire/${site}/public/favicon.svg\n`);
}

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage();
  const draw = async (source: string, sizes: readonly number[]) => {
    const drawn = await page.evaluate(
      (input) =>
        Promise.all(
          input.sizes.map(async (size) => {
            const image = new Image();
            image.src = `data:image/svg+xml,${encodeURIComponent(
              input.source.replace("<svg", `<svg width="${size}" height="${size}"`),
            )}`;
            await image.decode();
            const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            return { size, rgba: [...ctx.getImageData(0, 0, size, size).data] };
          }),
        ),
      { source, sizes: [...sizes] },
    );
    return drawn.map(({ size, rgba }) => ({ size, png: pngOf(size, Buffer.from(rgba)) }));
  };

  writeFileSync(join(appRoot, "public/favicon.ico"), ico(await draw(svg, SIZES)));
  process.stdout.write(`wrote cire/invites/public/favicon.ico: ${SIZES.join(", ")} px\n`);

  const [touch] = await draw(squareSvg, [TOUCH_SIZE]);
  for (const name of TOUCH_ICONS) {
    writeFileSync(join(appRoot, "public", name), touch!.png);
    process.stdout.write(`wrote cire/invites/public/${name}: ${TOUCH_SIZE} px\n`);
  }
} finally {
  await browser.close();
}
