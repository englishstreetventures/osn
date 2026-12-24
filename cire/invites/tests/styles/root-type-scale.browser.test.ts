import { afterEach, describe, expect, it } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/page.css";

const DEFAULT_PX = 16;

const setBrowserText = (px: number) =>
  cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });

const px = (el: Element) => Number.parseFloat(getComputedStyle(el).fontSize);

afterEach(() => setBrowserText(DEFAULT_PX));

describe("the root size follows the browser's text size", () => {
  it.each([
    { width: 390, browser: 16, root: 16 },
    { width: 1023, browser: 16, root: 16 },
    { width: 1024, browser: 16, root: 17 },
    { width: 390, browser: 20, root: 20 },
    { width: 1024, browser: 20, root: 21.25 },
  ])("is $root px at $width px wide with $browser px text", async ({ width, browser, root }) => {
    await page.viewport(width, 844);
    await setBrowserText(browser);
    await expect.poll(() => px(document.documentElement)).toBe(root);
    expect(px(document.body)).toBe(root);
  });
});
