import type { Locator, Page } from "@playwright/test";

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
  const due = (await openTask(page, title)).getByLabel("Due", { exact: true });
  await expect(due)
    .toHaveValue(expected)
    .catch(() => undefined);
  const day = await due.inputValue();
  await closeTask(page);
  return day || "none";
}
