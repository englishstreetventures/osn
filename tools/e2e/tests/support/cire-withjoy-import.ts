import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, queryOne, type Flow, writeRow } from "./fixtures";

const MAIN = "Ceremony";
const SIDE = "Rehearsal";
const MISSING = "Farewell Brunch";
const SMITH = "Smith";

const EVENTS_CSV = [
  "Event Name,Start,Timezone",
  `${MAIN},2027-05-01T15:00,Australia/Sydney`,
  `${SIDE},2027-04-30T17:00,Australia/Sydney`,
].join("\n");

const EXPORT_HEADERS = [
  "Title (Optional)",
  "First Name",
  "Last Name",
  "Suffix (Optional)",
  "Email (Optional)",
  "Phone Number (Optional)",
  "Name on Envelope (Optional)",
  "Party (Optional)",
  "Address Line 1 (Optional)",
  "Address Line 2 (Optional)",
  "City (Optional)",
  "State/Region (Optional)",
  "Postal Code (Optional)",
  "Country (Optional)",
  "Tags (Optional)",
  "ID",
  "RSVP",
  `RSVP / ${SIDE}`,
  `RSVP / ${MISSING}`,
  "Which song gets you dancing?",
] as const;

interface FileGuest {
  readonly first: string;
  readonly last: string;
  readonly id: string;
  readonly party?: string;
  readonly main?: "Accept" | "Decline";
  readonly side?: "Accept" | "Decline";
  readonly missing?: "Accept";
}

function exportCsv(people: readonly FileGuest[]): string {
  const rows = people.map((g) => {
    const cells: Partial<Record<(typeof EXPORT_HEADERS)[number], string>> = {
      "First Name": g.first,
      "Last Name": g.last,
      "Email (Optional)": `${g.id}@example.test`,
      "Phone Number (Optional)": "+61 491 570 156",
      "Party (Optional)": g.party,
      "Address Line 1 (Optional)": "1 Example Street",
      "Tags (Optional)": "Table one",
      ID: g.id,
      RSVP: g.main,
      [`RSVP / ${SIDE}`]: g.side,
      [`RSVP / ${MISSING}`]: g.missing,
    };
    return EXPORT_HEADERS.map((header) => cells[header] ?? "").join(",");
  });
  return [EXPORT_HEADERS.join(","), ...rows].join("\n");
}

const JOHN = { first: "John", last: SMITH, id: "wj-made-up-1", party: "Party 1" } as const;
const MARY = { first: "Mary", last: SMITH, id: "wj-made-up-2", party: "Party 1" } as const;
const OMAR = { first: "Omar", last: SMITH, id: "wj-made-up-3", party: "Party 2" } as const;
const PRIYA = { first: "Priya", last: SMITH, id: "wj-made-up-4", party: "Party 2" } as const;
const LENA = { first: "Lena", last: "Okafor", id: "wj-made-up-5" } as const;
const KOFI = { first: "Kofi", last: "Mensah", id: "wj-made-up-6" } as const;

const FIRST_EXPORT: readonly FileGuest[] = [
  { ...JOHN, main: "Accept", side: "Accept" },
  { ...MARY, main: "Accept", side: "Decline" },
  { ...OMAR, main: "Decline" },
  PRIYA,
  { ...LENA, missing: "Accept" },
];
const SECOND_EXPORT: readonly FileGuest[] = [
  { ...JOHN, main: "Accept", side: "Accept" },
  { ...MARY, last: "Park", main: "Accept", side: "Decline" },
  { ...OMAR, first: "Omari", main: "Decline" },
  { ...PRIYA, party: "Party 3" },
  { ...LENA, party: "Party 3", missing: "Accept" },
  { ...KOFI, main: "Accept", side: "Accept" },
];

interface GuestRow {
  readonly id: string;
  readonly externalId: string | null;
  readonly name: string;
  readonly email: string | null;
  readonly familyId: string;
  readonly familyName: string;
  readonly code: string;
  readonly events: readonly string[];
}

function guestRows(weddingId: string): readonly GuestRow[] {
  const row = queryOne<{ rows: string }>(
    DB_FILES.cire,
    `SELECT json_group_array(json_object(
              'id', g.id, 'externalId', g.external_id, 'email', g.email,
              'name', g.first_name || ' ' || g.last_name,
              'familyId', f.id, 'familyName', f.family_name, 'code', f.public_id,
              'events', json((SELECT json_group_array(e.name) FROM guest_events ge
                           JOIN events e ON e.id = ge.event_id WHERE ge.guest_id = g.id)))) AS rows
       FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.wedding_id = ? AND f.kind = 'guest'`,
    weddingId,
  );
  return JSON.parse(row?.rows ?? "[]") as GuestRow[];
}

const holderOf = (rows: readonly GuestRow[], guest: FileGuest): GuestRow | undefined =>
  rows.find((row) => row.externalId === guest.id);
const invitedTo = (rows: readonly GuestRow[], event: string): number =>
  rows.filter((row) => row.events.includes(event)).length;
const householdsOf = (rows: readonly GuestRow[], familyName?: string): number =>
  new Set(
    rows
      .filter((row) => familyName === undefined || row.familyName === familyName)
      .map((row) => row.familyId),
  ).size;

/**
 * A couple brings their guests from WithJoy, on a wedding of theirs with no
 * events and no guests. They upload a schedule, then a made-up "Export All
 * Guests" file with two parties of one surname, a guest alone, an event the
 * schedule has and one it lacks, and pick the main event. A later export
 * changes a surname and a first name, adds a guest and puts one with another
 * household; they say who the renamed guest is, move the other, and apply. No
 * step or check writes a guest's name, ID or invite code to the record. Leaves
 * `page` on the wedding's guest import.
 */
export async function importFromWithJoy(flow: Flow, page: Page, weddingId: string): Promise<void> {
  const changes = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/changes`;
  const shots = resolve(SCREENSHOT_DIR, "cire-withjoy-import");
  mkdirSync(shots, { recursive: true });

  const answers = (op: "preview" | "apply") =>
    page.waitForResponse((r) => r.url() === `${changes}/${op}` && r.request().method() === "POST");
  const openImport = async (kind: "events" | "guests") => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/${kind}/edit`);
    const spreadsheet =
      kind === "events"
        ? page.getByRole("button", { name: "Spreadsheet", exact: true })
        : page.getByRole("radio", { name: /Spreadsheet import/ });
    await spreadsheet.click({ timeout: 60_000 });
    await expect(page.getByLabel(`${kind}.csv`)).toBeVisible();
  };
  const preview = async (kind: "events" | "guests", csv: string) => {
    await page.getByLabel(`${kind}.csv`).setInputFiles({
      name: `${kind}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    const answer = answers("preview");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    expect((await answer).status(), "preview").toBe(200);
  };
  const applyImport = page.getByRole("button", { name: "Apply import" });
  const apply = async () => {
    await expect(applyImport).toBeEnabled();
    const answer = answers("apply");
    const reloaded = page.waitForEvent("load");
    await applyImport.click();
    const status = (await answer).status();
    await reloaded;
    return status === 200;
  };

  const heading = page.getByRole("heading", { name: /^From WithJoy:/ });
  const mainEvent = page.getByRole("combobox", {
    name: "Which event is everyone in this file invited to?",
  });
  const update = page.getByRole("button", { name: "Update preview" });
  const updatePreview = async () => {
    const answer = answers("preview");
    await update.click();
    expect((await answer).status(), "update preview").toBe(200);
    await expect(heading).toBeFocused();
    await expect(update).toHaveCount(0);
  };
  const said = (text: string) => page.getByRole("listitem").filter({ hasText: text });
  const shoot = async (name: string) => {
    const viewport = page.viewportSize();
    for (const [width, height, device] of [
      [1280, 720, "desktop"],
      [390, 844, "phone"],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({
        path: resolve(shots, `${name}-${device}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
    if (viewport) await page.setViewportSize(viewport);
  };

  const scheduled = await flow.step("WithJoy: upload the wedding's schedule", async () => {
    await openImport("events");
    await preview("events", EVENTS_CSV);
    return apply();
  });
  flow.check("WithJoy: the schedule applies", true, scheduled);

  await flow.step("WithJoy: preview a first export", async () => {
    await openImport("guests");
    await preview("guests", exportCsv(FIRST_EXPORT));
    await expect(heading).toHaveText("From WithJoy: 5 guests in 3 households");
    await expect(mainEvent).toHaveValue("");
    await expect(page.getByText("your guest list will be updated from this file")).toBeVisible();
    await expect(said(`${SIDE}: this file invites new guests who answered`)).toContainText(
      "2 replied. 3 did not",
    );
    await expect(said(`${MISSING} isn't in your schedule`)).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: /Same guest, or someone new/ })).toHaveCount(
      0,
    );
  });
  await flow.step("WithJoy: pick the main event and update the preview", async () => {
    await mainEvent.selectOption(MAIN);
    await expect(applyImport).toBeDisabled();
    await updatePreview();
    await expect(mainEvent).toHaveValue(MAIN);
  });
  await flow.step("WithJoy: shoot the first report", () => shoot("first-report"));
  const firstApplied = await flow.step("WithJoy: apply the first export", apply);
  flow.check("WithJoy: the first export applies", true, firstApplied);

  const before = guestRows(weddingId);
  flow.check("WithJoy: guests added", 5, before.length);
  flow.check("WithJoy: households added", 3, householdsOf(before));
  flow.check(
    "WithJoy: two parties of one surname are two households",
    2,
    householdsOf(before, SMITH),
  );
  flow.check(
    "WithJoy: guests who hold their ID in the file",
    5,
    FIRST_EXPORT.filter((g) => holderOf(before, g)?.name === `${g.first} ${g.last}`).length,
  );
  flow.check("WithJoy: guests invited to the main event", 5, invitedTo(before, MAIN));
  flow.check(
    "WithJoy: guests invited to the side event, who replied yes or no",
    2,
    invitedTo(before, SIDE),
  );
  flow.check(
    "WithJoy: guests given an email address by the file",
    0,
    before.filter((row) => row.email !== null).length,
  );

  await flow.step("WithJoy: take one guest off the main event in the database", async () => {
    writeRow(
      DB_FILES.cire,
      `DELETE FROM guest_events
        WHERE guest_id = ? AND event_id = (SELECT id FROM events WHERE wedding_id = ? AND name = ?)`,
      holderOf(before, JOHN)!.id,
      weddingId,
      MAIN,
    );
  });

  const renamed = page.getByRole("radiogroup", {
    name: /^This file has Omari Smith where Cire has Omar Smith\. Same guest, or someone new\?$/,
  });
  const regrouped = page.getByRole("radiogroup", {
    name: /^Priya Smith is with Lena Okafor in this file, and with Omari? Smith in Cire\. Keep, or move\?$/,
  });
  const openCount = page.getByRole("status").filter({ hasText: "still open" });
  await flow.step("WithJoy: a second export asks about two guests, and Apply waits", async () => {
    await openImport("guests");
    await preview("guests", exportCsv(SECOND_EXPORT));
    await expect(heading).toHaveText("From WithJoy: 6 guests in 4 households");
    await expect(renamed.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(regrouped.getByRole("radio", { name: /^Keep with / })).toBeChecked();
    await expect(openCount).toHaveText("1 question is still open.");
    await expect(applyImport).toBeDisabled();
    await expect(applyImport).toHaveAccessibleDescription("Answer the open question above first.");
  });
  await flow.step("WithJoy: shoot the second report's questions", () => shoot("second-questions"));
  await flow.step("WithJoy: the open question takes the focus", async () => {
    await page.getByRole("button", { name: "Next open question" }).click();
    await expect(renamed.getByRole("radio", { name: "Same guest" })).toBeFocused();
  });
  await flow.step("WithJoy: answer Same guest and Move, and update the preview", async () => {
    await renamed.getByRole("radio", { name: "Same guest" }).check();
    await expect(openCount).toHaveCount(0);
    await regrouped.getByRole("radio", { name: "Move to Lena Okafor" }).check();
    await mainEvent.selectOption(MAIN);
    await expect(applyImport).toBeDisabled();
    await updatePreview();
    await expect(renamed.getByRole("radio", { name: "Same guest" })).toBeChecked();
    await expect(regrouped.getByRole("radio", { name: /^Move to / })).toBeChecked();
    await expect(said("at events they aren't invited to in Cire")).toContainText(
      `${MAIN}: John Smith`,
    );
    await expect(said("New in this file, so added:")).toContainText("Kofi Mensah");
    await expect(page.getByText("1 guest moves to another household.")).toBeVisible();
  });
  await flow.step("WithJoy: shoot the second report, answered", () => shoot("second-report"));
  const secondApplied = await flow.step("WithJoy: apply the second export", apply);
  flow.check("WithJoy: the second export applies", true, secondApplied);

  const after = guestRows(weddingId);
  const kept = FIRST_EXPORT.map((g) => ({
    guest: g,
    was: holderOf(before, g)!,
    now: holderOf(after, g),
  }));
  flow.check("WithJoy: guests after the second export", 6, after.length);
  flow.check("WithJoy: households after the second export", 4, householdsOf(after));
  flow.check(
    "WithJoy: guests of the first export who keep their row",
    5,
    kept.filter(({ was, now }) => now?.id === was.id).length,
  );
  flow.check(
    "WithJoy: guests who keep their household and invite code",
    4,
    kept.filter(({ was, now }) => now?.familyId === was.familyId && now.code === was.code).length,
  );
  flow.check(
    "WithJoy: guests who have the second export's names",
    6,
    SECOND_EXPORT.filter((g) => holderOf(after, g)?.name === `${g.first} ${g.last}`).length,
  );
  flow.check(
    "WithJoy: the moved guest is in the other household, under its code",
    true,
    holderOf(after, PRIYA)?.familyId === holderOf(before, LENA)?.familyId &&
      holderOf(after, PRIYA)?.code === holderOf(before, LENA)?.code,
  );
  flow.check(
    "WithJoy: the guest taken off the main event is still off it, and on the other",
    true,
    holderOf(after, JOHN)?.events.join() === SIDE,
  );
  flow.check(
    "WithJoy: events the new guest is invited to",
    2,
    holderOf(after, KOFI)?.events.length ?? 0,
  );
  flow.check("WithJoy: household names are as they were", 2, householdsOf(after, SMITH));
}
