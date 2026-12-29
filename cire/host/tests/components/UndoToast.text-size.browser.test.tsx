import { resetToasts, toast, Toaster } from "@shared/toast";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

import { setBrowserText } from "../test-support/browser-text";
import { pastTheScreen } from "../test-support/cut-text";

afterEach(async () => {
  resetToasts();
  cleanup();
  await setBrowserText(16);
  await page.viewport(414, 896);
});

function linesOf(el: Element): number {
  const words = document.createRange();
  words.selectNodeContents(el);
  return new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size;
}

describe("the undo toast at the reader's text size", () => {
  it.each([
    { width: 390, text: 24 },
    { width: 390, text: 32 },
    { width: 320, text: 24 },
    { width: 320, text: 32 },
  ])("at $width px and $text px text, the name is read in whole words", async ({ width, text }) => {
    await page.viewport(width, 640);
    await setBrowserText(text);
    render(() => <Toaster position="bottom-right" topLayer />);
    toast("Deleted “Book the venue”", { action: { label: "Undo", onClick: () => {} } });
    const message = await screen.findByText(/Book the venue/, { selector: ".ui-toast__message" });
    expect(linesOf(message)).toBeLessThanOrEqual(3);
    expect(message.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
    expect(pastTheScreen(document)).toEqual([]);
  });
});
