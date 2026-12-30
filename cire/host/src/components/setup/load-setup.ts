import sceneSheet from "./scene/scene.css?url";
import setupSheet from "./setup.css?url";

const arriving = new Map<string, Promise<void>>();

function loadSheet(href: string): Promise<void> {
  const known = arriving.get(href);
  if (known) return known;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  const arrived = new Promise<void>((resolve, reject) => {
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener(
      "error",
      () => {
        arriving.delete(href);
        link.remove();
        reject(new Error(`setup's stylesheet did not load: ${href}`));
      },
      { once: true },
    );
  });
  arriving.set(href, arrived);
  document.head.append(link);
  return arrived;
}

/**
 * Reads setup's own chunk and its two stylesheets, which the portal's first
 * load leaves out. The sheets are imported by URL and linked here because
 * Astro links a plain CSS import of a lazy chunk in the page's `<head>`, where
 * every page of the portal would wait for it before it paints.
 */
export const loadSetup = async (): Promise<typeof import("./Setup")> => {
  const [setup] = await Promise.all([
    import("./Setup"),
    loadSheet(setupSheet),
    loadSheet(sceneSheet),
  ]);
  return setup;
};

/** Starts that read as the pointer or focus reaches a button that opens setup. */
export const warmSetup = (): void => void loadSetup().catch(() => {});
