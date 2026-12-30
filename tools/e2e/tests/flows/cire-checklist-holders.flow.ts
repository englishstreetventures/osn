import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { CIRE_ORGANISER, CLOCK_T0, DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { closeTask, openTask, peoplePicker, taskDetails, taskRow } from "../support/cire-checklist";
import { importFromWithJoy } from "../support/cire-withjoy-import";
import {
  expect,
  onSuiteClock,
  queryOne,
  signInToCireHost,
  test,
  type Flow,
} from "../support/fixtures";

const { weddingId, taskId, taskTitle, editor, viewer } = CIRE_ORGANISER.holders;
const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}`;

function holdersInDb(): string {
  const row = queryOne<{ ids: string | null }>(
    DB_FILES.cire,
    "SELECT group_concat(host_id) AS ids FROM (SELECT host_id FROM task_assignees WHERE task_id = ? ORDER BY host_id)",
    taskId,
  );
  return row?.ids ?? "";
}

function envelopeInDb(): string {
  const row = queryOne<{ envelope_id: string | null }>(
    DB_FILES.cire,
    "SELECT envelope_id FROM wedding_invite_customisations WHERE wedding_id = ?",
    weddingId,
  );
  return row ? (row.envelope_id ?? "none") : "no row";
}

const STACKED = '[data-face]:not([role="combobox"] [data-face])';

async function holdersOnStack(page: Page): Promise<string> {
  const ids = await taskRow(page, taskTitle)
    .locator(STACKED)
    .evaluateAll((faces) => faces.map((face) => face.getAttribute("data-face")));
  return ids.join(",");
}

async function toggle(
  flow: Flow,
  page: Page,
  person: { readonly hostId: string; readonly profileId: string },
  method: "PUT" | "DELETE",
): Promise<number> {
  return flow.step(
    `${method === "PUT" ? "put" : "take"} ${person.profileId} ${method === "PUT" ? "on" : "off"} the task`,
    async () => {
      const response = page.waitForResponse(
        (r) =>
          r.request().method() === method &&
          r.url() === `${WEDDING_API}/tasks/${taskId}/assignees/${person.hostId}`,
      );
      const name = page.getByRole("option", { name: person.profileId, exact: true });
      await name.click();
      const status = (await response).status();
      await expect(name).toHaveAttribute("aria-selected", method === "PUT" ? "true" : "false");
      return status;
    },
  );
}

test("cire-checklist-holders", async ({ page, flow }) => {
  await signInToCireHost(flow, page);

  const row = taskRow(page, taskTitle);

  await flow.step("open the wedding's checklist", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/checklist`);
    await expect(row).toBeVisible();
  });
  flow.check("nobody holds the task at first", "", await holdersOnStack(page));

  const people = peoplePicker(taskDetails(page), "Who");
  await flow.step("open the task's details, and who has it", async () => {
    await openTask(page, taskTitle);
    await expect(people).toHaveAttribute("aria-label", "Who: Nobody yet");
    await people.click();
    await expect(page.getByRole("option")).toHaveCount(3);
    await expect(page.getByRole("option", { name: editor.profileId })).toBeVisible();
    await expect(page.getByRole("option", { name: viewer.profileId })).toBeVisible();
  });

  flow.check("editor put on", 200, await toggle(flow, page, editor, "PUT"));
  flow.check("viewer put on", 200, await toggle(flow, page, viewer, "PUT"));
  flow.check(
    "task_assignees rows with two people on",
    `${editor.hostId},${viewer.hostId}`,
    holdersInDb(),
  );
  await flow.step("picture the picker with two people on", () =>
    page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-checklist-holders--who-1280.png"),
      animations: "disabled",
    }),
  );

  flow.check("viewer taken off", 200, await toggle(flow, page, viewer, "DELETE"));

  await flow.step("close the picker with Escape, then the details", async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(people).toBeFocused();
    await expect(people).toHaveAttribute("aria-label", `Who: ${editor.profileId}`);
    await closeTask(page);
    await expect(row.locator(STACKED)).toHaveCount(1);
  });
  flow.check("the stack shows the one person left", editor.hostId, await holdersOnStack(page));
  flow.check("task_assignees rows with one taken off", editor.hostId, holdersInDb());
  const assigned = queryOne<{ assigned_at: number }>(
    DB_FILES.cire,
    "SELECT assigned_at FROM task_assignees WHERE task_id = ? AND host_id = ?",
    taskId,
    editor.hostId,
  );
  flow.check(
    "task_assignees row written on the suite clock",
    true,
    onSuiteClock(assigned?.assigned_at),
  );

  const removed = await flow.step(`remove ${editor.profileId} from the wedding`, async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/settings/hosts`);
    const seat = page.getByRole("listitem").filter({ hasText: editor.profileId });
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "DELETE" && r.url() === `${WEDDING_API}/hosts/${editor.profileId}`,
    );
    await seat.getByRole("button", { name: "Remove host" }).click();
    const status = (await response).status();
    await expect(page.getByRole("listitem").filter({ hasText: editor.profileId })).toHaveCount(0);
    return status;
  });
  flow.check("editor removed", 200, removed);

  flow.check("task_assignees rows once the holder has left", "", holdersInDb());
  const task = queryOne<{ title: string; status: string }>(
    DB_FILES.cire,
    "SELECT title, status FROM tasks WHERE id = ?",
    taskId,
  );
  flow.check("the task stays", taskTitle, task?.title ?? "missing");
  flow.check("the task is still open", "open", task?.status ?? "missing");
  const seat = queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM wedding_hosts WHERE wedding_id = ? AND osn_profile_id = ?",
    weddingId,
    editor.profileId,
  );
  flow.check("the removed person's seat is gone", 0, seat?.n ?? -1);

  await flow.step("see the task with nobody on it", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/checklist`);
    await expect(row).toBeVisible();
    await expect(row.locator(STACKED)).toHaveCount(0);
  });
  flow.check("the stack shows nobody", "", await holdersOnStack(page));

  const envelopeUrl = `${WEDDING_API}/invite/envelope`;
  let envelopeSaves = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url() === envelopeUrl) envelopeSaves += 1;
  });
  const envelopes = page.getByRole("radiogroup", { name: "Invite envelope" });
  const none = envelopes.getByRole("radio", { name: /^None/ });
  const seal = envelopes.getByRole("radio", { name: /^Wax seal/ });
  const heroNote = page.getByText("The envelope opens onto the hero.", { exact: false });
  const unsaved = page.getByText("Unsaved changes");
  const saveEnvelope = async (act: () => Promise<void>) => {
    const response = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url() === envelopeUrl,
    );
    await act();
    return (await response).status();
  };

  await flow.step("open the invite builder", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/invite`);
    await expect(envelopes).toBeVisible({ timeout: 60_000 });
    await expect(none).toHaveAttribute("aria-checked", "true");
    await expect(seal).not.toHaveAttribute("aria-disabled", "true");
    await expect(heroNote).toHaveCount(0);
  });

  const picked = await flow.step("pick the Wax seal envelope", async () => {
    const status = await saveEnvelope(() => seal.click());
    await expect(seal).toHaveAttribute("aria-checked", "true");
    await expect(seal).toContainText("Current");
    await expect(page.getByText("Envelope updated")).toBeVisible();
    await expect(heroNote).toContainText("Add a title, a subtitle or an image");
    await expect(page.getByText("is switched off")).toHaveCount(0);
    return status;
  });
  flow.check("the Wax seal envelope saved", 200, picked);
  flow.check("the stored envelope once the Wax seal is picked", "wax-seal", envelopeInDb());

  await flow.step("reload: the Wax seal held", async () => {
    await expect(unsaved).toHaveCount(0);
    await page.reload();
    await expect(envelopes).toBeVisible({ timeout: 60_000 });
    await expect(seal).toHaveAttribute("aria-checked", "true");
    await expect(none).toHaveAttribute("aria-checked", "false");
    await expect(seal).toHaveAttribute("tabindex", "0");
    await expect(none).toHaveAttribute("tabindex", "-1");
  });

  await flow.step("screenshots of the envelope picker", async () => {
    for (const [width, height, device] of [
      [1280, 720, "desktop"],
      [390, 844, "phone"],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.screenshot({
          path: resolve(
            SCREENSHOT_DIR,
            `cire-checklist-holders--envelope-picker-${device}-${scheme}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: "light" });
  });

  await flow.step(
    "switch the hero off, then give it a title: the picker says why, then nothing",
    async () => {
      const heroSwitch = page
        .locator("#invite-hero")
        .getByRole("checkbox", { name: "Show on the invite" });
      const heroTitle = page.locator("#invite-hero").getByLabel("Couple title");
      const views = page.getByRole("tablist", { name: "Views" });
      const sections = page.getByRole("tablist", { name: "Invite sections" });
      const toHero = async () => {
        await views.getByRole("tab", { name: "Content" }).click();
        await sections.getByRole("tab", { name: /^Hero/ }).click();
      };
      const toTemplate = () => views.getByRole("tab", { name: "Template" }).click();
      await toHero();
      await heroSwitch.uncheck();
      await toTemplate();
      await expect(heroNote).toContainText("Turn the hero on to show it");
      await toHero();
      await heroSwitch.check();
      await toTemplate();
      await expect(heroNote).toContainText("Add a title, a subtitle or an image");
      await toHero();
      await heroTitle.fill("Holders Wedding");
      await toTemplate();
      await expect(heroNote).toHaveCount(0);
      await toHero();
      await heroTitle.fill("");
      await toTemplate();
      await expect(heroNote).toContainText("Add a title, a subtitle or an image");
      await expect(unsaved).toHaveCount(0);
    },
  );

  const cleared = await flow.step("set the envelope back to None with Home", async () => {
    await seal.click();
    const status = await saveEnvelope(() => seal.press("Home"));
    await expect(none).toHaveAttribute("aria-checked", "true");
    await expect(none).toBeFocused();
    await expect(heroNote).toHaveCount(0);
    return status;
  });
  flow.check("the envelope set back to None", 200, cleared);
  flow.check("the stored envelope once None is chosen", "none", envelopeInDb());
  flow.check("envelope saves sent: the pick and the clear", 2, envelopeSaves);

  await importFromWithJoy(flow, page, weddingId);
  await settingsSteps(flow, page);
});

const SETTINGS = CIRE_ORGANISER.settings;
const SETTINGS_API = `${ORIGINS.cireApi}/api/organiser/weddings/${SETTINGS.weddingId}`;
const OVERVIEW_READS = [
  "rsvp-changes",
  "settings",
  "rsvps",
  "events",
  "guests",
  "tasks",
  "budget",
  "vendors",
] as const;
const SETTINGS_PAGE = `${ORIGINS.cireHost}/#/w/${SETTINGS.weddingId}/settings`;

const RESTORE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const RESTORE_DAY = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(CLOCK_T0 + RESTORE_WINDOW_MS);

function settingsWeddingInDb() {
  return queryOne<{
    tier: string;
    source: string | null;
    grantedBy: string | null;
    style: string;
    deletedAt: number | null;
  }>(
    DB_FILES.cire,
    `SELECT tier, tier_source AS source, tier_granted_by AS grantedBy, code_style AS style,
            deleted_at AS deletedAt
       FROM weddings WHERE id = ?`,
    SETTINGS.weddingId,
  );
}

function codeUses(codeId: string): string {
  const row = queryOne<{ used: number; redemptions: number }>(
    DB_FILES.cire,
    `SELECT c.redeemed_count AS used,
            (SELECT count(*) FROM unlock_code_redemptions r
              WHERE r.code_id = c.id AND r.wedding_id = ?) AS redemptions
       FROM unlock_codes c WHERE c.id = ?`,
    SETTINGS.weddingId,
    codeId,
  );
  return row ? `${row.used} used, ${row.redemptions} redemptions` : "no code";
}

function settingsGuestsInDb(): number {
  const row = queryOne<{ n: number }>(
    DB_FILES.cire,
    `SELECT count(*) AS n FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.wedding_id = ? AND f.kind = 'guest'`,
    SETTINGS.weddingId,
  );
  return row?.n ?? -1;
}

async function shootPlan(page: Page, codes: Locator, tier: "gold" | "crimson"): Promise<void> {
  await page.addStyleTag({
    content:
      "astro-dev-toolbar { display: none !important; } section[aria-labelledby] { scroll-margin-top: 8rem; }",
  });
  await page.mouse.move(0, 0);
  for (const [width, height, device] of [
    [1280, 720, "desktop"],
    [390, 844, "phone"],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await codes.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.screenshot({
        path: resolve(
          SCREENSHOT_DIR,
          `cire-checklist-holders--settings-plan-${tier}-${device}-${scheme}.png`,
        ),
        animations: "disabled",
      });
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
}

async function settingsSteps(flow: Flow, page: Page): Promise<void> {
  const planSection = page.getByRole("region", { name: "Plan", exact: true });
  const codesSection = page.getByRole("region", { name: "Household codes", exact: true });
  const upgradeButtons = planSection.getByRole("button", { name: /^Upgrade to/ });
  const used = async () =>
    (await planSection.getByText(/^[\d,]+ of [\d,]+ (guests|people)$/).allTextContents()).join(
      ", ",
    );
  const codeDialog = page.getByRole("dialog", { name: "Use a code" });
  const codeField = codeDialog.getByRole("textbox", { name: "Code" });
  const useCode = codeDialog.getByRole("button", { name: "Use code" });
  const redeem = async (code: string) => {
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${SETTINGS_API}/unlock-code`,
    );
    await codeField.fill(code);
    await useCode.click();
    return (await answered).status();
  };

  await flow.step("open the settings wedding's settings", async () => {
    await page.goto(SETTINGS_PAGE);
    await expect(planSection).toContainText("This wedding is on Gold.");
  });
  const guests = settingsGuestsInDb();
  flow.check(
    "the plan on Gold: the wedding's guests and its one co-host, of Gold's limits",
    `${guests} of 500 guests, 1 of 15 people`,
    await used(),
  );

  const offer = await flow.step("open Crimson's offer from Settings, and leave it", async () => {
    const toCrimson = planSection.getByRole("button", { name: "Upgrade to Crimson" });
    await toCrimson.click();
    const dialog = page.getByRole("dialog", { name: "Upgrade: Crimson" });
    await expect(dialog.getByRole("button", { name: "Continue to payment" })).toBeEnabled();
    const price =
      (await dialog.locator("p", { hasText: "paid once" }).textContent())?.trim() ?? "none";
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(toCrimson).toBeFocused();
    return { price, offers: (await upgradeButtons.allTextContents()).join(", ") };
  });
  flow.check("Settings offers the one plan above Gold", "Upgrade to Crimson", offer.offers);
  flow.check("the offer names a price, paid once", true, /\d.*paid once$/.test(offer.price));
  await flow.step("screenshots of the plan on Gold", () => shootPlan(page, codesSection, "gold"));

  const wrong = await flow.step("a code that names nothing is refused", async () => {
    await planSection.getByRole("button", { name: "Have a code?" }).click();
    await expect(codeDialog).toBeVisible();
    const offeredEmpty = await useCode.isEnabled();
    const status = await redeem(SETTINGS.codes.wrong);
    await expect(codeDialog).toContainText(
      "That code is not valid, or it has expired or been used.",
    );
    return { offeredEmpty, status };
  });
  flow.check("Use code is off until a code is typed", false, wrong.offeredEmpty);
  flow.check("cire-api refuses an unknown code", 404, wrong.status);

  const held = await flow.step("the Gold code is refused: the wedding is on Gold", async () => {
    const status = await redeem(SETTINGS.codes.gold.code);
    await expect(codeDialog).toContainText(
      "This wedding is already on Gold, so the code would add nothing. It has not been used.",
    );
    return status;
  });
  flow.check("cire-api refuses a code for the tier held", 409, held);
  flow.check(
    "the Gold code is not spent",
    "0 used, 0 redemptions",
    codeUses(SETTINGS.codes.gold.id),
  );
  const kept = settingsWeddingInDb();
  flow.check(
    "the wedding stays on its comped Gold",
    "gold comp script:e2e-seed",
    `${kept?.tier} ${kept?.source} ${kept?.grantedBy}`,
  );

  const raised = await flow.step("the Crimson code moves the wedding to Crimson", async () => {
    const status = await redeem(SETTINGS.codes.crimson.code);
    await expect(codeDialog).toBeHidden();
    const toast = page.locator(".ui-toast", {
      hasText: "Code accepted. This wedding is now on Crimson.",
    });
    await expect(toast).toBeVisible();
    await expect(planSection).toContainText("This wedding is on Crimson.");
    await expect(planSection.getByRole("button", { name: "Have a code?" })).toHaveCount(0);
    const planHeading = planSection.getByRole("heading", { name: "Plan", exact: true });
    await expect(planHeading).toBeFocused();
    await expect(planHeading).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-toast")).toHaveCount(0);
    return status;
  });
  flow.check("cire-api takes the Crimson code", 200, raised);
  const upgraded = settingsWeddingInDb();
  flow.check(
    "the wedding is on Crimson, from the code",
    `crimson code code:${SETTINGS.codes.crimson.id}`,
    `${upgraded?.tier} ${upgraded?.source} ${upgraded?.grantedBy}`,
  );
  flow.check(
    "the Crimson code has one use spent, by this wedding",
    "1 used, 1 redemptions",
    codeUses(SETTINGS.codes.crimson.id),
  );
  const redeemed = queryOne<{ by: string; at: number }>(
    DB_FILES.cire,
    `SELECT redeemed_by_osn_profile_id AS by, redeemed_at AS at
       FROM unlock_code_redemptions WHERE wedding_id = ?`,
    SETTINGS.weddingId,
  );
  flow.check("redeemed by the dev profile", CIRE_ORGANISER.profileId, redeemed?.by ?? "missing");
  flow.check("redeemed on the suite clock", true, onSuiteClock(redeemed?.at));

  flow.check(
    "the plan on Crimson: the same counts, of Crimson's limits",
    `${guests} of 1,000 guests, 1 of 40 people`,
    await used(),
  );
  flow.check("Crimson is offered no upgrade", 0, await upgradeButtons.count());
  await flow.step("screenshots of the plan on Crimson", () =>
    shootPlan(page, codesSection, "crimson"),
  );

  const remint = page.getByRole("button", { name: "Re-mint all codes" });
  await flow.step("open the wedding's codes from the style in Settings", async () => {
    await expect(codesSection).toContainText(
      "Style for new codes: Secure. Longer codes that are harder to guess.",
    );
    await codesSection.getByRole("link", { name: "Change the codes' style" }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${SETTINGS.weddingId}/invite/codes$`));
    await expect(remint).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByRole("radio", { name: /^Simple/ })).toBeChecked();
  });

  const warned = await flow.step(
    "re-mint: the owner is warned a sent code stops working",
    async () => {
      await remint.click();
      const dialog = page.getByRole("dialog", { name: /^Re-mint all 2 household codes in the/ });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      const warning = dialog.getByText("1 household has already been sent their code.", {
        exact: false,
      });
      await expect(warning).toBeVisible();
      await expect(dialog).toContainText("This can't be undone.");
      const question = dialog.getByText("Re-mint all 2 household codes in the", { exact: false });
      return (await question.textContent())?.replace(/\s+/g, " ").trim() ?? "";
    },
  );
  flow.check(
    "the confirm names both households and the style",
    "Re-mint all 2 household codes in the simple style?",
    warned,
  );

  const reminted = await flow.step("re-mint every code in the simple style", async () => {
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${SETTINGS_API}/remint`,
    );
    await page.getByRole("button", { name: "Yes, re-mint" }).click();
    const status = (await answered).status();
    await expect(page.getByText("Re-minted 2 household codes")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(remint).toBeFocused();
    return status;
  });
  flow.check("cire-api re-mints the codes", 200, reminted);
  const codesNow = SETTINGS.families.map(({ id }) =>
    queryOne<{ code: string; sent: number | null }>(
      DB_FILES.cire,
      "SELECT public_id AS code, code_shared_at AS sent FROM families WHERE id = ?",
      id,
    ),
  );
  flow.check(
    "every family's code changed",
    true,
    codesNow.every((row, i) => row !== undefined && row.code !== SETTINGS.families[i]!.code),
  );
  flow.check(
    "every new code has the simple style's six-character tail",
    true,
    codesNow.every((row) => row !== undefined && /^[A-Z]+-[A-Z]+-[0-9A-Z]{6}$/.test(row.code)),
  );
  flow.check("no new code counts as sent", 0, codesNow.filter((row) => row?.sent !== null).length);
  flow.check("the wedding is on the simple style", "simple", settingsWeddingInDb()?.style ?? "");

  const confirmDelete = page.getByRole("dialog", { name: "Delete this wedding" });
  const deleteButton = confirmDelete.getByRole("button", { name: "Delete wedding", exact: true });
  const offered = await flow.step("open the danger zone and mistype the link name", async () => {
    await page.goto(SETTINGS_PAGE);
    await expect(codesSection).toContainText(
      "Style for new codes: Simple. Shorter, friendlier codes",
    );
    await page
      .getByRole("region", { name: "Delete this wedding" })
      .getByRole("button", { name: "Delete wedding…" })
      .click();
    await expect(confirmDelete).toBeVisible();
    await confirmDelete.getByRole("textbox").fill(SETTINGS.slug.slice(0, -1));
    return deleteButton.isEnabled();
  });
  flow.check("a link name one letter short keeps Delete off", false, offered);

  const recentlyDeleted = page.getByRole("region", { name: "Recently deleted" });
  const deleted = await flow.step("type the link name and delete the wedding", async () => {
    await confirmDelete.getByRole("textbox").fill(SETTINGS.slug);
    await expect(deleteButton).toBeEnabled();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url() === SETTINGS_API,
    );
    await deleteButton.click();
    const status = (await answered).status();
    await expect(page).toHaveURL(/#\/weddings$/);
    await expect(recentlyDeleted).toContainText(SETTINGS.name);
    const restoreLine = recentlyDeleted
      .getByRole("listitem")
      .filter({ hasText: SETTINGS.name })
      .getByText(/^Deleted — you can restore it until/);
    return {
      status,
      tiles: await page.getByRole("button", { name: new RegExp(`^${SETTINGS.name}`) }).count(),
      restoreLine: (await restoreLine.textContent())?.trim() ?? "",
    };
  });
  flow.check("cire-api deletes the wedding", 200, deleted.status);
  flow.check("the wedding leaves the list's tiles", 0, deleted.tiles);
  flow.check(
    "the list offers a restore until a week after the delete",
    `Deleted — you can restore it until ${RESTORE_DAY}.`,
    deleted.restoreLine,
  );
  const softDeleted = settingsWeddingInDb();
  flow.check("the wedding's row stays, marked deleted", true, softDeleted?.deletedAt != null);
  flow.check("deleted on the suite clock", true, onSuiteClock(softDeleted?.deletedAt ?? undefined));

  const restored = await flow.step("restore the wedding from the list", async () => {
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-toast")).toHaveCount(0);
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${SETTINGS_API}/restore`,
    );
    const overviewReads = OVERVIEW_READS.map((read) =>
      page.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          new URL(r.url()).pathname === new URL(`${SETTINGS_API}/${read}`).pathname,
      ),
    );
    await recentlyDeleted.getByRole("button", { name: "Restore" }).click();
    const status = (await answered).status();
    await expect(page.getByText("Wedding restored.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/w/${SETTINGS.weddingId}`));
    await expect(recentlyDeleted).toHaveCount(0);
    await Promise.all(overviewReads);
    return status;
  });
  flow.check("cire-api restores the wedding", 200, restored);
  const back = settingsWeddingInDb();
  flow.check(
    "the wedding is live again, as it was",
    "live crimson",
    `${back?.deletedAt == null ? "live" : "deleted"} ${back?.tier}`,
  );
}
