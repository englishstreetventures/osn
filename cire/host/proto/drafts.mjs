import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
const pw = globSync("../../node_modules/.bun/playwright@*/node_modules/playwright/index.mjs")[0];
const { chromium } = await import(join(process.cwd(), pw));
const dist = process.argv[2] ?? "next-out";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (q, s) => {
  const p = new URL(q.url, "http://x").pathname;
  try {
    const b = await readFile(join("proto", dist, p === "/" ? "index.html" : p));
    s.writeHead(200, { "content-type": types[extname(p)] ?? "text/html" }).end(b);
  } catch {
    s.writeHead(404).end();
  }
}).listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();
const FOLDED = { width: 382, height: 580 };
const OPEN = { width: 951, height: 585 };
let bad = 0;
const say = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(ok ? "ok  " : "LOST", name, note);
};
const visit = async (mod, size) => {
  const p = await browser.newPage({ viewport: size });
  p.on("pageerror", (e) => say(`${mod} page error`, false, e.message.slice(0, 120)));
  await p.goto(`${base}#${mod}`);
  await p.waitForTimeout(1000);
  return p;
};
const press = (p, name) =>
  p.locator("main").getByRole("button", { name }).first().click({ timeout: 4000 });
const turn = async (p, size) => {
  await p.setViewportSize(size);
  await p.waitForTimeout(500);
};
const held = (p, label) =>
  p.evaluate((l) => {
    const f = [...document.querySelectorAll("main label")].find(
      (x) => x.textContent.trim().toLowerCase() === l.toLowerCase() && x.checkVisibility(),
    );
    const el = f && (f.control ?? document.getElementById(f.htmlFor));
    return {
      value: el?.value ?? null,
      focused: !!el && document.activeElement === el,
      at: el?.selectionStart ?? null,
    };
  }, label);

const FORMS = [
  ["vendors", /Bower & Bloom/, "Notes", "typed here"],
  ["vendors", /^Add vendor$/, "Name", "New florist"],
  ["budget", /Arch and tables/, "Payment", "Deposit"],
  ["budget", /Arch and tables/, "Quote", "4321"],
  ["budget", /^Add item$/, "Item", "Fireworks"],
  ["checklist", /Choose the florist/, "Notes", "typed here"],
  ["checklist", /^Add task$/, "Task", "Ring the band"],
  ["events", /Mehndi/, "Venue", "typed here"],
  ["events", /^Add event$/, "Name", "Welcome drinks"],
];
await Promise.all([
  ...FORMS.flatMap(([mod, name, label, text]) =>
    [
      [FOLDED, OPEN, "unfold"],
      [OPEN, FOLDED, "fold"],
    ].map(async ([from, to, way]) => {
      const p = await visit(mod, from);
      try {
        await press(p, name);
        await p.waitForTimeout(400);
        const box = p
          .locator("main")
          .getByLabel(label, { exact: true })
          .locator("visible=true")
          .first();
        await box.fill("", { timeout: 4000 });
        await box.pressSequentially(text);
        await turn(p, to);
        const a = await held(p, label);
        await turn(p, from);
        const b = await held(p, label);
        const ok = [a, b].every((x) => x.value === text && x.focused);
        say(`${mod} ${label} ${way}`, ok, ok ? "" : JSON.stringify([a, b]));
      } catch (e) {
        say(`${mod} ${label} ${way}`, false, e.message.split("\n")[0].slice(0, 120));
      }
      await p.close();
    }),
  ),
  ...[
    ["budget", /Arch and tables/, "Estimate", "4400", "Quote", "4300"],
    ["checklist", /Choose the florist/, "Task", "Pick the florist", "Notes", "after"],
    ["vendors", /Boathouse on the Bay/, "Quote (AUD)", "18000", "Notes", "after"],
  ].map(async ([mod, name, first, one, second, two]) => {
    const p = await visit(mod, FOLDED);
    try {
      await press(p, name);
      await p.waitForTimeout(400);
      const box = (l) =>
        p.locator("main").getByLabel(l, { exact: true }).locator("visible=true").first();
      await box(first).fill(one, { timeout: 4000 });
      await box(second).evaluate((el) => el.scrollIntoView({ block: "center" }));
      await p.waitForTimeout(100);
      const to = await box(second).boundingBox();
      if (to.y < 0 || to.y + to.height > FOLDED.height) throw new Error(`off screen at ${to.y}`);
      await p.mouse.click(to.x + to.width / 2, to.y + to.height / 2);
      await p.waitForTimeout(300);
      const now = await held(p, second);
      await p.keyboard.type(two);
      const after = await held(p, second);
      say(
        `${mod} ${first} then tap ${second}`,
        now.focused && after.value.includes(two),
        JSON.stringify(after),
      );
    } catch (e) {
      say(`${mod} ${first} then tap ${second}`, false, e.message.split("\n")[0].slice(0, 120));
    }
    await p.close();
  }),
  (async () => {
    const p = await visit("events", FOLDED);
    try {
      await press(p, /Mehndi/);
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      await p
        .locator("[data-open-form] input[type=file]")
        .setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
      const src = () =>
        p.locator("[data-open-form] img").first().getAttribute("src", { timeout: 2000 });
      const was = await src();
      await turn(p, OPEN);
      const now = await src();
      await p.locator("[data-open-form] button[type=submit]").click();
      await p.waitForTimeout(400);
      const saved = await p.locator(`main img[src="${was}"]`).count();
      say("events photo unfold then save", was === now && saved > 0, `${saved} shown`);
    } catch (e) {
      say("events photo unfold then save", false, e.message.split("\n")[0].slice(0, 120));
    }
    await p.close();
  })(),
]);
console.log(bad ? `${bad} lost` : "all kept");
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
