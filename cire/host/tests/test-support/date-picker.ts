import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { fireEvent, screen, within } from "@tools/solid-testing";

const LONG = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", timeZone: "UTC" });
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  MONTH.format(isoToEpochMilliseconds(`2000-${String(i + 1).padStart(2, "0")}-01T00:00:00Z`)),
);

/** A day (`YYYY-MM-DD`) as the date picker says it: "Friday 20 June 2098". */
export const dayName = (iso: string): string =>
  LONG.format(isoToEpochMilliseconds(`${iso}T00:00:00Z`));

/** A date picker's button, found by its label. */
export const dateButton = (label: string, scope: HTMLElement = document.body): HTMLElement =>
  within(scope).getByRole("button", {
    name: new RegExp(`^${label}( \\(optional\\))?(: |, no date set$)`),
  });

/** The day (`YYYY-MM-DD`) a date picker's button names, `null` for none. */
export function chosenDay(button: HTMLElement): string | null {
  const said = /(\d+) (\S+) (\d{4})$/.exec(button.getAttribute("aria-label")!);
  if (!said) return null;
  const month = MONTH_NAMES.indexOf(said[2]!) + 1;
  return `${said[3]}-${String(month).padStart(2, "0")}-${said[1]!.padStart(2, "0")}`;
}

/** Turns the open calendar to a day's month. */
export function turnTo(iso: string): void {
  const [year, month] = iso.split("-").map(Number) as [number, number, number];
  const [shown, shownYear] = screen.getByRole("grid").getAttribute("aria-label")!.split(" ");
  const by = (year - Number(shownYear)) * 12 + month - 1 - MONTH_NAMES.indexOf(shown!);
  const turn = screen.getByRole("button", { name: by > 0 ? "Next month" : "Previous month" });
  for (let i = 0; i < Math.abs(by); i++) fireEvent.click(turn);
}

/** Opens a date picker and presses one day in it, or "Clear date" for null. */
export function pickDay(button: HTMLElement, iso: string | null): void {
  button.focus();
  fireEvent.click(button);
  if (iso === null) {
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    return;
  }
  turnTo(iso);
  fireEvent.click(screen.getByRole("gridcell", { name: dayName(iso) }));
}
