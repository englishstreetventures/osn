import sheet from "./sheet.css?url";

let arriving: Promise<void> | undefined;

function loadSheet(): Promise<void> {
  arriving ??= new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = sheet;
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener(
      "error",
      () => {
        arriving = undefined;
        link.remove();
        reject(new Error(`setup's stylesheet did not load: ${sheet}`));
      },
      { once: true },
    );
    document.head.append(link);
  });
  return arriving;
}

/**
 * Reads setup's own chunk and its stylesheet, which the portal's first load
 * leaves out. The sheet is imported by URL and linked here because Astro links
 * a plain CSS import of a lazy chunk in the page's `<head>`, where every page
 * of the portal would wait for it before it paints.
 */
export const loadSetup = async (): Promise<typeof import("./Setup")> => {
  const [setup] = await Promise.all([import("./Setup"), loadSheet()]);
  return setup;
};

/** Starts that read as the pointer or focus reaches a button that opens setup. */
export const warmSetup = (): void => void loadSetup().catch(() => {});
