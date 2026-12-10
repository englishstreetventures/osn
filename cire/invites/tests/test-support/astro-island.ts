import renderer from "@astrojs/solid-js/server.js";

/**
 * Renders one island on the server through Astro's own Solid renderer, the
 * call the Worker makes for a `client:*` island: a fresh page's first render
 * id, hydration keys, and the HTML only once every async read has settled.
 * A render error rejects, as it fails the page.
 */
export async function renderIsland<P extends object>(
  island: (props: P) => unknown,
  props: P,
): Promise<string> {
  const { html } = await renderer.renderToStaticMarkup.call(
    { result: {} },
    island,
    props,
    {},
    { displayName: island.name, hydrate: "load", astroStaticSlot: true },
  );
  return html;
}
