import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import {
  chooseWhose,
  closeTask,
  expectWhose,
  openTask,
  taskDetails,
  taskRow,
} from "../support/cire-checklist";
import { dateButton, expectDay, pickDay } from "../support/date-picker";
import { expect, queryOne, suiteNow, test, writeRow } from "../support/fixtures";
import { holdOrganiserSession, writeHost, writeWedding } from "../support/organiser-session";

const DAY_MS = 86_400_000;
const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
const TODAY = new Date(suiteNow()).toISOString().slice(0, 10);
const MONTHS_AHEAD = 6;
const WEDDING_MONTH = new Date(
  Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1 + MONTHS_AHEAD),
)
  .toISOString()
  .slice(0, 7);

const WEDDING = {
  id: "wed_e2e_by_date",
  slug: "by-date-wedding",
  name: "By Date Wedding",
  ownerHostId: "whost_e2e_by_date_owner",
  month: WEDDING_MONTH,
  tier: "gold",
} as const;
const COHOST = { id: "whost_e2e_by_date_ivy", profileId: "usr_e2e_ivy" } as const;

const LATE = {
  id: "tsk_e2e_by_date_late",
  title: "Confirm the celebrant",
  dueAt: dayAfter(TODAY, -1),
  movedTo: dayAfter(TODAY, 14),
  holder: COHOST.id,
};
const SOON = {
  id: "tsk_e2e_by_date_soon",
  title: "Taste the cakes",
  dueAt: dayAfter(TODAY, 7),
  holder: WEDDING.ownerHostId,
};
const LATER = {
  id: "tsk_e2e_by_date_later",
  title: "Order the flowers",
  dueAt: dayAfter(`${WEDDING_MONTH}-01`, -60),
  holder: null,
};
const FINISHED = {
  id: "tsk_e2e_by_date_finished",
  title: "Choose the rings",
  dueAt: dayAfter(`${WEDDING_MONTH}-01`, -15),
  holder: null,
};
const NEAR = { title: "Ring the florist", dueAt: dayAfter(TODAY, 10) };
const ADDED = {
  title: "Book the band",
  dueAt: dayAfter(`${WEDDING_MONTH}-01`, -120),
  band: "6m",
};

const CEREMONY = {
  id: "evt_e2e_by_date",
  name: "By Date Ceremony",
  day: dayAfter(TODAY, 60),
} as const;
const inWords = (day: string): string =>
  new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    Date.parse(day),
  );

const TASKS_API = `${ORIGINS.cireApi}/api/organiser/weddings/${WEDDING.id}/tasks`;

function writeTasks(...tasks: (typeof LATE | typeof SOON | typeof LATER)[]): void {
  const now = Math.floor(suiteNow() / 1000);
  tasks.forEach((task, sortOrder) => {
    writeRow(
      DB_FILES.cire,
      "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, due_at, status, sort_order, created_at) VALUES (?, ?, ?, '6m', ?, ?, ?, ?)",
      task.id,
      WEDDING.id,
      task.title,
      task.dueAt,
      task === FINISHED ? "done" : "open",
      sortOrder,
      now,
    );
    if (task.holder === null) return;
    writeRow(
      DB_FILES.cire,
      "INSERT INTO task_assignees (task_id, host_id, wedding_id, assigned_at) VALUES (?, ?, ?, ?)",
      task.id,
      task.holder,
      WEDDING.id,
      now,
    );
  });
}

const taskInDb = (title: string) =>
  queryOne<{ status: string; due_at: string | null; timeframe_bucket: string }>(
    DB_FILES.cire,
    "SELECT status, due_at, timeframe_bucket FROM tasks WHERE wedding_id = ? AND title = ?",
    WEDDING.id,
    title,
  );

async function titlesIn(page: Page, place: string): Promise<string> {
  const names = await page.getByTestId(`tasks-${place}`).locator("[data-pick]").allTextContents();
  return names.join("|");
}

async function groupsOnPage(page: Page): Promise<string> {
  const months = await page
    .locator("[data-fold]")
    .evaluateAll((folds) => folds.map((fold) => fold.getAttribute("data-fold")));
  return [
    `late: ${await titlesIn(page, "late")}`,
    `soon: ${await titlesIn(page, "soon")}`,
    `later: ${months.join(" ")}`,
  ].join(" / ");
}

const laterShare = (page: Page): Promise<number> =>
  page.locator("[data-columns]").evaluate((columns) => {
    const later = columns.lastElementChild!.getBoundingClientRect().width;
    return later / columns.getBoundingClientRect().width;
  });

const monthLine = (page: Page, day: string): Locator =>
  taskDetails(page).getByRole("button", {
    name: new RegExp(
      `^${new Intl.DateTimeFormat("en-AU", { month: "long", timeZone: "UTC" }).format(Date.parse(day))}`,
    ),
  });

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: resolve(SCREENSHOT_DIR, "cire-checklist-by-date", name),
    fullPage: true,
    animations: "disabled",
  });

test("cire-checklist-by-date", async ({ page, context, flow }) => {
  const saveOf = (method: string) =>
    page.waitForResponse(
      (r) => r.request().method() === method && r.url().startsWith(TASKS_API) && r.ok(),
    );

  await flow.step("hold an organiser session, a task months away and a finished one", async () => {
    await holdOrganiserSession(context, "by-date");
    writeWedding(WEDDING);
    writeHost({ ...COHOST, weddingId: WEDDING.id, role: "editor" });
    writeTasks(LATER, FINISHED);
  });

  const noDevToolbar = () =>
    page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });

  const alone = await flow.step("open a checklist with nothing due soon", async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${ORIGINS.cireHost}/#/w/${WEDDING.id}/checklist`);
    await noDevToolbar();
    await expect(monthLine(page, LATER.dueAt)).toBeVisible();
    await expect(page.getByText("Nothing due in the next 30 days", { exact: true })).toBeVisible();
    return { share: await laterShare(page), groups: await page.locator("[data-group]").count() };
  });
  flow.check("later alone: it takes the full width", 1, alone.share);
  flow.check("later alone: no first column is drawn", 0, alone.groups);
  await shot(page, "later-alone-1920.png");

  const opened = await flow.step("add a task due in ten days", async () => {
    await page.getByRole("button", { name: "Add task", exact: true }).first().click();
    const form = page.getByRole("form", { name: "Add a task" });
    await form.getByLabel("Task", { exact: true }).fill(NEAR.title);
    await pickDay(page, dateButton(form, "Due"), NEAR.dueAt);
    const saved = saveOf("POST");
    await form.getByRole("button", { name: "Add task" }).click();
    const status = (await saved).status();
    await expect(page.getByTestId("tasks-soon").getByText(NEAR.title)).toBeVisible();
    await expect.poll(() => laterShare(page)).toBeLessThan(0.5);
    return { status, soon: await titlesIn(page, "soon") };
  });
  flow.check("near task: saved", 200, opened.status);
  flow.check("near task: it is in the first column, beside Later", NEAR.title, opened.soon);
  await shot(page, "first-column-open-1920.png");

  await flow.step("open it again with a task overdue and one due next week", async () => {
    writeTasks(LATE, SOON);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await noDevToolbar();
    await expect(taskRow(page, LATE.title)).toBeVisible();
    await expectWhose(page, "Everyone, 4 to do");
  });
  flow.check(
    "groups: yesterday's task is overdue, next week's is soon, the rest is in its month",
    `late: ${LATE.title} / soon: ${SOON.title}|${NEAR.title} / later: ${LATER.dueAt.slice(0, 7)} done`,
    await groupsOnPage(page),
  );
  flow.check(
    "groups: the overdue task says how late it is",
    true,
    ((await taskRow(page, LATE.title).textContent()) ?? "").includes("1 day late"),
  );
  flow.check(
    "side column: it counts what is done",
    true,
    ((await taskDetails(page).textContent()) ?? "").includes("1 of 5 tasks done"),
  );
  await shot(page, "groups-1280.png");

  const filtered = await flow.step("narrow the list to one person's tasks", async () => {
    await chooseWhose(page, `${COHOST.profileId}, 1 to do`);
    await expect(taskRow(page, SOON.title)).toHaveCount(0);
    const listed = await page.locator("li [data-pick]").allTextContents();
    const side = (await taskDetails(page).textContent()) ?? "";
    const months = await taskDetails(page).getByRole("listitem").allTextContents();
    await chooseWhose(page, "Everyone, 4 to do");
    await expect(taskRow(page, SOON.title)).toBeVisible();
    const toDo = months.map((month) => Number(/(\d+) to do$/.exec(month)?.[1] ?? 0));
    return {
      listed: listed.join("|"),
      done: side.includes("0 of 1 tasks done"),
      toDo: toDo.reduce((sum, count) => sum + count, 0),
    };
  });
  flow.check("filter: only the co-host's task is listed", LATE.title, filtered.listed);
  flow.check("filter: the side column counts their tasks alone", true, filtered.done);
  flow.check("filter: its months hold their one task to do", 1, filtered.toDo);

  const ticked = await flow.step("tick next week's task with the Space key", async () => {
    const box = page.getByRole("checkbox", { name: SOON.title, exact: true });
    await box.focus();
    const saved = saveOf("PATCH");
    await page.keyboard.press("Space");
    const status = (await saved).status();
    await expect(box).toBeChecked();
    await expectWhose(page, "Everyone, 3 to do");
    const focused = await page.evaluate(
      () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
    );
    return { status, focused: focused ?? "nothing" };
  });
  flow.check("tick: saved", 200, ticked.status);
  flow.check("tick: the focus stays on its checkbox", SOON.title, ticked.focused);
  flow.check("tick: the tasks row is done", "done", taskInDb(SOON.title)?.status ?? "missing");

  const settled = await flow.step("change the filter and come back", async () => {
    await chooseWhose(page, `${COHOST.profileId}, 1 to do`);
    await chooseWhose(page, "Everyone, 3 to do");
    const done = page.locator('[data-fold="done"]');
    await expect(done).toBeVisible();
    return {
      listed: await taskRow(page, SOON.title).count(),
      done: (await done.textContent()) ?? "",
    };
  });
  flow.check("filter: a ticked task leaves the group it was ticked in", 0, settled.listed);
  flow.check(
    "filter: the ticked task is under Done",
    true,
    settled.done.includes(SOON.title) && settled.done.includes("2 done"),
  );

  const moved = await flow.step("give the overdue task a later date", async () => {
    const details = await openTask(page, LATE.title);
    const due = dateButton(details, "Due");
    await expectDay(due, LATE.dueAt);
    const saved = saveOf("PATCH");
    await pickDay(page, due, LATE.movedTo);
    const status = (await saved).status();
    await expect(
      page.getByTestId("tasks-soon").getByRole("checkbox", { name: LATE.title }),
    ).toBeVisible();
    return { status, overdue: await page.getByRole("heading", { name: "Overdue" }).count() };
  });
  flow.check("date: saved", 200, moved.status);
  flow.check("date: nothing is left overdue", 0, moved.overdue);
  flow.check(
    "date: the tasks row holds the new day",
    LATE.movedTo,
    taskInDb(LATE.title)?.due_at ?? "none",
  );

  const month = ADDED.dueAt.slice(0, 7);
  const added = await flow.step("add a task with a date", async () => {
    await page.getByRole("button", { name: "Add task", exact: true }).first().click();
    const form = page.getByRole("form", { name: "Add a task" });
    await form.getByLabel("Task", { exact: true }).fill(ADDED.title);
    await pickDay(page, dateButton(form, "Due"), ADDED.dueAt);
    const saved = saveOf("POST");
    await form.getByRole("button", { name: "Add task" }).click();
    const status = (await saved).status();
    await expect(form).toHaveCount(0);
    await expectDay(dateButton(taskDetails(page), "Due"), ADDED.dueAt);
    return {
      status,
      unfolded: await page.locator(`[data-fold="${month}"]`).getAttribute("aria-expanded"),
      listed: await titlesIn(page, month),
      open: await taskRow(page, ADDED.title)
        .getByRole("button", { name: ADDED.title, exact: true })
        .getAttribute("aria-expanded"),
    };
  });
  flow.check("add: saved", 200, added.status);
  flow.check("add: the month it is due in is open", "true", added.unfolded ?? "missing");
  flow.check("add: it is listed there", ADDED.title, added.listed);
  flow.check("add: its details are open", "true", added.open ?? "missing");
  const row = taskInDb(ADDED.title);
  flow.check(
    "add: the tasks row holds its date and the band of that date",
    `${ADDED.dueAt} ${ADDED.band}`,
    `${row?.due_at} ${row?.timeframe_bucket}`,
  );
  await shot(page, "added-1280.png");

  await flow.step("see the same page on a phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(taskDetails(page)).toHaveCount(0);
    await expectDay(dateButton(taskRow(page, ADDED.title), "Due"), ADDED.dueAt);
    await shot(page, "added-390.png");
  });

  const pressed = await flow.step("press a month twice in Tasks by month", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await closeTask(page);
    await expect(
      taskDetails(page).getByRole("heading", { name: "Tasks by month", exact: true }),
    ).toBeVisible();
    const line = monthLine(page, LATER.dueAt);
    const inList = page.locator(`[data-fold="${LATER.dueAt.slice(0, 7)}"]`);
    const states: string[] = [];
    for (const expanded of ["true", "false"]) {
      await line.click();
      await expect(line).toHaveAttribute("aria-expanded", expanded);
      await expect(inList).toHaveAttribute("aria-expanded", expanded);
      states.push(`${expanded}: ${(await titlesIn(page, LATER.dueAt.slice(0, 7))) || "shut"}`);
      if (expanded === "true") await shot(page, "month-open-1280.png");
    }
    return states.join(", ");
  });
  flow.check(
    "months: one press opens the month's tasks, a second closes them",
    `true: ${LATER.title}, false: shut`,
    pressed,
  );

  const finished = await flow.step("press a finished month", async () => {
    await monthLine(page, FINISHED.dueAt).click();
    const task = taskRow(page, FINISHED.title).getByRole("button", { name: FINISHED.title });
    await expect(task).toBeFocused();
    await shot(page, "finished-month-1280.png");
    return titlesIn(page, "done");
  });
  flow.check(
    "months: a finished month opens its done tasks, and goes to them",
    true,
    finished.split("|").includes(FINISHED.title),
  );

  const bare = await flow.step("open the portal in a browser with no Temporal", async () => {
    writeRow(
      DB_FILES.cire,
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES (?, ?, 'ceremony', ?, ?, ?, 'UTC')",
      CEREMONY.id,
      WEDDING.id,
      CEREMONY.name,
      `${CEREMONY.day}T10:00:00+00:00`,
      `${CEREMONY.day}T12:00:00+00:00`,
    );
    const other = await flow.newPage(context);
    const errors: string[] = [];
    other.on("pageerror", (error) => errors.push(error.message));
    await other.addInitScript(() => {
      Reflect.deleteProperty(globalThis, "Temporal");
    });
    await other.setViewportSize({ width: 1280, height: 900 });
    await other.goto(`${ORIGINS.cireHost}/#/w/${WEDDING.id}/checklist`);
    await expect(taskRow(other, LATE.title)).toBeVisible();
    const groups = await groupsOnPage(other);
    await shot(other, "no-temporal-checklist.png");
    await other.goto(`${ORIGINS.cireHost}/#/w/${WEDDING.id}/overview`);
    const agenda = other.locator(".overview-agenda");
    await expect(agenda).toContainText(CEREMONY.name);
    const dates = await agenda.locator("li").evaluateAll((rows) =>
      rows.map((entry) => {
        const time = entry.querySelector("time");
        return `${time?.previousElementSibling?.textContent?.trim()}: ${time?.textContent?.trim()}`;
      }),
    );
    await shot(other, "no-temporal-overview.png");
    const temporal = await other.evaluate(() => "Temporal" in globalThis);
    await other.close();
    return { temporal, groups, dates: dates.join(" | "), errors: errors.join(" | ") };
  });
  flow.check("that browser has no Temporal", false, bare.temporal);
  flow.check(
    "no Temporal: each task is in the group its date puts it in",
    `late:  / soon: ${NEAR.title}|${LATE.title} / later: ${[month, LATER.dueAt.slice(0, 7)].toSorted().join(" ")} done`,
    bare.groups,
  );
  flow.check(
    "no Temporal: What's next gives each day as it is",
    [
      `${NEAR.title}: ${inWords(NEAR.dueAt)}`,
      `${LATE.title}: ${inWords(LATE.movedTo)}`,
      `${ADDED.title}: ${inWords(ADDED.dueAt)}`,
      `${CEREMONY.name}: ${inWords(CEREMONY.day)}`,
    ]
      .toSorted()
      .join(" | "),
    bare.dates
      .split(" | ")
      .filter((entry) => !entry.startsWith(LATER.title))
      .toSorted()
      .join(" | "),
  );
  flow.check("no Temporal: no script on the page fails", "", bare.errors);
});
