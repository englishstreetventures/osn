import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "playwright";

interface Baked {
  weave: string;
  grain: string;
  folds: string;
  light: Record<string, string>;
  loose: Record<string, { piece: string; shadow: string; wide: number; shadowWide: number }[]>;
}

const scene = process.argv[2] ?? join(import.meta.dir, "../../src/components/setup/scene");
const pictures = join(scene, "pictures");

const made = await Bun.build({
  entrypoints: [join(import.meta.dir, "bake/page.ts")],
  target: "browser",
  format: "iife",
});
if (!made.success) throw new Error(made.logs.join("\n"));
const script = (await made.outputs[0]!.text()).replace(/<\/script/gi, "<\\/script");

const browser = await chromium.launch();
let baked: Baked;
try {
  const page = await browser.newPage();
  const broken: string[] = [];
  page.on("pageerror", (error) => broken.push(error.message));
  await page.setContent(`<!doctype html><title>bake</title><body><script>${script}</script>`);
  if (broken.length > 0) throw new Error(broken.join("\n"));
  baked = await page.evaluate<Baked>("window.baked");
} finally {
  await browser.close();
}
if (!baked.weave.startsWith("data:image/webp")) throw new Error("This browser cannot write WebP.");

await mkdir(pictures, { recursive: true });
const old = (await readdir(pictures)).filter((name) => name.endsWith(".webp"));
await Promise.all(old.map((name) => rm(join(pictures, name))));

const round = (wide: number) => Math.round(wide * 100) / 100;
const files = new Map([
  ["weave", baked.weave],
  ["grain", baked.grain],
  ["folds", baked.folds],
  ...Object.entries(baked.light).map(([kind, url]) => [`light-${kind}`, url] as const),
]);
const rows = Object.entries(baked.loose).map(([scatter, pieces]) => {
  pieces.forEach(({ piece, shadow }, i) => {
    const file = `${scatter.replaceAll(" ", "-")}-${i}`;
    files.set(file, piece);
    files.set(`${file}-shade`, shadow);
  });
  const widths = pieces.map(({ wide, shadowWide }) => `    [${round(wide)}, ${round(shadowWide)}]`);
  return `  ${JSON.stringify(scatter)}: [\n${widths.join(",\n")}\n  ]`;
});

const sizes = await Promise.all(
  [...files].map(([name, url]) =>
    Bun.write(
      join(pictures, `${name}.webp`),
      Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
    ),
  ),
);
await Bun.write(join(scene, "widths.json"), `{\n${rows.join(",\n")}\n}\n`);
const bytes = sizes.reduce((a, b) => a + b, 0);
process.stdout.write(`${sizes.length} pictures, ${Math.round(bytes / 1000)} kB\n`);
