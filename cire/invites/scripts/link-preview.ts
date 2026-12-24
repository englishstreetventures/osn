import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import { SEAL_WAX, SEAL_WAX_SIDE } from "@cire/envelope/seal-colours";
import { chromium } from "playwright";

const WIDTH = 1200;
const HEIGHT = 630;
const FONT = "@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2";
const FAMILY = "CireSeal";

const PAPER = "#f2ebdd";
const PAPER_SIDE = "#ebe3d2";
const PAPER_BOTTOM = "#efe7d8";
const PAPER_FLAP = "#f5efe3";

const appRoot = resolve(import.meta.dirname, "..");
const GROUND = /<rect\b[^>]*\bfill="(#[0-9a-f]{6})"/i.exec(
  readFileSync(join(appRoot, "public/favicon.svg"), "utf8"),
)?.[1];
if (!GROUND)
  throw new Error("public/favicon.svg has no <rect> with a hex fill to take the ground from");
const font = readFileSync(createRequire(import.meta.url).resolve(FONT)).toString("base64");

function rim(cx: number, cy: number, r: number): string {
  const points = Array.from({ length: 96 }, (_, i) => {
    const a = (i / 96) * Math.PI * 2;
    const wobble = 1 + 0.035 * Math.sin(a * 5 + 0.7) + 0.02 * Math.sin(a * 11 + 2.1);
    return `${(cx + Math.cos(a) * r * wobble).toFixed(1)},${(cy + Math.sin(a) * r * wobble).toFixed(1)}`;
  });
  return `M${points.join("L")}Z`;
}

const left = 300;
const right = 900;
const top = 140;
const bottom = 515;
const tipY = 345;
const cx = WIDTH / 2;
const seal = { x: cx, y: tipY + 6, r: 66 };

const svg = `<svg id="card" xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <radialGradient id="glow" cx="0.5" cy="0.45" r="0.7">
      <stop offset="0" stop-color="#1a3320"/>
      <stop offset="1" stop-color="${GROUND}"/>
    </radialGradient>
    <radialGradient id="wax" cx="0.4" cy="0.36" r="0.75">
      <stop offset="0" stop-color="#a3283a"/>
      <stop offset="0.55" stop-color="${SEAL_WAX}"/>
      <stop offset="1" stop-color="${SEAL_WAX_SIDE}"/>
    </radialGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000" flood-opacity="0.45"/>
    </filter>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#2a0a10" flood-opacity="0.45"/>
    </filter>
    <filter id="flapShade" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#6b5a3e" flood-opacity="0.25"/>
    </filter>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>
  <g filter="url(#drop)">
    <rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="6" fill="${PAPER}"/>
  </g>
  <path d="M${left},${top + 6} L${cx - 40},${tipY + 20} L${left},${bottom - 6}Z" fill="${PAPER_SIDE}"/>
  <path d="M${right},${top + 6} L${cx + 40},${tipY + 20} L${right},${bottom - 6}Z" fill="${PAPER_SIDE}"/>
  <path d="M${left + 4},${bottom} L${cx},${tipY + 40} L${right - 4},${bottom}Z" fill="${PAPER_BOTTOM}"/>
  <path d="M${left},${top} L${cx},${tipY} L${right},${top}Z" fill="${PAPER_FLAP}" filter="url(#flapShade)"/>
  <g filter="url(#soft)">
    <path d="${rim(seal.x, seal.y, seal.r)}" fill="url(#wax)"/>
  </g>
  <circle cx="${seal.x}" cy="${seal.y}" r="${seal.r * 0.72}" fill="none" stroke="#000" stroke-opacity="0.28" stroke-width="5"/>
  <circle cx="${seal.x}" cy="${seal.y + 1.5}" r="${seal.r * 0.72 + 2.5}" fill="none" stroke="#ffd9cf" stroke-opacity="0.14" stroke-width="1.5"/>
  <text x="${seal.x + 1.5}" y="${seal.y + 3.5}" text-anchor="middle" dominant-baseline="central" font-size="${seal.r * 0.95}" fill="#2a0a10" fill-opacity="0.55">C</text>
  <text x="${seal.x}" y="${seal.y + 1}" text-anchor="middle" dominant-baseline="central" font-size="${seal.r * 0.95}" fill="#c25a63">C</text>
</svg>`;

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({
    deviceScaleFactor: 1,
    viewport: { width: WIDTH, height: HEIGHT },
  });
  await page.setContent(`<!doctype html>
<style>
  @font-face {
    font-family: "${FAMILY}";
    font-weight: 600;
    src: url(data:font/woff2;base64,${font}) format("woff2");
  }
  html, body { margin: 0; }
  svg { display: block; }
  svg text { font-family: "${FAMILY}"; font-weight: 600; }
</style>
${svg}`);
  const faces = await page.evaluate(
    async (family) => (await document.fonts.load(`600 60px "${family}"`)).length,
    FAMILY,
  );
  if (faces === 0)
    throw new Error(`${FONT} did not load; refusing to draw the seal in a fallback font`);

  const png = await page.locator("#card").screenshot();
  writeFileSync(join(appRoot, "public/link-preview.png"), png);
  process.stdout.write(`wrote public/link-preview.png: ${WIDTH}x${HEIGHT}, ${png.length} bytes\n`);
} finally {
  await browser.close();
}
