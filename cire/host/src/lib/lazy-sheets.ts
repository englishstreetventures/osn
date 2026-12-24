import { readdir, readFile, writeFile } from "node:fs/promises";

import type { AstroIntegration } from "astro";

const linkOf = (chunk: string) =>
  new RegExp(`<link rel="stylesheet" href="(/_astro/${chunk}\\.[\\w-]+\\.css)">`, "g");

/**
 * Takes the stylesheets of `chunks` out of the built pages. Astro links every
 * stylesheet a `client:only` island can reach, those of a chunk it only
 * imports later too, so each page would wait for them before it paints. The
 * script that imports such a chunk fetches its stylesheet first by itself.
 *
 * The build stops when no page links a chunk's stylesheet, since the chunk has
 * then changed its name, and when no script names it, since nothing would then
 * fetch it.
 */
export default function lazySheets(...chunks: readonly string[]): AstroIntegration {
  return {
    name: "cire-host-lazy-sheets",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const files = await readdir(dir, { recursive: true });
        const read = (ending: string) =>
          Promise.all(
            files
              .filter((file) => file.endsWith(ending))
              .map(async (file) => ({ file, text: await readFile(new URL(file, dir), "utf8") })),
          );
        const [pages, scripts] = await Promise.all([read(".html"), read(".js")]);

        for (const chunk of chunks) {
          const sheets = new Set(
            pages.flatMap(({ text }) => [...text.matchAll(linkOf(chunk))].map(([, href]) => href!)),
          );
          if (sheets.size === 0) {
            throw new Error(`lazy-sheets: no page links ${chunk}'s stylesheet`);
          }
          for (const sheet of sheets) {
            if (!scripts.some(({ text }) => text.includes(sheet.slice(1)))) {
              throw new Error(`lazy-sheets: no script fetches ${sheet}`);
            }
          }
        }

        await Promise.all(
          pages.map(({ file, text }) => {
            const without = chunks.reduce((html, chunk) => html.replace(linkOf(chunk), ""), text);
            return without === text ? undefined : writeFile(new URL(file, dir), without);
          }),
        );
      },
    },
  };
}
