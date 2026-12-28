import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures";

const responseTo = (page: Page, method: string, url: string) =>
  page.waitForResponse((r) => r.url() === url && r.request().method() === method);

/** The button that opens an event on the Events page: its name, over the whole card. */
export const eventButton = (page: Page, name: string): Locator =>
  page.locator("[data-event]").getByRole("button", { name, exact: true });

/** The open event's form, beside the list or under its card. */
export const eventForm = (page: Page): Locator =>
  page.locator("form").filter({ has: page.locator("[data-event-fields]") });

/** The events' names, in the order the page lists them. */
export const eventsListed = async (page: Page): Promise<string> =>
  (await page.locator("[data-event] button[data-pick]").allTextContents()).join(" | ");

/** Opens an event's form from its card. */
export async function openEvent(page: Page, name: string): Promise<Locator> {
  const card = eventButton(page, name);
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  const form = eventForm(page);
  await expect(form.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  return form;
}

/** Sets the open form's date, in the month the calendar opens on or `monthsAhead` of it. */
export async function pickDate(page: Page, day: string, monthsAhead = 0): Promise<void> {
  await eventForm(page)
    .getByRole("button", { name: /^Date[:,]/ })
    .click();
  if (monthsAhead > 0) {
    await page.getByRole("button", { name: "Next month" }).click({ clickCount: monthsAhead });
  }
  await page.getByRole("gridcell", { name: day, exact: true }).click();
  await expect(eventForm(page).getByRole("button", { name: `Date: ${day}` })).toBeVisible();
}

interface Previewed {
  changeId: string;
  warnings: string[];
  loses?: boolean;
  plan: { linkedTasks?: { title: string }[] };
}

/** What a save or a delete stored, and what its preview said. */
export interface StoredChange {
  status: number;
  changeId: string;
  warnings: string[];
  loses: boolean;
  /** The titles of the checklist tasks tied to a deleted event. */
  linked: string;
  /** How many events the page read back. */
  events: number;
}

async function store(
  page: Page,
  weddingApi: string,
  press: () => Promise<void>,
  answer: () => Promise<void>,
  says: string,
): Promise<StoredChange> {
  const preview = responseTo(page, "POST", `${weddingApi}/changes/preview`);
  const apply = responseTo(page, "POST", `${weddingApi}/changes/apply`);
  const reload = responseTo(page, "GET", `${weddingApi}/events`);
  await press();
  const previewed = await preview;
  expect(previewed.status(), "preview").toBe(200);
  const { changeId, warnings, loses, plan } = (await previewed.json()) as Previewed;
  await answer();
  const status = (await apply).status();
  const events = ((await (await reload).json()) as unknown[]).length;
  await expect(page.getByRole("status").getByText(says, { exact: true })).toBeVisible();
  await expect(eventForm(page)).toHaveCount(0);
  return {
    status,
    changeId,
    warnings,
    loses: loses ?? true,
    linked: (plan.linkedTasks ?? []).map(({ title }) => title).join(", ") || "none",
    events,
  };
}

/**
 * Saves the open form and waits until the page has read the events back.
 * `name` is the event's name as saved. A save that would lose something asks
 * first: `confirm` reads the dialog, which is then answered with Save. Without
 * `confirm` nothing answers one, so a dialog nobody expected fails the step.
 */
export function saveEvent(
  page: Page,
  weddingApi: string,
  name: string,
  confirm?: (dialog: Locator) => Promise<void>,
): Promise<StoredChange> {
  return store(
    page,
    weddingApi,
    () => eventForm(page).getByRole("button", { name: "Save", exact: true }).click(),
    async () => {
      if (!confirm) return;
      const dialog = page.getByRole("dialog", { name: `Save ${name}?` });
      await expect(dialog).toBeVisible();
      await confirm(dialog);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
    },
    `${name} saved`,
  );
}

/** Deletes the open event, once `confirm` has read or answered what its dialog asks. */
export function deleteEvent(
  page: Page,
  weddingApi: string,
  name: string,
  confirm: (dialog: Locator) => Promise<void> = async () => {},
): Promise<StoredChange> {
  return store(
    page,
    weddingApi,
    () => eventForm(page).getByRole("button", { name: "Delete", exact: true }).click(),
    async () => {
      const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
      await expect(dialog).toBeVisible();
      await confirm(dialog);
      await dialog.getByRole("button", { name: "Delete event" }).click();
    },
    `${name} deleted`,
  );
}
