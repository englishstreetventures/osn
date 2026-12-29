import { fireEvent, screen, within } from "@tools/solid-testing";

const LONG = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MONTHS = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" });

/** A day (`YYYY-MM-DD`) as the date picker says it: "Friday 20 June 2098". */
export const dayName = (iso: string): string => LONG.format(new Date(`${iso}T00:00:00Z`));

/** A date picker's button, found by its label. */
export const dateButton = (label: string, scope: HTMLElement = document.body): HTMLElement =>
  within(scope).getByRole("button", {
    name: new RegExp(`^${label}( \\(optional\\))?(: |, no date set$)`),
  });

const monthsOf = (year: number, month: number) => year * 12 + month;

/** Turns the open calendar to a day's month. */
export function turnTo(iso: string): void {
  const [year, month] = iso.split("-").map(Number) as [number, number, number];
  const grid = screen.getByRole("grid");
  const shown = Array.from({ length: 12 }, (_, i) => i).find((i) =>
    grid.getAttribute("aria-label")!.startsWith(MONTHS.format(new Date(2000, i, 1)).split(" ")[0]!),
  )!;
  const at = monthsOf(Number(/\d{4}$/.exec(grid.getAttribute("aria-label")!)![0]), shown + 1);
  const by = monthsOf(year, month) - at;
  const turn = screen.getByRole("button", { name: by > 0 ? "Next month" : "Previous month" });
  for (let i = 0; i < Math.abs(by); i++) fireEvent.click(turn);
}

/** Opens a date picker and presses one day in it, or "Clear date" for null. */
export function pickDay(button: HTMLElement, iso: string | null): void {
  fireEvent.click(button);
  if (iso === null) {
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    return;
  }
  turnTo(iso);
  fireEvent.click(screen.getByRole("gridcell", { name: dayName(iso) }));
}
