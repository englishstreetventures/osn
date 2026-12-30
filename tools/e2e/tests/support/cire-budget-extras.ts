import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { shoot } from "./cire-fund-gift";
import { budgetSide } from "./cire-vendor-budget";
import { expect, queryOne, type Flow } from "./fixtures";

const { weddingId } = CIRE_ORGANISER.money;
const EXTRAS_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/budget/extras`;
const LIST = "Costs couples often miss";
const DESKTOP = { width: 1280, height: 800 } as const;
const PHONE = { width: 390, height: 844 } as const;
const UNDO_WINDOW_MS = 5_000;

function stored(sql: string): string {
  return queryOne<{ found: string | null }>(DB_FILES.cire, sql, weddingId)?.found ?? "";
}

const costsStored = () =>
  stored(`SELECT group_concat(line, '; ') AS found FROM (
    SELECT extra_key || ' ' || category || ' ' || (estimate_minor IS NULL AND quoted_minor IS NULL
           AND actual_minor IS NULL) AS line
      FROM budget_items WHERE wedding_id = ? AND extra_key IS NOT NULL ORDER BY extra_key)`);

const dismissalsStored = () =>
  stored(`SELECT group_concat(extra_key, '; ') AS found FROM (
    SELECT extra_key FROM budget_extra_dismissals WHERE wedding_id = ? ORDER BY extra_key)`);

/** Adds two of the costs couples often miss, dismisses one and deletes the two, from an empty budget to an empty budget. */
export async function budgetExtrasSteps(flow: Flow, page: Page): Promise<void> {
  const side = budgetSide(page);
  const add = (name: string) => side.getByRole("button", { name: `Add ${name} to your budget` });
  const cost = (name: string) =>
    side.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  const letToastGo = async () => {
    await page.mouse.move(0, 0);
    await page.clock.runFor(UNDO_WINDOW_MS + 1_000);
  };
  const deleteItem = async (name: string) => {
    const answered = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url().includes("/budget/items/"),
    );
    await page.getByRole("button", { name, exact: true }).click();
    await side.getByRole("button", { name: "Delete item" }).click();
    await letToastGo();
    return (await answered).status();
  };

  const added = await flow.step("add two costs couples often miss, one press each", async () => {
    await page.setViewportSize(DESKTOP);
    await page.getByRole("button", { name: LIST }).click();
    await expect(side.getByRole("heading", { name: LIST })).toBeVisible();
    const statuses: number[] = [];
    for (const name of ["Corkage", "Supplier meals"]) {
      const answered = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url() === EXTRAS_API,
      );
      await add(name).click();
      statuses.push((await answered).status());
      await expect(cost(name).getByText("Added", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const said = (await side.textContent()) ?? "";
    return { statuses: statuses.join(", "), money: /\$|\d/.test(said) };
  });
  flow.check("cire-api adds each cost", "200, 200", added.statuses);
  flow.check("the list shows no amount", false, added.money);
  flow.check(
    "each is an item of its service with no price",
    "corkage venue 1; supplier-meals catering 1",
    costsStored(),
  );

  const dismissed = await flow.step("dismiss a cost and let its toast run out", async () => {
    await side.getByRole("button", { name: "Dismiss Insurance" }).click();
    await expect(page.getByText("Dismissed “Insurance”")).toBeVisible();
    await expect(add("Insurance")).toHaveCount(0);
    const during = dismissalsStored();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${EXTRAS_API}/insurance/dismiss`,
    );
    await letToastGo();
    return { during, status: (await answered).status() };
  });
  flow.check("toast up: nothing is dismissed yet", "", dismissed.during);
  flow.check("toast gone: cire-api dismisses the cost", 200, dismissed.status);

  const reloaded = await flow.step("reload and open the list again", async () => {
    await page.reload();
    await page.getByRole("button", { name: "Add item", exact: true }).click();
    await side.getByRole("button", { name: LIST }).click();
    await expect(cost("Corkage").getByText("Added", { exact: true })).toBeVisible();
    const shown = {
      added: await side.getByText("Added", { exact: true }).count(),
      insurance: await add("Insurance").count(),
    };
    await shoot(page, "cire-registry-money", "host-budget-extras-wide.png");
    await page.setViewportSize(PHONE);
    await expect(page.getByRole("heading", { name: LIST })).toBeVisible();
    await shoot(page, "cire-registry-money", "host-budget-extras-phone.png");
    await page.setViewportSize(DESKTOP);
    return shown;
  });
  flow.check("the two still read as added", 2, reloaded.added);
  flow.check("the dismissed one is not offered", 0, reloaded.insurance);

  const deleted = await flow.step("delete both items", async () => {
    const statuses = [await deleteItem("Corkage"), await deleteItem("Supplier meals")];
    await expect(page.getByText("No budget items yet", { exact: true })).toBeVisible();
    return statuses.join(", ");
  });
  flow.check("cire-api deletes both", "200, 200", deleted);
  flow.check("no cost is left in the budget", "", costsStored());
  flow.check(
    "a deleted cost counts as dismissed",
    "corkage; insurance; supplier-meals",
    dismissalsStored(),
  );
}
