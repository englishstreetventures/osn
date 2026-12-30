import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures";

const LONG = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", timeZone: "UTC" });
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) => MONTH.format(Date.UTC(2000, i, 1)));

/** A day (`YYYY-MM-DD`) as the date picker says it: "Friday 20 June 2098". */
export const dayName = (iso: string): string => LONG.format(Date.parse(iso));

/** A date picker's button, found by its label. */
export const dateButton = (scope: Page | Locator, label: string): Locator =>
  scope.getByRole("button", {
    name: new RegExp(`^${label}( \\(optional\\))?(: |, no date set$)`),
  });

/** The day (`YYYY-MM-DD`) a date picker's button names, or "none". */
export async function chosenDay(button: Locator): Promise<string> {
  const said = /(\d+) (\S+) (\d{4})$/.exec((await button.getAttribute("aria-label")) ?? "");
  if (!said) return "none";
  const month = MONTH_NAMES.indexOf(said[2]!) + 1;
  return `${said[3]}-${String(month).padStart(2, "0")}-${said[1]!.padStart(2, "0")}`;
}

/** Waits until a date picker's button names a day (`YYYY-MM-DD`). */
export const expectDay = (button: Locator, iso: string): Promise<void> =>
  expect(button).toHaveAttribute("aria-label", new RegExp(`: ${dayName(iso)}$`));

/** Opens a date picker, turns its calendar to a day's month and presses it. */
export async function pickDay(page: Page, button: Locator, iso: string): Promise<void> {
  await button.click();
  const calendar = page.getByRole("grid");
  const [month, year] = ((await calendar.getAttribute("aria-label")) ?? "").split(" ");
  const [wantedYear = 0, wantedMonth = 0] = iso.split("-").map(Number);
  const by = (wantedYear - Number(year)) * 12 + wantedMonth - 1 - MONTH_NAMES.indexOf(month!);
  const turn = page.getByRole("button", { name: by > 0 ? "Next month" : "Previous month" });
  for (let turned = 0; turned < Math.abs(by); turned++) await turn.click();
  await page.getByRole("gridcell", { name: dayName(iso), exact: true }).click();
  await expect(calendar).toHaveCount(0);
  await expectDay(button, iso);
}
