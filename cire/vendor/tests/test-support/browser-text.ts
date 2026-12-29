/// <reference types="@vitest/browser-playwright" />
import { cdp } from "vitest/browser";

/** Sets the browser's own default text size, as a reader does in its settings. */
export const setBrowserText = (px: number) =>
  cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });
