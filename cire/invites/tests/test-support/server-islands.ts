import { fileURLToPath } from "node:url";

import { FRAMES, type FrameId } from "@cire/invite-frames";
import solidPlugin from "@solidjs/vite-plugin";
import type { ProvidedContext } from "vitest";
import { createViteServer, type TestProject } from "vitest/node";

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
    untitledHeaders: Record<FrameId, ServerIsland & { props: HeaderProps }>;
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

/**
 * The `unit-hydrate` project's global setup. It renders each island its tests
 * hydrate in the Vitest process, which has no `window`, with the server
 * compile the `ssr` project uses, and hands the HTML to the tests, which have
 * a DOM and the client compile. One process cannot do both: Solid's server
 * and browser builds are two modules, chosen when `solid-js` is resolved.
 */
export default async function renderServerIslands(project: TestProject): Promise<void> {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const server = await createViteServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    plugins: [solidPlugin({ ssr: true, solid: { hydratable: true } })],
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const { hydrationScript, renderIslandToHydrate } = await server.ssrLoadModule(
      `${root}tests/test-support/astro-island.ts`,
    );
    const untitledHeaders = {} as ProvidedContext["untitledHeaders"];
    await Promise.all(
      FRAMES.map(async ({ id }) => {
        const header = await server.ssrLoadModule(`${root}src/frames/${id}/InviteHeader.tsx`);
        untitledHeaders[id] = { ...(await renderIslandToHydrate(header.default, props)), props };
      }),
    );
    project.provide("hydrationScript", hydrationScript());
    project.provide("untitledHeaders", untitledHeaders);
  } finally {
    await server.close();
  }
}
