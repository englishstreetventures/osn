/// <reference types="@vitest/browser-playwright" />
import { cdp } from "vitest/browser";

/**
 * Sets the browser's own default text size, as a reader does in its settings.
 * Put back to 16 after each test. It does not wait: from 1024px the page's root
 * is 106.25% of it, so a caller polls for the size it expects.
 */
export const setBrowserText = (px: number) =>
  cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });
