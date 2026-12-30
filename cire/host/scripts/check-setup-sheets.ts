import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const DIST = resolve(process.argv[2] ?? "dist");

const ONLY_IN = { "setup.css": "[data-setup-foot]", "scene.css": ".sc-fall" };

const files = await readdir(DIST, { recursive: true });
const read = (ending: string) =>
  Promise.all(
    files
      .filter((file) => file.endsWith(ending))
      .map(async (file) => ({ file, text: await readFile(join(DIST, file), "utf8") })),
  );
const [sheets, pages, scripts] = await Promise.all([read(".css"), read(".html"), read(".js")]);

const problems: string[] = [];
for (const [source, marker] of Object.entries(ONLY_IN)) {
  const holders = sheets.filter(({ text }) => text.includes(marker));
  if (holders.length === 0) problems.push(`no built stylesheet holds ${marker}, from ${source}`);
  for (const { file } of holders) {
    for (const page of pages)
      if (page.text.includes(file))
        problems.push(`${page.file} links ${file}, which holds ${source}`);
    if (!scripts.some(({ text }) => text.includes(file))) problems.push(`no script links ${file}`);
  }
  for (const page of pages)
    if (page.text.includes(marker)) problems.push(`${page.file} holds ${source} inline`);
}

if (problems.length > 0) {
  process.stderr.write(
    `check-setup-sheets: setup's styles must load with setup, not with the page. Import them through sheet.css in src/components/setup/load-setup.ts.\n${problems.map((problem) => `   ${problem}\n`).join("")}`,
  );
  process.exit(1);
}
process.stdout.write("check-setup-sheets: setup's styles load with setup alone.\n");
