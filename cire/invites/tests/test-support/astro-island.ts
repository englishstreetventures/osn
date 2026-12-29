import renderer from "@astrojs/solid-js/server.js";

export interface ServerIsland {
  html: string;
  /** The id the page puts on the island, from which its hydration keys count. */
  renderId: string;
}

/**
 * Renders one island on the server through Astro's own Solid renderer, the
 * call the Worker makes for a `client:*` island: a fresh page's first render
 * id, hydration keys, and the HTML only once every async read has settled.
 * A render error rejects, as it fails the page.
 */
export async function renderIslandToHydrate<P extends object>(
  island: (props: P) => unknown,
  props: P,
): Promise<ServerIsland> {
  const { html, attrs } = await renderer.renderToStaticMarkup.call(
    { result: {} },
    island,
    props,
    {},
    { displayName: island.name, hydrate: "load", astroStaticSlot: true },
  );
  const renderId = attrs?.["data-solid-render-id"];
  if (!renderId) throw new Error("Astro's Solid renderer gave the island no render id");
  return { html, renderId };
}

/** {@link renderIslandToHydrate}, for a test that reads the HTML alone. */
export async function renderIsland<P extends object>(
  island: (props: P) => unknown,
  props: P,
): Promise<string> {
  return (await renderIslandToHydrate(island, props)).html;
}

/** The script the page's head carries, which holds what the server hands to hydration. */
export function hydrationScript(): string {
  if (!renderer.renderHydrationScript) throw new Error("Astro's Solid renderer has no head script");
  return renderer.renderHydrationScript();
}
