import { afterEach, describe, expect, it } from "vitest";
import { cdp } from "vitest/browser";

import "../../src/styles/global.css";

const DEFAULT_PX = 16;

const setBrowserText = (px: number) =>
  cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });

const px = (el: Element) => Number.parseFloat(getComputedStyle(el).fontSize);

afterEach(() => setBrowserText(DEFAULT_PX));

describe("the root size follows the browser's text size", () => {
  it.each([16, 20, 32])("is the browser's %i px", async (browser) => {
    await setBrowserText(browser);
    await expect.poll(() => px(document.documentElement)).toBe(browser);
    expect(px(document.body)).toBe(browser);
  });
});
