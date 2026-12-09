import { cleanup, render, screen, within } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ShareEventButton } from "../../src/components/ShareEventButton";
import { expectCopyGlyph } from "../test-support/copy-glyph";

import "../../src/app.css";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

const shot = (name: string) => `__screenshots__/share-sheet-copy-link.browser.test.tsx/${name}.png`;

async function open() {
  await page.viewport(390, 844);
  render(() => <ShareEventButton eventId="evt_1" eventTitle="Picnic" />);
  await userEvent.click(screen.getByRole("button", { name: "Share event" }));
  const sheet = await vi.waitFor(() => screen.getByRole("dialog", { name: "Share event" }));
  const timed = document.getAnimations().filter((a) => a.timeline instanceof DocumentTimeline);
  await Promise.all(timed.map((a) => a.finished.catch(() => undefined)));
  return sheet;
}

it.each(["light", "dark"])(
  "leads Copy link with the copy glyph, and no other row (%s)",
  async (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    const sheet = await open();
    const copy = within(sheet).getByRole("button", { name: "Copy link" });
    expectCopyGlyph(copy, "Copy link");
    const destinations = within(sheet)
      .getAllByRole("button")
      .filter((button) => button.closest(".grid"));
    expect(destinations.map((button) => button.textContent)).toContain("Copy link");
    const glyphed = destinations.filter((button) => button.querySelector("svg"));
    expect(glyphed).toEqual([copy]);
    await page.screenshot({ path: shot(`390-${theme}`), element: sheet });
  },
);

it("fades a destination's colours on the hover clock and never its focus outline", async () => {
  const sheet = await open();
  const style = getComputedStyle(within(sheet).getByRole("button", { name: "Copy link" }));
  const properties = style.transitionProperty.split(",").map((p) => p.trim());
  expect(properties).toEqual(["color", "background-color", "border-color"]);
  expect(style.transitionDuration).toBe("0.12s");
});
