import type { Locator, Page } from "@playwright/test";

import { DB_FILES, ORIGINS } from "../../src/config";
import { expect, queryOne, suiteNow, test, writeRow } from "../support/fixtures";
import { holdOrganiserSession, writeWedding } from "../support/organiser-session";

const WEDDING = {
  id: "wed_e2e_reorder",
  slug: "reorder-wedding",
  name: "Reorder Wedding",
  ownerHostId: "whost_e2e_reorder_owner",
  tier: "gold",
} as const;
const GIFTS = [
  { id: "reg_e2e_reorder_pan", title: "Copper pan" },
  { id: "reg_e2e_reorder_bowls", title: "Mixing bowls" },
  { id: "reg_e2e_reorder_lamp", title: "Reading lamp" },
] as const;
const REGISTRY = `${ORIGINS.cireHost}/#/w/${WEDDING.id}/registry`;
const REORDER = `${ORIGINS.cireApi}/api/organiser/weddings/${WEDDING.id}/registry/items/reorder`;

function writeGifts(): void {
  const now = Math.floor(suiteNow() / 1000);
  GIFTS.forEach((gift, sortOrder) =>
    writeRow(
      DB_FILES.cire,
      "INSERT INTO registry_items (id, wedding_id, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      gift.id,
      WEDDING.id,
      gift.title,
      sortOrder,
      now,
      now,
    ),
  );
}

function orderInDb(): string {
  const row = queryOne<{ titles: string | null }>(
    DB_FILES.cire,
    "SELECT group_concat(title, '|') AS titles FROM (SELECT title FROM registry_items WHERE wedding_id = ? ORDER BY sort_order, id)",
    WEDDING.id,
  );
  return row?.titles ?? "";
}

const giftRows = (page: Page): Locator => page.getByTestId("registry-items").locator(":scope > li");

const grip = (page: Page, title: string, position: number): Locator =>
  page.getByRole("button", {
    name: `Reorder ${title}, position ${position} of ${GIFTS.length}`,
  });

async function orderOnPage(page: Page): Promise<string> {
  const labels = await giftRows(page)
    .getByRole("button", { name: /^Reorder / })
    .evaluateAll((grips) => grips.map((el) => el.getAttribute("aria-label") ?? ""));
  return labels.map((label) => /^Reorder (.+), position/.exec(label)?.[1] ?? label).join("|");
}

async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  expect(box, "the element has a box").not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

const titles = (...indexes: number[]) => indexes.map((i) => GIFTS[i]!.title).join("|");

test("cire-reorder", async ({ page, context, flow }) => {
  await flow.step("hold an organiser session and a gift list of three", async () => {
    await holdOrganiserSession(context, "reorder");
    writeWedding(WEDDING);
    writeGifts();
  });

  const lastGrip = grip(page, GIFTS[2].title, 3);

  await flow.step("open the wedding's gift list", async () => {
    await page.goto(REGISTRY);
    await expect(lastGrip).toBeVisible();
  });
  flow.check("the gifts are in their written order", titles(0, 1, 2), await orderOnPage(page));

  const saved = await flow.step("drag the last gift onto the first", async () => {
    const response = page.waitForResponse(
      (r) => r.url() === REORDER && r.request().method() === "PATCH",
    );
    await lastGrip.scrollIntoViewIfNeeded();
    const from = await centreOf(lastGrip);
    const dragged = await centreOf(giftRows(page).last());
    const onto = await centreOf(giftRows(page).first());
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + onto.y - dragged.y, { steps: 12 });
    await page.mouse.up();
    return response;
  });
  flow.check("the new order is saved", 200, saved.status());
  await expect.poll(() => orderOnPage(page)).toBe(titles(2, 0, 1));
  flow.check("the page shows the dragged gift first", titles(2, 0, 1), await orderOnPage(page));
  flow.check("registry_items rows in their new order", titles(2, 0, 1), orderInDb());

  await flow.step("reload the gift list", async () => {
    await page.reload();
    await expect(grip(page, GIFTS[2].title, 1)).toBeVisible();
  });
  flow.check("the new order survives a reload", titles(2, 0, 1), await orderOnPage(page));
});
