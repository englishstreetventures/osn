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

/**
 * Writes `<dir>/<name>-<width>-<theme>.png` at each width in each theme, the
 * viewport alone and not the test runner's page around it.
 * `dir` resolves from the calling test file's directory, as
 * `page.screenshot`'s path does; `setTheme` puts a theme on the page the way
 * the portal under test does, and must have put it there when it returns, or
 * a picture named for one theme would show the other.
 */
export async function pictureEach(
  name: string,
  options: { dir: string; setTheme: (theme: Theme) => void },
): Promise<void> {
  const screenful = document.createElement("div");
  screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(screenful);
  try {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        await page.viewport(viewport.width, viewport.height);
        options.setTheme(theme);
        await settle();
        expect(document.documentElement.dataset.theme, `${name}-${viewport.width}`).toBe(theme);
        await page.screenshot({
          path: `${options.dir}/${name}-${viewport.width}-${theme}.png`,
          element: screenful,
        });
      }
    }
  } finally {
    screenful.remove();
  }
}
