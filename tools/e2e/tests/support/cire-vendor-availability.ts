import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { shoot } from "./cire-fund-gift";
import { expect, queryOne, type Flow } from "./fixtures";

const { dated, undated, ceremony, lunch, listing } = CIRE_ORGANISER.availability;
const FLOW = "cire-registry-money";
const VENDOR_CALENDAR = `${ORIGINS.cireApi}/api/vendor/orgs/${listing.orgId}/availability`;

const storedDays = (): string =>
  queryOne<{ days: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(date || ' ' || status, ', ') AS days
       FROM (SELECT date, status FROM vendor_availability
              WHERE directory_vendor_id = ? ORDER BY date)`,
    listing.id,
  )?.days ?? "";

async function turnTo(page: Page, month: string): Promise<void> {
  const heading = page.getByRole("heading", { name: /^[A-Z][a-z]+ \d{4}$/ });
  await expect(heading).toBeVisible();
  while ((await heading.textContent())?.trim() !== month) {
    const shown = (await heading.textContent()) ?? "";
    await page.getByRole("button", { name: /next month/i }).click();
    await expect(heading).not.toHaveText(shown);
  }
}

async function save(page: Page): Promise<number> {
  const answered = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url() === VENDOR_CALENDAR,
  );
  await page.getByRole("button", { name: "Save calendar", exact: true }).click();
  const status = (await answered).status();
  await expect(page.getByText("Nothing to save")).toBeVisible();
  return status;
}

async function browse(flow: Flow, page: Page, weddingId: string) {
  const directory = await flow.newPage(page.context());
  const read = directory.waitForResponse((r) =>
    r.url().startsWith(`${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/directory?`),
  );
  await directory.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors/browse`);
  const body = await (await read).text();
  await expect(directory.getByText(listing.name, { exact: true })).toBeVisible({ timeout: 60_000 });
  const lines = await directory
    .getByRole("list", { name: "Your events" })
    .getByRole("listitem")
    .allInnerTexts();
  return { directory, body, lines: lines.map((line) => line.replace(/\s+/g, " ")).join(" | ") };
}

async function openListing(directory: Page) {
  await directory
    .getByRole("listitem")
    .filter({ hasText: listing.name })
    .getByRole("button", { name: "View", exact: true })
    .click();
  const dialog = directory.getByRole("dialog", { name: listing.name });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * A vendor marks its days in the vendor portal, and a couple sees them against
 * each of their events in the directory. Signed in already: the vendor portal
 * takes the host portal's session, as cookies on localhost ignore the port.
 */
export async function vendorAvailabilitySteps(flow: Flow, page: Page): Promise<void> {
  const before = await flow.step("directory: a vendor that has marked no day", async () => {
    const { directory, lines } = await browse(flow, page, dated.weddingId);
    const dialog = await openListing(directory);
    await expect(dialog.getByText(`${listing.name} hasn't marked any days yet.`)).toBeVisible();
    await directory.close();
    return lines;
  });
  flow.check("its card says nothing of the couple's events", "", before);

  const vendor = await flow.newPage(page.context());
  const marked = await flow.step("vendor portal: mark Saturdays free and one booked", async () => {
    await vendor.goto(`${ORIGINS.cireVendor}/#/orgs/${listing.orgId}`);
    await vendor.getByRole("button", { name: "Mark your days" }).click({ timeout: 60_000 });
    await expect(vendor).toHaveURL(new RegExp(`#/orgs/${listing.orgId}/availability$`));
    await turnTo(vendor, "March 2027");
    await vendor.getByRole("button", { name: "Saturdays: mark as Available" }).click();
    await expect(vendor.getByText("4 unsaved days")).toBeVisible();
    await turnTo(vendor, "April 2027");
    await vendor.getByRole("button", { name: "Booked", exact: true }).click();
    await vendor.getByLabel(/\b10 April 2027, not marked/).click();
    await expect(vendor.getByText("5 unsaved days")).toBeVisible();
    await shoot(vendor, FLOW, "vendor-availability-unsaved.png");
    return save(vendor);
  });
  flow.check("cire-api saves them", 200, marked);
  flow.check(
    "the days stored",
    "2027-03-06 available, 2027-03-13 available, 2027-03-20 available, 2027-03-27 available, 2027-04-10 booked",
    storedDays(),
  );

  const seen = await flow.step("directory: each event against the vendor's days", async () => {
    const { directory, body, lines } = await browse(flow, page, dated.weddingId);
    await directory.getByRole("list", { name: "Your events" }).scrollIntoViewIfNeeded();
    await shoot(directory, FLOW, "directory-event-availability.png");
    const dialog = await openListing(directory);
    const month = dialog.getByRole("heading", { name: /^[A-Z][a-z]+ \d{4}$/ });
    await expect(month).toBeVisible();
    const opensOn = (await month.textContent())?.trim() ?? "";
    await expect(
      dialog.getByLabel(new RegExp(`\\b6 March 2027, Available, your ${ceremony.name}`)),
    ).toBeVisible();
    await shoot(directory, FLOW, "directory-listing-calendar.png");
    await dialog.getByRole("button", { name: new RegExp(`^${lunch.name}`) }).click();
    await expect(month).toHaveText("April 2027");
    await expect(
      dialog.getByLabel(new RegExp(`\\b10 April 2027, Unavailable, your ${lunch.name}`)),
    ).toBeVisible();
    await directory.close();
    return { lines, opensOn, saysBooked: /booked|blocked/.test(body) };
  });
  flow.check(
    "the card names each event, its day and the answer",
    `${ceremony.name} Sat, 6 Mar 2027 AVAILABLE | ${lunch.name} Sat, 10 Apr 2027 UNAVAILABLE`,
    seen.lines,
  );
  flow.check("the calendar opens on the first event's month", "March 2027", seen.opensOn);
  flow.check("the couple is never told a day is booked", false, seen.saysBooked);

  const eventless = await flow.step("directory: a wedding with no events", async () => {
    const { directory, lines } = await browse(flow, page, undated.weddingId);
    const dialog = await openListing(directory);
    await expect(dialog.getByRole("group", { name: `${listing.name}'s days` })).toBeVisible();
    await directory.close();
    return lines;
  });
  flow.check("its cards say nothing of events", "", eventless);

  const cleared = await flow.step("vendor portal: clear the booked day", async () => {
    await vendor.getByRole("button", { name: "Clear", exact: true }).click();
    await vendor.getByLabel(/\b10 April 2027, Booked/).click();
    return save(vendor);
  });
  flow.check("cire-api saves the clearing", 200, cleared);
  const after = await flow.step("directory: the cleared day", async () => {
    const { directory, lines } = await browse(flow, page, dated.weddingId);
    await directory.close();
    return lines;
  });
  flow.check(
    "only the other event has a line",
    `${ceremony.name} Sat, 6 Mar 2027 AVAILABLE`,
    after,
  );
  await vendor.close();
}
