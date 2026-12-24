import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { globSync } from "node:fs";
const pw = globSync("../../node_modules/.bun/playwright@*/node_modules/playwright/index.mjs")[0];
const { chromium } = await import(join(process.cwd(), pw));
const [dist, tag, mods, sizes, extra = ""] = process.argv.slice(2);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (q, s) => {
  const p = new URL(q.url, "http://x").pathname;
  try {
    const b = await readFile(join("proto", dist, p === "/" ? "index.html" : p));
    s.writeHead(200, { "content-type": types[extname(p) || ".html"] ?? "application/octet-stream" }).end(b);
  } catch { s.writeHead(404).end(); }
}).listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();
await Promise.all(sizes.split(",").map(async (size) => {
  const [w, h] = size.split("x").map(Number);
  const touch = w < 1000;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  for (const m of mods.split(",")) {
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
    await page.goto(`${base}#${m}`);
    await page.waitForTimeout(1300);
    if (extra) await page.evaluate(extra).catch((e) => errs.push("extra: " + e.message.slice(0, 200)));
    if (extra) await page.waitForTimeout(600);
    const r = await page.evaluate(() => {
      const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? [Math.round(b.left), Math.round(b.width)] : null; };
      const main = document.querySelector("main");
      const first = main?.querySelector("[data-view-bar], section, h2 ~ *");
      const small = [...document.querySelectorAll("main button, main a, header button")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.top < innerHeight && b.height < 32; }).length;
      return { over: document.documentElement.scrollWidth - innerWidth, rail: box("[data-rail]"), tab: !!document.querySelector("[data-tab-bar]"), panel: box("main .\\@container\\/panel"), side: box("[data-companion]"), topbar: Math.round(document.querySelector("header")?.getBoundingClientRect().height ?? 0), tabH: Math.round(document.querySelector("[data-tab-bar]")?.getBoundingClientRect().height ?? 0), docH: document.documentElement.scrollHeight, small };
    });
    console.log(tag, m, size, JSON.stringify(r), errs.filter((e) => !e.includes("ResizeObserver")).join(" | "));
    await page.screenshot({ path: `proto/shots/${tag}-${m}-${size}.png` });
    await page.close();
  }
}));
await browser.close();
server.close();
