import { expect } from "vitest";
import { page } from "vitest/browser";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const;

const THEMES = ["light", "dark"] as const;

export type Theme = (typeof THEMES)[number];

/** Waits out every finite animation, so a picture is of a page at rest. One
 *  that follows a scroll, as the rail's edge fade does, never finishes. */
export async function settle(): Promise<void> {
  await document.fonts.ready;
  await Promise.all(
    document
      .getAnimations()
      .filter((a) => a.timeline === document.timeline)
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => {})),
  );
}

/** Writes `path` as a picture of the viewport alone, and not of the test
 *  runner's page around it. `path` resolves as `page.screenshot`'s does. */
export async function pictureViewport(path: string): Promise<void> {
  const screenful = document.createElement("div");
  screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.prepend(screenful);
  try {
    await page.screenshot({ path, element: screenful });
  } finally {
    screenful.remove();
  }
}

/**
 * Writes `<dir>/<name>-<width>-<theme>.png` at each width in each theme, by
 * {@link pictureViewport}.
 * `dir` resolves from the calling test file's directory, as
 * `page.screenshot`'s path does; `setTheme` puts a theme on the page the way
 * the portal under test does, and must have put it there when it returns, or
 * a picture named for one theme would show the other. `before` runs once the
 * page has its width and theme, for a press the picture is to show the end of.
 */
export async function pictureEach(
  name: string,
  options: { dir: string; setTheme: (theme: Theme) => void; before?: () => Promise<void> },
): Promise<void> {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      await page.viewport(viewport.width, viewport.height);
      options.setTheme(theme);
      await options.before?.();
      await settle();
      expect(document.documentElement.dataset.theme, `${name}-${viewport.width}`).toBe(theme);
      await pictureViewport(`${options.dir}/${name}-${viewport.width}-${theme}.png`);
    }
  }
}
