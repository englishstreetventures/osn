import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { globSync } from "node:fs";
import { extname, join } from "node:path";
const pw = globSync("../../node_modules/.bun/playwright@*/node_modules/playwright/index.mjs")[0];
const { chromium } = await import(join(process.cwd(), pw));
const T = { ".html": "text/html", ".js": "text/javascript" };
const s = createServer(async (q, r) => { const p = new URL(q.url, "http://x").pathname; try { const body = await readFile(join("proto/next-out", p === "/" ? "index.html" : p)); r.writeHead(200, { "content-type": T[extname(p) || ".html"] }).end(body); } catch { r.writeHead(404).end(); } }).listen(0);
await new Promise((f) => s.once("listening", f));
const b = await chromium.launch();
const CASES = [
  ["budget-line", "budget", 1440, 1000, async (p) => p.click('[data-pick="b3"]')],
  ["checklist-task", "checklist", 1440, 1000, async (p) => { await p.getByRole("checkbox", { name: /Post the invitations/ }).click(); await p.click('[data-pick="t7"]'); await p.getByRole("button", { name: /^March/ }).last().click(); }],
  ["vendors-book", "vendors", 1440, 1000, async (p) => p.getByRole("button", { name: "Book Lantern Photography" }).click()],
  ["events-edit", "events", 1440, 1000, async (p) => p.getByRole("button", { name: /Add address for Farewell/ }).click()],
  ["budget-phone", "budget", 390, 844, async (p) => p.click('[data-pick="b7"]')],
  ["checklist-phone", "checklist", 390, 844, async (p) => p.click('[data-pick="t8"]')],
  ["vendors-phone", "vendors", 390, 844, async () => {}],
  ["events-phone", "events", 390, 844, async () => {}],
  ["budget-paid", "budget", 1440, 1000, async (p) => { await p.getByRole("button", { name: /Mark Deposit for String quartet paid/ }).click(); await p.click('[data-pick="b3"]'); await p.getByRole("checkbox", { name: "Priced per head" }).click(); }],
  ["vendors-quote", "vendors", 1440, 1000, async (p) => { await p.getByRole("button", { name: "Book Lantern Photography" }).click(); await p.getByRole("button", { name: /^Others/ }).click(); await p.getByRole("button", { name: "Close" }).click(); await p.getByRole("button", { name: "Add quote" }).first().click(); }],
  ["checklist-mine", "checklist", 1440, 1000, async (p) => { await p.getByRole("radio", { name: /^Mine/ }).click(); await p.getByRole("button", { name: "Add task", exact: true }).click(); await p.getByLabel("Task", { exact: true }).fill("Order the rings"); await p.getByRole("button", { name: "Add task", exact: true }).last().click(); }],
  ["events-save", "events", 1440, 1000, async (p) => { await p.getByRole("button", { name: /Add address for Farewell/ }).click(); await p.getByLabel("Address", { exact: true }).fill("14 Lennox Street, Newtown NSW 2042"); await p.getByRole("button", { name: "Save", exact: true }).click(); }],
  ["events-add-phone", "events", 390, 844, async (p) => p.getByRole("button", { name: "Add event", exact: true }).click()],
  ["budget-dark", "budget--dark", 1440, 1000, async () => {}],
  ["vendors-dark", "vendors--dark", 1440, 1000, async () => {}],
];
const only = process.argv[2]?.split(",");
await Promise.all(CASES.filter((c) => !only || only.includes(c[0])).map(async ([name, hash, w, h, act]) => {
  const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 1000 });
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message.slice(0, 200)));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text().slice(0, 200)));
  await p.goto(`http://localhost:${s.address().port}/#${hash}`);
  await p.waitForTimeout(1200);
  await act(p).catch((e) => errs.push("ACT " + e.message.slice(0, 200)));
  await p.waitForTimeout(700);
  const active = await p.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("name") ?? ""} over ${document.documentElement.scrollWidth - innerWidth}`);
  console.log(name, active, errs.filter((e) => !/ResizeObserver|ERR_/.test(e)).join(" | "));
  await p.screenshot({ path: `proto/shots/s-${name}.png`, fullPage: w < 1000 });
}));
await b.close(); s.close();
