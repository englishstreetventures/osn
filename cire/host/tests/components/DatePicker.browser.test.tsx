import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import DatePicker from "../../src/components/DatePicker";
import { backdrop, over } from "../test-support/painted";

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference", forcedColors: "none" });
});

const SHOTS = "__screenshots__/DatePicker.browser.test.tsx";

function focusInk(): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--focus)";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  return ink;
}

async function openOnTheTwentieth() {
  render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
  await userEvent.click(screen.getByText(/20 March 2027/));
  const grid = await waitFor(() => screen.getByRole("grid"));
  const popover = grid.closest<HTMLElement>("[role='dialog']")!;
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("gridcell", { name: /\b20 March 2027/ })),
  );
  await Promise.all(popover.getAnimations({ subtree: true }).map((run) => run.finished));
  return popover;
}

async function arrowTo(name: RegExp, key: string): Promise<HTMLElement> {
  await userEvent.keyboard(key);
  const cell = await waitFor(() => {
    const found = screen.getByRole("gridcell", { name });
    expect(document.activeElement).toBe(found);
    return found;
  });
  return cell;
}

function ring(cell: HTMLElement) {
  const style = getComputedStyle(cell);
  return {
    focusVisible: cell.matches(":focus-visible"),
    outline: `${style.outlineWidth} ${style.outlineStyle}`,
    offset: style.outlineOffset,
    boxShadow: style.boxShadow,
  };
}

describe("DatePicker, a day cell with keyboard focus", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`draws the portal's focus ring, 3:1 or more on the popover, in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const popover = await openOnTheTwentieth();
      const cell = await arrowTo(/\b21 March 2027/, "{ArrowRight}");

      expect(ring(cell)).toEqual({
        focusVisible: true,
        outline: "2px solid",
        offset: "2px",
        boxShadow: "none",
      });
      const ink = getComputedStyle(cell).outlineColor;
      expect(ink).toBe(focusInk());
      const ground = backdrop(cell);
      const measured = contrastRatio(over(ink, ground), ground)!;
      expect(
        measured,
        `ring on the popover measured ${measured.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      await page.screenshot({ path: `${SHOTS}/day-focus-${scheme}.png`, element: popover });

      const paged = await arrowTo(/\b21 April 2027/, "{PageDown}");
      expect(ring(paged)).toEqual({
        focusVisible: true,
        outline: "2px solid",
        offset: "2px",
        boxShadow: "none",
      });
      expect(getComputedStyle(paged).opacity).toBe("1");
      await page.screenshot({ path: `${SHOTS}/day-focus-paged-${scheme}.png`, element: popover });
    });
  }

  it("still draws the ring under a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const popover = await openOnTheTwentieth();
    const cell = await arrowTo(/\b21 March 2027/, "{ArrowRight}");

    const style = getComputedStyle(cell);
    expect(cell.matches(":focus-visible")).toBe(true);
    expect(`${style.outlineWidth} ${style.outlineStyle}`).toBe("2px solid");
    expect(style.outlineColor).not.toBe(getComputedStyle(popover).backgroundColor);
    await page.screenshot({ path: `${SHOTS}/day-focus-forced-colors.png`, element: popover });
  });
});

describe("DatePicker, the month buttons", () => {
  it("each draw their chevron in a square button", async () => {
    await openOnTheTwentieth();
    for (const name of ["Previous month", "Next month"]) {
      const button = screen.getByLabelText(name);
      const box = button.getBoundingClientRect();
      const glyph = button.querySelector("svg")!.getBoundingClientRect();
      expect([name, box.width]).toEqual([name, box.height]);
      expect([name, glyph.width > 0, glyph.width]).toEqual([name, true, glyph.height]);
    }
  });
});
