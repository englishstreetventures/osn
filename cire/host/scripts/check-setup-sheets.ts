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

const problems = Object.entries(ONLY_IN).flatMap(([source, marker]) => {
  const holders = sheets.filter(({ text }) => text.includes(marker));
  if (holders.length === 0) return [`no built stylesheet holds ${marker}, from ${source}`];
  return holders.flatMap(({ file }) => [
    ...pages
      .filter(({ text }) => text.includes(file))
      .map((page) => `${page.file} links ${file}, which holds ${source}`),
    ...(scripts.some(({ text }) => text.includes(file)) ? [] : [`no script links ${file}`]),
  ]);
});
problems.push(
  ...pages.flatMap(({ file, text }) =>
    Object.entries(ONLY_IN)
      .filter(([, marker]) => text.includes(marker))
      .map(([source]) => `${file} holds ${source} inline`),
  ),
);

if (problems.length > 0) {
  process.stderr.write(
    `check-setup-sheets: setup's stylesheets must load with setup, not with the page. Import them with ?url in src/components/setup/load-setup.ts.\n${problems.map((problem) => `   ${problem}\n`).join("")}`,
  );
  process.exit(1);
}
process.stdout.write("check-setup-sheets: setup's stylesheets load with setup alone.\n");
