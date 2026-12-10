import { createHash } from "node:crypto";

import type { Locator, Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { expect, queryOne, suiteNow, test, writeRow } from "../support/fixtures";

const { weddingId } = CIRE_ORGANISER.holders;
const BUCKET = "6m";
const TASKS = [
  { id: "tsk_e2e_reorder_rings", title: "Choose the rings" },
  { id: "tsk_e2e_reorder_cake", title: "Taste the cakes" },
  { id: "tsk_e2e_reorder_band", title: "Book the band" },
] as const;
const SESSION = { id: "oss_e2e_reorder", token: "e2e-reorder-organiser-session" };
const CHECKLIST = `${ORIGINS.cireHost}/#/w/${weddingId}/checklist`;
const REORDER = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/tasks/reorder`;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function holdOrganiserSession(): void {
  const now = Math.floor(suiteNow() / 1000);
  writeRow(
    DB_FILES.cire,
    "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    SESSION.id,
    sha256(SESSION.token),
    CIRE_ORGANISER.profileId,
    `sub_${CIRE_ORGANISER.profileId}`,
    CIRE_ORGANISER.email,
    "dev_bootstrap",
    "Dev Bootstrap",
    now + 24 * 60 * 60,
    now,
  );
}

function writeTasks(): void {
  const now = Math.floor(suiteNow() / 1000);
  TASKS.forEach((task, sortOrder) =>
    writeRow(
      DB_FILES.cire,
      "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, status, sort_order, created_at) VALUES (?, ?, ?, ?, 'open', ?, ?)",
      task.id,
      weddingId,
      task.title,
      BUCKET,
      sortOrder,
      now,
    ),
  );
}

function orderInDb(): string {
  const row = queryOne<{ titles: string | null }>(
    DB_FILES.cire,
    "SELECT group_concat(title, '|') AS titles FROM (SELECT title FROM tasks WHERE wedding_id = ? AND timeframe_bucket = ? ORDER BY sort_order, id)",
    weddingId,
    BUCKET,
  );
  return row?.titles ?? "";
}

const bucketList = (page: Page): Locator => page.getByTestId(`tasks-${BUCKET}`);

async function orderOnPage(page: Page): Promise<string> {
  const titles = await bucketList(page)
    .getByRole("checkbox")
    .evaluateAll((boxes) => boxes.map((box) => box.getAttribute("aria-label") ?? ""));
  return titles.join("|");
}

async function centreOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  expect(box, "the element has a box").not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

const titles = (...indexes: number[]) => indexes.map((i) => TASKS[i]!.title).join("|");

test("cire-reorder", async ({ page, context, flow }) => {
  await flow.step("hold an organiser session and three tasks in one window", async () => {
    holdOrganiserSession();
    writeTasks();
    await context.addCookies([
      {
        name: "cire_org_session",
        value: SESSION.token,
        url: ORIGINS.cireApi,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
  });

  const lastGrip = page.getByRole("button", {
    name: `Reorder ${TASKS[2].title}, position 3 of 3`,
  });

  await flow.step("open the wedding's checklist", async () => {
    await page.goto(CHECKLIST);
    await expect(lastGrip).toBeVisible();
  });
  flow.check(
    "the window lists the tasks in their written order",
    titles(0, 1, 2),
    await orderOnPage(page),
  );

  const saved = await flow.step("drag the last task onto the first", async () => {
    const response = page.waitForResponse(
      (r) => r.url() === REORDER && r.request().method() === "PATCH",
    );
    const rows = bucketList(page).locator(":scope > li");
    const from = await centreOf(lastGrip);
    const dragged = await centreOf(rows.last());
    const onto = await centreOf(rows.first());
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + onto.y - dragged.y, { steps: 12 });
    await page.mouse.up();
    return response;
  });
  flow.check("the new order is saved", 200, saved.status());
  await expect.poll(() => orderOnPage(page)).toBe(titles(2, 0, 1));
  flow.check("the page shows the dragged task first", titles(2, 0, 1), await orderOnPage(page));
  flow.check("tasks rows in their new order", titles(2, 0, 1), orderInDb());

  await flow.step("reload the checklist", async () => {
    await page.reload();
    await expect(
      page.getByRole("button", { name: `Reorder ${TASKS[2].title}, position 1 of 3` }),
    ).toBeVisible();
  });
  flow.check("the new order survives a reload", titles(2, 0, 1), await orderOnPage(page));
});
