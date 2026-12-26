/// <reference types="@vitest/browser-playwright" />
import { expect } from "vitest";
import { cdp } from "vitest/browser";

/**
 * Sets the browser's own default text size, as a reader does in its settings,
 * and waits for the page's root to take it. Put back to 16 after each test.
 */
export async function setBrowserText(px: number): Promise<void> {
  await cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });
  await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe(`${px}px`);
}
