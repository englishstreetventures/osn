/**
 * The checks every caller's step-up sheet answers to in the browser walk
 * (`osn/auth-ui/DESIGN.md` §8): described by the caller's own line, its title
 * and that line inside the sheet, nothing scrolling sideways, and no browser
 * dialog asked first. Then a shot of it, for the walk at 320px and 768px.
 */

import { within } from "@solidjs/testing-library";
import { expect, vi } from "vitest";
import { page } from "vitest/browser";

/** Relative to a test file under `tests/<dir>/`: the repository's `e2e-artifacts/`. */
export const STEP_UP_SHOTS = "../../../../e2e-artifacts/musubi-step-up";

/** Waits for every animation on the page that ends: the sheet's rise or the card's fade. */
export async function settle(): Promise<void> {
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

/** The sheet's description, read through `aria-describedby`. */
export function description(sheet: HTMLElement): string {
  return (sheet.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** The box `element`'s words take, not the element's own. */
export function textBox(element: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

/** Every browser dialog a page could ask through, watched; none answers yes. */
export function watchBrowserDialogs() {
  return [
    vi.spyOn(window, "confirm").mockReturnValue(false),
    vi.spyOn(window, "alert").mockReturnValue(undefined),
    vi.spyOn(window, "prompt").mockReturnValue(null),
  ];
}

/**
 * Holds `sheet` to the caller's `line` and shoots it as `<name>-<width>.png`.
 * `dialogs` is what `watchBrowserDialogs` returned before the caller's press.
 */
export async function expectCallerSheet(
  sheet: HTMLElement,
  line: string,
  name: string,
  dialogs: ReturnType<typeof watchBrowserDialogs>,
): Promise<void> {
  await settle();
  expect(description(sheet)).toBe(line);
  const box = sheet.getBoundingClientRect();
  const title = within(sheet).getByRole("heading", { level: 2 });
  for (const part of [textBox(title), textBox(within(sheet).getByText(line))]) {
    expect(part.left).toBeGreaterThanOrEqual(box.left);
    expect(part.right).toBeLessThanOrEqual(box.right);
  }
  expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
  for (const asked of dialogs) expect(asked).not.toHaveBeenCalled();
  await page.screenshot({ path: `${STEP_UP_SHOTS}/${name}-${innerWidth}.png` });
}
