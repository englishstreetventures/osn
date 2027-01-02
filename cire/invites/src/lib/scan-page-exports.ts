const EXPORTED = /^export (?=(?:const|let|function|async function)\b)/gm;

/**
 * Lets Vite's dependency scan read a page that exports `prerender`. The
 * Cloudflare adapter wraps a page's frontmatter in a function for that scan,
 * and Rolldown refuses an `export` there, so the scan fails whole: the dev
 * server then finds Solid during the first render and reloads in the middle of
 * it. It changes only the scan's copy of a page, never what is served or built.
 */
export function scanPageExports() {
  return {
    name: "cire-invites:scan-page-exports",
    transform(code: string, id: string): string | null {
      return id.endsWith(".astro") ? code.replace(EXPORTED, "") : null;
    },
  };
}
