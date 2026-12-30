import { fireEvent, screen, within } from "@tools/solid-testing";

type Label = "Who" | "Whose tasks";

/** A people picker's button, found by its label, or null. */
export const pickerButton = (label: Label): HTMLElement | null =>
  screen.queryByRole("combobox", { name: new RegExp(`^${label}: `) });

/** What a picker's button says is chosen: "Everyone, 5 to do". */
export const chosenIn = (label: Label): string | undefined =>
  pickerButton(label)?.getAttribute("aria-label")?.slice(`${label}: `.length);

/** A picker's rows, opened first when it is shut; none with no picker drawn. */
export function peopleIn(label: Label): HTMLElement[] {
  const button = pickerButton(label);
  if (!button) return [];
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  const popup = document.getElementById(button.getAttribute("aria-controls") ?? "");
  if (!popup) throw new Error(`"${label}" opened no list`);
  return within(popup).getAllByRole("option");
}

/** One row of a picker, by the start of its name. */
export function personIn(label: Label, name: string | RegExp): HTMLElement {
  const starts = typeof name === "string" ? new RegExp(`^${name}`) : name;
  const found = peopleIn(label).find((row) => starts.test(row.textContent.trim()));
  if (!found) throw new Error(`no "${name}" in "${label}"`);
  return found;
}
