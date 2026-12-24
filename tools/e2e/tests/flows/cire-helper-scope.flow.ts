import { createHash } from "node:crypto";
import { resolve } from "node:path";

import type { Locator, Page, Route } from "@playwright/test";
import { unzipSync } from "fflate";

import { CIRE_ORGANISER, CLOCK_T0, DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import {
  cookieNamed,
  declineCireHostSignIn,
  expect,
  queryOne,
  signInToCireHost,
  test,
  writeRow,
  type Flow,
} from "../support/fixtures";

test.use({ turnstile: true });

const { weddingId, helper } = CIRE_ORGANISER.scope;
const RS = CIRE_ORGANISER.runSheet;
const RSH = CIRE_ORGANISER.runSheetHelper;
const weddingApi = (id: string) => `${ORIGINS.cireApi}/api/organiser/weddings/${id}`;
const SESSION_API = `${ORIGINS.cireApi}/api/auth/session`;
const HOSTS_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/hosts/${helper.profileId}`;

function seatInDb(): string {
  const row = queryOne<{ role: string; run_sheet_scope: string }>(
    DB_FILES.cire,
    "SELECT role, run_sheet_scope FROM wedding_hosts WHERE id = ?",
    helper.hostId,
  );
  return row ? `${row.role}/${row.run_sheet_scope}` : "missing";
}

const scopeSelect = (page: Page) =>
  page.getByLabel(`What ${helper.profileId} sees on the run sheet`);
const roleSelect = (page: Page) => page.getByLabel(`Role for ${helper.profileId}`);

async function answered(page: Page, path: "run-sheet-scope" | "role", act: () => Promise<void>) {
  const response = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url() === `${HOSTS_API}/${path}`,
  );
  await act();
  return (await response).status();
}

function responseTo(page: Page, method: string, url: string) {
  return page.waitForResponse((r) => r.url() === url && r.request().method() === method);
}

const sheetRow = (page: Page, id: string) => page.locator(`[data-run-sheet-item="${id}"]`);

const flat = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

async function rowIds(page: Page): Promise<string> {
  const ids = await page
    .locator("[data-run-sheet-item]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-run-sheet-item")));
  return ids.join(" ");
}

async function rowTime(page: Page, id: string): Promise<string> {
  const time = sheetRow(page, id).locator("time").first();
  return (await time.count()) > 0 ? ((await time.getAttribute("datetime")) ?? "none") : "none";
}

async function runOfShowOf(page: Page, id: string): Promise<string> {
  const lines = await sheetRow(page, id).locator("[data-run-of-show-item]").allTextContents();
  return lines.map(flat).join(" | ");
}

async function freshPortal(page: Page, hash: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`${ORIGINS.cireHost}/${hash}`);
}

async function openRunSheet(page: Page, id: string, firstRow: string): Promise<number> {
  const read = responseTo(page, "GET", `${weddingApi(id)}/run-sheet`);
  await freshPortal(page, `#/w/${id}/run-sheet`);
  const status = (await read).status();
  await expect(sheetRow(page, firstRow)).toBeVisible();
  return status;
}

function taskInDb(id: string) {
  return queryOne<{
    event_id: string | null;
    run_offset_minutes: number | null;
    run_at: string | null;
    run_timezone: string | null;
    event_removed_at: number | null;
  }>(
    DB_FILES.cire,
    "SELECT event_id, run_offset_minutes, run_at, run_timezone, event_removed_at FROM tasks WHERE id = ?",
    id,
  );
}

const notesInDb = (id: string) =>
  queryOne<{ notes: string | null }>(DB_FILES.cire, "SELECT notes FROM tasks WHERE id = ?", id)
    ?.notes ?? "none";

const mentionsIn = async (row: Locator): Promise<string> =>
  (
    await row
      .locator("[data-mention]")
      .evaluateAll((marks) =>
        marks.map((mark) => `${mark.getAttribute("data-mention")}: ${mark.textContent}`),
      )
  ).join(" | ");

const eventRow = (page: Page, name: string) =>
  page
    .getByRole("listitem")
    .filter({ has: page.getByText(name, { exact: true }) })
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });

async function saveSchedule(
  page: Page,
  choose: (dialog: Locator) => Promise<void> = async () => {},
): Promise<{ status: number; linked: string }> {
  const api = weddingApi(RS.weddingId);
  const preview = responseTo(page, "POST", `${api}/changes/preview`);
  await page.getByRole("button", { name: "Save changes" }).click();
  const previewed = await preview;
  expect(previewed.status(), "preview").toBe(200);
  const { plan } = (await previewed.json()) as { plan: { linkedTasks?: { title: string }[] } };
  const dialog = page.getByRole("dialog", { name: "Review changes before applying" });
  await expect(dialog).toBeVisible();
  await choose(dialog);
  const apply = responseTo(page, "POST", `${api}/changes/apply`);
  const reload = responseTo(page, "GET", `${api}/events`);
  await dialog.getByRole("button", { name: "Confirm & save" }).click();
  const status = (await apply).status();
  await reload;
  await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
  return { status, linked: (plan.linkedTasks ?? []).map((t) => t.title).join(", ") || "none" };
}

async function deleteEvent(page: Page, name: string): Promise<void> {
  page.once("dialog", (confirm) => void confirm.accept());
  await eventRow(page, name).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(eventRow(page, name)).toHaveCount(0);
}

function shot(page: Page, name: string) {
  return page.screenshot({
    path: resolve(SCREENSHOT_DIR, `cire-helper-scope--${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

const PAPER = "body > [data-print-sheet]";

const pageFoot = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--run-sheet-foot").trim(),
  );

async function printedSheet(page: Page, name: string) {
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  const paper = page.locator(PAPER);
  await expect(paper).toBeVisible();
  const read = {
    text: flat(await paper.innerText()),
    rows: (
      await paper
        .locator("[data-print-row]")
        .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-print-row")))
    ).join(" "),
    portal: await page.locator("[data-run-sheet]").isVisible(),
    foot: await pageFoot(page),
  };
  await shot(page, name);
  await page.emulateMedia({ media: null });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(paper).toHaveCount(0);
  return { ...read, footAfter: (await pageFoot(page)) || "none" };
}

async function pdfOutline(page: Page, name: string): Promise<string> {
  const pdf = await page.pdf({
    path: resolve(SCREENSHOT_DIR, `cire-helper-scope--${name}.pdf`),
    format: "A4",
    tagged: true,
    outline: true,
  });
  const text = pdf.toString("latin1");
  const headings = [...text.matchAll(/\/Title \(([^)]*)\)/g)].map(([, title]) => title);
  const tables = [...text.matchAll(/\/S \/Table\b/g)].length;
  return `${headings.toSorted().join(" | ")} / ${tables} tables`;
}

async function runSheetFile(page: Page) {
  const response = page.waitForResponse((r) => r.url().endsWith("/run-sheet.csv"));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download run sheet CSV" }).click();
  const file = await download;
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  const [, snapshot = "", ...rows] = text.split("\r\n");
  return {
    status: (await response).status(),
    name: file.suggestedFilename(),
    text,
    snapshot,
    rows: rows
      .map((row) => row.split(","))
      .map(([starts, , , kind, item]) => `${starts} ${kind}: ${item}`)
      .join(" | "),
  };
}

const MADE_AT = /^2026-10-01 10:\d\d,,Australia\/Sydney \(UTC\+10:00\),Snapshot,/;
const FOOT_READ_AT = "Run sheet as it stood at 10:NN am AEST on Thu 1 Oct 2026";
const footShape = (foot: string) => foot.replace(/10:\d\d am/, "10:NN am");
const READ_AND_PRINTED =
  /As it stood at 10:\d\d am AEST on Thu 1 Oct 2026\. Printed at 10:05 am AEST on Thu 1 Oct 2026\./;

async function sessionHash(page: Page): Promise<string> {
  const cookie = await cookieNamed(page.context(), ORIGINS.cireApi, "cire_org_session");
  return cookie ? createHash("sha256").update(cookie.value).digest("hex") : "no cookie";
}

function sessionRows(hash: string): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM organiser_sessions WHERE token = ?",
      hash,
    )?.n ?? 0
  );
}

const cireIsDown = (route: Route) =>
  route.fulfill({
    status: 503,
    headers: {
      "access-control-allow-origin": ORIGINS.cireHost,
      "access-control-allow-credentials": "true",
    },
    contentType: "application/json",
    body: JSON.stringify({ error: "unavailable" }),
  });

async function widen(flow: Flow, page: Page, name: string): Promise<number> {
  return flow.step(name, async () => {
    const dialog = page.getByRole("dialog", { name: "Confirm showing the whole run sheet" });
    await scopeSelect(page).selectOption("full");
    await expect(dialog).toContainText(`Show ${helper.profileId} the whole run sheet?`);
    const status = await answered(page, "run-sheet-scope", () =>
      dialog.getByRole("button", { name: "Yes, show the whole run sheet" }).click(),
    );
    await expect(dialog).toBeHidden();
    await expect(scopeSelect(page)).toHaveValue("full");
    return status;
  });
}

test("cire-helper-scope", async ({ page, flow }) => {
  const legs = await declineCireHostSignIn(flow, page);
  await shot(page, "declined");
  await signInToCireHost(flow, page, "login-page");
  flow.check(
    "the sign-in after the decline routed its start leg from the decline address",
    3,
    legs.sent(),
  );

  const topic = `cire:wedding:${weddingId}`;
  const socket = await flow.step("open the wedding's co-hosts", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/settings/hosts`);
    await expect(scopeSelect(page)).toHaveValue("own");
    const reached = await expect
      .poll(() => flow.realtimeTopics())
      .toContain(topic)
      .then(
        () => true,
        () => false,
      );
    return { reached, opened: flow.realtimeTopics().filter((t) => t === topic).length };
  });
  flow.check("the helper starts on their own tasks", "helper/own", seatInDb());
  flow.check(
    "portal: the co-hosts page's push socket reached the hub stand-in",
    true,
    socket.reached,
  );
  flow.check("portal: the co-hosts page opened one push socket for its wedding", 1, socket.opened);

  flow.check("widened", 200, await widen(flow, page, "show the helper the whole run sheet"));
  flow.check("wedding_hosts row once widened", "helper/full", seatInDb());

  const narrowed = await flow.step("narrow the helper to their own tasks", async () => {
    const status = await answered(page, "run-sheet-scope", () =>
      scopeSelect(page)
        .selectOption("own")
        .then(() => undefined),
    );
    await expect(
      page.getByRole("dialog", { name: "Confirm showing the whole run sheet" }),
    ).toBeHidden();
    await expect(scopeSelect(page)).toHaveValue("own");
    return status;
  });
  flow.check("narrowed with no confirmation", 200, narrowed);
  flow.check("wedding_hosts row once narrowed", "helper/own", seatInDb());

  flow.check("widened again", 200, await widen(flow, page, "widen the helper again"));
  flow.check("wedding_hosts row widened again", "helper/full", seatInDb());

  const toViewer = await flow.step("make the helper a viewer", async () => {
    const status = await answered(page, "role", () =>
      roleSelect(page)
        .selectOption("viewer")
        .then(() => undefined),
    );
    await expect(roleSelect(page)).toHaveValue("viewer");
    await expect(scopeSelect(page)).toHaveCount(0);
    return status;
  });
  flow.check("made a viewer", 200, toViewer);
  flow.check("wedding_hosts row as a viewer: scope reset", "viewer/own", seatInDb());

  const toHelper = await flow.step("make them a helper again", async () => {
    const status = await answered(page, "role", () =>
      roleSelect(page)
        .selectOption("helper")
        .then(() => undefined),
    );
    await expect(roleSelect(page)).toHaveValue("helper");
    await expect(scopeSelect(page)).toHaveValue("own");
    await scopeSelect(page).scrollIntoViewIfNeeded();
    await shot(page, "scope");
    return status;
  });
  flow.check("made a helper again", 200, toHelper);
  flow.check("wedding_hosts row as a helper again: own tasks", "helper/own", seatInDb());
  flow.check(
    "portal: the co-hosts page still holds one push socket after the role changes",
    1,
    flow.realtimeTopics().filter((t) => t === topic).length,
  );

  await page.clock.setFixedTime(CLOCK_T0 + 5 * 60_000);

  const owner = await flow.step("open the run sheet as its owner", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const status = await openRunSheet(page, RS.weddingId, RS.tasks.greet.id);
    const read = {
      status,
      rows: await rowIds(page),
      greetTime: await rowTime(page, RS.tasks.greet.id),
      greetText: flat(
        await sheetRow(page, RS.tasks.greet.id).locator("time").first().textContent(),
      ),
      greetComingUp:
        (await sheetRow(page, RS.tasks.greet.id).getAttribute("data-coming-up")) !== null,
      greetOwn: (await sheetRow(page, RS.tasks.greet.id).getAttribute("data-own")) !== null,
      cakeComingUp:
        (await sheetRow(page, RS.tasks.cake.id).getAttribute("data-coming-up")) !== null,
      cakeOwn: (await sheetRow(page, RS.tasks.cake.id).getAttribute("data-own")) !== null,
      receptionRunOfShow: await runOfShowOf(page, RS.events.reception.id),
    };
    await sheetRow(page, RS.events.reception.id).scrollIntoViewIfNeeded();
    await shot(page, "run-sheet-owner");
    return read;
  });
  flow.check("owner: run sheet read", 200, owner.status);
  flow.check(
    "owner: the day in order, untimed last, a 1m task not on it",
    [
      RS.tasks.greet.id,
      RS.events.ceremony.id,
      RS.tasks.cake.id,
      RS.events.reception.id,
      RS.tasks.hamper.id,
      RS.events.brunch.id,
      RS.tasks.rings.id,
    ].join(" "),
    owner.rows,
  );
  flow.check(
    "owner: Greet the celebrant 40 min before the Ceremony",
    "2026-10-01T10:20:00+10:00",
    owner.greetTime,
  );
  flow.check("owner: shown on Sydney's clock, the browser in UTC", "10:20 am", owner.greetText);
  flow.check("owner: Greet the celebrant is coming up at 10:05", true, owner.greetComingUp);
  flow.check("owner: the cake table, at 5 pm, is not", false, owner.cakeComingUp);
  flow.check("owner: their own task says You", true, owner.greetOwn);
  flow.check("owner: the helper's task does not", false, owner.cakeOwn);
  flow.check(
    "owner: the Reception's run of show, from its start, after midnight last",
    RS.receptionRunOfShow.join(" | "),
    owner.receptionRunOfShow,
  );

  const paper = await flow.step("print the run sheet as its owner", async () => {
    await page.evaluate(() => {
      window.print = () => {
        const { dataset } = document.documentElement;
        dataset["prints"] = String(Number(dataset["prints"] ?? 0) + 1);
      };
    });
    await page.getByRole("button", { name: "Print", exact: true }).click();
    return {
      asked: await page.evaluate(() => document.documentElement.dataset["prints"] ?? "0"),
      ...(await printedSheet(page, "run-sheet-print-owner")),
      pdf: await pdfOutline(page, "run-sheet-print-owner"),
    };
  });
  flow.check("owner: Print asks the browser once", "1", paper.asked);
  flow.check("owner: the page holds the same day, in the same order", owner.rows, paper.rows);
  flow.check("owner: the portal around it does not print", false, paper.portal);
  flow.check(
    "owner: a PDF the browser prints is the run sheet, a table a day, and no heading of the portal's",
    "Any time on the day | Friday 2 October | Run Sheet Wedding | Thursday 1 October / 3 tables",
    paper.pdf,
  );
  flow.check(
    "owner: the page says when it was read and when it was printed",
    true,
    READ_AND_PRINTED.test(paper.text),
  );
  flow.check(
    "owner: the page's times, place, run of show and people, and none missing",
    "none",
    [
      "Run Sheet Wedding",
      "This is a snapshot: later changes are not on it.",
      "The Chapel · 1 Chapel Lane, Exampleville NSW 2001",
      "40 min before Ceremony",
      ...RS.receptionRunOfShow,
      CIRE_ORGANISER.name,
      "a co-host",
      "Nobody yet",
      "Times in AEST",
    ]
      .filter((words) => !paper.text.includes(words))
      .join(", ") || "none",
  );

  flow.check(
    "owner: each page's foot names the wedding and when it was read, and goes after printing",
    `"Run Sheet Wedding · ${FOOT_READ_AT}" / none`,
    `${footShape(paper.foot)} / ${paper.footAfter}`,
  );

  const file = await flow.step("download the run sheet as its owner", () => runSheetFile(page));
  flow.check("owner: run-sheet.csv downloaded", 200, file.status);
  flow.check("owner: named for the wedding", "cire-run-sheet-run-sheet-wedding.csv", file.name);
  flow.check("owner: it says when it was made", true, MADE_AT.test(file.snapshot));
  flow.check(
    "owner: the whole day, the run of show dated past midnight",
    [
      "2026-10-01 10:20 Task: Greet the celebrant",
      "2026-10-01 11:00 Event: Ceremony",
      "2026-10-01 11:00 Run of show: Processional",
      "2026-10-01 11:40 Run of show: Signing the register",
      "2026-10-01 17:00 Task: Set up the cake table",
      "2026-10-01 18:00 Event: Reception",
      "2026-10-01 18:30 Run of show: Entrée",
      "2026-10-02 00:15 Run of show: Last dance",
      "2026-10-02 17:30 Run of show: Doors close",
      "2026-10-02 09:30 Task: Pack the hamper",
      "2026-10-02 10:00 Event: Brunch",
      "Any time on the day Task: Bring the rings",
    ].join(" | "),
    file.rows,
  );

  const moved = await flow.step("move the Ceremony to 11:30 in the Events editor", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${RS.weddingId}/events/edit`);
    await eventRow(page, RS.events.ceremony.name)
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: "Edit event" });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("Start time").fill(RS.events.ceremony.movedStart);
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    return saveSchedule(page);
  });
  flow.check("Ceremony moved", 200, moved.status);
  flow.check("moving an event lists no linked task", "none", moved.linked);
  const greetRow = taskInDb(RS.tasks.greet.id);
  flow.check(
    "tasks row: Greet the celebrant still linked, 40 min before",
    `${RS.events.ceremony.id} / -40 / null`,
    `${greetRow?.event_id} / ${greetRow?.run_offset_minutes} / ${greetRow?.run_at}`,
  );

  const afterMove = await flow.step("read the run sheet after the move", async () => {
    await openRunSheet(page, RS.weddingId, RS.tasks.greet.id);
    await expect(sheetRow(page, RS.tasks.greet.id).locator("time").first()).toHaveAttribute(
      "datetime",
      "2026-10-01T10:50:00+10:00",
    );
    return {
      greetTime: await rowTime(page, RS.tasks.greet.id),
      greetComingUp:
        (await sheetRow(page, RS.tasks.greet.id).getAttribute("data-coming-up")) !== null,
    };
  });
  flow.check(
    "the linked task moved with its event",
    "2026-10-01T10:50:00+10:00",
    afterMove.greetTime,
  );
  flow.check("and at 10:50 it is no longer coming up at 10:05", false, afterMove.greetComingUp);

  const kept = await flow.step("remove the Reception, keeping its task", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${RS.weddingId}/events/edit`);
    await deleteEvent(page, RS.events.reception.name);
    let ticked = true;
    const saved = await saveSchedule(page, async (dialog) => {
      ticked = await dialog
        .getByRole("checkbox", { name: "Also remove this task from the checklist" })
        .isChecked();
    });
    return { ...saved, ticked };
  });
  flow.check("Reception removed", 200, kept.status);
  flow.check(
    "the preview lists the task linked to the Reception",
    RS.tasks.cake.title,
    kept.linked,
  );
  flow.check("the choice starts unticked: keep", false, kept.ticked);
  const cakeRow = taskInDb(RS.tasks.cake.id);
  flow.check(
    "tasks row: the cake table unlinked, at its last time, on the event's clock",
    `null / null / ${RS.cakeFrozenAt} / Australia/Sydney`,
    `${cakeRow?.event_id} / ${cakeRow?.run_offset_minutes} / ${cakeRow?.run_at} / ${cakeRow?.run_timezone}`,
  );
  flow.check(
    "tasks row: the cake table marked event removed",
    true,
    (cakeRow?.event_removed_at ?? null) !== null,
  );

  const removed = await flow.step("remove the Brunch with its task", async () => {
    await freshPortal(page, `#/w/${RS.weddingId}/events/edit`);
    await deleteEvent(page, RS.events.brunch.name);
    return saveSchedule(page, async (dialog) => {
      await dialog
        .getByRole("checkbox", { name: "Also remove this task from the checklist" })
        .check();
    });
  });
  flow.check("Brunch removed", 200, removed.status);
  flow.check(
    "the preview lists the task linked to the Brunch",
    RS.tasks.hamper.title,
    removed.linked,
  );
  flow.check(
    "tasks row: the hamper removed with the Brunch",
    "missing",
    taskInDb(RS.tasks.hamper.id) ? "present" : "missing",
  );

  const afterRemovals = await flow.step("read the run sheet after the removals", async () => {
    await openRunSheet(page, RS.weddingId, RS.tasks.cake.id);
    await expect(sheetRow(page, RS.tasks.cake.id)).toContainText("Event removed");
    const read = {
      rows: await rowIds(page),
      cakeTime: await rowTime(page, RS.tasks.cake.id),
      cakeText: flat(await sheetRow(page, RS.tasks.cake.id).textContent()),
    };
    await shot(page, "run-sheet-owner-after-changes");
    return read;
  });
  flow.check(
    "the day after the changes",
    [RS.tasks.greet.id, RS.events.ceremony.id, RS.tasks.cake.id, RS.tasks.rings.id].join(" "),
    afterRemovals.rows,
  );
  flow.check("the kept task at its last time", RS.cakeFrozenAt, afterRemovals.cakeTime);
  flow.check(
    "the kept task says its event was removed",
    true,
    afterRemovals.cakeText.includes("Event removed"),
  );

  const mentioned = await flow.step("mention two people in the rings' notes", async () => {
    await freshPortal(page, `#/w/${RS.weddingId}/checklist`);
    await page.getByRole("button", { name: `Add notes to ${RS.tasks.rings.title}` }).click();
    const editor = page.getByRole("dialog", { name: "Task notes" });
    const field = editor.getByRole("textbox", { name: "Notes" });
    await field.pressSequentially("@");
    const people = page.getByRole("listbox", { name: "Co-hosts" });
    const offered = await people.getByRole("option").count();
    await shot(page, "mentions-editor");
    await field.pressSequentially("dev");
    await page.keyboard.press("Enter");
    await field.pressSequentially("has them, then @");
    await people.getByRole("option", { name: new RegExp(RS.nameless.profileId) }).click();
    await field.pressSequentially("does");
    const typed = await field.inputValue();
    const saved = responseTo(
      page,
      "PATCH",
      `${weddingApi(RS.weddingId)}/tasks/${RS.tasks.rings.id}`,
    );
    await editor.getByRole("button", { name: "Save" }).click();
    const status = (await saved).status();
    await expect(editor).toBeHidden();
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("checkbox", { name: RS.tasks.rings.title }) });
    await expect(row.locator("[data-mention]")).toHaveCount(2);
    const onChecklist = await mentionsIn(row);
    await shot(page, "mentions-checklist");
    return { offered, typed, status, onChecklist };
  });
  flow.check("notes: @ lists everyone on the wedding", 2, mentioned.offered);
  flow.check(
    "notes: the field shows handles, never an id",
    `@${CIRE_ORGANISER.handle} has them, then @co-host 1 does`,
    mentioned.typed,
  );
  flow.check("notes saved", 200, mentioned.status);
  flow.check(
    "tasks row: each mention stored as its seat",
    `@[${RS.ownerSeatId}] has them, then @[${RS.nameless.hostId}] does`,
    notesInDb(RS.tasks.rings.id),
  );
  const reads = `you: ${CIRE_ORGANISER.name} (you) | other: a co-host`;
  flow.check("checklist: the reader's own mention says so", reads, mentioned.onChecklist);

  const mentionsOnSheet = await flow.step("read the mentions on the run sheet", async () => {
    await openRunSheet(page, RS.weddingId, RS.tasks.rings.id);
    await sheetRow(page, RS.tasks.rings.id).scrollIntoViewIfNeeded();
    const read = await mentionsIn(sheetRow(page, RS.tasks.rings.id));
    await shot(page, "mentions-run-sheet");
    return read;
  });
  flow.check("run sheet: the same mentions", reads, mentionsOnSheet);

  const files = await flow.step("download the whole wedding", () =>
    page.evaluate(async (api) => {
      const archive = await fetch(`${api}/archive`, { method: "POST", credentials: "include" });
      return { status: archive.status, zip: [...new Uint8Array(await archive.arrayBuffer())] };
    }, weddingApi(RS.weddingId)),
  );
  flow.check("archive downloaded", 200, files.status);
  const archive = Object.entries(unzipSync(Uint8Array.from(files.zip)));
  const archived = (path: string) =>
    new TextDecoder().decode(archive.find(([name]) => name.endsWith(`/${path}`))?.[1]);
  const named = `${CIRE_ORGANISER.name} has them, then a co-host does`;
  flow.check(
    "archive: tasks.csv and run-sheet.csv print the mentions by name",
    "true true",
    `${archived("tasks.csv").includes(named)} ${archived("run-sheet.csv").includes(named)}`,
  );
  flow.check(
    "archive: run-sheet.csv holds the kept task at its last time, its event gone",
    true,
    archived("run-sheet.csv").includes(
      `2026-10-01 17:00,,Australia/Sydney (UTC+10:00),Task,${RS.tasks.cake.title},,,,a co-host,Open (event removed),`,
    ),
  );

  const seat = await flow.step("open the wedding the dev profile helps on", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const read = responseTo(page, "GET", `${weddingApi(RSH.weddingId)}/run-sheet`);
    await freshPortal(page, `#/w/${RSH.weddingId}`);
    const response = await read;
    const raw = await response.text();
    await expect(page.getByTestId("run-sheet-seat")).toBeVisible();
    await expect(sheetRow(page, RSH.programmes.id)).toBeVisible();
    await expect(page.getByText("Your tasks for the day")).toBeVisible();
    const tabs = async (name: string) => {
      const nav = page.getByRole("navigation", { name, exact: true });
      await expect(nav.getByRole("button", { name: "Run sheet" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      return (await nav.getByRole("button").allInnerTexts()).join(", ");
    };
    const tabBox = async (name: string) => {
      const nav = page.getByRole("navigation", { name, exact: true });
      const [bar, tab] = [await nav.boundingBox(), await nav.getByRole("button").boundingBox()];
      if (!bar || !tab) throw new Error(`${name} is not on screen`);
      return { offCentre: tab.x + tab.width / 2 - (bar.x + bar.width / 2), below: tab.y - bar.y };
    };
    const phoneTabs = await tabs("Main modules");
    const phoneTabCentred = Math.abs((await tabBox("Main modules")).offCentre) <= 1;
    const view = {
      status: response.status(),
      raw,
      rows: await rowIds(page),
      arrivalRunOfShow: await runOfShowOf(page, RSH.arrival.id),
      programmesOwn: (await sheetRow(page, RSH.programmes.id).getAttribute("data-own")) !== null,
      programmesMentions: await mentionsIn(sheetRow(page, RSH.programmes.id)),
    };
    await shot(page, "run-sheet-helper");
    await page.setViewportSize({ width: 1280, height: 900 });
    const railTabs = await tabs("Wedding modules");
    const railTabFirst = (await tabBox("Wedding modules")).below < 24;
    await shot(page, "run-sheet-helper-rail");
    await page.setViewportSize({ width: 390, height: 844 });
    return { ...view, phoneTabs, phoneTabCentred, railTabs, railTabFirst };
  });
  flow.check(
    "helper: the rail, and a phone's bottom bar, hold one tab, the open run sheet",
    "Run sheet / Run sheet",
    `${seat.railTabs} / ${seat.phoneTabs}`,
  );
  flow.check("helper: the rail's tab has no gap over it", true, seat.railTabFirst);
  flow.check("helper: the bottom bar's tab is in its middle", true, seat.phoneTabCentred);
  const helperPaper = await flow.step(
    "print and download the run sheet as the helper",
    async () => {
      const printed = await printedSheet(page, "run-sheet-print-helper");
      return { printed, file: await runSheetFile(page) };
    },
  );
  flow.check(
    "helper: the page is headed, and the file named, for the wedding they help on",
    "true cire-run-sheet-helper-wedding.csv",
    `${helperPaper.printed.text.startsWith("Helper Wedding")} ${helperPaper.file.name}`,
  );
  flow.check(
    "helper: each page's foot says it is not the whole day",
    `"Helper Wedding · ${FOOT_READ_AT} · not the whole day" / none`,
    `${footShape(helperPaper.printed.foot)} / ${helperPaper.printed.footAfter}`,
  );
  const partial = `the tasks given to ${CIRE_ORGANISER.name} and their events, not the whole day.`;
  flow.check(
    "helper: the page holds their task and its event",
    `${RSH.programmes.id} ${RSH.arrival.id}`,
    helperPaper.printed.rows,
  );
  flow.check("helper: run-sheet.csv downloaded", 200, helperPaper.file.status);
  flow.check(
    "helper: the file holds their task, its event and that event's run of show",
    [
      `2026-10-01 14:00 Task: ${RSH.programmes.title}`,
      `2026-10-01 14:30 Event: ${RSH.arrival.name}`,
      `2026-10-01 14:45 Run of show: ${RSH.arrival.runOfShow}`,
    ].join(" | "),
    helperPaper.file.rows,
  );
  flow.check(
    "helper: the page and the file both say they are partial, and name who the notes mention",
    "true true",
    [helperPaper.printed.text, helperPaper.file.text]
      .map((text) => text.includes(partial) && text.includes(RSH.mentioned.name))
      .join(" "),
  );
  flow.check(
    "helper: nothing of anyone else's on the page or in the file",
    "none",
    [
      RSH.cue.title,
      RSH.speeches.name,
      RSH.speeches.runOfShow,
      RSH.owner.hostId,
      RSH.owner.profileId,
      "@[",
    ]
      .filter((secret) => `${helperPaper.printed.text}${helperPaper.file.text}`.includes(secret))
      .join(", ") || "none",
  );
  type Item = { kind: string; id: string; runOfShow?: { time: string; label: string }[] } & Record<
    string,
    unknown
  >;
  const answer = JSON.parse(seat.raw) as {
    scope: string;
    viewerHostId: string;
    items: Item[];
    people: ({ hostId: string } & Record<string, unknown>)[];
  };
  const ofKind = (kind: string) =>
    answer.items
      .filter((i) => i.kind === kind)
      .map((i) => i.id)
      .join(" ");
  const arrival = answer.items.find((i) => i.id === RSH.arrival.id);
  flow.check("helper: run sheet read", 200, seat.status);
  flow.check(
    "helper: scope own, their own seat",
    `own / ${RSH.seatId}`,
    `${answer.scope} / ${answer.viewerHostId}`,
  );
  flow.check("helper: only their task", RSH.programmes.id, ofKind("task"));
  flow.check("helper: only its event", RSH.arrival.id, ofKind("event"));
  flow.check(
    "helper: an event's fields, exactly",
    "address endAt id kind name runOfShow startAt timezone venueName",
    Object.keys(arrival ?? {})
      .toSorted()
      .join(" "),
  );
  flow.check(
    "helper: that event's run of show",
    `14:45 ${RSH.arrival.runOfShow}`,
    (arrival?.runOfShow ?? []).map((i) => `${i.time} ${i.label}`).join(" | "),
  );
  flow.check(
    "helper: only themselves and the co-host their task mentions among the people",
    `${RSH.seatId} ${RSH.mentioned.hostId}`,
    answer.people.map((p) => p.hostId).join(" "),
  );
  flow.check(
    "helper: the mentioned co-host comes as a name, and nothing more",
    JSON.stringify({
      hostId: RSH.mentioned.hostId,
      handle: RSH.mentioned.handle,
      displayName: RSH.mentioned.name,
    }),
    JSON.stringify(answer.people.find((p) => p.hostId === RSH.mentioned.hostId)),
  );
  flow.check(
    "helper: their task's notes name that co-host",
    `other: ${RSH.mentioned.name}`,
    seat.programmesMentions,
  );
  flow.check(
    "helper: a person comes with no OSN profile id",
    false,
    answer.people.some((p) => "osnProfileId" in p),
  );
  flow.check(
    "helper: nothing of the co-host's task, its event or its run of show",
    "none",
    [
      RSH.cue.title,
      RSH.cue.id,
      RSH.speeches.name,
      RSH.speeches.id,
      RSH.speeches.runOfShow,
      RSH.owner.hostId,
      RSH.owner.profileId,
    ]
      .filter((secret) => seat.raw.includes(secret))
      .join(", ") || "none",
  );
  flow.check(
    "helper: the seat shows their task and its event",
    `${RSH.programmes.id} ${RSH.arrival.id}`,
    seat.rows,
  );
  flow.check(
    "helper: the run of show inside its event",
    `2:45 pm ${RSH.arrival.runOfShow}`,
    seat.arrivalRunOfShow,
  );
  flow.check("helper: their task says You", true, seat.programmesOwn);

  const outage = page.getByText("Cire is temporarily unavailable. Try again in a moment.", {
    exact: true,
  });
  const helped = `${ORIGINS.cireHost}/#/w/${RSH.weddingId}`;
  const down = await flow.step("open the portal while cire cannot read the session", async () => {
    await page.route(SESSION_API, cireIsDown, { times: 1 });
    await freshPortal(page, `#/w/${RSH.weddingId}`);
    await expect(page.getByRole("alert")).toBeVisible();
    const read = { said: await outage.isVisible(), stayed: page.url().startsWith(helped) };
    await shot(page, "session-outage");
    return read;
  });
  flow.check("outage: the portal says cire is unavailable", true, down.said);
  flow.check("outage: they stay on the address they opened", true, down.stayed);

  const back = await flow.step("press Try again once cire answers", async () => {
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(sheetRow(page, RSH.programmes.id)).toBeVisible();
    return { notices: await outage.count(), stayed: page.url().startsWith(helped) };
  });
  flow.check("outage: the retry opens the wedding", 0, back.notices);
  flow.check("outage: at the address they opened", true, back.stayed);

  const firstSession = await sessionHash(page);
  flow.check("the browser's session is in cire's database", 1, sessionRows(firstSession));
  await flow.step("sign out from the account menu", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/login/`);
  });
  flow.check("signed out: the session is gone from cire's database", 0, sessionRows(firstSession));

  const signedInAs = page.getByRole("heading", { name: "Signed in as", exact: true });
  const asked = await flow.step("sign in again, and be asked which account to use", async () => {
    const start = page.waitForRequest((request) =>
      request.url().startsWith(`${ORIGINS.cireApi}/api/auth/oidc/start?`),
    );
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    const prompt = new URL((await start).url()).searchParams.get("prompt");
    await expect(signedInAs).toBeVisible();
    const another = page.getByRole("button", { name: "Use another account" });
    await expect(another).toBeVisible();
    await shot(page, "account-choice");
    return { prompt, another: await another.count() };
  });
  flow.check(
    "after a sign-out: the sign-in asks for the account",
    "select_account",
    asked.prompt ?? "none",
  );
  flow.check("after a sign-out: Musubi offers another account", 1, asked.another);

  await flow.step("go on as the same account", async () => {
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/weddings`);
  });
  flow.check("both of that sign-in's legs went from the decline address", 5, legs.sent());

  const hosts = `/#/w/${weddingId}/settings/hosts`;
  const secondSession = await sessionHash(page);
  flow.check("signed in again: one new session", 1, sessionRows(secondSession));
  flow.check("signed in again: it is not the old one", true, secondSession !== firstSession);
  const ended = await flow.step("change a role after the session has ended elsewhere", async () => {
    await page.goto(`${ORIGINS.cireHost}${hosts}`);
    await expect(roleSelect(page)).toHaveValue("helper");
    writeRow(DB_FILES.cire, "DELETE FROM organiser_sessions WHERE token = ?", secondSession);
    const status = await answered(page, "role", () =>
      roleSelect(page)
        .selectOption("viewer")
        .then(() => undefined),
    );
    await expect(page).toHaveURL(/\/login\//);
    await expect(page.getByRole("button", { name: "Continue with musubi" })).toBeVisible();
    return { status, returnTo: new URL(page.url()).searchParams.get("returnTo") };
  });
  flow.check("ended session: cire refuses the change", 401, ended.status);
  flow.check("ended session: the seat is as it was", "helper/own", seatInDb());
  flow.check(
    "ended session: the sign-in page keeps the page to come back to",
    hosts,
    ended.returnTo ?? "no returnTo",
  );
});
