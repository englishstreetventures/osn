import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

import { setBrowserText } from "../test-support/browser-text";

const DEFAULT_PX = 16;

const px = (el: Element) => Number.parseFloat(getComputedStyle(el).fontSize);

afterEach(() => setBrowserText(DEFAULT_PX));

describe("the root size follows the browser's text size", () => {
  it.each([16, 20, 32])("is the browser's %i px", async (browser) => {
    await setBrowserText(browser);
    await expect.poll(() => px(document.documentElement)).toBe(browser);
    expect(px(document.body)).toBe(browser);
  });
});
