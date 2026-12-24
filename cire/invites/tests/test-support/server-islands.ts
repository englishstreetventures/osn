import { fileURLToPath } from "node:url";
import { inspect } from "node:util";

import { FRAMES, type FrameId } from "@cire/invite-frames";
import solidPlugin from "@solidjs/vite-plugin";
import type { ProvidedContext } from "vitest";
import { createViteServer, type TestProject, type Vite } from "vitest/node";

import type { InviteCustomisation } from "../../src/frames/types";
import type { ServerIsland } from "./astro-island";

interface HeaderProps {
  apiUrl: string;
  slug: string;
  initial: InviteCustomisation;
}

declare module "vitest" {
  interface ProvidedContext {
    hydrationScript: string;
    /** A frame whose server render failed carries the error, for its own test to throw. */
    untitledHeaders: Record<FrameId, (ServerIsland & { props: HeaderProps }) | { error: string }>;
  }
}

const props: HeaderProps = {
  apiUrl: "https://api.test",
  slug: "anita-and-ben",
  initial: {
    hero: { title: null, subtitle: "Lisbon", imageUrl: null },
    story: { eyebrow: null, heading: null, body: null, imageUrl: null },
    heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
    theme: { headingFont: null, bodyFont: null, palette: null, tones: null },
  },
};

const root = fileURLToPath(new URL("../..", import.meta.url));

const noDependencyOptimizer: Vite.Plugin = {
  name: "cire-invites:no-dependency-optimizer",
  enforce: "post",
  config(config) {
    config.optimizeDeps = { noDiscovery: true, include: [] };
  },
};

async function provideServerHtml(project: TestProject): Promise<void> {
  const server = await createViteServer({
    root,
    configFile: false,
    cacheDir: "node_modules/.vite/server-islands",
    appType: "custom",
    logLevel: "error",
    plugins: [solidPlugin({ ssr: true, solid: { hydratable: true } }), noDependencyOptimizer],
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const { hydrationScript, renderIslandToHydrate } = await server.ssrLoadModule(
      `${root}tests/test-support/astro-island.ts`,
    );
    const untitledHeaders = {} as ProvidedContext["untitledHeaders"];
    await Promise.all(
      FRAMES.map(async ({ id }) => {
        try {
          const header = await server.ssrLoadModule(`${root}src/frames/${id}/InviteHeader.tsx`);
          untitledHeaders[id] = { ...(await renderIslandToHydrate(header.default, props)), props };
        } catch (error) {
          untitledHeaders[id] = { error: inspect(error) };
        }
      }),
    );
    project.provide("hydrationScript", hydrationScript());
    project.provide("untitledHeaders", untitledHeaders);
  } finally {
    await server.close();
  }
}

/**
 * The `unit-hydrate` project's global setup. It renders each island its tests
 * hydrate in the Vitest process, which has no `window`, with the server
 * compile the `ssr` project uses, and hands the HTML to the tests, which have
 * a DOM and the client compile. One process cannot do both: Solid's server
 * and browser builds are two modules, chosen when `solid-js` is resolved.
 *
 * A frame that fails to render fails its own test alone: an error thrown from
 * here would stop every project in the run. In watch mode it renders again
 * before each rerun of a hydration test, so an edit reaches both halves.
 *
 * The server keeps a cache folder of its own and pre-bundles nothing. Vite's
 * default folder is `astro dev`'s, and a server with other settings empties it.
 */
export default async function renderServerIslands(project: TestProject): Promise<void> {
  await provideServerHtml(project);
  project.onTestsRerun(async (files) => {
    if (files.some((file) => file.project.name === project.name)) await provideServerHtml(project);
  });
}
