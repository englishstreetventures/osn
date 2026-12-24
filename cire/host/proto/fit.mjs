import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { globSync } from "node:fs";
import { extname, join } from "node:path";
const { chromium } = await import(join(process.cwd(), globSync("../../node_modules/.bun/playwright@*/node_modules/playwright/index.mjs")[0]));
const s = createServer(async (q, r) => { const p = new URL(q.url, "http://x").pathname; try { const b = await readFile(join("proto/next-out", p === "/" ? "index.html" : p)); r.writeHead(200, { "content-type": extname(p) === ".js" ? "text/javascript" : "text/html" }).end(b); } catch { r.writeHead(404).end(); } }).listen(0);
await new Promise((f) => s.once("listening", f));
const b = await chromium.launch();
const WANT = { budget: 13, checklist: 8, vendors: 9, events: 4 };
let bad = 0;
await Promise.all(Object.entries(WANT).map(async ([mod, want]) => {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(`http://localhost:${s.address().port}/#${mod}`); await p.waitForTimeout(1200);
  const out = [];
  for (const w of [390, 594, 720, 960, 1024, 1280, 1440, 1728, 1920, 2560, 3440]) {
    await p.setViewportSize({ width: w, height: w === 594 ? 368 : 1000 }); await p.waitForTimeout(250);
    const r = await p.evaluate(() => {
      const main = document.querySelector(".bench > div:not(aside)").getBoundingClientRect();
      const picks = [...document.querySelectorAll('[data-pick]:not([data-pick="new"])')].filter((e) => !e.closest("aside"));
      const seen = picks.filter((e) => { const q = e.getBoundingClientRect(); return q.width > 0 && q.left >= main.left - 1 && q.right <= main.right + 1; }).length;
      const cut = [...document.querySelectorAll(".bench button, .bench input, .bench select, .bench p")].filter((e) => { const box = e.closest("li, section, aside"); return box && e.offsetParent && e.getBoundingClientRect().right > box.getBoundingClientRect().right + 9; }).length;
      const rows = picks.map((e) => e.closest("li")?.getBoundingClientRect().width ?? 0);
      return { seen, cut, row: Math.round(Math.max(...rows)), over: document.documentElement.scrollWidth - innerWidth };
    });
    if (r.seen < want || r.cut || r.over > 0) bad++;
    out.push(`${w}:${r.seen}/${want} row ${r.row}${r.cut ? " CUT " + r.cut : ""}${r.over > 0 ? " OVER" : ""}`);
  }
  console.log(mod, out.join(" | "));
}));
console.log(bad ? `BAD ${bad}` : "all fit");
await b.close(); s.close();
