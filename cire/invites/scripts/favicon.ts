import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { chromium } from "playwright";

const SIZES = [16, 32, 48] as const;
const MARK = "@cire/ui/brand/monogram-small.svg";
const GROUND = "#0b1a0d";
const GOLD = "#c8a86b";
const VIEW = 32;
const INSET = 1.5;

const appRoot = resolve(import.meta.dirname, "..");
const mark = readFileSync(createRequire(import.meta.url).resolve(MARK), "utf8");

const side = VIEW - 2 * INSET;
const placed = mark
  .trim()
  .replace(
    /<svg\b[^>]*?(viewBox="[^"]+")[^>]*>/,
    `<svg x="${INSET}" y="${INSET}" width="${side}" height="${side}" $1 color="${GOLD}">`,
  );
if (!placed.startsWith("<svg x=")) throw new Error(`${MARK} has no <svg> with a viewBox to place`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}">
  <rect width="${VIEW}" height="${VIEW}" rx="7" fill="${GROUND}" />
  ${placed}
</svg>
`;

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

for (const site of ["invites", "landing"]) {
  writeFileSync(join(appRoot, "..", site, "public/favicon.svg"), svg);
  process.stdout.write(`wrote cire/${site}/public/favicon.svg\n`);
}

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const copies = SIZES.map((size) =>
    svg.replace("<svg", `<svg id="icon-${size}" width="${size}" height="${size}"`),
  );
  await page.setContent(`<!doctype html>
<style>
  html, body { margin: 0; background: transparent; }
  body > svg { display: block; }
</style>
${copies.join("\n")}`);

  const images = await Promise.all(
    SIZES.map(async (size) => ({
      size,
      png: await page.locator(`#icon-${size}`).screenshot({ omitBackground: true }),
    })),
  );
  writeFileSync(join(appRoot, "public/favicon.ico"), ico(images));
  process.stdout.write(`wrote cire/invites/public/favicon.ico: ${SIZES.join(", ")} px\n`);
} finally {
  await browser.close();
}
