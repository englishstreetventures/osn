import type { Locator, Page } from "@playwright/test";

import { chosenDay, dateButton, expectDay } from "./date-picker";
import { expect } from "./fixtures";

/** A task's row, once the group it is in is open. */
export const taskRow = (page: Page, title: string): Locator =>
  page
    .getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name: title, exact: true }) });

const closedOver = (page: Page, title: string): Locator =>
  page.locator('[data-fold][aria-expanded="false"]').filter({ hasText: title });

/** The side column, holding the open task's details. */
export const taskDetails = (page: Page): Locator =>
  page.getByRole("complementary", { name: "The months ahead and task details" });

/** How many places the checklist lists a task in: 1, or 0 once it is gone. */
export const timesListed = async (page: Page, title: string): Promise<number> =>
  (await taskRow(page, title).count()) + (await closedOver(page, title).count());

/** Brings a task's row into sight, opening the month it is in. */
export async function showTask(page: Page, title: string): Promise<Locator> {
  const row = taskRow(page, title);
  await expect(async () => {
    if ((await row.count()) === 0) await closedOver(page, title).click({ timeout: 1_000 });
    await expect(row).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return row;
}

/** Opens a task's details in the side column. */
export async function openTask(page: Page, title: string): Promise<Locator> {
  const name = taskRow(page, title).getByRole("button", { name: title, exact: true });
  await expect(async () => {
    await showTask(page, title);
    if ((await name.getAttribute("aria-expanded", { timeout: 1_000 })) === "false") {
      await name.click({ timeout: 1_000 });
    }
    await expect(name).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return taskDetails(page);
}

/** Closes the open task's details. */
export async function closeTask(page: Page): Promise<void> {
  await taskDetails(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(taskDetails(page).getByLabel("Task", { exact: true })).toHaveCount(0);
}

/** The day a task is due, read from its details once they say `expected`. */
export async function taskDueDate(page: Page, title: string, expected: string): Promise<string> {
  const due = dateButton(await openTask(page, title), "Due");
  await expectDay(due, expected).catch(() => undefined);
  const day = await chosenDay(due);
  await closeTask(page);
  return day;
}

/** A people picker's button, found by its label. */
export const peoplePicker = (scope: Page | Locator, label: "Who" | "Whose tasks"): Locator =>
  scope.getByRole("combobox", { name: new RegExp(`^${label}: `) });

/** Narrows the checklist to one row of the filter: "Everyone, 3 to do". */
export async function chooseWhose(page: Page, row: string): Promise<void> {
  await peoplePicker(page, "Whose tasks").click();
  await page.getByRole("option", { name: row, exact: true }).click();
  await expectWhose(page, row);
}

/** Waits until the filter says a row is chosen: "Everyone, 3 to do". */
export const expectWhose = (page: Page, row: string): Promise<void> =>
  expect(peoplePicker(page, "Whose tasks")).toHaveAttribute("aria-label", `Whose tasks: ${row}`);

const roomAround = (target: Locator): Promise<void> =>
  target.evaluate(async (el) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    await frame();
    for (let box = el.parentElement; box; box = box.parentElement) {
      await Promise.all(box.getAnimations().map((a) => a.finished.catch(() => undefined)));
    }
    await frame();
  });

/**
 * Opens the starter list from the Add task form, opening the form first.
 *
 * The module panel takes the form's height over a moment and hides the rest
 * meanwhile. A press on the button past its edge scrolls the panel, the button
 * moves between the press and its release, and the browser makes no click, so
 * this waits until every box round the button has finished growing.
 */
export async function openStarterList(page: Page): Promise<Locator> {
  const add = page.locator('[data-pick="new"]');
  if ((await add.getAttribute("aria-expanded")) === "false") await add.click();
  const fromList = page.getByRole("button", { name: "Start from a list" });
  await roomAround(fromList);
  await fromList.click();
  const list = page.getByRole("dialog", { name: "Start from a list" });
  await expect(list).toBeVisible();
  return list;
}
