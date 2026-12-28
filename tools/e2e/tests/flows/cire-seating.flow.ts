import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { BrowserContext, Locator, Page, Response } from "@playwright/test";
import { unzipSync } from "fflate";

import { ARTIFACT_DIR, CIRE_ORGANISER, DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { cireGuestLink } from "../support/cire-guest-link";
import {
  answersFor,
  choicesFor,
  chosenIn,
  consentBox,
  openRsvpForm,
  saveRsvpForm,
  shootRsvpForm,
  wordsBeside,
} from "../support/cire-rsvp-form";
import {
  claimFromOrganiserAddress,
  expect,
  onSuiteClock,
  queryOne,
  signInToCireHost,
  suiteNow,
  test,
  type Flow,
  writeRow,
} from "../support/fixtures";

const {
  weddingId,
  slug,
  eventId,
  planId,
  planName,
  tables,
  party,
  hall,
  ada,
  bo,
  cy,
  di,
  questions,
} = CIRE_ORGANISER.seating;
const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}`;

const {
  weddingId: emailsWeddingId,
  household,
  noAddress,
  guestsOwn,
  added: addedAddress,
  sheetAddresses,
} = CIRE_ORGANISER.emails;
const EMAILS_CHANGES_API = `${ORIGINS.cireApi}/api/organiser/weddings/${emailsWeddingId}/changes`;

function partyPlans(): Array<{
  name: string;
  selected: number;
  created_at: number;
  tables: string;
  seats: string;
}> {
  const row = queryOne<{ plans: string | null }>(
    DB_FILES.cire,
    `SELECT json_group_array(json_object(
              'name', p.name, 'selected', p.selected, 'created_at', p.created_at,
              'tables', coalesce((SELECT group_concat(t.name, ',') FROM seating_tables t
                                   WHERE t.plan_id = p.id), ''),
              'seats', coalesce((SELECT group_concat(a.guest_id || '@' || t.name, ',')
                                   FROM seating_assignments a JOIN seating_tables t ON t.id = a.table_id
                                  WHERE a.plan_id = p.id), ''))) AS plans
       FROM seating_plans p WHERE p.event_id = ?`,
    party.id,
  );
  return JSON.parse(row?.plans ?? "[]");
}

function hallTable(name: string) {
  return queryOne<{ x: number | null; y: number | null; rotation: number }>(
    DB_FILES.cire,
    `SELECT t.x_cm AS x, t.y_cm AS y, t.rotation
       FROM seating_tables t JOIN seating_plans p ON p.id = t.plan_id
      WHERE p.wedding_id = ? AND p.name = ? AND t.name = ?`,
    weddingId,
    hall.plan,
    name,
  );
}

function hallRoom() {
  return queryOne<{ width: number | null; tables: number; features: string | null }>(
    DB_FILES.cire,
    `SELECT p.room_width_cm AS width,
            (SELECT count(*) FROM seating_tables t WHERE t.plan_id = p.id) AS tables,
            (SELECT group_concat(f.name || '@' || f.width_cm, ',') FROM seating_features f
              WHERE f.plan_id = p.id AND f.kind = 'bar') AS features
       FROM seating_plans p WHERE p.wedding_id = ? AND p.name = ?`,
    weddingId,
    hall.plan,
  )!;
}

function addressOf(firstName: string) {
  return queryOne<{
    email: string | null;
    source: string | null;
    version: string | null;
    attestedBy: string | null;
    consentAt: number | undefined;
  }>(
    DB_FILES.cire,
    `SELECT g.email, g.email_source AS source, g.email_consent_version AS version,
            g.email_attested_by_osn_profile_id AS attestedBy, g.email_consent_at AS consentAt
       FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.wedding_id = ? AND g.first_name = ?`,
    emailsWeddingId,
    firstName,
  );
}

async function guestEmailSteps(flow: Flow, page: Page): Promise<void> {
  const guests = page.getByRole("region", { name: `Guests in ${household}` });

  await flow.step("open the wedding's guest editor", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
    await expect(guests).toBeVisible({ timeout: 60_000 });
  });

  await flow.step(`see ${guestsOwn.firstName}'s own address as hers`, async () => {
    await expect(guests.getByText(guestsOwn.address)).toBeVisible();
    await expect(guests.getByText("added by the guest")).toBeVisible();
  });
  flow.check(
    "one address field: the guest without one",
    1,
    await guests.getByRole("textbox", { name: "Email" }).count(),
  );

  const preview = await flow.step(`add ${noAddress}'s address and save`, async () => {
    await guests.getByRole("textbox", { name: "Email" }).fill(addedAddress);
    const response = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/preview` && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save changes" }).click();
    return (await (await response).json()) as { emailAttestations?: unknown };
  });
  flow.check(
    "the preview counts one address to attest",
    1,
    typeof preview.emailAttestations === "number" ? preview.emailAttestations : -1,
  );

  const dialog = page.getByRole("dialog", { name: "Review changes before applying" });
  const confirm = dialog.getByRole("button", { name: "Confirm & save" });
  await flow.step("the save waits for the attestation", async () => {
    await expect(dialog.getByRole("checkbox", { name: /agreed to get emails/ })).toBeVisible();
    await expect(confirm).toBeDisabled();
  });

  const applied = await flow.step("confirm the guest agreed, and save", async () => {
    await dialog.getByRole("checkbox", { name: /agreed to get emails/ }).check();
    await expect(confirm).toBeEnabled();
    const response = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/apply` && r.request().method() === "POST",
    );
    await confirm.click();
    const status = (await response).status();
    await expect(dialog).toBeHidden();
    return status;
  });
  flow.check("the change applies", 200, applied);

  const gus = addressOf(noAddress);
  flow.check(
    `${noAddress}'s address, on the owner's attestation`,
    `${addedAddress} organiser_attested organiser-email- ${CIRE_ORGANISER.profileId}`,
    `${gus?.email ?? "none"} ${gus?.source ?? "none"} ${gus?.version?.replace(/\d{4}-\d{2}-\d{2}$/, "") ?? "none"} ${gus?.attestedBy ?? "none"}`,
  );
  flow.check("attested on the suite clock", true, onSuiteClock(gus?.consentAt));
  const hana = addressOf(guestsOwn.firstName);
  flow.check(
    `${guestsOwn.firstName}'s own address left as it was`,
    `${guestsOwn.address} guest`,
    `${hana?.email ?? "none"} ${hana?.source ?? "none"}`,
  );

  await flow.step("the guest list says who added each address", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests`);
    const gusLine = page.getByText(addedAddress).locator("xpath=..");
    const hanaLine = page.getByText(guestsOwn.address).locator("xpath=..");
    await expect(gusLine).toContainText("added by a host");
    await expect(hanaLine).toContainText("added by the guest");
    await expect(page.getByText("opted out", { exact: false })).toHaveCount(0);
  });

  const viewport = page.viewportSize();
  const stuck = await flow.step("the view bar holds under the top bar on Households", async () => {
    await page.setViewportSize({ width: 1280, height: 280 });
    const bar = page.getByRole("region", { name: "Guests controls" });
    await expect(bar).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const gap = await page.evaluate(() => {
      const top = document.querySelector("header")!.getBoundingClientRect().bottom;
      const held = document.querySelector("[data-view-bar]")!.getBoundingClientRect().top;
      const scrolled = window.scrollY > 0;
      return scrolled ? Math.abs(held - top) : Number.POSITIVE_INFINITY;
    });
    await page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-seating--view-bar-stuck.png"),
      animations: "disabled",
    });
    if (viewport) await page.setViewportSize(viewport);
    return gap <= 1
      ? "the view bar's top meets the top bar's foot"
      : "the page did not scroll, or the bar moved off";
  });
  flow.check("the view bar sticks", "the view bar's top meets the top bar's foot", stuck);

  const sheet = (gusAddress: string) =>
    Buffer.from(
      [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email",
        `1,${household},${noAddress},${household},${gusAddress}`,
        `1,${household},${guestsOwn.firstName},${household},`,
      ].join("\n"),
    );
  const upload = async (gusAddress: string) => {
    await page.getByLabel("guests.csv").setInputFiles({
      name: "guests.csv",
      mimeType: "text/csv",
      buffer: sheet(gusAddress),
    });
    const response = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/preview` && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    return response;
  };
  const attestation = page.getByRole("checkbox", { name: /agreed to get emails/ });
  const applyImport = page.getByRole("button", { name: "Apply import" });

  await flow.step("a spreadsheet's address waits for the attestation", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
    await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
    await upload(sheetAddresses.first);
    await expect(attestation).toBeVisible();
    await expect(applyImport).toBeDisabled();
    await attestation.check();
    await expect(applyImport).toBeEnabled();
  });

  await flow.step("a new preview starts unticked", async () => {
    await upload(sheetAddresses.second);
    await expect(attestation).not.toBeChecked();
    await expect(applyImport).toBeDisabled();
    await expect(
      page.getByText("removed or replaced by the guest", { exact: false }),
    ).toBeVisible();
  });

  const imported = await flow.step("confirm and apply the sheet", async () => {
    await attestation.check();
    const response = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/apply` && r.request().method() === "POST",
    );
    const reloaded = page.waitForEvent("load");
    await applyImport.click();
    const status = (await response).status();
    await reloaded;
    return status;
  });
  flow.check("the sheet applies", 200, imported);
  const fromSheet = addressOf(noAddress);
  flow.check(
    `${noAddress}'s address from the sheet, on the owner's attestation`,
    `${sheetAddresses.second} organiser_attested ${CIRE_ORGANISER.profileId}`,
    `${fromSheet?.email ?? "none"} ${fromSheet?.source ?? "none"} ${fromSheet?.attestedBy ?? "none"}`,
  );

  await flow.step(`the guest list marks the address ${noAddress} withdrew`, async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests`);
    const gusLine = page.getByText(sheetAddresses.second).locator("xpath=..");
    await expect(gusLine).toContainText("opted out");
  });

  await flow.step("a sheet whose address cell is not one address is refused", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
    await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
    const response = await upload("not an address");
    expect(response.status()).toBe(422);
    await expect(
      page.getByText("Guest Email must be one email address", { exact: false }),
    ).toBeVisible();
  });

  const removed = await flow.step(
    `remove ${guestsOwn.firstName}'s own address in the editor`,
    async () => {
      await page.getByRole("radio", { name: /Web editor/ }).click();
      const removeEmail = page.getByRole("button", {
        name: `Remove ${guestsOwn.firstName}’s email address`,
      });
      await removeEmail.click();
      await expect(page.getByText("Removed on save")).toBeVisible();
      await page
        .getByRole("button", { name: `Keep ${guestsOwn.firstName}’s email address` })
        .click();
      await expect(page.getByText(guestsOwn.address)).toBeVisible();
      await removeEmail.click();
      const removalPreview = page.waitForResponse(
        (r) => r.url() === `${EMAILS_CHANGES_API}/preview` && r.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Save changes" }).click();
      const body = (await (await removalPreview).json()) as { emailAttestations?: unknown };
      await expect(confirm).toBeEnabled();
      const response = page.waitForResponse(
        (r) => r.url() === `${EMAILS_CHANGES_API}/apply` && r.request().method() === "POST",
      );
      await confirm.click();
      return `${String(body.emailAttestations)} ${(await response).status()}`;
    },
  );
  flow.check("the removal asks for no attestation, and applies", "0 200", removed);
  const hanaAfter = addressOf(guestsOwn.firstName);
  flow.check(
    `${guestsOwn.firstName}'s address and its record are gone`,
    "none none none",
    `${hanaAfter?.email ?? "none"} ${hanaAfter?.source ?? "none"} ${hanaAfter?.version ?? "none"}`,
  );
  await expect(dialog).toBeHidden();

  await revertSteps(flow, page, { apply: applyImport, attestation });
  await unsubscribeSteps(flow, page, { upload, apply: applyImport, attestation });
  await noEventSteps(flow, page);
}

async function noEventSteps(flow: Flow, page: Page): Promise<void> {
  const { event, kept, sheet } = CIRE_ORGANISER.emails.noEvent;
  const counter = page.locator("[data-no-event-count]");
  const counted = () => counter.getByRole("paragraph").innerText();
  const marks = page.locator("[data-no-event]");
  const openEditor = async () => {
    await page.goto("about:blank");
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
    await expect(page.getByRole("region", { name: `Guests in ${household}` })).toBeVisible({
      timeout: 60_000,
    });
  };
  const change = (op: "preview" | "apply") =>
    page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/${op}` && r.request().method() === "POST",
    );
  const box = (firstName: string) =>
    page.getByRole("checkbox", { name: `${firstName} attends ${event.name}` });
  const shoot = (name: string) =>
    page.screenshot({
      path: resolve(SCREENSHOT_DIR, `cire-seating--${name}.png`),
      animations: "disabled",
    });
  const invited = () =>
    queryOne<{ names: string | null }>(
      DB_FILES.cire,
      `SELECT group_concat(first_name) AS names FROM (
         SELECT g.first_name FROM guest_events ge JOIN guests g ON g.id = ge.guest_id
          WHERE ge.event_id = ? ORDER BY g.first_name)`,
      event.id,
    )?.names ?? "none";

  await flow.step("open the guest editor of a wedding with no events", openEditor);
  flow.check(
    "no events: no guest is marked and nothing is counted",
    "0 0",
    `${await marks.count()} ${await counter.count()}`,
  );

  await flow.step(`give the wedding an event, ${event.name}, and open the editor`, async () => {
    const now = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.cire,
      `INSERT INTO events (id, wedding_id, slug, name, description, start_at, end_at, timezone, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', ?, '', 'Australia/Sydney', 0, ?, ?)`,
      event.id,
      emailsWeddingId,
      event.slug,
      event.name,
      event.startAt,
      now,
      now,
    );
    await openEditor();
    await expect(counter).toBeVisible();
  });
  flow.check("the editor counts both guests", "2 guests are invited to no event.", await counted());
  await flow.step("shoot the marked guests", () => shoot("no-event-editor"));

  await flow.step("the count goes to the first of them", async () => {
    await counter.getByRole("button", { name: "Show next guest with no event" }).click();
    await expect(box(noAddress)).toBeFocused();
  });
  await flow.step(`tick ${event.name} for ${noAddress}`, async () => {
    await box(noAddress).check();
    await expect(marks).toHaveCount(1);
  });
  flow.check("the count follows", "1 guest is invited to no event.", await counted());

  const review = page.getByRole("dialog", { name: "Review changes before applying" });
  const saved = await flow.step(`add ${kept}, invited to nothing, and save`, async () => {
    await page.getByRole("button", { name: "Add guest" }).click();
    await page.getByRole("textbox", { name: "First name" }).last().fill(kept);
    await expect(marks).toHaveCount(2);
    const previewed = change("preview");
    await page.getByRole("button", { name: "Save changes" }).click();
    expect((await previewed).status(), "preview").toBe(200);
    const line = review.getByRole("listitem").filter({ hasText: "invited to no event" });
    await expect(line).toBeVisible();
    await shoot("no-event-save");
    const says = await line.innerText();
    const applied = change("apply");
    await review.getByRole("button", { name: "Confirm & save" }).click();
    const status = (await applied).status();
    await expect(review).toBeHidden();
    return { says, status };
  });
  flow.check(
    "the save's preview names the guests invited to nothing",
    `Once applied, 2 guests on the list are invited to no event, whether or not this change touched them: ${guestsOwn.firstName} ${household} and ${kept}.`,
    saved.says,
  );
  flow.check("the save applies with them in the list", 200, saved.status);
  flow.check(`only ${noAddress} is invited`, noAddress, invited());

  const chooseSheet = async (rows: string[]) => {
    await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
    await page.getByLabel("guests.csv").setInputFiles({
      name: "guests.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          `Family ID,Family Name,Guest First Name,Guest Last Name,${event.name}`,
          `1,${household},${noAddress},${household},yes`,
          `1,${household},${guestsOwn.firstName},${household},`,
          ...rows,
        ].join("\n"),
      ),
    });
    const previewed = change("preview");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    expect((await previewed).status(), "preview").toBe(200);
  };
  const applyButton = page.getByRole("button", { name: "Apply import" });

  const imported = await flow.step("import a sheet that leaves event cells blank", async () => {
    writeRow(
      DB_FILES.cire,
      "INSERT INTO guest_events (guest_id, event_id) SELECT id, ? FROM guests WHERE first_name = ? AND source = 'manual' AND family_id IN (SELECT id FROM families WHERE wedding_id = ?)",
      event.id,
      kept,
      emailsWeddingId,
    );
    await chooseSheet(
      sheet.guests.map((name) => `2,${sheet.household},${name},${sheet.household},`),
    );
    const line = page.getByRole("listitem").filter({ hasText: "invited to no event" });
    await line.scrollIntoViewIfNeeded();
    await shoot("no-event-import");
    const says = await line.innerText();
    const applied = change("apply");
    const reloaded = page.waitForEvent("load");
    await applyButton.click();
    const status = (await applied).status();
    await reloaded;
    return { says, status };
  });
  flow.check(
    "the import's preview names five and counts the rest",
    `Once applied, 7 guests on the list are invited to no event, whether or not this change touched them: ${[
      `${guestsOwn.firstName} ${household}`,
      ...sheet.guests.slice(0, 4).map((name) => `${name} ${sheet.household}`),
    ].join(", ")} and 2 more.`,
    imported.says,
  );
  flow.check("the import applies", 200, imported.status);
  flow.check(
    `the import ticks nobody, and ${kept}, added by hand and not in the sheet, stays invited`,
    `${noAddress},${kept}`,
    invited(),
  );

  const households = () =>
    queryOne<{ names: string | null }>(
      DB_FILES.cire,
      `SELECT group_concat(family_name) AS names FROM (
         SELECT family_name FROM families WHERE wedding_id = ? AND kind <> 'host' ORDER BY family_name)`,
      emailsWeddingId,
    )?.names ?? "none";
  flow.check(
    "the import added its household",
    [household, sheet.household].toSorted().join(","),
    households(),
  );

  const deleted = await flow.step(
    `import the sheet without the ${sheet.household} household`,
    async () => {
      await chooseSheet([]);
      const tick = page.getByRole("checkbox", { name: "Delete 1 household" });
      await expect(applyButton).toBeDisabled();
      await expect(page.getByText("Tick the box above first.")).toBeVisible();
      await tick.scrollIntoViewIfNeeded();
      await shoot("import-deletes-household");
      await tick.check();
      const applied = change("apply");
      const reloaded = page.waitForEvent("load");
      await applyButton.click();
      const status = (await applied).status();
      await reloaded;
      return status;
    },
  );
  flow.check("the import that deletes a household applies once it is ticked", 200, deleted);
  flow.check(`the ${sheet.household} household is gone`, household, households());
}

async function unsubscribeSteps(
  flow: Flow,
  page: Page,
  controls: {
    upload: (gusAddress: string) => Promise<unknown>;
    apply: Locator;
    attestation: Locator;
  },
): Promise<void> {
  const address = sheetAddresses.first;
  const applySheet = async () => {
    await controls.attestation.check();
    const response = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/apply` && r.request().method() === "POST",
    );
    const reloaded = page.waitForEvent("load");
    await controls.apply.click();
    const status = (await response).status();
    await reloaded;
    return status;
  };
  const gave = await flow.step(`a sheet gives ${noAddress} ${address}`, async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
    await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
    await controls.upload(address);
    return applySheet();
  });
  flow.check("the sheet applies", 200, gave);
  const seat = queryOne<{ guestId: string }>(
    DB_FILES.cire,
    `SELECT g.id AS guestId FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.wedding_id = ? AND g.first_name = ?`,
    emailsWeddingId,
    noAddress,
  );
  await flow.step(`${noAddress}'s reader follows an email's stop link`, async () => {
    await page.goto(
      cireGuestLink("unsubscribe", {
        weddingId: emailsWeddingId,
        guestId: seat?.guestId ?? "none",
        email: address,
        sentAtS: 0,
      }),
    );
    await page.getByRole("button", { name: "Stop these emails" }).click();
    await expect(page.getByRole("heading", { name: "Emails stopped" })).toBeVisible();
  });
  flow.check(`${noAddress}'s address is taken off`, "none", addressOf(noAddress)?.email ?? "none");

  const stoppedLine = await flow.step(
    `the guest list says ${noAddress}'s address was unsubscribed`,
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests`);
      const line = page.getByText("unsubscribed from wedding emails").locator("xpath=..");
      await expect(line).toContainText(noAddress);
      return (await line.innerText()).replace(/\s+/g, " ").trim();
    },
  );
  flow.check(
    `${noAddress}'s line on the guest list`,
    `${noAddress} ${household} unsubscribed from wedding emails`,
    stoppedLine,
  );

  const warned = await flow.step(
    `a sheet that gives ${address} back warns that the guest has to confirm`,
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
      await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
      await controls.upload(address);
      const warning = page.getByText("unsubscribed from this wedding's emails", { exact: false });
      await expect(warning).toBeVisible();
      return { warning: (await warning.innerText()).trim(), status: await applySheet() };
    },
  );
  flow.check(
    "the sheet's warning",
    "1 email address you are adding was unsubscribed from this wedding's emails. It is stored, but the guest has to confirm before any other wedding email goes to it.",
    warned.warning,
  );
  flow.check("the sheet applies", 200, warned.status);

  const heldLine = await flow.step(
    `the guest list says ${address} waits for the guest to confirm`,
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests`);
      const line = page.getByText(address).locator("xpath=..");
      await expect(line).toContainText("unsubscribed: the guest must confirm first");
      return (await line.innerText()).replace(/\s+/g, " ").trim();
    },
  );
  flow.check(
    `${noAddress}'s line on the guest list`,
    `${noAddress} ${household} unsubscribed: the guest must confirm first · ${address} · added by a host`,
    heldLine,
  );
}

function householdsInDb(): string {
  const row = queryOne<{ names: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(family_name) AS names FROM (
       SELECT family_name FROM families WHERE wedding_id = ? AND kind = 'guest' ORDER BY family_name)`,
    emailsWeddingId,
  );
  return row?.names ?? "";
}

async function revertSteps(
  flow: Flow,
  page: Page,
  controls: { apply: Locator; attestation: Locator },
): Promise<void> {
  const { household: addedHousehold, firstName: addedGuest } = CIRE_ORGANISER.emails.reverted;
  const importMode = page.getByRole("radio", { name: /Spreadsheet import/ });
  const history = page
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "Change history" }) });
  const addedRow = history.getByRole("listitem").filter({ hasText: "+1 guests, +1 families" });

  const added = await flow.step(
    `a sheet with no address column adds the ${addedHousehold} household`,
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${emailsWeddingId}/guests/edit`);
      await importMode.click();
      await page.getByLabel("guests.csv").setInputFiles({
        name: "guests.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          [
            "Family ID,Family Name,Guest First Name,Guest Last Name",
            `1,${household},${noAddress},${household}`,
            `1,${household},${guestsOwn.firstName},${household}`,
            `2,${addedHousehold},${addedGuest},${addedHousehold}`,
          ].join("\n"),
        ),
      });
      const previewed = page.waitForResponse(
        (r) => r.url() === `${EMAILS_CHANGES_API}/preview` && r.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const preview = (await previewed).status();
      await expect(controls.apply).toBeEnabled();
      const asksAttestation = await controls.attestation.count();
      const applied = page.waitForResponse(
        (r) => r.url() === `${EMAILS_CHANGES_API}/apply` && r.request().method() === "POST",
      );
      const reloaded = page.waitForEvent("load");
      await controls.apply.click();
      const status = (await applied).status();
      await reloaded;
      return { preview, asksAttestation, status };
    },
  );
  flow.check("the sheet previews", 200, added.preview);
  flow.check("a sheet that changes no address asks for no attestation", 0, added.asksAttestation);
  flow.check("the sheet applies", 200, added.status);
  flow.check(
    `the ${addedHousehold} household is added`,
    `${addedHousehold},${household}`,
    householdsInDb(),
  );

  const asked = await flow.step("revert the sheet from Change history", async () => {
    await importMode.click();
    const listed = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/list` && r.request().method() === "GET",
    );
    await history.locator(":scope > summary").click();
    await listed;
    await expect(addedRow).toContainText("Applied");
    let confirm = "";
    page.once("dialog", (prompt) => {
      confirm = prompt.message();
      void prompt.accept();
    });
    const reverted = page.waitForResponse(
      (r) => r.url() === `${EMAILS_CHANGES_API}/revert` && r.request().method() === "POST",
    );
    const reloaded = page.waitForEvent("load");
    await addedRow.getByRole("button", { name: "Revert" }).click();
    const status = (await reverted).status();
    await reloaded;
    return { confirm, status };
  });
  flow.check(
    "the confirm names the guest list alone",
    true,
    asked.confirm.startsWith(
      "Revert this change? Households, guests and their invitations are restored",
    ),
  );
  flow.check("cire-api reverts the sheet", 200, asked.status);
  flow.check(`the ${addedHousehold} household is gone`, household, householdsInDb());
  const guestsLeft = queryOne<{ names: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(first_name) AS names FROM (
       SELECT g.first_name FROM guests g JOIN families f ON f.id = g.family_id
        WHERE f.wedding_id = ? ORDER BY g.first_name)`,
    emailsWeddingId,
  );
  flow.check(
    `${addedGuest}'s row is gone`,
    `${noAddress},${guestsOwn.firstName}`,
    guestsLeft?.names ?? "",
  );
  const reverts = queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM imports WHERE wedding_id = ? AND status = 'reverted'",
    emailsWeddingId,
  );
  flow.check("one change is marked reverted", 1, reverts?.n ?? -1);
  const gusKept = addressOf(noAddress);
  flow.check(
    `${noAddress}'s address from the earlier sheet stays`,
    `${sheetAddresses.second} organiser_attested`,
    `${gusKept?.email ?? "none"} ${gusKept?.source ?? "none"}`,
  );

  await flow.step("the history marks the sheet reverted", async () => {
    await importMode.click();
    await history.locator(":scope > summary").click();
    await expect(addedRow).toContainText("Reverted");
    await expect(addedRow.getByRole("button", { name: "Revert" })).toHaveCount(0);
  });
}

const COPY = "Garden";

function plansInDb(): Record<string, { selected: number; seats: string }> {
  const row = queryOne<{ plans: string | null }>(
    DB_FILES.cire,
    `SELECT json_group_object(name, json_object('selected', selected, 'seats', seats)) AS plans
       FROM (
         SELECT p.name, p.selected,
                coalesce((SELECT group_concat(seat, ',') FROM (
                  SELECT a.guest_id || '@' || t.name || '#' || coalesce(a.seat, '-') AS seat
                    FROM seating_assignments a JOIN seating_tables t ON t.id = a.table_id
                   WHERE a.plan_id = p.id ORDER BY seat)), '') AS seats
           FROM seating_plans p WHERE p.event_id = ?
       )`,
    eventId,
  );
  return JSON.parse(row?.plans ?? "{}") as Record<string, { selected: number; seats: string }>;
}

const seats = (...rows: Array<[string, string, number | null]>) =>
  rows
    .map(([guestId, table, chair]) => `${guestId}@${table}#${chair ?? "-"}`)
    .toSorted()
    .join(",");

const ORIGINAL = seats(
  [ada.guestId, tables.one, 0],
  [bo.guestId, tables.one, 1],
  [cy.guestId, tables.two, 0],
);
const CHANGED = seats(
  [ada.guestId, tables.one, 0],
  [bo.guestId, tables.one, 1],
  [cy.guestId, tables.one, 2],
);
const LOWERED = seats([ada.guestId, tables.one, 0], [bo.guestId, tables.one, 1]);

const statusLine = (page: Page) => page.locator('[data-seating-part="status"]');

const FIRST_NAMES: Record<string, string> = {
  [ada.guestId]: "Ada",
  [bo.guestId]: "Bo",
  [cy.guestId]: "Cy",
  [di.guestId]: "Di",
};

function hallSeats(): string {
  const row = queryOne<{ seats: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(seat, ',') AS seats FROM (
       SELECT g.first_name || '@' || t.name || '#' || coalesce(a.seat, '-') AS seat
         FROM seating_assignments a
         JOIN seating_tables t ON t.id = a.table_id
         JOIN seating_plans p ON p.id = a.plan_id
         JOIN guests g ON g.id = a.guest_id
        WHERE p.wedding_id = ? AND p.name = ? ORDER BY seat)`,
    weddingId,
    hall.plan,
  );
  return row?.seats ?? "";
}

function hallTableRow(name: string) {
  return queryOne<{
    id: string;
    kind: string;
    capacity: number;
    x: number | null;
    y: number | null;
    rotation: number;
  }>(
    DB_FILES.cire,
    `SELECT t.id, t.kind, t.capacity, t.x_cm AS x, t.y_cm AS y, t.rotation
       FROM seating_tables t JOIN seating_plans p ON p.id = t.plan_id
      WHERE p.wedding_id = ? AND p.name = ? AND t.name = ?`,
    weddingId,
    hall.plan,
    name,
  );
}

const tableNameOf = (id: string | null | undefined) =>
  id
    ? (queryOne<{ name: string }>(DB_FILES.cire, "SELECT name FROM seating_tables WHERE id = ?", id)
        ?.name ?? "gone")
    : "none";

interface SeatEntry {
  guestId: string;
  tableId?: string | null;
  seat: number | null;
}

function describeWrite(response: Response): string {
  const request = response.request();
  const path = new URL(response.url()).pathname.replace(
    `/api/organiser/weddings/${weddingId}/seating`,
    "",
  );
  const body = request.postDataJSON() as {
    seats?: SeatEntry[];
    expect?: SeatEntry[];
    tableId?: string | null;
    seat?: number | null;
  } | null;
  const entry = (e: SeatEntry) =>
    `${FIRST_NAMES[e.guestId] ?? "?"}${e.tableId === undefined ? "" : `@${tableNameOf(e.tableId)}`}#${e.seat ?? "-"}`;
  const moves = body?.seats ?? body?.expect;
  const what = moves
    ? ` ${body?.expect ? "expect " : ""}${moves.map(entry).join(",")}`
    : body && "seat" in body
      ? ` ${tableNameOf(body.tableId)}#${body.seat ?? "-"}`
      : "";
  return `${request.method()} ${path} ${response.status()}${what}`;
}

async function seatingWrites(page: Page, act: () => Promise<void>): Promise<string> {
  const seen: Response[] = [];
  const onResponse = (r: Response) => {
    if (r.request().method() !== "GET" && r.url().startsWith(`${WEDDING_API}/seating/`)) {
      seen.push(r);
    }
  };
  page.on("response", onResponse);
  try {
    await act();
  } finally {
    page.off("response", onResponse);
  }
  return seen.map(describeWrite).join(" | ");
}

async function seatHallSteps(flow: Flow, page: Page): Promise<void> {
  const plan = page.getByRole("group", { name: `Floor plan, ${hall.plan}` });
  const table = (name: string) => plan.getByRole("button", { name: new RegExp(`^${name},`) });
  const chair = (tableId: string, seat: number) =>
    page.locator(`[data-chairs="${tableId}"] > [data-seat="${seat}"]`);
  const notSeatedRow = (name: string) =>
    page.getByRole("region", { name: "Not seated" }).locator("li", { hasText: name });
  const history = page.getByRole("group", { name: "History" });
  const status = statusLine(page);
  const settled = async (words: string | RegExp) => {
    await expect(status).toHaveText(words);
    return ((await status.textContent()) ?? "").trim();
  };
  const dragTo = async (from: Locator, to: Locator) => {
    const a = (await from.boundingBox())!;
    const b = (await to.boundingBox())!;
    const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let step = 1; step <= 10; step++) {
      await page.mouse.move(
        start.x + ((end.x - start.x) * step) / 10,
        start.y + ((end.y - start.y) * step) / 10,
      );
    }
    await page.mouse.up();
  };

  const viewport = page.viewportSize();
  const ids = await flow.step(
    `write ${di.name} and a one-chair ${hall.nook} into ${hall.plan}`,
    async () => {
      const now = Date.now();
      writeRow(
        DB_FILES.cire,
        `INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at)
         VALUES (?, ?, 'Di', 'Charlie', 3, ?, ?)`,
        di.guestId,
        di.household,
        now,
        now,
      );
      writeRow(
        DB_FILES.cire,
        "INSERT INTO guest_events (guest_id, event_id) VALUES (?, ?)",
        di.guestId,
        eventId,
      );
      writeRow(
        DB_FILES.cire,
        `INSERT INTO seating_tables
           (id, wedding_id, event_id, plan_id, name, kind, capacity, sort_order, x_cm, y_cm,
            created_at, updated_at)
         SELECT 'stb_e2e_seating_hall_nook', p.wedding_id, p.event_id, p.id, ?, 'round', 1, 9,
                150, 680, ?, ?
           FROM seating_plans p WHERE p.wedding_id = ? AND p.name = ?`,
        hall.nook,
        now,
        now,
        weddingId,
        hall.plan,
      );
      await page.setViewportSize({ width: 1280, height: 1000 });
      await page.reload();
      await expect(page.getByLabel("Plan", { exact: true })).toBeVisible();
      await openPlan(page, hall.plan);
      await expect(table(hall.nook)).toBeVisible();
      await expect(page.getByRole("radio", { name: "Seat guests" })).toBeChecked();
      return {
        long: (await table(hall.long).getAttribute("data-table"))!,
        round: (await table(hall.round).getAttribute("data-table"))!,
      };
    },
  );

  const adaSeated = await flow.step(
    `drag ${ada.name} onto ${hall.long}'s third chair`,
    async () => {
      const writes = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith(`/guests/${ada.guestId}`),
        );
        await dragTo(notSeatedRow(ada.name).locator("[data-drag-handle]"), chair(ids.long, 2));
        await saved;
        await settled(`Seated ${ada.name} at ${hall.long}, seat 3.`);
      });
      return { writes, offers: await page.locator("[data-aside-offer]").count() };
    },
  );
  flow.check(
    `one write seats ${ada.name} in the chair she was dropped on`,
    `PUT /plans/spl_e2e_seating_hall/guests/${ada.guestId} 200 ${hall.long}#2`,
    adaSeated.writes,
  );
  flow.check(`${ada.name}'s row names that chair`, `Ada@${hall.long}#2`, hallSeats());
  flow.check(`no offer: ${bo.name}, ${ada.name}'s household, declined`, 0, adaSeated.offers);

  const offered = await flow.step(
    `drag ${cy.name} onto ${hall.round}'s second chair, and take the offer beside him`,
    async () => {
      const dropped = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith(`/guests/${cy.guestId}`),
        );
        await dragTo(notSeatedRow(cy.name).locator("[data-drag-handle]"), chair(ids.round, 1));
        await saved;
        await settled(new RegExp(`^Seated ${cy.name} at ${hall.round}, seat 2\\.`));
      });
      const offer = page.locator("[data-aside-offer]").getByRole("button", {
        name: "Seat Di beside Cy",
        exact: true,
      });
      await expect(offer).toBeVisible();
      const spoken = await settled(/\?$/);
      const taken = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await offer.click();
        await saved;
        await settled(`Seated ${di.name} at ${hall.round}, seat 3.`);
      });
      return { dropped, spoken, taken, left: await page.locator("[data-aside-offer]").count() };
    },
  );
  flow.check(
    `one write seats ${cy.name} in his chair`,
    `PUT /plans/spl_e2e_seating_hall/guests/${cy.guestId} 200 ${hall.round}#1`,
    offered.dropped,
  );
  flow.check(
    "the status line asks the offer's question, for a screen reader",
    `Seated ${cy.name} at ${hall.round}, seat 2. Seat Di beside Cy?`,
    offered.spoken,
  );
  flow.check(
    `taking the offer seats ${di.name} beside him in one batch`,
    `PUT /plans/spl_e2e_seating_hall/seats 200 Di@${hall.round}#2`,
    offered.taken,
  );
  flow.check("the offer goes once taken", 0, offered.left);
  flow.check(
    `${cy.name} and ${di.name} sit side by side`,
    `Ada@${hall.long}#2,Cy@${hall.round}#1,Di@${hall.round}#2`,
    hallSeats(),
  );

  const undone = await flow.step("undo both seats", async () => {
    const words: string[] = [];
    const writes = await seatingWrites(page, async () => {
      for (const who of [di.name, cy.name]) {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await history.getByRole("button", { name: "Undo" }).click();
        await saved;
        words.push(await settled(new RegExp(`^Undone: Seated ${who}`)));
      }
    });
    return { writes, words: words.join(" | ") };
  });
  flow.check(
    "each undo is one guarded batch",
    [
      `PUT /plans/spl_e2e_seating_hall/seats 200 Di@none#-`,
      `PUT /plans/spl_e2e_seating_hall/seats 200 Cy@none#-`,
    ].join(" | "),
    undone.writes,
  );
  flow.check(
    "each undo says what it took back",
    [
      `Undone: Seated ${di.name} at ${hall.round}, seat 3.`,
      `Undone: Seated ${cy.name} at ${hall.round}, seat 2.`,
    ].join(" | "),
    undone.words,
  );
  flow.check("only Ada is seated again", `Ada@${hall.long}#2`, hallSeats());

  const together = await flow.step(
    `pick the Charlie household and seat both together from ${hall.round}'s first chair`,
    async () => {
      await page.getByRole("button", { name: "Seat 2 together: Charlie", exact: true }).click();
      const banner = page.locator("[data-pick-banner]");
      await expect(banner).toBeVisible();
      const round = table(hall.round);
      await expect(round).toHaveAttribute("data-fits", "2");
      const nook = table(hall.nook);
      await expect(nook).toHaveAttribute("data-dimmed", "");
      const suggested = (
        await banner.locator("[data-suggested-tables] button").evaluateAll((buttons) =>
          buttons.map((b) =>
            [...b.childNodes]
              .map((n) => n.textContent?.trim() ?? "")
              .filter(Boolean)
              .join(" "),
          ),
        )
      ).join(" | ");
      const nookLabel = (await nook.getAttribute("aria-label")) ?? "";
      await banner.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await chair(ids.round, 0).hover();
      const previewed = page.locator(`[data-chairs="${ids.round}"] > [data-preview]`);
      await expect(previewed).toHaveCount(2);
      const preview = (
        await previewed.evaluateAll((els) => els.map((el) => el.getAttribute("data-seat")))
      ).join(",");
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, "cire-seating--together-preview.png"),
        animations: "disabled",
      });
      const writes = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await chair(ids.round, 0).click();
        await saved;
        await settled(`Seated ${cy.name} and ${di.name} at ${hall.round}.`);
      });
      await expect(banner).toBeHidden();
      return { suggested, nookLabel, preview, writes };
    },
  );
  flow.check(
    "the pick banner suggests the tables that fit the two, tightest first",
    `${hall.top} fits 2 | ${hall.round} fits 2 | ${hall.long} fits 2`,
    together.suggested,
  );
  flow.check(
    `${hall.nook}, one chair, cannot seat the two together`,
    `${hall.nook}, round, 0 of 1 seated, cannot seat 2 together`,
    together.nookLabel,
  );
  flow.check("the floor previews the two chairs they would take", "0,1", together.preview);
  flow.check(
    "one batch seats the household from the chosen chair",
    `PUT /plans/spl_e2e_seating_hall/seats 200 Cy@${hall.round}#0,Di@${hall.round}#1`,
    together.writes,
  );
  flow.check(
    "the household sits in the chairs the preview showed",
    `Ada@${hall.long}#2,Cy@${hall.round}#0,Di@${hall.round}#1`,
    hallSeats(),
  );

  const replayed = await flow.step("undo the household's seating, and redo it", async () => {
    const rows: string[] = [];
    const words: string[] = [];
    const writes = await seatingWrites(page, async () => {
      for (const [button, said] of [
        ["Undo", "Undone"],
        ["Redo", "Redone"],
      ] as const) {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await history.getByRole("button", { name: button }).click();
        await saved;
        words.push(await settled(`${said}: Seated ${cy.name} and ${di.name} at ${hall.round}.`));
        rows.push(hallSeats());
      }
    });
    return { writes, words: words.join(" | "), rows: rows.join(" | ") };
  });
  flow.check(
    "undo and redo each send one batch for the household",
    [
      `PUT /plans/spl_e2e_seating_hall/seats 200 Cy@none#-,Di@none#-`,
      `PUT /plans/spl_e2e_seating_hall/seats 200 Cy@${hall.round}#0,Di@${hall.round}#1`,
    ].join(" | "),
    replayed.writes,
  );
  flow.check(
    "undo takes both off, redo seats both again",
    `Ada@${hall.long}#2 | Ada@${hall.long}#2,Cy@${hall.round}#0,Di@${hall.round}#1`,
    replayed.rows,
  );

  const swapped = await flow.step(
    `swap ${ada.name} and ${cy.name} from the keyboard, then undo it with the keys`,
    async () => {
      await table(hall.long).focus();
      await page.keyboard.press("Enter");
      await expect(chair(ids.long, 0)).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      const adaChair = chair(ids.long, 2);
      await expect(adaChair).toBeFocused();
      const label = (await adaChair.getAttribute("aria-label")) ?? "";
      await page.keyboard.press("Enter");
      const move = page.getByRole("button", { name: "Move", exact: true });
      await expect(move).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-pick-banner]")).toBeVisible();
      await table(hall.round).focus();
      await page.keyboard.press("Enter");
      await expect(chair(ids.round, 0)).toBeFocused();
      const swap = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await page.keyboard.press("Enter");
        await saved;
        await settled(`Swapped ${ada.name} and ${cy.name}.`);
      });
      const after = hallSeats();
      const back = await seatingWrites(page, async () => {
        const saved = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.url().endsWith("/seats"),
        );
        await page.keyboard.press("Control+z");
        await saved;
        await settled(`Undone: Swapped ${ada.name} and ${cy.name}.`);
      });
      return { label, swap, after, back };
    },
  );
  flow.check(`${ada.name}'s chair, in words`, `Seat 3, ${ada.name}`, swapped.label);
  flow.check(
    "the swap is one batch",
    `PUT /plans/spl_e2e_seating_hall/seats 200 Ada@${hall.round}#0,Cy@${hall.long}#2`,
    swapped.swap,
  );
  flow.check(
    "the two traded chairs",
    `Ada@${hall.round}#0,Cy@${hall.long}#2,Di@${hall.round}#1`,
    swapped.after,
  );
  flow.check(
    "Ctrl+Z takes the swap back in one batch",
    `PUT /plans/spl_e2e_seating_hall/seats 200 Ada@${hall.long}#2,Cy@${hall.round}#0`,
    swapped.back,
  );
  flow.check(
    "each is back in the chair before",
    `Ada@${hall.long}#2,Cy@${hall.round}#0,Di@${hall.round}#1`,
    hallSeats(),
  );

  const before = hallTableRow(hall.round)!;
  const restored = await flow.step(
    `delete ${hall.round} with the household at it, and undo`,
    async () => {
      await page.getByRole("radio", { name: "Arrange room" }).click();
      await expect(page.locator("[data-arrange-bar]")).toBeVisible();
      await table(hall.round).click();
      await page.keyboard.press("Delete");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const asked = ((await dialog.getByText(/back to Not seated/).textContent()) ?? "").trim();
      const deleted = await seatingWrites(page, async () => {
        const gone = page.waitForResponse(
          (r) => r.request().method() === "DELETE" && r.url().includes("/seating/tables/"),
        );
        await dialog.getByRole("button", { name: "Delete", exact: true }).click();
        await gone;
        await settled(new RegExp(`^Deleted ${hall.round}\\.`));
      });
      const seatsGone = hallSeats();
      const back = await seatingWrites(page, async () => {
        const posted = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/tables"),
        );
        await history.getByRole("button", { name: "Undo" }).click();
        await posted;
        await settled(new RegExp(`^Undone: Deleted ${hall.round}\\.`));
      });
      await page.getByRole("radio", { name: "Seat guests" }).click();
      return { asked, deleted, seatsGone, back };
    },
  );
  const after = hallTableRow(hall.round)!;
  flow.check(
    "the dialog says Undo brings them back",
    "Its 2 guests go back to Not seated. Undo brings the table back, with them in their seats.",
    restored.asked,
  );
  flow.check(
    "the delete names the guests it expects at the table",
    `DELETE /tables/${before.id} 200 expect Cy#0,Di#1`,
    restored.deleted,
  );
  flow.check("the table goes, and its guests with it", `Ada@${hall.long}#2`, restored.seatsGone);
  flow.check(
    "undo puts the table back with its guests, in one request",
    "POST /plans/spl_e2e_seating_hall/tables 200 Cy#0,Di#1",
    restored.back,
  );
  flow.check(
    `${hall.round} is back where it stood, as it was, under a new id`,
    `${before.kind} ${before.capacity} at ${before.x},${before.y} ${before.rotation}° new id`,
    `${after.kind} ${after.capacity} at ${after.x},${after.y} ${after.rotation}° ${after.id === before.id ? "same id" : "new id"}`,
  );
  flow.check(
    "the household is back in its chairs",
    `Ada@${hall.long}#2,Cy@${hall.round}#0,Di@${hall.round}#1`,
    hallSeats(),
  );

  const held = await flow.step("reload: the chairs hold", async () => {
    await page.reload();
    await expect(page.getByLabel("Plan", { exact: true })).toBeVisible();
    await openPlan(page, hall.plan);
    const round = table(hall.round);
    await round.click();
    await expect(round).toHaveAttribute("aria-pressed", "true");
    const restoredId = (await round.getAttribute("data-table"))!;
    const labels = await page
      .locator(`[data-chairs="${restoredId}"] > [data-seat]`)
      .evaluateAll((els) => els.slice(0, 3).map((el) => el.getAttribute("aria-label") ?? ""));
    const names = await plan.locator("[data-names] [data-name-label]").allTextContents();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-seating--seated.png"),
      animations: "disabled",
      fullPage: true,
    });
    return { labels: labels.join(" | "), names: names.join(" | ") };
  });
  if (viewport) await page.setViewportSize(viewport);
  flow.check(
    `${hall.round}'s chairs, in words, after a reload`,
    `Seat 1, ${cy.name} | Seat 2, ${di.name}, No reply | Seat 3, empty`,
    held.labels,
  );
  flow.check(
    "the rows still hold every chair",
    `Ada@${hall.long}#2,Cy@${hall.round}#0,Di@${hall.round}#1`,
    hallSeats(),
  );
  flow.check("first names beside the chairs", "Cy | Di", held.names);
}

const holdsFocus = (target: Locator) => target.evaluate((el) => el === document.activeElement);

async function notSeated(page: Page): Promise<string> {
  const names = await page
    .getByRole("region", { name: "Not seated" })
    .getByRole("button", { name: /^Seat / })
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? ""));
  return names.map((label) => label.replace(/^Seat /, "")).join(", ");
}

async function reviewLines(page: Page): Promise<string> {
  const notice = page.locator("section", { has: page.getByText(/^Needs review/) });
  if ((await notice.count()) === 0) return "";
  return (await notice.locator("li").allTextContents()).join(" | ");
}

async function openPlan(page: Page, name: string, selectedLabel = name): Promise<void> {
  const chart = page.waitForResponse(
    (r) =>
      r.request().method() === "GET" &&
      r.url().startsWith(`${WEDDING_API}/seating/events/${eventId}?plan=`),
  );
  await page.getByLabel("Plan", { exact: true }).selectOption({ label: selectedLabel });
  await chart;
}

async function venueFile(page: Page): Promise<string> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download seating CSV" }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8").split("\r\n").join("\n");
}

async function callApi<T>(page: Page, method: string, url: string, body?: object) {
  const { status, text } = await page.evaluate(
    async (call) => {
      const response = await fetch(call.url, {
        method: call.method,
        credentials: "include",
        headers: call.body ? { "Content-Type": "application/json" } : {},
        body: call.body,
      });
      return { status: response.status, text: await response.text() };
    },
    { method, url, body: body && JSON.stringify(body) },
  );
  return { status, json: () => JSON.parse(text) as T };
}

interface AskedQuestion {
  id: string;
  rev: number;
  options: { id: string }[];
}

interface AnswersView {
  meal: {
    attending: number;
    confirmed: { label: string; count: number }[];
    needsReview: { firstName: string; label: string }[];
    noChoice: { firstName: string }[];
  } | null;
}

const plusOneName = `${questions.plusOne.firstName} ${questions.plusOne.lastName}`;

async function readMeals(page: Page): Promise<string> {
  const { json } = await callApi<AnswersView>(
    page,
    "GET",
    `${WEDDING_API}/rsvp-answers?event=${eventId}`,
  );
  const { meal } = json();
  if (meal === null) return "no meal question";
  return [
    `${meal.attending} attending`,
    ...meal.confirmed.map((dish) => `${dish.label} ${dish.count}`),
    `needs review: ${meal.needsReview.map((g) => `${g.firstName} (${g.label})`).join(", ") || "none"}`,
    `no choice: ${meal.noChoice.map((g) => g.firstName).join(", ") || "none"}`,
  ].join(" | ");
}

const HOUSEHOLD_HEADING = "For your household";
const mealOptions = questions.meal.options.join(" | ");

async function rejectStorage(page: Page): Promise<void> {
  const prompt = page.getByRole("dialog", { name: "Privacy choices" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await prompt.getByRole("button", { name: "Reject all" }).click();
  await expect(prompt).toBeHidden();
}

function storedAnswers(): string {
  const row = queryOne<{ held: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(line, ' | ') AS held FROM (
       SELECT g.first_name || ': ' || o.label AS line
         FROM rsvp_answers a
         JOIN guests g ON g.id = a.guest_id
         JOIN families f ON f.id = g.family_id
         JOIN rsvp_question_options o ON o.id = a.option_id
        WHERE f.public_id = ?1 AND a.event_id = ?2
       UNION ALL
       SELECT 'household: ' || CASE h.bool_value WHEN 1 THEN 'yes' ELSE 'no' END
         FROM rsvp_household_answers h
         JOIN families f ON f.id = h.family_id
        WHERE f.public_id = ?1 AND h.event_id = ?2
        ORDER BY line)`,
    questions.householdCode,
    eventId,
  );
  return row?.held ?? "none";
}

function consentOnFile(): string {
  const row = queryOne<{ held: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(line, ' | ') AS held FROM (
       SELECT g.first_name || ': ' || coalesce(r.dietary_consent_version, 'none') AS line
         FROM rsvps r
         JOIN guests g ON g.id = r.guest_id
         JOIN families f ON f.id = g.family_id
        WHERE f.public_id = ? AND r.event_id = ?
        ORDER BY g.first_name)`,
    questions.householdCode,
    eventId,
  );
  return row?.held ?? "none";
}

async function answerSteps(flow: Flow, page: Page, context: BrowserContext) {
  const asked = await flow.step(
    "ask a meal and a household question on the Questions page, then reword both",
    async () => {
      const [lastDish, ...dishes] = questions.meal.options.toReversed();
      await openQuestions(page);
      await askQuestion(page, { prompt: "Dinner?", choices: dishes.toReversed() });
      await askQuestion(page, { prompt: "Bus?", kind: "Yes or no", who: "The household, once" });
      await rewordQuestion(page, "Dinner?", questions.meal.prompt, lastDish);
      await rewordQuestion(page, "Bus?", questions.bus.prompt);
      await shootPortal(page, "questions", page.getByRole("button", { name: "Add a question" }));
      const allowed = await callApi(page, "PUT", `${WEDDING_API}/guests/${ada.guestId}/plus-one`, {
        allowed: true,
      });
      expect(allowed.status).toBe(200);
      const read = await callApi<{ questions: AskedQuestion[] }>(
        page,
        "GET",
        `${WEDDING_API}/rsvp-questions?event=${eventId}`,
      );
      const [meal, bus] = read.json().questions;
      if (!meal || !bus) throw new Error("The page stored fewer than two questions.");
      return { meal, bus };
    },
  );
  const [lamb, barramundi] = asked.meal.options;
  const [lambWords, barramundiWords] = questions.meal.options;

  const guestContext = await context.browser()!.newContext();
  await claimFromOrganiserAddress(guestContext);
  const guestPage = await flow.newPage(guestContext);
  const guestForm = {
    for: (heading: string) => answersFor(guestPage.getByRole("dialog"), heading),
    meal: (name: string) => choicesFor(guestForm.for(name), questions.meal.prompt),
    bus: () => choicesFor(guestForm.for(HOUSEHOLD_HEADING), questions.bus.prompt),
    tick: () => consentBox(guestPage.getByRole("dialog")),
    held: async () =>
      [
        `${ada.name}: ${await chosenIn(guestForm.meal(ada.name))}`,
        `${bo.name}: ${await chosenIn(guestForm.meal(bo.name))}`,
        `${plusOneName}: ${await chosenIn(guestForm.meal(plusOneName))}`,
        `bus: ${await chosenIn(guestForm.bus())}`,
        (await guestForm.tick().isChecked()) ? "ticked" : "unticked",
      ].join(" | "),
  };

  const claimed = await flow.step(
    "open the invitation as the Alpha household, and answer as Ada",
    async () => {
      const claim = guestPage.waitForResponse(
        (r) => r.url() === `${ORIGINS.cireApi}/api/claim` && r.request().method() === "POST",
      );
      await guestPage.goto(
        `${ORIGINS.cireInvites}/cire/invite?slug=${slug}&code=${questions.householdCode}`,
      );
      const body = (await (await claim).json()) as {
        events: { id: string; questions?: { prompt: string }[] }[];
      };
      await rejectStorage(guestPage);
      await guestPage
        .getByRole("group", { name: "Who are you?" })
        .getByRole("button", { name: "Ada", exact: true })
        .click();
      await expect(guestPage.getByText("Answering as Ada")).toBeVisible();
      const shown = body.events.find((e) => e.id === eventId)?.questions ?? [];
      return shown.map((q) => q.prompt).join(" | ");
    },
  );
  flow.check(
    "the household's claim carries the couple's questions, in order",
    `${questions.meal.prompt} | ${questions.bus.prompt}`,
    claimed,
  );

  await flow.step("name Ada's plus-one on the page", async () => {
    await guestPage.getByLabel("First name").fill(questions.plusOne.firstName);
    await guestPage.getByLabel("Last name").fill(questions.plusOne.lastName);
    await guestPage.getByRole("button", { name: "Add guest" }).click();
    await expect(guestPage.getByText(plusOneName, { exact: true })).toBeVisible();
  });

  const asking = await flow.step("open the Reception's form, and say Pat is coming", async () => {
    const sheet = await openRsvpForm(guestPage, "Reception");
    await guestForm
      .for(plusOneName)
      .getByRole("button", { name: "Attending", exact: true })
      .click();
    const meal = guestForm.meal(plusOneName);
    await expect(meal).toBeVisible();
    await expect(guestForm.bus()).toBeVisible();
    const offered = await meal
      .getByRole("radio")
      .evaluateAll((radios) =>
        radios.map((radio) => radio.closest("label")?.textContent?.trim() ?? "").join(" | "),
      );
    await shootRsvpForm(guestPage, "questions-unanswered", guestForm.meal(ada.name));
    return { offered, boxes: await consentBox(sheet).count() };
  });
  flow.check("each dish is offered, in the couple's order", mealOptions, asking.offered);
  flow.check("a form holding nothing asks for no consent", 0, asking.boxes);

  const answered = await flow.step(
    "two lambs, Pat's barramundi and shellfish, yes to the bus, and one tick",
    async () => {
      const sheet = guestPage.getByRole("dialog");
      await guestForm.meal(ada.name).getByRole("radio", { name: lambWords }).check();
      await guestForm.meal(bo.name).getByRole("radio", { name: lambWords }).check();
      await guestForm.meal(plusOneName).getByRole("radio", { name: barramundiWords }).check();
      await guestForm
        .for(plusOneName)
        .locator("label")
        .filter({ has: guestPage.getByRole("checkbox", { name: "Shellfish", exact: true }) })
        .click();
      await guestForm.bus().getByRole("radio", { name: "Yes", exact: true }).check();
      const words = await wordsBeside(guestForm.tick());
      const boxes = await guestForm.tick().count();
      const opened = await guestForm.tick().isChecked();
      await guestForm.tick().check();
      await shootRsvpForm(guestPage, "questions-answered", guestForm.tick());
      return { words, boxes, opened, status: await saveRsvpForm(guestPage, sheet) };
    },
  );
  flow.check(
    "one box names everyone the answers are about",
    `1 ${questions.consentWords}`,
    `${answered.boxes} ${answered.words}`,
  );
  flow.check("the box opens unticked over a first answer", false, answered.opened);
  flow.check("the household's answers are saved", 200, answered.status);
  flow.check(
    "each answer is stored for the person it is about",
    `Ada: ${lambWords} | Bo: ${lambWords} | Pat: ${barramundiWords} | household: yes`,
    storedAnswers(),
  );
  flow.check(
    "each reply records the words its person agreed to",
    `Ada: ${questions.guestConsent} | Bo: ${questions.guestConsent} | Pat: ${questions.plusOneConsent}`,
    consentOnFile(),
  );

  const reloaded = await flow.step("reload the invitation and open the form again", async () => {
    await guestPage.reload();
    await openRsvpForm(guestPage, "Reception");
    await expect(guestForm.bus()).toBeVisible();
    return guestForm.held();
  });
  flow.check(
    "the answers come back chosen, and the box ticked",
    `${ada.name}: ${lambWords} | ${bo.name}: ${lambWords} | ${plusOneName}: ${barramundiWords} | bus: Yes | ticked`,
    reloaded,
  );

  const before = await flow.step("read the meals as the organiser", () => readMeals(page));
  flow.check(
    "each guest's meal counts, the plus-one's too, and Cy has not chosen",
    "4 attending | Slow-roast lamb 2 | Barramundi 1 | Pumpkin pie 0 | needs review: none | no choice: Cy",
    before,
  );

  const withoutBus = await flow.step("clear the bus answer and save", async () => {
    const sheet = guestPage.getByRole("dialog");
    await guestForm
      .for(HOUSEHOLD_HEADING)
      .getByRole("button", { name: /^Clear/ })
      .click();
    return saveRsvpForm(guestPage, sheet);
  });
  flow.check("the cleared answer is saved", 200, withoutBus);
  flow.check(
    "only the cleared answer is gone",
    `Ada: ${lambWords} | Bo: ${lambWords} | Pat: ${barramundiWords}`,
    storedAnswers(),
  );

  const renaming = await flow.step("ask to change Pat's name, and think again", async () => {
    await guestPage.getByRole("button", { name: "Change name" }).click();
    const warning = guestPage.getByText("Changing the name clears");
    await expect(warning).toBeVisible();
    const words = (await warning.textContent())?.trim() ?? "";
    await guestPage.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(warning).toBeHidden();
    return words;
  });
  flow.check(
    "a new name says what it clears",
    `Changing the name clears the dietary requirements, meal choice and answers you gave for ${questions.plusOne.firstName}.`,
    renaming,
  );

  const busYesAndBoNo = async () => {
    await guestForm.bus().getByRole("radio", { name: "Yes", exact: true }).check();
    await guestForm
      .for(bo.name)
      .getByRole("button", { name: "Not attending", exact: true })
      .click();
  };

  const declined = await flow.step("answer the bus again, and decline for Bo", async () => {
    const sheet = await openRsvpForm(guestPage, "Reception");
    const opened = await guestForm.tick().isChecked();
    await busYesAndBoNo();
    const asksAgain = !(await guestForm.tick().isChecked());
    await guestForm.tick().check();
    const warning = guestForm.for(bo.name).getByText("Saving this reply removes");
    await expect(warning).toBeVisible();
    await expect(guestForm.meal(bo.name)).toBeHidden();
    await shootRsvpForm(guestPage, "answers-removed-by-a-no", warning);
    const words = (await warning.textContent())?.trim() ?? "";
    return { words, opened, asksAgain, status: await saveRsvpForm(guestPage, sheet) };
  });
  flow.check("the box opens ticked over answers already agreed to", true, declined.opened);
  flow.check("a new answer unticks it", true, declined.asksAgain);
  flow.check(
    "a no says what it removes",
    "Saving this reply removes Bo's meal choice and answers.",
    declined.words,
  );
  flow.check("Bo's no is saved", 200, declined.status);
  flow.check(
    "Bo's answer goes with the no, and nobody else's",
    `Ada: ${lambWords} | Pat: ${barramundiWords} | household: yes`,
    storedAnswers(),
  );

  const twoPhones = await flow.step(
    "another phone says Bo is coming, and this page, still showing his no, clears the bus answer",
    async () => {
      const other = await callApi(guestPage, "POST", `${ORIGINS.cireApi}/api/rsvp`, {
        memberGuestId: ada.guestId,
        consentVersion: questions.guestConsent,
        rsvps: [{ guestId: bo.guestId, eventId, status: "attending", dietaryConsent: true }],
        answers: [
          {
            questionId: asked.meal.id,
            guestId: bo.guestId,
            rev: asked.meal.rev,
            optionId: lamb?.id,
          },
        ],
      });
      const sheet = await openRsvpForm(guestPage, "Reception");
      const boSays = (words: string) =>
        guestForm.for(bo.name).getByRole("button", { name: words, exact: true, pressed: true });
      await expect(boSays("Not attending")).toBeVisible();
      await guestForm
        .for(HOUSEHOLD_HEADING)
        .getByRole("button", { name: /^Clear/ })
        .click();
      await sheet.getByRole("button", { name: "Save", exact: true }).click();
      const told = sheet.getByRole("alert");
      await expect(told).toBeVisible();
      await expect(boSays("Attending")).toBeVisible();
      await shootRsvpForm(guestPage, "changed-on-another-phone", told);
      const chosen = await chosenIn(guestForm.meal(bo.name));
      return { other: other.status, told: (await told.textContent()) ?? "", chosen };
    },
  );
  flow.check("the other phone's save lands", 200, twoPhones.other);
  flow.check(
    "the page says what changed, and stays open",
    "Error: Bo's reply was changed to Attending while this page was open. Please check it.",
    twoPhones.told,
  );
  flow.check("it shows the meal Bo chose", lambWords, twoPhones.chosen);
  flow.check(
    "Bo's reply and meal stay as the other phone left them",
    `Ada: ${lambWords} | Bo: ${lambWords} | Pat: ${barramundiWords}`,
    storedAnswers(),
  );

  const declinedAgain = await flow.step("decline for Bo again, seeing his yes", async () => {
    await busYesAndBoNo();
    await guestForm.tick().check();
    return saveRsvpForm(guestPage, guestPage.getByRole("dialog"));
  });
  flow.check("the second no is saved", 200, declinedAgain);
  flow.check(
    "the answers are back to where they were",
    `Ada: ${lambWords} | Pat: ${barramundiWords} | household: yes`,
    storedAnswers(),
  );

  const changed = await flow.step(
    "take the barramundi off the menu, and give the preview household a meal",
    async () => {
      await page.reload();
      await openQuestions(page);
      await page.getByRole("button", { name: `Edit “${questions.meal.prompt}”` }).click();
      const menu = page.getByRole("form", { name: `Edit “${questions.meal.prompt}”` });
      const dish = menu.getByRole("listitem").filter({ hasText: barramundiWords });
      const held = (await dish.getByText("chose this").textContent()) ?? "";
      const retiring = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url() ===
            `${WEDDING_API}/rsvp-questions/${asked.meal.id}/options/${barramundi?.id}/retired`,
      );
      await dish.getByRole("button", { name: `Retire choice “${barramundiWords}”` }).click();
      const retired = (await retiring).status();
      await expect(dish.getByText("No longer offered")).toBeVisible();
      await shootPortal(page, "questions-retired-choice", dish);
      const minted = await callApi<{ publicId: string }>(
        page,
        "POST",
        `${WEDDING_API}/preview-code`,
      );
      const preview = queryOne<{ id: string }>(
        DB_FILES.cire,
        "SELECT g.id AS id FROM guests g JOIN families f ON f.id = g.family_id WHERE f.wedding_id = ? AND f.kind = 'host'",
        weddingId,
      );
      writeRow(
        DB_FILES.cire,
        "INSERT INTO rsvps (id, guest_id, event_id, status, dietary, dietary_consent_at, dietary_consent_version, created_at) VALUES ('rsvp_e2e_preview', ?, ?, 'attending', 'Preview note', 0, ?, 0)",
        preview?.id ?? "missing",
        eventId,
        questions.guestConsent,
      );
      writeRow(
        DB_FILES.cire,
        "INSERT INTO rsvp_answers (question_id, event_id, guest_id, option_id, answered_by, updated_at) VALUES (?, ?, ?, ?, 'guest', 0)",
        asked.meal.id,
        eventId,
        preview?.id ?? "missing",
        lamb?.id ?? "missing",
      );
      return { held, statuses: `${retired} ${minted.status}`, code: minted.json().publicId };
    },
  );
  flow.check("retired and previewed", "200 200", changed.statuses);
  flow.check("the page says how many chose the dish", "1 answer chose this", changed.held);

  const after = await flow.step("read the meals again", () => readMeals(page));
  flow.check(
    "Bo's meal leaves the count, the plus-one's needs another choice, the preview household adds nothing",
    "3 attending | Slow-roast lamb 1 | Pumpkin pie 0 | needs review: Pat (Barramundi) | no choice: Cy",
    after,
  );

  const offMenu = await flow.step("reload: the form says Pat's dish is gone", async () => {
    await guestPage.reload();
    await openRsvpForm(guestPage, "Reception");
    const notice = guestForm.for(plusOneName).getByText("no longer on offer");
    await expect(notice).toBeVisible();
    await shootRsvpForm(guestPage, "choice-no-longer-offered", notice);
    return `${(await notice.textContent())?.trim()} Chosen: ${await chosenIn(guestForm.meal(plusOneName))}`;
  });
  flow.check(
    "a dish taken off the menu asks for another, with none chosen",
    `${barramundiWords} is no longer on offer. Please choose again. Chosen: none`,
    offMenu,
  );

  const previewed = await flow.step("open the couple's preview, and its form", async () => {
    const previewContext = await context.browser()!.newContext();
    await claimFromOrganiserAddress(previewContext);
    const previewPage = await flow.newPage(previewContext);
    await previewPage.goto(
      `${ORIGINS.cireInvites}/cire/invite?slug=${slug}&code=${encodeURIComponent(changed.code)}`,
    );
    await expect(previewPage.getByText("Preview mode. Every event is shown")).toBeVisible();
    await rejectStorage(previewPage);
    const sheet = await openRsvpForm(previewPage, "Reception");
    const prompts = sheet.getByRole("radiogroup");
    await expect(prompts).toHaveCount(2);
    await shootRsvpForm(previewPage, "host-preview", prompts.first());
    const names = await prompts.evaluateAll((groups) =>
      groups
        .map((group) => {
          const id = group.getAttribute("aria-labelledby") ?? "";
          return document.getElementById(id)?.textContent?.trim() ?? "missing";
        })
        .join(" | "),
    );
    await previewContext.close();
    return names;
  });
  flow.check(
    "the couple's preview asks what a guest is asked",
    `${questions.meal.prompt} | ${questions.bus.prompt}`,
    previewed,
  );

  const putBack = async () => {
    writeRow(DB_FILES.cire, "DELETE FROM rsvps WHERE id = ?", "rsvp_e2e_preview");
    writeRow(
      DB_FILES.cire,
      "DELETE FROM rsvp_answers WHERE guest_id = (SELECT g.id FROM guests g JOIN families f ON f.id = g.family_id WHERE f.wedding_id = ? AND f.kind = 'host')",
      weddingId,
    );
    const retire = ({ id }: AskedQuestion) =>
      callApi(page, "PUT", `${WEDDING_API}/rsvp-questions/${id}/retired`, { retired: true });
    const calls = [
      await retire(asked.meal),
      await retire(asked.bus),
      await callApi(guestPage, "DELETE", `${ORIGINS.cireApi}/api/plus-one/${ada.guestId}`),
      await callApi(guestPage, "POST", `${ORIGINS.cireApi}/api/rsvp`, {
        memberGuestId: ada.guestId,
        rsvps: [{ guestId: bo.guestId, eventId, status: "attending" }],
      }),
      await callApi(page, "PUT", `${WEDDING_API}/guests/${ada.guestId}/plus-one`, {
        allowed: false,
      }),
    ];
    await guestContext.close();
    return calls.map((call) => call.status).join(" ");
  };
  return { before, after, putBack };
}

const QUESTION_SHOTS = resolve(SCREENSHOT_DIR, "cire-rsvp-questions");

async function shootPortal(page: Page, view: string, target: Locator): Promise<void> {
  mkdirSync(QUESTION_SHOTS, { recursive: true });
  const before = page.viewportSize();
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await page.mouse.move(0, 0);
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(target).toBeInViewport();
    await page.screenshot({
      path: resolve(QUESTION_SHOTS, `portal-${view}-${size.width}.png`),
      animations: "disabled",
    });
  }
  if (before) await page.setViewportSize(before);
}

async function openQuestions(page: Page): Promise<void> {
  await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/questions/${eventId}`);
  await expect(page.getByRole("button", { name: "Add a question" })).toBeVisible({
    timeout: 60_000,
  });
}

const questionWrite = (page: Page, method: string) =>
  page.waitForResponse(
    (r) => r.request().method() === method && r.url().startsWith(`${WEDDING_API}/rsvp-questions`),
  );

interface NewQuestion {
  prompt: string;
  kind?: string;
  who?: string;
  choices?: readonly string[];
}

async function askQuestion(page: Page, ask: NewQuestion): Promise<void> {
  await page.getByRole("button", { name: "Add a question" }).click();
  const form = page.getByRole("form", { name: "Add a question for Reception" });
  if (ask.kind) await form.getByRole("radio", { name: ask.kind, exact: true }).check();
  if (ask.who) await form.getByRole("radio", { name: ask.who, exact: true }).check();
  await form.getByLabel("Question", { exact: true }).fill(ask.prompt);
  for (const [i, choice] of (ask.choices ?? []).entries()) {
    await form.getByLabel(`Choice ${i + 1}`, { exact: true }).fill(choice);
  }
  const added = questionWrite(page, "POST");
  await form.getByRole("button", { name: "Add question" }).click();
  expect((await added).status()).toBe(200);
  await expect(
    page
      .getByRole("list", { name: "Questions for Reception" })
      .getByText(ask.prompt, { exact: true }),
  ).toBeVisible();
}

async function rewordQuestion(
  page: Page,
  from: string,
  to: string,
  extraChoice?: string,
): Promise<void> {
  await page.getByRole("button", { name: `Edit “${from}”` }).click();
  const form = page.getByRole("form", { name: `Edit “${from}”` });
  await form.getByLabel("Question", { exact: true }).fill(to);
  if (extraChoice) await form.getByLabel("New choice").fill(extraChoice);
  const last = questionWrite(page, extraChoice ? "POST" : "PATCH");
  await form.getByRole("button", { name: "Save question" }).click();
  expect((await last).status()).toBe(200);
  await expect(page.getByRole("button", { name: `Edit “${to}”` })).toBeFocused();
}

function cyReply(): string {
  const row = queryOne<{ held: string | null }>(
    DB_FILES.cire,
    `SELECT r.status || ' | dietary: ' || coalesce(nullif(r.dietary, ''), 'none')
              || ' | consent: ' || coalesce(r.dietary_consent_version, 'none')
              || ' | meal: ' || coalesce((SELECT o.label || ' by ' || a.answered_by
                                            FROM rsvp_answers a
                                            JOIN rsvp_question_options o ON o.id = a.option_id
                                           WHERE a.guest_id = r.guest_id
                                             AND a.event_id = r.event_id), 'none') AS held
       FROM rsvps r WHERE r.guest_id = ? AND r.event_id = ?`,
    cy.guestId,
    eventId,
  );
  return row?.held ?? "no reply";
}

const mealCounts = async (page: Page, prompt: string): Promise<string> => {
  const counts = page.getByRole("region", { name: prompt }).locator("[data-count]");
  return (await counts.allTextContents()).join(" ");
};

async function answersPageSteps(flow: Flow, page: Page, archived: string): Promise<void> {
  const waiting = (name: string) => page.getByRole("list", { name, exact: true });
  const edit = page.getByRole("button", { name: `Edit reply for ${cy.name}` });

  const shown = await flow.step("open the Answers page for the reception", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/answers/${eventId}`);
    await expect(edit).toBeVisible({ timeout: 60_000 });
    await shootPortal(page, "answers", edit);
    const bus = page.getByRole("region", { name: questions.bus.prompt });
    await expect(bus.getByText("Yes", { exact: true })).toBeVisible();
    return mealCounts(page, questions.meal.prompt);
  });
  flow.check(
    "coming, each dish, choose again and no choice are the catering totals'",
    "3 1 0 1 1",
    shown,
  );

  const box = page.getByRole("searchbox", { name: /^Search/ });
  const found = await flow.step("search the plus-one", async () => {
    await box.fill(questions.plusOne.firstName);
    await expect(edit).toBeHidden();
    await expect(page.getByText("1 match.", { exact: true }).first()).toBeVisible();
    const names = await page.getByRole("tabpanel").getByRole("listitem").count();
    return `${names} name, counts ${await mealCounts(page, questions.meal.prompt)}`;
  });
  flow.check(
    "the search finds the plus-one alone, and moves no count",
    "1 name, counts 3 1 0 1 1",
    found,
  );

  const opened = await flow.step(`search ${ada.name}, who chose the lamb`, async () => {
    await box.fill(ada.name);
    const under = page.getByRole("list", { name: questions.meal.options[0], exact: true });
    await expect(under.getByText(ada.name)).toBeVisible();
    const names = await under.getByRole("listitem").count();
    await box.fill("");
    await expect(edit).toBeVisible();
    return names;
  });
  flow.check("the search opens the dish that holds her", 1, opened);

  const alone = await flow.step("show one question, then all of them", async () => {
    const select = page.getByRole("combobox", { name: "Question", exact: true });
    const regions = page.getByRole("tabpanel").getByRole("region");
    await select.selectOption({ label: questions.bus.prompt });
    await expect(edit).toBeHidden();
    const only = await regions.count();
    const bus = await page.getByRole("region", { name: questions.bus.prompt }).count();
    await select.selectOption({ label: "All questions" });
    await expect(edit).toBeVisible();
    return `${only} shown, ${bus} the bus`;
  });
  flow.check("the choice of question leaves that question alone", "1 shown, 1 the bus", alone);

  const pat = await flow.step("open the plus-one's reply from Choose again", async () => {
    const button = waiting("Choose again").getByRole("button", { name: /^Edit reply for/ });
    await button.click();
    const reply = page.getByRole("group", { name: `Reply for ${plusOneName}` });
    await reply.getByRole("combobox", { name: "Status" }).selectOption("maybe");
    await expect(reply.getByRole("button", { name: "Save reply" })).toBeVisible();
    const goes = await reply.getByText("household's answers go out of sight").count();
    await reply.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(button).toBeFocused();
    return goes;
  });
  flow.check("with the household coming, a maybe keeps its answers in sight", 0, pat);

  const asked = await flow.step(`open ${party.name}, which asks nothing`, async () => {
    await page.getByRole("tab", { name: party.name }).click();
    await page.getByRole("button", { name: "Go to Questions" }).click();
    await expect(page).toHaveURL(new RegExp(`/guests/questions/${party.id}$`));
    const chosen = page.getByRole("tab", { name: party.name });
    const landed = (await chosen.getAttribute("aria-selected")) === "true";
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/answers/${eventId}`);
    await expect(edit).toBeVisible();
    return landed;
  });
  flow.check("Go to Questions opens that event's Questions", true, asked);

  const list = await flow.step("download the catering list from the menu", async () => {
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /^Catering list/ }).click();
    const file = await download;
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { name: file.suggestedFilename(), body: Buffer.concat(chunks).toString("utf8") };
  });
  flow.check("the list is named for the wedding", `cire-catering-${slug}.csv`, list.name);
  flow.check("the list is the archive's catering file", archived, list.body);

  const back = await flow.step(`open ${cy.name}'s reply here, and leave it`, async () => {
    await edit.click();
    const reply = page.getByRole("group", { name: `Reply for ${cy.name}` });
    await expect(reply.getByRole("combobox", { name: "Status" })).toBeFocused();
    await reply.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reply).toBeHidden();
    await expect(edit).toBeFocused();
    return "focus is back on the button";
  });
  flow.check("cancelling gives focus back", "focus is back on the button", back);
}

async function recordSteps(flow: Flow, editor: Page, page: Page): Promise<void> {
  const { later, cyDietary, hostConsent } = questions;
  const [chicken] = later.options;

  await flow.step("ask another meal on the Questions page", async () => {
    await openQuestions(editor);
    await askQuestion(editor, { prompt: later.prompt, choices: later.options });
  });

  const openCy = async () => {
    await page.getByRole("button", { name: `Edit reply for ${cy.name}` }).click();
    const status = page.getByLabel("Status", { exact: true });
    await expect(status).toBeVisible();
    return status;
  };
  const save = page.getByRole("button", { name: "Save reply" });
  const saved = () =>
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url() === `${WEDDING_API}/guests/${cy.guestId}/rsvps/${eventId}`,
    );

  const recorded = await flow.step(`record ${cy.name}'s meal from the Answers page`, async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/answers/${eventId}`);
    await openCy();
    await page
      .getByRole("radiogroup", { name: later.prompt, exact: true })
      .getByRole("radio", { name: chicken, exact: true })
      .check();
    await page.getByLabel("Anything else").fill(cyDietary);
    const box = page.getByRole("checkbox", { name: /^I confirm the guest consented/ });
    const opened = await box.isChecked();
    await box.check();
    await shootPortal(page, "record-a-reply", box);
    const response = saved();
    await save.click();
    const status = (await response).status();
    await expect(save).toBeHidden();
    const chosen = page.getByRole("list", { name: "No choice yet" }).getByText(cy.name);
    await expect(chosen).toBeHidden();
    const counts = await mealCounts(page, later.prompt);
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/rsvps/${eventId}`);
    return `${opened ? "ticked" : "unticked"} ${status}, ${counts.split(" ")[1]} has the dish`;
  });
  flow.check(
    "the host's box opens unticked, the reply is saved, and the dish counts it",
    "unticked 200, 1 has the dish",
    recorded,
  );
  const onFile = `attending | dietary: ${cyDietary} | consent: ${hostConsent} | meal: ${chicken} by organiser`;
  flow.check("the meal is stored as the host's record, on their attestation", onFile, cyReply());

  const warned = await flow.step(`start a no for ${cy.name}, and think again`, async () => {
    await (await openCy()).selectOption("declined");
    await save.click();
    const dialog = page.getByRole("dialog", { name: "Record a no for Cy?" });
    await expect(dialog).toBeVisible();
    await shootPortal(page, "record-a-no", dialog);
    const words = (await dialog.getByText("Recording a no").textContent()) ?? "";
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    return words;
  });
  flow.check(
    "a no says what it deletes",
    "Recording a no for Cy deletes their dietary requirements and meal choice for Reception. This cannot be undone.",
    warned,
  );
  flow.check("cancelling deletes nothing", onFile, cyReply());

  const declined = await flow.step(`record the no for ${cy.name}`, async () => {
    await save.click();
    const response = saved();
    await page.getByRole("button", { name: "Record the no" }).click();
    const status = (await response).status();
    await expect(save).toBeHidden();
    return status;
  });
  flow.check("the no is saved", 200, declined);
  flow.check(
    "the no deletes the dietary need, the meal and the consent record",
    "declined | dietary: none | consent: none | meal: none",
    cyReply(),
  );
}

test("cire-seating", async ({ page, flow, context }) => {
  await signInToCireHost(flow, page);

  await guestEmailSteps(flow, page);

  const meals = await answerSteps(flow, page, context);

  const replies = await flow.newPage(context);
  const rsvps = await flow.step("download the RSVP sheet from the RSVPs page", async () => {
    await replies.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/guests/rsvps`);
    await expect(replies.getByRole("tablist", { name: "Events" })).toBeVisible({ timeout: 60_000 });
    const download = replies.waitForEvent("download");
    await replies.getByRole("button", { name: "Download RSVPs CSV" }).click();
    const file = await download;
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { name: file.suggestedFilename(), body: Buffer.concat(chunks).toString("utf8") };
  });
  flow.check("the RSVP sheet is named for the wedding", `cire-rsvps-${slug}.csv`, rsvps.name);
  flow.check(
    "the RSVP sheet holds every guest's reply to each event",
    [
      `Family Code,Family Name,Guest First Name,Guest Last Name,Reception,Reception Dietary,${party.name},${party.name} Dietary,Recorded By,Plus-one Of`,
      "TESTSEAT-ALP-0001,Alpha,Ada,Alpha,Attending,,No response,,Guest,",
      `TESTSEAT-ALP-0001,Alpha,${questions.plusOne.firstName},${questions.plusOne.lastName},Attending,Shellfish,No response,,Household,${ada.name}`,
      "TESTSEAT-ALP-0001,Alpha,Bo,Alpha,Not attending,,,,Guest,",
      "TESTSEAT-CHA-0002,Charlie,Cy,Charlie,Attending,,,,Guest,",
    ].join("\n"),
    rsvps.body.split("\r\n").join("\n"),
  );

  const archive = await flow.step("download the whole wedding from Settings → Export", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/settings/export`);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download wedding" }).click();
    const file = await download;
    await expect(page.getByRole("status", { name: "Wedding downloaded" })).toBeVisible();
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { name: file.suggestedFilename(), entries: unzipSync(Buffer.concat(chunks)) };
  });
  const folder = `cire-wedding-${slug}/`;
  const entry = (path: string) => archive.entries[`${folder}${path}`];
  const text = (path: string) => new TextDecoder().decode(entry(path) ?? new Uint8Array());
  flow.check("the archive is named for the wedding", `cire-wedding-${slug}.zip`, archive.name);
  flow.check(
    "the archive holds the wedding's files",
    [
      "README.txt",
      "wedding.csv",
      "guests.csv",
      "households.csv",
      "events.csv",
      "rsvps.csv",
      "rsvp-question-answers.csv",
      "catering.csv",
      "catering-totals.csv",
      "seating.csv",
      "seating-plans.csv",
      "registry.csv",
      "gifts.csv",
      "budget.csv",
      "tasks.csv",
      "run-sheet.csv",
      "vendors.csv",
      "invite.csv",
      "questions.csv",
      "for-import/events.csv",
      "for-import/guests.csv",
      "files/invite/hero.jpg",
      "manifest.json",
    ].join("\n"),
    Object.keys(archive.entries)
      .map((name) => name.slice(folder.length))
      .join("\n"),
  );
  flow.check(
    "the archive's RSVP sheet is the one the RSVPs page gives",
    rsvps.body,
    text("rsvps.csv"),
  );
  flow.check(
    "the archive's venue file seats the reception",
    [
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      `Reception,${tables.one},1,4,${ada.name},Alpha,Attending,Slow-roast lamb,,`,
      `Reception,${tables.one},2,4,${bo.name},Alpha,Declined,,,`,
      `Reception,${tables.two},1,4,${cy.name},Charlie,Attending,No choice,,`,
    ].join("\n"),
    text("seating.csv").split("\r\n").join("\n"),
  );
  const csv = (path: string) => text(path).split("\r\n").join("\n");
  await flow.step("keep the answers and catering files beside the results", async () => {
    const artifacts = resolve(ARTIFACT_DIR, "cire-rsvp-questions");
    mkdirSync(artifacts, { recursive: true });
    for (const name of ["rsvp-question-answers.csv", "catering.csv", "catering-totals.csv"]) {
      writeFileSync(resolve(artifacts, name), text(name));
    }
    const summary = JSON.stringify({ before: meals.before, after: meals.after }, null, 2);
    writeFileSync(resolve(artifacts, "meals.json"), `${summary}\n`);
  });
  flow.check(
    "the answers file holds the plus-one's, Ada's and the household's, and not Bo's",
    [
      "Event,Question,Question Retired,Household,Guest,Answer,Answered By",
      `Reception,${questions.meal.prompt},No,Alpha,${ada.name},Slow-roast lamb,Guest`,
      `Reception,${questions.meal.prompt},No,Alpha,${plusOneName},Barramundi (removed),Household`,
      `Reception,${questions.bus.prompt},No,Alpha,,Yes,Household`,
    ].join("\n"),
    csv("rsvp-question-answers.csv"),
  );
  flow.check(
    "the catering file lists who is coming, with each meal and the dietary need on file",
    [
      "Event,Table,Household,Guest,Meal,Dietary,Dietary Notes",
      `Reception,${tables.one},Alpha,${ada.name},Slow-roast lamb,,`,
      `Reception,,Alpha,${plusOneName},Barramundi (removed),Shellfish,`,
      `Reception,${tables.two},Charlie,${cy.name},No choice,,`,
    ].join("\n"),
    csv("catering.csv"),
  );
  flow.check(
    "the catering totals add up to the guests attending",
    [
      "Event,Status,Meal,Guests",
      "Reception,Attending,,3",
      "Reception,Confirmed,Slow-roast lamb,1",
      "Reception,Confirmed,Pumpkin pie,0",
      "Reception,Needs review,Barramundi (removed),1",
      "Reception,No choice,,1",
      `${party.name},Attending,,0`,
    ].join("\n"),
    csv("catering-totals.csv"),
  );
  await answersPageSteps(flow, page, text("catering.csv"));

  flow.check(
    "the archive's invite picture is the wedding's hero",
    true,
    Buffer.from(entry("files/invite/hero.jpg") ?? []).equals(
      readFileSync(
        resolve(import.meta.dirname, "../../../../cire/api/src/db/e2e-envelope-hero.jpg"),
      ),
    ),
  );
  const manifest = JSON.parse(text("manifest.json") || "{}") as {
    format?: string;
    version?: number;
    data?: { complete: boolean }[];
    files?: { status: string }[];
  };
  flow.check(
    "the archive's manifest names its format",
    "cire-wedding-archive 1",
    `${manifest.format ?? ""} ${manifest.version ?? ""}`,
  );
  flow.check(
    "the manifest calls every file whole and every picture included",
    "20 whole, 1 included",
    `${(manifest.data ?? []).filter((d) => d.complete).length} whole, ${
      (manifest.files ?? []).filter((f) => f.status === "included").length
    } included`,
  );

  flow.check(
    "both questions retired, the plus-one gone and Bo coming again",
    "200 200 200 200 200",
    await flow.step("retire the questions and put the household back", meals.putBack),
  );

  page.on("dialog", (dialog) => void dialog.accept());

  await flow.step("open the wedding's seating chart", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/seating`);
    await expect(page.getByRole("region", { name: tables.two })).toBeVisible();
  });
  flow.check(
    `the reception's plan in use seats ${cy.name}`,
    true,
    await page.getByRole("button", { name: `Move ${cy.name}` }).isVisible(),
  );
  flow.check("the after party has no plan yet", 0, partyPlans().length);

  const opened = await flow.step("open Seating from the sidebar, on a laptop", async () => {
    const modules = page.getByRole("navigation", { name: "Wedding modules" });
    await modules.getByRole("button", { name: /^Guests(,|$)/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/guests`));
    await modules.getByRole("button", { name: "Seating", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/seating/floor$`));
    await expect(page.getByRole("group", { name: `Floor plan, ${planName}` })).toBeVisible();
    const selected =
      (await page.getByRole("tab", { name: "Floor" }).getAttribute("aria-selected")) ?? "missing";
    await page.getByRole("tab", { name: "List" }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/seating$`));
    await expect(page.getByRole("region", { name: tables.two })).toBeVisible();
    return selected;
  });
  flow.check(
    "a laptop window opens Seating from the sidebar on Floor, and List is one tab away",
    "true",
    opened,
  );

  const added = await flow.step(`add ${party.table} at the ${party.name}`, async () => {
    const chart = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" && r.url() === `${WEDDING_API}/seating/events/${party.id}`,
    );
    await page.getByLabel("Event", { exact: true }).selectOption({ label: party.name });
    await chart;
    await page.getByLabel("Table name", { exact: true }).fill(party.table);
    await page.getByLabel("Seats", { exact: true }).fill("4");
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() === `${WEDDING_API}/seating/events/${party.id}/tables`,
    );
    await page.getByRole("button", { name: "Add table" }).click();
    const status = (await response).status();
    await expect(page.getByText(`${party.table} added.`)).toBeVisible();
    return status;
  });
  flow.check("table added", 200, added);
  const made = partyPlans();
  flow.check(
    "the first table made one plan, in use, holding it",
    JSON.stringify([{ name: planName, selected: 1, tables: party.table }]),
    JSON.stringify(
      made.map((plan) => ({ name: plan.name, selected: plan.selected, tables: plan.tables })),
    ),
  );
  flow.check("the plan written on the suite clock", true, onSuiteClock(made[0]?.created_at));

  const seated = await flow.step(`seat ${ada.name} at ${party.table}`, async () => {
    const response = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().endsWith(`/guests/${ada.guestId}`),
    );
    await page.getByRole("button", { name: `Seat ${ada.name}` }).click();
    await page.getByRole("menuitemradio", { name: new RegExp(`^${party.table}`) }).click();
    const status = (await response).status();
    await expect(statusLine(page)).toHaveText(`Seated ${ada.name} at ${party.table}, seat 1.`);
    return status;
  });
  flow.check("guest seated", 200, seated);
  flow.check(
    `${ada.name} sits in the after party's plan`,
    `${ada.guestId}@${party.table}`,
    partyPlans()[0]?.seats ?? "missing",
  );
  flow.check(
    `${ada.name}'s row names the chair she took`,
    "Seat 1",
    (await page
      .getByRole("region", { name: party.table })
      .locator("li", { hasText: ada.name })
      .locator("[data-chair]")
      .textContent()) ?? "none",
  );

  const before = await flow.step("download the venue file", () => venueFile(page));
  flow.check(
    "the venue file prints each event's plan in use",
    [
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      `Reception,${tables.one},1,4,${ada.name},Alpha,Attending,,,`,
      `Reception,${tables.one},2,4,${bo.name},Alpha,Attending,,,`,
      `Reception,${tables.two},1,4,${cy.name},Charlie,Attending,,,`,
      `${party.name},${party.table},1,4,${ada.name},Alpha,No reply,,,`,
    ].join("\n"),
    before,
  );

  await flow.step("open the reception's chart again", async () => {
    const chart = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        r.url().startsWith(`${WEDDING_API}/seating/events/${eventId}`),
    );
    await page.getByLabel("Event", { exact: true }).selectOption({ label: "Reception" });
    await chart;
    await expect(page.getByRole("region", { name: tables.two })).toBeVisible();
    await expect(page.getByLabel("Plan", { exact: true })).toHaveValue(planId);
  });
  flow.check(
    "the plan in use is named as such",
    true,
    await page.getByText("This plan is in use: the venue file prints it.").isVisible(),
  );

  const copied = await flow.step("duplicate the plan", async () => {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() === `${WEDDING_API}/seating/events/${eventId}/plans`,
    );
    const duplicate = page.getByRole("button", { name: "Duplicate" });
    await duplicate.focus();
    await page.keyboard.press("Enter");
    const status = (await response).status();
    await expect(
      page.getByText(`${planName} copy made from ${planName}.`, { exact: false }),
    ).toBeVisible();
    return { status, focused: await holdsFocus(duplicate) };
  });
  flow.check("plan duplicated", 200, copied.status);
  flow.check("Duplicate, pressed from the keyboard, keeps the focus", true, copied.focused);
  flow.check(
    "the copy holds the same seats under new tables",
    ORIGINAL,
    plansInDb()[`${planName} copy`]?.seats ?? "missing",
  );
  const copyRow = queryOne<{ created_at: number; tables: number }>(
    DB_FILES.cire,
    `SELECT p.created_at, (SELECT count(*) FROM seating_tables t WHERE t.plan_id = p.id) AS tables
       FROM seating_plans p WHERE p.event_id = ? AND p.name = ?`,
    eventId,
    `${planName} copy`,
  );
  flow.check("the copy has both tables", 2, copyRow?.tables ?? -1);
  flow.check("the copy written on the suite clock", true, onSuiteClock(copyRow?.created_at));

  const moved = await flow.step(`move ${cy.name} to ${tables.one} in the copy`, async () => {
    const response = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().endsWith(`/guests/${cy.guestId}`),
    );
    await page.getByRole("button", { name: `Move ${cy.name}` }).click();
    await page.getByRole("menuitemradio", { name: new RegExp(`^${tables.one}`) }).click();
    const status = (await response).status();
    await expect(statusLine(page)).toHaveText(`Moved ${cy.name} to ${tables.one}, seat 3.`);
    return status;
  });
  flow.check("seat moved in the copy", 200, moved);
  flow.check(
    "the copy's seats changed",
    CHANGED,
    plansInDb()[`${planName} copy`]?.seats ?? "missing",
  );
  flow.check(
    "the original plan's seats unchanged",
    ORIGINAL,
    plansInDb()[planName]?.seats ?? "missing",
  );

  const extra = await flow.step(`add ${tables.three} in the copy`, async () => {
    await page.getByLabel("Table name", { exact: true }).fill(tables.three);
    await page.getByLabel("Seats", { exact: true }).fill("4");
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().startsWith(`${WEDDING_API}/seating/plans/`) &&
        r.url().endsWith("/tables"),
    );
    await page.getByRole("button", { name: "Add table" }).click();
    const status = (await response).status();
    await expect(statusLine(page)).toHaveText(new RegExp(`^Added ${tables.three}\\.`));
    return status;
  });
  flow.check("table added in the copy", 200, extra);
  flow.check(
    "the copy stays on screen",
    `${planName} copy`,
    (await page.getByLabel("Plan", { exact: true }).locator("option:checked").textContent()) ??
      "none",
  );
  flow.check(
    "the copy holds the new table, and the original does not",
    "3,2",
    [`${planName} copy`, planName]
      .map(
        (name) =>
          queryOne<{ n: number }>(
            DB_FILES.cire,
            `SELECT count(*) AS n FROM seating_tables t JOIN seating_plans p ON p.id = t.plan_id
              WHERE p.event_id = ? AND p.name = ?`,
            eventId,
            name,
          )?.n ?? -1,
      )
      .join(","),
  );

  const renamed = await flow.step(`rename the copy ${COPY}`, async () => {
    await page.getByRole("button", { name: "Rename" }).focus();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Plan name");
    await expect(field).toBeFocused();
    const fieldFocused = await holdsFocus(field);
    await field.fill(COPY);
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" && r.url().startsWith(`${WEDDING_API}/seating/plans/`),
    );
    await page.keyboard.press("Enter");
    const status = (await response).status();
    await expect(page.getByText(`${planName} copy renamed ${COPY}.`)).toBeVisible();
    const rename = page.getByRole("button", { name: "Rename" });
    await expect(rename).toBeFocused();
    return { status, fieldFocused, renameFocused: await holdsFocus(rename) };
  });
  flow.check("copy renamed", 200, renamed.status);
  flow.check("Rename hands the focus to the name field", true, renamed.fieldFocused);
  flow.check("the saved rename hands the focus back to Rename", true, renamed.renameFocused);
  flow.check("the original plan still in use", 1, plansInDb()[planName]?.selected ?? -1);
  flow.check("the renamed copy not in use", 0, plansInDb()[COPY]?.selected ?? -1);

  const declined = await flow.step(`record ${bo.name}'s reply as declined`, async () =>
    page.evaluate(async (url) => {
      const response = await fetch(url, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "declined" }),
      });
      return response.status;
    }, `${WEDDING_API}/guests/${bo.guestId}/rsvps/${eventId}`),
  );
  flow.check("reply recorded", 200, declined);

  const review = `Seated, but declined (1): ${bo.name}`;
  await flow.step(`see ${bo.name} listed for review in ${COPY}`, async () => {
    await openPlan(page, planName, `${planName} (in use)`);
    await openPlan(page, COPY);
    await expect(page.getByText(review)).toBeVisible();
  });
  flow.check(`${COPY} lists the decline for review`, review, await reviewLines(page));
  await flow.step(`see ${bo.name} listed for review in ${planName}`, async () => {
    await openPlan(page, planName, `${planName} (in use)`);
    await expect(page.getByText(review)).toBeVisible();
  });
  flow.check(`${planName} lists the decline for review`, review, await reviewLines(page));
  flow.check(
    "no seat moved in the original plan",
    ORIGINAL,
    plansInDb()[planName]?.seats ?? "missing",
  );
  flow.check("no seat moved in the copy", CHANGED, plansInDb()[COPY]?.seats ?? "missing");

  const floorPlan = (name: string) => page.getByRole("group", { name: `Floor plan, ${name}` });
  const onFloor = (plan: Locator, name: string) =>
    plan.getByRole("button", { name: new RegExp(`^${name},`) });
  const floor = await flow.step(`see ${planName} on the floor`, async () => {
    await page.getByRole("tab", { name: "Floor" }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/seating/floor$`));
    const plan = floorPlan(planName);
    await expect(plan).toBeVisible();
    const one = onFloor(plan, tables.one);
    const drawn = await plan
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? ""));
    const placed = (await page.locator("[data-unplaced-line]").textContent()) ?? "";
    const problems = await page.locator("[data-spacing-problems]").count();
    await one.focus();
    await page.keyboard.press("Enter");
    const panel = page.locator("[data-floor-panel]");
    await expect(panel.getByRole("heading", { name: tables.one })).toBeVisible();
    const rows = (await panel.locator("li").allTextContents())
      .slice(0, 2)
      .map((row) => row.replace(/\s+/g, " ").trim());
    const names = await plan.locator("[data-names] [data-name-label]").allTextContents();
    const pressed = (await one.getAttribute("aria-pressed")) ?? "missing";
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-seating--floor.png"),
      animations: "disabled",
      fullPage: true,
    });
    await page.reload();
    await expect(floorPlan(planName)).toBeVisible();
    const kept =
      (await page.getByRole("tab", { name: "Floor" }).getAttribute("aria-selected")) ?? "missing";
    return { drawn, placed, problems, rows, names, pressed, kept };
  });
  flow.check(
    "the floor draws both tables, each named by its fill",
    [`${tables.one}, round, 2 of 4 seated, 1 declined`, `${tables.two}, round, 1 of 4 seated`].join(
      " | ",
    ),
    floor.drawn.join(" | "),
  );
  flow.check(
    "neither table has a place yet, so both are drawn where they fit",
    "2 tables are not placed yet: shown where they fit. List shows every table and who sits at it.",
    floor.placed,
  );
  flow.check("tables drawn where they fit raise no spacing problem", 0, floor.problems);
  flow.check(`Enter selects ${tables.one}`, "true", floor.pressed);
  flow.check(
    `${tables.one}'s chairs, in words`,
    [`Seat 1 ${ada.name}`, `Seat 2 ${bo.name} Declined`].join(" | "),
    floor.rows.join(" | "),
  );
  flow.check(`${tables.one}'s first names beside its chairs`, "Ada | Bo", floor.names.join(" | "));
  flow.check("a reload keeps the floor", "true", floor.kept);

  const real = await flow.step(`see ${hall.plan}, a real room, on the floor`, async () => {
    await openPlan(page, hall.plan);
    const plan = floorPlan(hall.plan);
    await expect(plan).toBeVisible();
    const at = async (name: string) => {
      const box = (await onFloor(plan, name)
        .locator(":scope > rect, :scope > circle")
        .nth(1)
        .boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const [long, round, top] = [await at(hall.long), await at(hall.round), await at(hall.top)];
    const drawnAs = async (name: string) =>
      (await plan.getByRole("img", { name, exact: true }).locator(":scope > rect").boundingBox())!;
    const dance = await drawnAs(hall.dance);
    const doors = await drawnAs(hall.doors);
    const doorsWord = (await plan
      .getByRole("img", { name: hall.doors, exact: true })
      .locator("text")
      .boundingBox())!;
    const danceRatio = dance.width / dance.height;
    const walls = (await plan.locator("[data-room]").boundingBox())!;
    const problems = page.locator("[data-spacing-problems]");
    const heading = (await problems.getByRole("heading").textContent()) ?? "";
    const lines = await problems.locator("li").allTextContents();
    const room = (await page.locator("[data-room-line]").textContent()) ?? "";
    const picked =
      (await page.getByLabel("Plan", { exact: true }).locator("option:checked").textContent()) ??
      "none";
    await page.screenshot({
      path: resolve(SCREENSHOT_DIR, "cire-seating--floor-real.png"),
      animations: "disabled",
      fullPage: true,
    });
    return {
      picked,
      order: [
        Math.abs(long.x - round.x) < 1 ? "the round table sits under the long one" : "apart",
        round.y > long.y ? "below it" : "above it",
        top.x > long.x && top.y < long.y ? "the top table above and to the right" : "elsewhere",
      ],
      features: [
        dance.x > round.x && Math.abs(dance.y + dance.height / 2 - round.y) < 1
          ? "the dance floor right of the round table, level with it"
          : "the dance floor elsewhere",
        Math.abs(danceRatio / (4 / 3) - 1) < 0.02 ? "4 wide to 3 long" : `${danceRatio} wide to 1`,
        Math.abs(doors.y + doors.height - (walls.y + walls.height)) < 1 &&
        Math.abs((doors.x + doors.width / 2 - walls.x) / walls.width - 0.5) < 0.01
          ? "the doors on the far wall, halfway along"
          : "the doors elsewhere",
        doorsWord.y >= doors.y + doors.height ? "named below the door" : "named over the door",
      ],
      heading,
      lines,
      room,
    };
  });
  flow.check(
    "each table is drawn at its stored place",
    [
      "the round table sits under the long one",
      "below it",
      "the top table above and to the right",
    ].join(" | "),
    real.order.join(" | "),
  );
  flow.check(
    "each feature is drawn at its stored place and size",
    [
      "the dance floor right of the round table, level with it",
      "4 wide to 3 long",
      "the doors on the far wall, halfway along",
      "named below the door",
    ].join(" | "),
    real.features.join(" | "),
  );
  flow.check(`the plan picker names ${hall.plan}`, hall.plan, real.picked);
  flow.check("a real room is named by its size", hall.room, real.room);
  flow.check(
    "one spacing problem, in words",
    `1 spacing problem | ${hall.problem}`,
    [real.heading, ...real.lines].join(" | "),
  );

  const arranged = await flow.step(
    `arrange ${hall.plan}: move, turn, undo, resize, add, edit a feature, add several, delete`,
    async () => {
      const plan = floorPlan(hall.plan);
      const status = statusLine(page);
      const layoutSaved = () =>
        page.waitForResponse(
          (r) =>
            r.request().method() === "PATCH" &&
            r.url().startsWith(`${WEDDING_API}/seating/plans/`) &&
            r.url().endsWith("/layout"),
        );
      await page.getByRole("radio", { name: "Arrange room" }).click();
      await expect(page.locator("[data-arrange-bar]")).toBeVisible();
      const long = onFloor(plan, hall.long);
      await long.scrollIntoViewIfNeeded();
      const walls = (await plan.locator("[data-room]").boundingBox())!;
      const pxPerCm = walls.width / 1200;
      const box = (await long.locator(":scope > rect").nth(1).boundingBox())!;
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const rows: string[] = [];
      const longRow = (when: string) => {
        const r = hallTable(hall.long)!;
        rows.push(`${when} ${r.x},${r.y} at ${r.rotation}°`);
        return r;
      };
      const start = longRow("before");
      const dragged = layoutSaved();
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let step = 1; step <= 10; step++) {
        await page.mouse.move(from.x, from.y - (100 * pxPerCm * step) / 10);
      }
      await page.mouse.up();
      const move = (await dragged).status();
      const movedWords = (await status.textContent()) ?? "";
      const movedRow = longRow("moved");

      const turned = layoutSaved();
      await page.keyboard.press("r");
      const turn = (await turned).status();
      await expect(status).toHaveText(`Turned ${hall.long} to 15°. No spacing problems.`);
      longRow("turned");

      const undone = layoutSaved();
      await page.keyboard.press("Control+z");
      const undo = (await undone).status();
      await expect(status).toHaveText(`Undone: Turned ${hall.long}. No spacing problems.`);
      longRow("undone");
      const redone = layoutSaved();
      await page.getByRole("button", { name: "Redo" }).click();
      const redo = (await redone).status();
      await expect(status).toHaveText(`Redone: Turned ${hall.long}. No spacing problems.`);
      longRow("redone");

      await long.focus();
      await page.keyboard.press("Escape");
      const inspector = page.locator("[data-floor-inspector]");
      const resized = layoutSaved();
      const width = inspector.getByLabel(/^Width/);
      await width.fill("14");
      await width.press("Enter");
      const room = (await resized).status();
      await expect(page.locator("[data-room-line]")).toHaveText("14 m × 8 m room");
      const widened = hallTable(hall.long)!;
      const roomRow = hallRoom();
      const scaled = [
        `${roomRow.width} cm wide`,
        Math.abs(widened.x! - (movedRow.x! * 1400) / 1200) <= 1
          ? "the long table scaled across"
          : `x ${widened.x}`,
      ];

      const add = async (row: string, path: string) => {
        const posted = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith(path),
        );
        await page.getByRole("button", { name: "Add", exact: true }).click();
        await page.getByRole("button", { name: row, exact: true }).click();
        return (await posted).status();
      };
      const bar = await add("Bar", "/features");
      await expect(plan.getByRole("button", { name: /^Bar/ })).toBeVisible();

      const featureSaved = (method: string) =>
        page.waitForResponse(
          (r) =>
            r.request().method() === method &&
            /\/seating\/(plans\/[^/]+\/)?features/.test(new URL(r.url()).pathname),
        );
      const barItem = plan.getByRole("button", { name: /^Bar/ });
      if ((await barItem.getAttribute("aria-pressed")) !== "true") await barItem.click();
      const card = page.getByRole("region", { name: "Bar settings" });
      const barRenamed = featureSaved("PATCH");
      await card.getByLabel("Name").fill("Cocktail bar");
      await card.getByLabel("Name").press("Enter");
      const rename = (await barRenamed).status();
      await expect(status).toHaveText("Bar renamed Cocktail bar.");
      const featureRows = [hallRoom().features];
      const barResized = layoutSaved();
      const barWidth = page
        .getByRole("region", { name: "Cocktail bar settings" })
        .getByLabel(/^Width/);
      await barWidth.fill("2");
      await barWidth.press("Enter");
      const resize = (await barResized).status();
      await expect(status).toHaveText(/^Cocktail bar is 2 m × 1 m\./);
      featureRows.push(hallRoom().features);
      const barGone = featureSaved("DELETE");
      await page
        .getByRole("region", { name: "Cocktail bar settings" })
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const removeBar = (await barGone).status();
      await expect(status).toHaveText(/^Deleted Cocktail bar\./);
      featureRows.push(hallRoom().features);
      const barBack = featureSaved("POST");
      await page.getByRole("button", { name: "Undo" }).click();
      const restoreBar = (await barBack).status();
      await expect(status).toHaveText(/^Undone: Deleted Cocktail bar\./);
      featureRows.push(hallRoom().features);

      const table = await add("Long table", "/tables");
      await expect(status).toHaveText(/^Added Table \d+\. /);
      const addedName = ((await status.textContent()) ?? "").replace(
        /^Added (Table \d+)\..*$/,
        "$1",
      );

      const tablesBefore = hallRoom().tables;
      const bulkSent = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/tables/bulk"),
      );
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByLabel("How many round tables").fill("2");
      await page.getByLabel("Chairs at each").fill("8");
      await page.getByRole("button", { name: "Add 2 rounds of 8" }).click();
      const bulk = await bulkSent;
      const bulkBody = bulk.request().postDataJSON() as { tables: unknown[] };
      await expect(status).toHaveText(/^Added 2 tables\. /);
      const bulkAdded = hallRoom().tables - tablesBefore;
      const bulkGone = page.waitForResponse(
        (r) => r.request().method() === "DELETE" && r.url().includes("/tables?ids="),
      );
      await page.getByRole("button", { name: "Undo" }).click();
      const unbulk = await bulkGone;
      await expect(status).toHaveText(/^Undone: Added 2 tables\./);
      const several = [
        `${bulk.status()} with ${bulkBody.tables.length} tables`,
        `${bulkAdded} rows added`,
        `${unbulk.status()} ${new URL(unbulk.url()).searchParams.get("ifEmpty") === "1" ? "if empty" : "always"}`,
        `${hallRoom().tables - tablesBefore} rows left`,
      ];

      await onFloor(plan, addedName).click();
      await page.keyboard.press("Delete");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const deleted = page.waitForResponse(
        (r) => r.request().method() === "DELETE" && r.url().includes("/seating/tables/"),
      );
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      const remove = (await deleted).status();
      await expect(onFloor(plan, addedName)).toHaveCount(0);

      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, "cire-seating--arrange.png"),
        animations: "disabled",
        fullPage: true,
      });
      await page.getByRole("radio", { name: "Seat guests" }).click();
      return {
        saves: [move, turn, undo, redo, room],
        bar,
        table,
        remove,
        movedWords,
        rows: rows.map((r) => r.replace(/-?\d+,-?\d+/, "")),
        moveBy: start!.y! - movedRow.y!,
        scaled,
        feature: [rename, resize, removeBar, restoreBar],
        featureRows,
        several,
      };
    },
  );
  flow.check(
    "a drag, a turn, its undo and redo, and a wider room each save the layout",
    "200 | 200 | 200 | 200 | 200",
    arranged.saves.join(" | "),
  );
  flow.check(
    `moving ${hall.long} 1 m up clears the walkway problem`,
    `Moved ${hall.long}. No spacing problems.`,
    arranged.movedWords,
  );
  flow.check(
    "Add puts a bar and a long table in the room",
    "200 | 200",
    `${arranged.bar} | ${arranged.table}`,
  );
  flow.check("a table goes only after the dialog confirms it", 200, arranged.remove);
  flow.check(`the drag stores ${hall.long} 1 m up`, 100, arranged.moveBy);
  flow.check(
    `the turn, its undo and its redo each land in ${hall.long}'s row`,
    "before  at 0° | moved  at 0° | turned  at 15° | undone  at 0° | redone  at 15°",
    arranged.rows.join(" | "),
  );
  flow.check(
    "a wider room is stored and scales the tables across it",
    "1400 cm wide | the long table scaled across",
    arranged.scaled.join(" | "),
  );
  flow.check(
    "a feature's rename, resize, delete and the delete's undo each save",
    "200 | 200 | 200 | 200",
    arranged.feature.join(" | "),
  );
  flow.check(
    "the bar's row follows: renamed, resized, gone, back",
    "Cocktail bar@350 | Cocktail bar@200 | none | Cocktail bar@200",
    arranged.featureRows.map((r) => r ?? "none").join(" | "),
  );
  flow.check(
    "several tables arrive in one request and leave in one",
    "200 with 2 tables | 2 rows added | 200 if empty | 0 rows left",
    arranged.several.join(" | "),
  );

  await seatHallSteps(flow, page);

  const back = await flow.step(`delete ${hall.plan} and go back to the list`, async () => {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "DELETE" && r.url().startsWith(`${WEDDING_API}/seating/plans/`),
    );
    await page.getByRole("button", { name: "Delete plan" }).click();
    const status = (await response).status();
    await expect(page.getByText(`${hall.plan} deleted.`)).toBeVisible();
    await page.getByRole("tab", { name: "List" }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/seating$`));
    await expect(page.getByRole("region", { name: tables.two })).toBeVisible();
    return status;
  });
  flow.check(`${hall.plan} deleted`, 200, back);
  flow.check(
    `${hall.nook} went with ${hall.plan}`,
    0,
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM seating_tables WHERE id = 'stb_e2e_seating_hall_nook'",
    )?.n ?? -1,
  );
  await flow.step(`delete ${di.name}, written in for ${hall.plan}`, async () => {
    writeRow(
      DB_FILES.cire,
      "DELETE FROM guest_events WHERE guest_id = ? AND event_id = ?",
      di.guestId,
      eventId,
    );
    writeRow(DB_FILES.cire, "DELETE FROM guests WHERE id = ?", di.guestId);
  });

  const used = await flow.step(`put ${COPY} in use`, async () => {
    await openPlan(page, COPY);
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url() === `${WEDDING_API}/seating/events/${eventId}/selected-plan`,
    );
    await page.getByRole("button", { name: "Use this plan" }).click();
    const status = (await response).status();
    await expect(page.getByText(`${COPY} is now in use. The venue file prints it.`)).toBeVisible();
    const picker = page.getByLabel("Plan", { exact: true });
    await expect(picker).toBeFocused();
    return { status, focused: await holdsFocus(picker) };
  });
  flow.check("plan put in use", 200, used.status);
  flow.check("Use this plan hands the focus to the plan picker", true, used.focused);
  flow.check(`${COPY} in use`, 1, plansInDb()[COPY]?.selected ?? -1);
  flow.check(`${planName} no longer in use`, 0, plansInDb()[planName]?.selected ?? -1);

  const after = await flow.step("download the venue file again", () => venueFile(page));
  flow.check(
    "the venue file prints each event's plan in use, the copy at the reception",
    [
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      `Reception,${tables.one},1,4,${ada.name},Alpha,Attending,,,`,
      `Reception,${tables.one},2,4,${bo.name},Alpha,Declined,,,`,
      `Reception,${tables.one},3,4,${cy.name},Charlie,Attending,,,`,
      `${party.name},${party.table},1,4,${ada.name},Alpha,No reply,,,`,
    ].join("\n"),
    after,
  );

  const deleted = await flow.step(`delete ${planName}, no longer in use`, async () => {
    await openPlan(page, planName);
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "DELETE" && r.url().startsWith(`${WEDDING_API}/seating/plans/`),
    );
    await page.getByRole("button", { name: "Delete plan" }).click();
    const status = (await response).status();
    await expect(page.getByText(`${planName} deleted.`)).toBeVisible();
    const picker = page.getByLabel("Plan", { exact: true });
    await expect(picker.locator("option")).toHaveText([`${COPY} (in use)`]);
    await expect(picker).toBeFocused();
    return { status, focused: await holdsFocus(picker) };
  });
  flow.check("unused plan deleted", 200, deleted.status);
  flow.check("Delete plan hands the focus to the plan picker", true, deleted.focused);
  flow.check("only the plan in use remains", COPY, Object.keys(plansInDb()).join(","));
  flow.check(`${COPY} still in use`, 1, plansInDb()[COPY]?.selected ?? -1);
  flow.check(`${COPY}'s seats as they were`, CHANGED, plansInDb()[COPY]?.seats ?? "missing");

  const lowered = await flow.step(`lower ${tables.one} to 2 seats in ${COPY}`, async () => {
    const asked: string[] = [];
    const onDialog = (dialog: { message(): string }) => asked.push(dialog.message());
    page.on("dialog", onDialog);
    await page.getByRole("button", { name: `Edit ${tables.one}` }).click();
    await page.getByLabel(`Seats at ${tables.one}`).fill("2");
    const statuses: number[] = [];
    const onResponse = (r: {
      request(): { method(): string };
      url(): string;
      status(): number;
    }) => {
      if (r.request().method() === "PATCH" && r.url().includes("/seating/tables/")) {
        statuses.push(r.status());
      }
    };
    page.on("response", onResponse);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByText(`${tables.one} saved. ${cy.name} went back to Not seated.`),
    ).toBeVisible();
    page.off("dialog", onDialog);
    page.off("response", onResponse);
    return {
      asked: asked.join(" | "),
      statuses: statuses.join(","),
      unseated: await notSeated(page),
    };
  });
  flow.check(
    "a lower capacity asks first, naming who goes",
    `Lower ${tables.one} to 2? ${cy.name} goes back to Not seated.`,
    lowered.asked,
  );
  flow.check("refused once, then saved with the guest named", "409,200", lowered.statuses);
  flow.check(`${cy.name} is listed as not seated`, true, lowered.unseated.includes(cy.name));
  flow.check(
    `${COPY} keeps the first two chairs and drops ${cy.name}'s seat`,
    LOWERED,
    plansInDb()[COPY]?.seats ?? "missing",
  );

  const BLANK = "Plan 2";
  const blank = await flow.step("start a blank plan", async () => {
    const reads: string[] = [];
    const onRequest = (request: { method(): string; url(): string }) => {
      if (request.method() === "GET" && request.url().includes("/seating/events/")) {
        reads.push(request.url());
      }
    };
    page.on("request", onRequest);
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() === `${WEDDING_API}/seating/events/${eventId}/plans`,
    );
    await page.getByRole("button", { name: "New plan" }).click();
    const status = (await response).status();
    await expect(page.getByText(`${BLANK} added, with no tables.`)).toBeVisible();
    page.off("request", onRequest);
    return { status, reads: reads.length, drawn: await notSeated(page) };
  });
  flow.check("blank plan made", 200, blank.status);
  flow.check("the blank plan is drawn with no chart read", 0, blank.reads);
  const blankRow = queryOne<{ selected: number; tables: number }>(
    DB_FILES.cire,
    `SELECT p.selected, (SELECT count(*) FROM seating_tables t WHERE t.plan_id = p.id) AS tables
       FROM seating_plans p WHERE p.event_id = ? AND p.name = ?`,
    eventId,
    BLANK,
  );
  flow.check(
    "the blank plan is stored, not in use, with no tables",
    "0,0",
    [blankRow?.selected ?? -1, blankRow?.tables ?? -1].join(","),
  );
  flow.check(`${COPY} stays in use beside a new plan`, 1, plansInDb()[COPY]?.selected ?? -1);
  const reread = await flow.step(`read ${BLANK} again from the picker`, async () => {
    await openPlan(page, COPY, `${COPY} (in use)`);
    await openPlan(page, BLANK);
    return notSeated(page);
  });
  flow.check(
    "the blank plan drawn without a read lists the guests the API serves",
    reread,
    blank.drawn,
  );
  const emptyFloor = await flow.step(`see ${BLANK} on the floor, with no tables`, async () => {
    await page.getByRole("tab", { name: "Floor" }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${weddingId}/seating/floor$`));
    const main = page.locator("[data-seating-part='main']");
    await expect(main.getByText("No tables yet. Choose Arrange room to add some.")).toBeVisible();
    return (await main.locator("p").allTextContents()).join(" | ");
  });
  flow.check(
    "an empty plan's floor offers Arrange room to add tables",
    "3 : 2 room · not to scale | No tables yet. Choose Arrange room to add some.",
    emptyFloor,
  );

  const locked = CIRE_ORGANISER.seatingLocked;
  const taken = await flow.step("take every plan back from a wedding below Gold", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${locked.weddingId}/settings/wedding`);
    await expect(page.getByText("Your 3 seating entries are still here.")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download as CSV" }).click();
    const saved = await download;
    const stream = await saved.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return {
      name: saved.suggestedFilename(),
      text: Buffer.concat(chunks).toString("utf8").split("\r\n").join("\n"),
    };
  });
  flow.check("the file is named for every plan", locked.fileName, taken.name);
  flow.check(
    "the file holds every plan, the plan in use first",
    locked.lines.join("\n"),
    taken.text,
  );

  await recordSteps(flow, page, replies);
});
