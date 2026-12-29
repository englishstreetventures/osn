import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Locator, Page } from "@playwright/test";
import { unzipSync } from "fflate";

import {
  CIRE_BOUND,
  CIRE_EVENT_EDIT,
  CIRE_LEGACY_EVENT,
  DB_FILES,
  DEV_LOGIN_SECRET,
  ORIGINS,
  SCREENSHOT_DIR,
} from "../../src/config";
import { eyebrowOver } from "../support/cire-eyebrows";
import { invitePreviewFeedback } from "../support/cire-feedback";
import {
  claimFromOrganiserAddress,
  cookieNamed,
  expect,
  onSuiteClock,
  queryOne,
  test,
  writeRow,
} from "../support/fixtures";

const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${CIRE_EVENT_EDIT.weddingId}`;
const CLAIM_URL = `${ORIGINS.cireApi}/api/claim`;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

function responseTo(page: Page, method: string, url: string) {
  return page.waitForResponse((r) => r.url() === url && r.request().method() === method);
}

function icsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function shot(page: Page, name: string) {
  return page.screenshot({
    path: resolve(SCREENSHOT_DIR, `cire-event-details--${name}.png`),
    animations: "disabled",
  });
}

interface ClaimedEvent {
  name: string;
  description: string;
  venueName?: string | null;
  address: string | null;
  runOfShow?: { time: string; label: string }[];
  gettingThere?: string | null;
  childrenPolicy?: string | null;
  plusOnePolicy?: string | null;
  guestPolicyNote?: string | null;
}

const joined = (items: readonly { time: string; label: string }[]) =>
  items.map((i) => `${i.time} ${i.label}`).join(" | ");

const [SPEECHES, TEA, GAMES] = CIRE_EVENT_EDIT.runOfShow;
const ORGANISER_ORDER = joined([TEA, SPEECHES, GAMES]);
const STORED_POLICY = `adults_only / welcome / ${CIRE_EVENT_EDIT.policyNote}`;
const STORED_CITY = `${CIRE_EVENT_EDIT.city.name} / ${CIRE_EVENT_EDIT.city.country}`;
const CITY_CELLS = `,${CIRE_EVENT_EDIT.city.name},Australia,`;
const SWATCH_HEX = "#C9A54B";
const SWATCH_NAME = "Gilt";

test("cire-event-details", async ({ page, context, flow }) => {
  await claimFromOrganiserAddress(context);

  const authorizePages: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url().startsWith(`${ORIGINS.musubi}/authorize`)) {
      authorizePages.push(frame.url());
    }
  });

  const kitchenTea = page
    .getByRole("listitem")
    .filter({ has: page.getByText(CIRE_EVENT_EDIT.event, { exact: true }) })
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });

  await flow.step("sign in to the portal", async () => {
    const login = `${ORIGINS.cireHost}/login/?${new URLSearchParams({
      returnTo: `/#/w/${CIRE_EVENT_EDIT.weddingId}/events/edit`,
    })}`;
    const probe = responseTo(page, "GET", `${ORIGINS.cireApi}/api/auth/session`);
    await page.goto(`${ORIGINS.osnApi}/dev/login?${new URLSearchParams({ return_to: login })}`);
    await page.getByLabel("Dev login secret").fill(DEV_LOGIN_SECRET);
    const portalLogin = new URL(ORIGINS.cireHost);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.origin === portalLogin.origin && url.pathname === "/login/",
    );
    await probe;

    const head = responseTo(page, "GET", `${WEDDING_API}/changes/head`);
    const rows = responseTo(page, "GET", `${WEDDING_API}/events`);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    expect((await head).status(), "head read").toBe(200);
    expect((await rows).status(), "events read").toBe(200);
    await expect(kitchenTea).toBeVisible();
  });

  flow.check(
    "the events editor: no eyebrow over its heading",
    "",
    await eyebrowOver(page.getByRole("heading", { name: "Edit your events" })),
  );
  flow.check("Musubi /authorize page not shown", 0, authorizePages.length);
  const session = await cookieNamed(context, ORIGINS.cireApi, "cire_org_session");
  flow.check("cire_org_session set by cire-api", true, session !== undefined);
  flow.check("cire_org_session is HttpOnly", true, session?.httpOnly ?? false);

  const drawer = page.getByRole("dialog", { name: "Edit event" });
  const drawerRunOfShow = async () => {
    const items: { time: string; label: string }[] = [];
    for (let i = 1; await drawer.getByLabel(`Item ${i}`, { exact: true }).count(); i += 1) {
      items.push({
        time: await drawer.getByLabel(`Time of item ${i}`, { exact: true }).inputValue(),
        label: await drawer.getByLabel(`Item ${i}`, { exact: true }).inputValue(),
      });
    }
    return joined(items);
  };

  await flow.step("give the Kitchen Tea a venue name and a description", async () => {
    await kitchenTea.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("Venue name").fill(CIRE_EVENT_EDIT.venueName);
    const description = drawer.getByLabel("Description", { exact: true });
    await description.fill(CIRE_EVENT_EDIT.description);
    await description.scrollIntoViewIfNeeded();
    await shot(page, "drawer");
  });

  const cityField = drawer.getByRole("combobox", { name: "City (optional)" });
  const zoneField = drawer.getByLabel("Timezone", { exact: true });
  const pickCity = async ({ typed, option }: { typed: string; option: string }, name: string) => {
    await cityField.fill(typed);
    await expect(page.getByRole("option", { name: option, exact: true })).toBeVisible();
    await shot(page, name);
    await cityField.press("Enter");
    return { shown: await cityField.inputValue(), zone: await zoneField.inputValue() };
  };

  const cityPicked = await flow.step("pick a city for it from the list", async () => {
    const zoneBefore = await zoneField.inputValue();
    return { ...(await pickCity(CIRE_EVENT_EDIT.city, "drawer-city-list")), zoneBefore };
  });
  flow.check("the field shows the picked city", CIRE_EVENT_EDIT.city.shown, cityPicked.shown);
  flow.check("a saved event keeps its zone", cityPicked.zoneBefore, cityPicked.zone);

  const drawerOrder = await flow.step(
    "give it a run of show, moving one item up with the keyboard",
    async () => {
      const add = drawer.getByRole("button", { name: "Add item" });
      const seeded: string[] = [];
      for (const [i, item] of CIRE_EVENT_EDIT.runOfShow.entries()) {
        await add.click();
        const time = drawer.getByLabel(`Time of item ${i + 1}`, { exact: true });
        seeded.push(await time.inputValue());
        await time.fill(item.time);
        await drawer.getByLabel(`Item ${i + 1}`, { exact: true }).fill(item.label);
      }
      await drawer.getByRole("button", { name: new RegExp(`^Reorder ${TEA.label},`) }).focus();
      await page.keyboard.press("ArrowUp");
      await expect(drawer.getByLabel("Item 1", { exact: true })).toHaveValue(TEA.label);
      return { order: await drawerRunOfShow(), seeded: seeded.join(" | ") };
    },
  );
  flow.check(
    "a new item opens at the time of the item before it, the first empty",
    ` | ${SPEECHES.time} | ${TEA.time}`,
    drawerOrder.seeded,
  );
  flow.check(
    "the drawer holds the run of show in the organiser's order",
    ORGANISER_ORDER,
    drawerOrder.order,
  );

  const seededSwatches = await drawer.getByRole("button", { name: /^Remove swatch \d+$/ }).count();
  const swatch = seededSwatches + 1;
  const swatchTrigger = drawer.getByRole("button", { name: `Swatch ${swatch} colour colour` });
  const hexField = page.getByLabel("Hex", { exact: true });
  const pickerPanel = hexField.locator("xpath=ancestor::*[@role='dialog'][1]");
  const swatchTriggerText = async () =>
    ((await swatchTrigger.textContent()) ?? "").trim().toUpperCase();

  const pickerOpened = await flow.step(
    "add a dress-code swatch, name it, and open its colour picker",
    async () => {
      await drawer.getByRole("button", { name: "Add swatch" }).click();
      const name = drawer.getByLabel(`Swatch ${swatch} name`, { exact: true });
      await name.pressSequentially(SWATCH_NAME);
      const typedName = await name.inputValue();
      await swatchTrigger.click();
      await expect(hexField).toBeVisible();
      return {
        typedName,
        onTop: await pickerPanel.evaluate((panel) => {
          const box = panel.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 8);
          return hit !== null && panel.contains(hit);
        }),
      };
    },
  );
  flow.check("the Kitchen Tea's seeded dress-code swatches", 4, seededSwatches);
  flow.check("a new swatch's name takes every letter typed", SWATCH_NAME, pickerOpened.typedName);
  flow.check(
    "the open picker sits over the event drawer, so a press lands on it",
    true,
    pickerOpened.onTop,
  );

  const steppedColour = await flow.step(
    "step the swatch's colour with the arrow keys on the area and the hue",
    async () => {
      const read = async () => ({
        field: await hexField.inputValue(),
        trigger: await swatchTriggerText(),
      });
      const start = await read();
      await page
        .getByRole("slider", { name: `Swatch ${swatch} colour saturation and brightness` })
        .focus();
      await page.keyboard.press("ArrowUp");
      const once = await read();
      await page.keyboard.press("ArrowUp");
      const twice = await read();
      await page.getByRole("slider", { name: `Swatch ${swatch} colour hue` }).focus();
      await page.keyboard.press("ArrowRight");
      const hued = await read();
      const reads = [start, once, twice, hued];
      return {
        distinct: new Set(reads.map((r) => r.field)).size,
        agree: reads.every((r) => r.field === r.trigger && /^#[0-9A-F]{6}$/.test(r.field)),
      };
    },
  );
  flow.check(
    "each arrow press on the area or the hue moves the swatch's colour",
    4,
    steppedColour.distinct,
  );
  flow.check(
    "after each press the Hex field and the trigger read the same uppercase hex",
    true,
    steppedColour.agree,
  );

  const typedHex = await flow.step("type the swatch's hex code and close with Escape", async () => {
    await hexField.fill(SWATCH_HEX);
    await shot(page, "swatch-picker");
    await page.keyboard.press("Escape");
    await expect(hexField).toBeHidden();
    return {
      trigger: await swatchTriggerText(),
      focusOnTrigger: await swatchTrigger.evaluate((el) => el === document.activeElement),
      drawerOpen:
        (await drawer.isVisible()) &&
        (await drawer.evaluate((el) => !el.hasAttribute("data-closing"))),
    };
  });
  flow.check("a typed hex reaches the swatch's trigger", SWATCH_HEX, typedHex.trigger);
  flow.check(
    "Escape closes the picker and hands focus back to its trigger",
    true,
    typedHex.focusOnTrigger,
  );
  flow.check("Escape closes the picker and leaves the drawer open", true, typedHex.drawerOpen);

  const partialHex = await flow.step(
    "leave a half-typed hex by pressing the picker's panel, and keep the swatch",
    async () => {
      await swatchTrigger.click();
      await expect(hexField).toBeVisible();
      await hexField.fill(SWATCH_HEX.slice(0, 4));
      await pickerPanel.click({ position: { x: 6, y: 6 } });
      const note = page.getByRole("status").filter({ hasText: "Needs 6" });
      await expect(note).toBeVisible();
      await shot(page, "swatch-picker-partial");
      const read = {
        note: ((await note.textContent()) ?? "").trim().toUpperCase(),
        field: (await hexField.inputValue()).toUpperCase(),
        trigger: await swatchTriggerText(),
      };
      await page.keyboard.press("Escape");
      await expect(hexField).toBeHidden();
      return read;
    },
  );
  flow.check(
    "leaving a half-typed hex says it kept the colour",
    `NEEDS 6 DIGITS — KEPT ${SWATCH_HEX}`,
    partialHex.note,
  );
  flow.check("the hex field goes back to the kept colour", SWATCH_HEX, partialHex.field);
  flow.check("a half-typed hex never reaches the trigger", SWATCH_HEX, partialHex.trigger);

  await flow.step("give it getting-there notes and a guest policy", async () => {
    await drawer.getByLabel("Getting there (optional)").fill(CIRE_EVENT_EDIT.gettingThere);
    await drawer
      .getByLabel("Children", { exact: true })
      .selectOption({ label: CIRE_EVENT_EDIT.children });
    await drawer
      .getByLabel("Plus-ones", { exact: true })
      .selectOption({ label: CIRE_EVENT_EDIT.plusOnes });
    await drawer.getByLabel("Note", { exact: true }).fill(CIRE_EVENT_EDIT.policyNote);
    for (const [label, size] of [
      ["1280", DESKTOP],
      ["390", PHONE],
    ] as const) {
      await page.setViewportSize(size);
      await drawer.getByLabel("Event name").scrollIntoViewIfNeeded();
      await shot(page, `drawer-${label}-top`);
      await drawer.getByTestId("run-of-show").scrollIntoViewIfNeeded();
      await shot(page, `drawer-${label}-run-of-show`);
      await drawer.getByLabel("Note", { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `drawer-${label}-guest-policy`);
    }
    await page.setViewportSize(DESKTOP);
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
  });

  const saveScheduleOf = async (api: string) => {
    const preview = responseTo(page, "POST", `${api}/changes/preview`);
    await page.getByRole("button", { name: "Save changes" }).click();
    const previewed = await preview;
    expect(previewed.status(), "preview").toBe(200);
    const { warnings, changeId } = (await previewed.json()) as {
      warnings: string[];
      changeId: string;
    };

    const apply = responseTo(page, "POST", `${api}/changes/apply`);
    const reload = responseTo(page, "GET", `${api}/events`);
    await page
      .getByRole("dialog", { name: "Review changes before applying" })
      .getByRole("button", { name: "Confirm & save" })
      .click();
    const status = (await apply).status();
    await reload;
    await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
    return { status, warnings, changeId };
  };
  const saveSchedule = () => saveScheduleOf(WEDDING_API);

  const kitchenTeaRow = () =>
    queryOne<{
      description: string;
      venue_name: string | null;
      address: string | null;
      dress_code_description: string | null;
      dress_code_palette: string | null;
      getting_there: string | null;
      children_policy: string | null;
      plus_one_policy: string | null;
      guest_policy_note: string | null;
      city: string | null;
      country: string | null;
      updated_at: number;
    }>(
      DB_FILES.cire,
      "SELECT description, venue_name, address, dress_code_description, dress_code_palette, getting_there, children_policy, plus_one_policy, guest_policy_note, city, country, updated_at FROM events WHERE wedding_id = ? AND name = ?",
      CIRE_EVENT_EDIT.weddingId,
      CIRE_EVENT_EDIT.event,
    );
  const policyOf = (r: ReturnType<typeof kitchenTeaRow>) =>
    `${r?.children_policy} / ${r?.plus_one_policy} / ${r?.guest_policy_note}`;
  const cityOf = (r: ReturnType<typeof kitchenTeaRow>) => `${r?.city} / ${r?.country}`;
  const storedRunOfShow = () =>
    queryOne<{ items: string | null }>(
      DB_FILES.cire,
      "SELECT group_concat(time || ' ' || label, ' | ') AS items FROM (SELECT r.time, r.label FROM run_of_show_items r JOIN events e ON e.id = r.event_id WHERE e.wedding_id = ? AND e.name = ? ORDER BY r.sort_order)",
      CIRE_EVENT_EDIT.weddingId,
      CIRE_EVENT_EDIT.event,
    )?.items ?? "";

  const seededDressCode = kitchenTeaRow()?.dress_code_description ?? "missing";

  const applied = await flow.step("save the schedule", saveSchedule);
  flow.check("change applied", 200, applied.status);
  flow.check("the preview warned of nothing", 0, applied.warnings.length);

  const row = kitchenTeaRow();
  flow.check(
    "events row dress_code_palette ends with the swatch picked in the picker",
    JSON.stringify({ name: SWATCH_NAME, color: SWATCH_HEX }),
    JSON.stringify(JSON.parse(row?.dress_code_palette ?? "[]").at(-1) ?? null),
  );
  flow.check("events row venue_name", CIRE_EVENT_EDIT.venueName, row?.venue_name ?? "missing");
  flow.check("events row description", CIRE_EVENT_EDIT.description, row?.description ?? "missing");
  flow.check("events row address unchanged", CIRE_EVENT_EDIT.address, row?.address ?? "missing");
  flow.check("events row written on the suite clock", true, onSuiteClock(row?.updated_at));
  flow.check(
    "events row getting_there",
    CIRE_EVENT_EDIT.gettingThere,
    row?.getting_there ?? "missing",
  );
  flow.check("events row guest policy", STORED_POLICY, policyOf(row));
  flow.check("events row city and country", STORED_CITY, cityOf(row));
  flow.check(
    "the wedding's other events have no city",
    0,
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM events WHERE wedding_id = ? AND name <> ? AND (city IS NOT NULL OR country IS NOT NULL)",
      CIRE_EVENT_EDIT.weddingId,
      CIRE_EVENT_EDIT.event,
    )?.n ?? -1,
  );
  flow.check(
    "run_of_show_items rows, in the organiser's order",
    ORGANISER_ORDER,
    storedRunOfShow(),
  );

  const readBack = await flow.step("reload the editor and open the Kitchen Tea again", async () => {
    const rows = responseTo(page, "GET", `${WEDDING_API}/events`);
    await page.reload();
    expect((await rows).status(), "events read").toBe(200);
    await kitchenTea.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(drawer).toBeVisible();
    const selected = (label: string) =>
      drawer
        .getByLabel(label, { exact: true })
        .evaluate((el: HTMLSelectElement) => el.selectedOptions[0]?.label ?? "");
    const values = {
      venueName: await drawer.getByLabel("Venue name").inputValue(),
      city: await cityField.inputValue(),
      description: await drawer.getByLabel("Description", { exact: true }).inputValue(),
      runOfShow: await drawerRunOfShow(),
      gettingThere: await drawer.getByLabel("Getting there (optional)").inputValue(),
      swatch: await swatchTriggerText(),
      policy: `${await selected("Children")} / ${await selected("Plus-ones")} / ${await drawer
        .getByLabel("Note", { exact: true })
        .inputValue()}`,
    };
    await drawer.getByLabel("Dress code description").fill(CIRE_EVENT_EDIT.dressCode);
    await drawer.getByRole("button", { name: `Remove ${GAMES.label}` }).click();
    await drawer.getByLabel("Getting there (optional)").fill(CIRE_EVENT_EDIT.gettingThereChanged);
    await drawer.getByLabel("Children", { exact: true }).selectOption({ label: "Not stated" });
    await drawer.getByLabel("Note", { exact: true }).fill("");
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    return values;
  });
  flow.check("the drawer reads the venue name back", CIRE_EVENT_EDIT.venueName, readBack.venueName);
  flow.check("the drawer reads the city back", CIRE_EVENT_EDIT.city.shown, readBack.city);
  flow.check(
    "the drawer reads the description back",
    CIRE_EVENT_EDIT.description,
    readBack.description,
  );
  flow.check("the drawer reads the run of show back", ORGANISER_ORDER, readBack.runOfShow);
  flow.check(
    "the drawer reads the getting-there notes back",
    CIRE_EVENT_EDIT.gettingThere,
    readBack.gettingThere,
  );
  flow.check("the drawer reads the picked swatch colour back", SWATCH_HEX, readBack.swatch);
  flow.check(
    "the drawer reads the guest policy back",
    `${CIRE_EVENT_EDIT.children} / ${CIRE_EVENT_EDIT.plusOnes} / ${CIRE_EVENT_EDIT.policyNote}`,
    readBack.policy,
  );

  const resaved = await flow.step("save a change to another field", saveSchedule);
  flow.check("second change applied", 200, resaved.status);
  flow.check(
    "the second preview names what the save clears",
    `Event "${CIRE_EVENT_EDIT.event}" would lose its children policy and guest policy note.`,
    resaved.warnings.join(" | "),
  );

  const kept = kitchenTeaRow();
  flow.check(
    "events row dress code changed",
    CIRE_EVENT_EDIT.dressCode,
    kept?.dress_code_description ?? "missing",
  );
  flow.check(
    "events row keeps the venue name",
    CIRE_EVENT_EDIT.venueName,
    kept?.venue_name ?? "missing",
  );
  flow.check(
    "events row keeps the description",
    CIRE_EVENT_EDIT.description,
    kept?.description ?? "missing",
  );
  flow.check("events row keeps the city", STORED_CITY, cityOf(kept));
  flow.check(
    "the second save's getting-there notes",
    CIRE_EVENT_EDIT.gettingThereChanged,
    kept?.getting_there ?? "missing",
  );
  flow.check(
    "the second save's run of show lost an item",
    joined([TEA, SPEECHES]),
    storedRunOfShow(),
  );
  flow.check(
    "the second save clears the children preset and the note",
    "null / welcome / null",
    policyOf(kept),
  );

  const added = await flow.step("add an event, give it a city, and discard it", async () => {
    await page.getByRole("button", { name: "Add event", exact: true }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Start date, no date set" }).click();
    const month = page.getByRole("grid", {
      name: new RegExp(`^${CIRE_EVENT_EDIT.newEventCity.month}`),
    });
    for (let pressed = 0; pressed < 12 && !(await month.isVisible()); pressed += 1) {
      await page.getByRole("button", { name: "Next month" }).click();
    }
    await month.getByRole("gridcell", { name: `15 ${CIRE_EVENT_EDIT.newEventCity.month}` }).click();
    const picked = await pickCity(CIRE_EVENT_EDIT.newEventCity, "drawer-new-event-city");
    const moved = drawer.getByText("This event is now in");
    const line = (await moved.textContent()) ?? "";
    await moved.scrollIntoViewIfNeeded();
    await shot(page, "drawer-new-event-zone");
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeHidden();
    return { ...picked, line };
  });
  flow.check("the new event shows its city", CIRE_EVENT_EDIT.newEventCity.shown, added.shown);
  flow.check("a new event takes its city's zone", CIRE_EVENT_EDIT.newEventCity.zone, added.zone);
  flow.check(
    "the form says the clock moved",
    `This event is now in ${CIRE_EVENT_EDIT.newEventCity.clock}, set under Timezone.`,
    added.line,
  );

  const reverted = await flow.step("revert the second change", () =>
    page.evaluate(
      async ({ url, changeId }) => {
        const response = await fetch(url, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ changeId }),
        });
        return response.status;
      },
      { url: `${WEDDING_API}/changes/revert`, changeId: resaved.changeId },
    ),
  );
  flow.check("revert applied", 200, reverted);
  const restored = kitchenTeaRow();
  flow.check("the revert restores the run of show", ORGANISER_ORDER, storedRunOfShow());
  flow.check(
    "the revert restores the getting-there notes",
    CIRE_EVENT_EDIT.gettingThere,
    restored?.getting_there ?? "missing",
  );
  flow.check("the revert restores the guest policy", STORED_POLICY, policyOf(restored));
  flow.check(
    "the revert restores the dress code",
    seededDressCode,
    restored?.dress_code_description ?? "missing",
  );

  const refused = await flow.step("preview a sheet with a country nobody knows", async () => {
    await page.getByRole("radio", { name: /Spreadsheet import/ }).click();
    await page.getByLabel("events.csv").setInputFiles({
      name: "events.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          "Event Name,Start,Timezone,City,Country",
          `${CIRE_EVENT_EDIT.event},2026-11-20T16:00,Australia/Sydney,${CIRE_EVENT_EDIT.city.name},Atlantis`,
        ].join("\n"),
      ),
    });
    const preview = responseTo(page, "POST", `${WEDDING_API}/changes/preview`);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const alert = page.getByRole("alert").filter({ hasText: "row 2" });
    const status = (await preview).status();
    await alert.scrollIntoViewIfNeeded();
    await shot(page, "import-unknown-country");
    return { status, says: (await alert.innerText()).replace(/\s+/g, " ").trim() };
  });
  flow.check("a sheet with an unknown country is refused", 422, refused.status);
  flow.check(
    "the refusal says where the country is, and how to write one",
    true,
    refused.says.endsWith(
      "In your events sheet, row 2, column 5 — Country must be a country's name, like India or United Kingdom, or its two-letter code, like IN. Leave City and Country both blank for an event with no city.",
    ),
  );

  const roundTrip = await flow.step("download the events sheet and upload it again", () =>
    page.evaluate(async (api) => {
      const post = (path: string, body: object) =>
        fetch(`${api}${path}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const download = await fetch(`${api}/export/events.csv`, { credentials: "include" });
      const eventsCsv = await download.text();
      const preview = await post("/changes/preview", { eventsCsv });
      const previewed = (await preview.json()) as { changeId: string; warnings: string[] };
      const apply = await post("/changes/apply", { changeId: previewed.changeId });
      return {
        download: download.status,
        eventsCsv,
        preview: preview.status,
        warnings: previewed.warnings.length,
        apply: apply.status,
      };
    }, WEDDING_API),
  );
  flow.check("events sheet downloaded", 200, roundTrip.download);
  flow.check(
    "the sheet's Run of Show cell, one item per line",
    true,
    roundTrip.eventsCsv.includes(
      `"${[TEA, SPEECHES, GAMES].map((i) => `${i.time} ${i.label}`).join("\n")}"`,
    ),
  );
  flow.check(
    "the sheet's guest policy cells",
    true,
    roundTrip.eventsCsv.includes(
      `,${CIRE_EVENT_EDIT.children},${CIRE_EVENT_EDIT.plusOnes},${CIRE_EVENT_EDIT.policyNote}`,
    ),
  );
  flow.check("the sheet's city and country cells", true, roundTrip.eventsCsv.includes(CITY_CELLS));
  flow.check("the re-upload previews", 200, roundTrip.preview);
  flow.check("the re-upload warns of nothing", 0, roundTrip.warnings);
  flow.check("the re-upload applies", 200, roundTrip.apply);
  const afterRoundTrip = kitchenTeaRow();
  flow.check("the round trip keeps the run of show", ORGANISER_ORDER, storedRunOfShow());
  flow.check(
    "the round trip keeps the getting-there notes",
    CIRE_EVENT_EDIT.gettingThere,
    afterRoundTrip?.getting_there ?? "missing",
  );
  flow.check("the round trip keeps the guest policy", STORED_POLICY, policyOf(afterRoundTrip));
  flow.check("the round trip keeps the city", STORED_CITY, cityOf(afterRoundTrip));

  const wedding = await flow.step("download the wedding, as Settings, Export does", async () => {
    const { status, zip } = await page.evaluate(async (api) => {
      const response = await fetch(`${api}/archive`, { method: "POST", credentials: "include" });
      return { status: response.status, zip: [...new Uint8Array(await response.arrayBuffer())] };
    }, WEDDING_API);
    const events = Object.entries(unzipSync(Uint8Array.from(zip))).find(([name]) =>
      name.endsWith("/events.csv"),
    );
    return { status, events: new TextDecoder().decode(events?.[1]) };
  });
  flow.check("the wedding's download answers", 200, wedding.status);
  flow.check(
    "its events.csv carries the city and country",
    true,
    wedding.events.includes(CITY_CELLS),
  );

  const listed = await flow.step("read the Kitchen Tea in the events list", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${CIRE_EVENT_EDIT.weddingId}/events/list`);
    const rows = responseTo(page, "GET", `${WEDDING_API}/events`);
    await page.reload();
    expect((await rows).status(), "events read").toBe(200);
    const card = page
      .getByRole("listitem")
      .filter({ has: page.getByText(CIRE_EVENT_EDIT.event, { exact: true }) });
    const detail = (term: string) =>
      card.locator("dt").filter({ hasText: term }).locator("xpath=following-sibling::dd[1]");
    await expect(detail("Run of show")).toBeVisible();
    const eyebrow = await eyebrowOver(
      card.getByRole("heading", { name: CIRE_EVENT_EDIT.event, exact: true }),
    );
    await expect(
      page
        .getByRole("tabpanel", { name: "List" })
        .getByRole("heading", { name: "Events", exact: true, level: 2 }),
      "the view keeps a heading, unseen",
    ).toHaveCount(1);
    await detail("Run of show").scrollIntoViewIfNeeded();
    await shot(page, "events-list-1280");
    return {
      runOfShow: (await detail("Run of show").textContent()) ?? "",
      policy: (await detail("Guest policy").textContent()) ?? "",
      city: (await detail("City").textContent()) ?? "",
      gettingThere: (await detail("Getting there").textContent()) ?? "",
      eyebrow,
    };
  });
  flow.check("the events list: no eyebrow over the event's heading", "", listed.eyebrow);
  flow.check(
    "the events list shows the run of show in the order guests read it",
    "4:00 pm  Tea is poured\n4:45 pm  Garden games\n5:15 pm  Speeches",
    listed.runOfShow,
  );
  flow.check("the events list shows the city", CIRE_EVENT_EDIT.city.shown, listed.city);
  flow.check(
    "the events list shows the guest policy, presets then the note",
    `Adults only\nPlus-ones welcome\n${CIRE_EVENT_EDIT.policyNote}`,
    listed.policy,
  );
  flow.check(
    "the events list shows the getting-there notes",
    CIRE_EVENT_EDIT.gettingThere,
    listed.gettingThere,
  );

  const eli = queryOne<{ id: string }>(
    DB_FILES.cire,
    "SELECT g.id AS id FROM guests g JOIN families f ON f.id = g.family_id WHERE f.public_id = ? AND g.first_name = ?",
    CIRE_EVENT_EDIT.allowedGuest.code,
    CIRE_EVENT_EDIT.allowedGuest.firstName,
  );
  const allowed = await flow.step("allow Eli a plus-one", () =>
    page.evaluate(
      async (url) => {
        const response = await fetch(url, {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ allowed: true }),
        });
        return response.status;
      },
      `${WEDDING_API}/guests/${encodeURIComponent(eli?.id ?? "missing")}/plus-one`,
    ),
  );
  flow.check("Eli allowed a plus-one", 200, allowed);

  const LEGACY_API = `${ORIGINS.cireApi}/api/organiser/weddings/${CIRE_LEGACY_EVENT.weddingId}`;
  const legacyRowOf = (id: string) =>
    queryOne<{
      name: string;
      start_at: string;
      end_at: string;
      timezone: string;
      address: string | null;
    }>(
      DB_FILES.cire,
      "SELECT name, start_at, end_at, timezone, address FROM events WHERE id = ?",
      id,
    );
  const heldFields = (r: ReturnType<typeof legacyRowOf>) =>
    `${JSON.stringify(r?.name)} / ${r?.start_at} / ${r?.end_at} / ${r?.timezone}`;
  const STORED = CIRE_LEGACY_EVENT.stored;
  const legacyCard = page
    .getByRole("listitem")
    .filter({ has: page.getByText("Untitled event", { exact: true }) })
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });
  const otherCard = page
    .getByRole("listitem")
    .filter({ has: page.getByText(CIRE_LEGACY_EVENT.otherName, { exact: true }) })
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });

  const legacyListed = await flow.step(
    "open the events editor of a wedding with an event saved before the checks",
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${CIRE_LEGACY_EVENT.weddingId}/events/edit`);
      const rows = responseTo(page, "GET", `${LEGACY_API}/events`);
      await page.reload();
      expect((await rows).status(), "events read").toBe(200);
      await expect(legacyCard).toBeVisible();
      await shot(page, "legacy-event-row");
      return (await legacyCard.textContent()) ?? "";
    },
  );
  flow.check(
    "the row says its saved details need fixing",
    true,
    legacyListed.includes("Saved details need fixing — open it to see them."),
  );

  const aroundIt = await flow.step("save an edit to the other event around it", async () => {
    await otherCard.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("Address").fill(CIRE_LEGACY_EVENT.address);
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    return saveScheduleOf(LEGACY_API);
  });
  flow.check("the save around it applied", 200, aroundIt.status);
  flow.check(
    "the other event's address changed",
    CIRE_LEGACY_EVENT.address,
    legacyRowOf(CIRE_LEGACY_EVENT.otherId)?.address ?? "missing",
  );
  flow.check(
    "the legacy event keeps the values it was saved with",
    `${JSON.stringify(STORED.name)} / ${STORED.start_at} / ${STORED.end_at} / ${STORED.timezone}`,
    heldFields(legacyRowOf(CIRE_LEGACY_EVENT.legacyId)),
  );

  const fixing = await flow.step("open the legacy event and fix it", async () => {
    await legacyCard.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(drawer).toBeVisible();
    const warning = drawer
      .getByText("These saved details need fixing. Your other changes still save.")
      .locator("xpath=..");
    await expect(warning).toBeVisible();
    await shot(page, "legacy-event-drawer");
    const toFix = (await warning.locator("p").allTextContents()).join(" ");

    await drawer.getByLabel("Start time").fill(CIRE_LEGACY_EVENT.fixedStartTime);
    const save = page.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    const waited = await drawer
      .getByText("Choose a timezone from the list.", { exact: true })
      .count();

    await drawer.getByLabel("Timezone").selectOption(CIRE_LEGACY_EVENT.fixedZone);
    await drawer.getByLabel("Event name").fill(CIRE_LEGACY_EVENT.fixedName);
    await expect(warning).toBeHidden();
    await expect(save).toBeEnabled();
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    return { toFix, waited, ...(await saveScheduleOf(LEGACY_API)) };
  });
  flow.check(
    "the drawer lists each saved value to fix",
    "These saved details need fixing. Your other changes still save. Event name is required. Re-enter the start time. Re-enter the end time. Choose a timezone from the list.",
    fixing.toFix,
  );
  flow.check("a time edited on that zone waits for a zone", 1, fixing.waited);
  flow.check("the fix applied", 200, fixing.status);
  flow.check(
    "the fixed event holds a name, its zone, and both times stamped from it",
    `${JSON.stringify(CIRE_LEGACY_EVENT.fixed.name)} / ${CIRE_LEGACY_EVENT.fixed.start_at} / ${CIRE_LEGACY_EVENT.fixed.end_at} / ${CIRE_LEGACY_EVENT.fixed.timezone}`,
    heldFields(legacyRowOf(CIRE_LEGACY_EVENT.legacyId)),
  );

  const LIST_API = `${ORIGINS.cireApi}/api/organiser/weddings`;
  const banner = page.getByTestId("guest-data-bound");
  const bannerWords = async () => ({
    headline: ((await banner.locator("p").first().textContent()) ?? "").trim(),
    text: ((await banner.textContent()) ?? "").replace(/\s+/g, " ").trim(),
  });
  const shootBanner = async (name: string) => {
    for (const [label, size] of [
      ["1280", DESKTOP],
      ["390", PHONE],
    ] as const) {
      await page.setViewportSize(size);
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await shot(page, `${name}-${label}-${scheme}`);
      }
    }
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ colorScheme: "light" });
  };

  const near = await flow.step("open a wedding two months short of its three years", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${CIRE_BOUND.weddingId}/overview`);
    const list = responseTo(page, "GET", LIST_API);
    await page.reload();
    expect((await list).status(), "list read").toBe(200);
    await expect(banner).toBeVisible();
    await shootBanner("bound-near");
    return { ...(await bannerWords()), role: await banner.getAttribute("role") };
  });
  flow.check(
    "the banner says from when the guest list goes",
    `From ${CIRE_BOUND.from}, Cire will delete this wedding's guest list.`,
    near.headline,
  );
  flow.check(
    "the banner names the event Cire cannot date",
    true,
    near.text.includes(`Cire can't read the date and time of this event: ${CIRE_BOUND.ceremony},`),
  );
  flow.check("the banner is a standing note, not an alert", "none", near.role ?? "none");

  const passed = await flow.step("open it again once its three years have passed", async () => {
    writeRow(
      DB_FILES.cire,
      "UPDATE weddings SET created_at = ? WHERE id = ?",
      CIRE_BOUND.pastCreatedAt,
      CIRE_BOUND.weddingId,
    );
    const list = responseTo(page, "GET", LIST_API);
    await page.reload();
    expect((await list).status(), "list read").toBe(200);
    await expect(banner).toContainText("Cire is deleting this wedding's guest list.");
    await shot(page, "bound-passed-1280-light");
    return bannerWords();
  });
  flow.check(
    "past its three years, the banner says the guest list is being deleted",
    "Cire is deleting this wedding's guest list.",
    passed.headline,
  );

  const ceremonyRow = () =>
    queryOne<{ start_at: string }>(
      DB_FILES.cire,
      "SELECT start_at FROM events WHERE id = ?",
      CIRE_BOUND.ceremonyId,
    );
  const fixed = await flow.step("set the Ceremony's time from the banner", async () => {
    const rows = responseTo(page, "GET", `${LIST_API}/${CIRE_BOUND.weddingId}/events`);
    await banner.getByRole("button", { name: "Edit events" }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/w/${CIRE_BOUND.weddingId}/events/edit`);
    expect((await rows).status(), "events read").toBe(200);
    const ceremony = page
      .getByRole("listitem")
      .filter({ has: page.getByText(CIRE_BOUND.ceremony, { exact: true }) })
      .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) });
    await ceremony.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("Start time").fill(CIRE_BOUND.startTime);
    await drawer.getByRole("button", { name: "Done" }).click();
    await expect(drawer).toBeHidden();
    const list = responseTo(page, "GET", LIST_API);
    const saved = await saveScheduleOf(`${LIST_API}/${CIRE_BOUND.weddingId}`);
    expect((await list).status(), "list read").toBe(200);
    await expect(banner).toBeHidden();
    return saved;
  });
  flow.check("the Ceremony's time applied", 200, fixed.status);
  flow.check(
    "the Ceremony's Start now holds a date and a time",
    CIRE_BOUND.fixedStartAt,
    ceremonyRow()?.start_at ?? "missing",
  );

  const empty = await flow.step(
    "open a wedding with no events two months short of its three years",
    async () => {
      await page.goto(`${ORIGINS.cireHost}/#/w/${CIRE_BOUND.emptyWeddingId}/overview`);
      await expect(banner).toBeVisible();
      await expect(page.getByText("Schedule saved")).toBeHidden();
      await shootBanner("bound-no-events");
      return {
        ...(await bannerWords()),
        action: ((await banner.getByRole("button").textContent()) ?? "").trim(),
      };
    },
  );
  flow.check(
    "a wedding with no events is warned from its own day",
    `From ${CIRE_BOUND.emptyFrom}, Cire will delete this wedding's guest list.`,
    empty.headline,
  );
  flow.check(
    "the banner says the wedding has no events",
    true,
    empty.text.includes("This wedding has no events,"),
  );
  flow.check("its button adds an event", "Add an event", empty.action);

  const palette = page.getByRole("dialog", { name: "Command palette" });
  const paletteSearch = palette.getByRole("combobox", { name: "Search commands" });
  const jumped = await flow.step("jump to the invite from the command palette", async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await expect(paletteSearch).toBeFocused();
    await paletteSearch.pressSequentially("invite");
    const rows = palette.getByRole("option");
    await expect(rows).toHaveCount(2);
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
    await shot(page, "palette");
    const found = (await rows.allTextContents())
      .map((text) => /^(Guests|Invite)/.exec(text)?.[1] ?? text)
      .join(" | ");
    await page.keyboard.press("Enter");
    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/w/${CIRE_BOUND.emptyWeddingId}/invite`);
    return { found, url: new URL(page.url()).hash };
  });
  flow.check(
    "the palette finds two rows for invite, in the rail's order",
    "Guests | Invite",
    jumped.found,
  );
  flow.check(
    "Enter runs the highlighted row",
    `#/w/${CIRE_BOUND.emptyWeddingId}/invite`,
    jumped.url,
  );

  const dismissed = await flow.step(
    "close the palette with Escape while it holds a query",
    async () => {
      const pill = page.getByRole("button", { name: "Search and jump to" });
      await pill.focus();
      await page.keyboard.press("ControlOrMeta+k");
      await expect(palette).toBeVisible();
      const reopened = await paletteSearch.inputValue();
      await paletteSearch.pressSequentially("gu");
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();
      return {
        reopened,
        focusBack: await pill.evaluate((el) => el === document.activeElement),
      };
    },
  );
  flow.check("the palette reopens with an empty query", "", dismissed.reopened);
  flow.check(
    "Escape closes the palette and hands focus back to where it opened",
    true,
    dismissed.focusBack,
  );

  const claimed = await flow.step("open the invitation from Preview invite", async () => {
    const minted = await page.evaluate(async (url) => {
      const response = await fetch(url, { method: "POST", credentials: "include" });
      return { status: response.status, ...((await response.json()) as { publicId: string }) };
    }, `${WEDDING_API}/preview-code`);
    expect(minted.status, "preview code").toBe(200);

    await page.setViewportSize(PHONE);
    const claim = responseTo(page, "POST", CLAIM_URL);
    await page.goto(
      `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_EVENT_EDIT.slug}&code=${encodeURIComponent(minted.publicId)}&envelope=1`,
    );
    const response = await claim;
    const text = await response.text();
    const body = JSON.parse(text) as { events: ClaimedEvent[] };
    await expect(page.getByText("Preview mode. Every event is shown")).toBeVisible();
    return {
      status: response.status(),
      namesCity: text.includes(CIRE_EVENT_EDIT.city.name),
      event: body.events.find((e) => e.name === CIRE_EVENT_EDIT.event),
    };
  });
  flow.check("claim with the preview code", 200, claimed.status);
  flow.check("the claim does not send the city", false, claimed.namesCity);
  flow.check(
    "claim response carries the venue name",
    CIRE_EVENT_EDIT.venueName,
    claimed.event?.venueName ?? "missing",
  );
  flow.check(
    "claim response carries the description",
    CIRE_EVENT_EDIT.description,
    claimed.event?.description ?? "missing",
  );
  flow.check(
    "claim response carries the run of show, in the organiser's order",
    ORGANISER_ORDER,
    joined(claimed.event?.runOfShow ?? []),
  );
  flow.check(
    "claim response carries the getting-there notes",
    CIRE_EVENT_EDIT.gettingThere,
    claimed.event?.gettingThere ?? "missing",
  );
  flow.check(
    "claim response carries the guest policy, without welcome for a household that may bring no one",
    `adults_only / null / ${CIRE_EVENT_EDIT.policyNote}`,
    `${claimed.event?.childrenPolicy} / ${claimed.event?.plusOnePolicy} / ${claimed.event?.guestPolicyNote}`,
  );

  await flow.step("decline optional storage", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });

  await invitePreviewFeedback(flow, page);

  const sheet = page.getByRole("dialog");
  const details = sheet.locator('[data-panel="details"]');
  const openKitchenTea = async () => {
    await page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: CIRE_EVENT_EDIT.event }) })
      .getByRole("button", { name: "Event details" })
      .click();
    await expect(
      sheet.getByRole("heading", { name: new RegExp(`^Details.*${CIRE_EVENT_EDIT.event}`) }),
    ).toBeVisible();
  };

  const where = await flow.step("open the Kitchen Tea's details", async () => {
    await openKitchenTea();
    const name = details.getByText(CIRE_EVENT_EDIT.venueName, { exact: true });
    const address = details.getByText(CIRE_EVENT_EDIT.address, { exact: true });
    await expect(name).toBeVisible();
    await expect(address).toBeVisible();
    await shot(page, "sheet");
    const nameBox = (await name.boundingBox())!;
    const addressBox = (await address.boundingBox())!;
    return {
      nameAbove: nameBox.y + nameBox.height <= addressBox.y,
      namesCity: (await page.content()).includes(CIRE_EVENT_EDIT.city.name),
    };
  });
  flow.check("the guest's page does not hold the city", false, where.namesCity);
  flow.check("the venue name sits above the address", true, where.nameAbove);

  const layout = await flow.step("read the sheet's blocks, in order", async () => {
    await expect(details.getByText(CIRE_EVENT_EDIT.policyNote, { exact: true })).toBeVisible();
    const read = await details.evaluate((panel) => {
      const sections = [...panel.querySelectorAll("h3")];
      const dl = panel.querySelector("dl");
      const runOfShow = sections.find((h) => h.textContent === "Run of show");
      return {
        terms: [...panel.querySelectorAll("dt")].map((dt) => dt.textContent?.trim()).join(" | "),
        sections: sections.map((h) => h.textContent).join(" | "),
        factsFirst:
          dl !== null &&
          runOfShow !== undefined &&
          (dl.compareDocumentPosition(runOfShow) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        lines: [...panel.querySelectorAll("ol > li")]
          .map((li) => li.textContent?.replace(/\s+/g, " ").trim())
          .join(" | "),
        policy: panel.querySelector("dl > div:last-child dd p")?.textContent ?? "",
        text: panel.textContent ?? "",
      };
    });
    for (const [label, size] of [
      ["390", PHONE],
      ["1280", DESKTOP],
    ] as const) {
      await page.setViewportSize(size);
      await sheet.evaluate(async (d) => {
        (d.lastElementChild as HTMLElement).scrollTop = 0;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      await shot(page, `sheet-${label}-facts`);
      await details.getByText("Run of show", { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `sheet-${label}-run-of-show`);
      await details.getByText("Getting there", { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `sheet-${label}-getting-there`);
    }
    await page.setViewportSize(PHONE);
    return read;
  });
  flow.check("the facts end with the guest policy", "When | Where | Guest policy", layout.terms);
  flow.check(
    "then the run of show, the occasion and getting there",
    "Run of show | About | Dress Code | Inspiration | Getting there",
    layout.sections,
  );
  flow.check("the facts come before the run of show", true, layout.factsFirst);
  flow.check(
    "the run of show reads in time order",
    "4:00 pm Tea is poured | 4:45 pm Garden games | 5:15 pm Speeches",
    layout.lines,
  );
  flow.check("the policy says adults only", CIRE_EVENT_EDIT.children, layout.policy);
  flow.check(
    "a household that may bring no plus-one is not told they are welcome",
    false,
    layout.text.includes("Plus-ones welcome"),
  );

  const about = await flow.step("read the description under About", async () => {
    const text = details.getByText(/^High tea on the lawn/);
    await text.scrollIntoViewIfNeeded();
    await expect(text).toBeVisible();
    return (await text.textContent()) ?? "";
  });
  flow.check("About shows the description, line breaks kept", CIRE_EVENT_EDIT.description, about);

  const gettingThere = await flow.step("read the getting-there notes", async () => {
    const text = details.getByText(/^Park on Sample Lane/);
    await text.scrollIntoViewIfNeeded();
    await expect(text).toBeVisible();
    return (await text.textContent()) ?? "";
  });
  flow.check(
    "Getting there shows the notes, line breaks kept",
    CIRE_EVENT_EDIT.gettingThere,
    gettingThere,
  );

  const ics = await flow.step("download the calendar file", async () => {
    await details.getByRole("button", { name: "Add to calendar" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Apple / Outlook (.ics)" }).click();
    const file = await (await download).path();
    return readFileSync(file, "utf8").replace(/\r\n /g, "").split("\r\n");
  });
  flow.check(
    "calendar LOCATION is the venue name, then the address",
    `LOCATION:${icsText(`${CIRE_EVENT_EDIT.venueName}, ${CIRE_EVENT_EDIT.address}`)}`,
    ics.find((line) => line.startsWith("LOCATION:")) ?? "missing",
  );
  flow.check(
    "calendar DESCRIPTION opens with the description",
    true,
    (ics.find((line) => line.startsWith("DESCRIPTION:")) ?? "").startsWith(
      `DESCRIPTION:${icsText(CIRE_EVENT_EDIT.description)}`,
    ),
  );

  const publicInvite = await flow.step("read the public invite payload", async () => {
    const response = await page.request.get(
      `${ORIGINS.cireApi}/api/invite/${CIRE_EVENT_EDIT.slug}`,
    );
    flow.recordRequest("GET", response.url(), response.status());
    return { status: response.status(), text: await response.text() };
  });
  flow.check("public invite read", 200, publicInvite.status);
  flow.check(
    "the public invite carries none of the run of show, notes or policy",
    false,
    [GAMES.label, "Park on Sample Lane", CIRE_EVENT_EDIT.policyNote, "adults_only"].some((s) =>
      publicInvite.text.includes(s),
    ),
  );

  const whenOf = async (panel: Locator) =>
    (await panel.locator("dl > div").first().locator("dd > p").allTextContents()).join(" | ");
  const eliSheet = await flow.step("open the Kitchen Tea as Eli's household", async () => {
    await page.goto("about:blank");
    const claim = responseTo(page, "POST", CLAIM_URL);
    await page.goto(
      `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_EVENT_EDIT.slug}&code=${CIRE_EVENT_EDIT.allowedGuest.code}`,
    );
    const response = await claim;
    const status = response.status();
    const body = (await response.json()) as { events: ClaimedEvent[] };
    const plusOnePolicy =
      body.events.find((e) => e.name === CIRE_EVENT_EDIT.event)?.plusOnePolicy ?? "missing";
    await openKitchenTea();
    const policy = details.locator("dl > div:last-child dd p").first();
    await expect(policy).toContainText("Plus-ones welcome");
    await policy.scrollIntoViewIfNeeded();
    await shot(page, "sheet-allowed-household");
    return {
      status,
      plusOnePolicy,
      policy: (await policy.textContent()) ?? "",
      when: await whenOf(details),
    };
  });
  flow.check("claim with Eli's code", 200, eliSheet.status);
  flow.check(
    "the claim sends welcome to a household that may bring a plus-one",
    "welcome",
    eliSheet.plusOnePolicy,
  );
  flow.check(
    "a household that may bring a plus-one is told they are welcome",
    true,
    eliSheet.policy.includes("Plus-ones welcome"),
  );

  const withoutTemporal = await flow.step(
    "open the Kitchen Tea again in a browser with no Temporal",
    async () => {
      const bare = await flow.newPage(context);
      const errors: string[] = [];
      bare.on("pageerror", (error) => errors.push(error.message));
      await bare.addInitScript(() => {
        Reflect.deleteProperty(globalThis, "Temporal");
      });
      await bare.setViewportSize(PHONE);
      await bare.goto(`${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_EVENT_EDIT.slug}`);
      await bare
        .getByRole("article")
        .filter({ has: bare.getByRole("heading", { name: CIRE_EVENT_EDIT.event }) })
        .getByRole("button", { name: "Event details" })
        .click();
      const panel = bare.getByRole("dialog").locator('[data-panel="details"]');
      await expect(panel.getByRole("button", { name: "Add to calendar" })).toBeVisible();
      await shot(bare, "sheet-no-temporal");
      const seen = {
        temporal: await bare.evaluate(() => "Temporal" in globalThis),
        when: await whenOf(panel),
        errors: errors.join(" | "),
      };
      await bare.close();
      return seen;
    },
  );
  flow.check("that browser has no Temporal", false, withoutTemporal.temporal);
  flow.check("the date and times read the same there", eliSheet.when, withoutTemporal.when);
  flow.check("the event's day is named", true, /\d{4}/.test(withoutTemporal.when));
  flow.check("and no script on the page fails", "", withoutTemporal.errors);
});
