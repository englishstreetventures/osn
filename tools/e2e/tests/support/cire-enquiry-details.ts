import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { shoot } from "./cire-fund-gift";
import { openVendor } from "./cire-vendor-budget";
import { expect, mailFor, queryOne, type Flow } from "./fixtures";

const { dated, ceremony, lunch, listing } = CIRE_ORGANISER.availability;
const FLOW = "cire-registry-money";
const ENQUIRIES_URL = `${ORIGINS.cireApi}/api/organiser/weddings/${dated.weddingId}/enquiries`;
const INBOX_URL = `${ORIGINS.cireApi}/api/vendor/enquiries`;
const MESSAGE = "Do you have a clear-roofed marquee for a garden?";
const AREA = "Southern Highlands";
const NAMED_DAY = `${ceremony.name} on Sat, 6 Mar 2027`;
const LEFT_OUT = [
  lunch.name,
  "Guests",
  "guestCount",
  ceremony.venue,
  ceremony.street,
  ceremony.map,
];

const stored = (): string =>
  queryOne<{ kept: string }>(
    DB_FILES.cire,
    `SELECT coalesce(shared_events, '-') || ' ' || coalesce(shared_area, '-') || ' '
            || coalesce(shared_guest_count, '-') || ' '
            || coalesce(shared_names_consent_version, '-') AS kept
       FROM vendor_enquiries WHERE wedding_id = ? AND directory_vendor_id = ?`,
    dated.weddingId,
    listing.id,
  )?.kept ?? "none";

const leaked = (text: string): string =>
  LEFT_OUT.filter((words) => text.includes(words)).join(", ");

/**
 * A couple sends one event and an area with an enquiry, and leaves the other
 * event and the guest number out; the vendor holds exactly what they chose.
 * Signed in already: the vendor portal takes the host portal's session.
 */
export async function enquiryDetailsSteps(flow: Flow, page: Page): Promise<void> {
  const couple = await flow.newPage(page.context());
  const dialog = couple.getByRole("dialog", { name: `Enquire with ${listing.name}` });
  const preview = dialog.getByRole("region", { name: "What this vendor will get" });
  const previewed = async () =>
    (await preview.getByRole("definition").allInnerTexts()).join(" | ") || "nothing";

  const reads = await flow.step(`choose what ${listing.name} is told`, async () => {
    await couple.goto(`${ORIGINS.cireHost}/#/w/${dated.weddingId}/vendors/browse`);
    await couple
      .getByRole("button", { name: `Enquire with ${listing.name}` })
      .click({ timeout: 60_000 });
    await dialog.getByLabel("Your message", { exact: true }).fill(MESSAGE);
    const area = dialog.getByRole("textbox", { name: /^Area/ });
    await expect(area).toHaveValue("");
    const atFirst = await previewed();
    await dialog.getByRole("checkbox", { name: ceremony.name }).check();
    const dateAlone = await previewed();
    await dialog.getByRole("checkbox", { name: "Send the event name too" }).check();
    await area.fill(AREA);
    await area.blur();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await couple.getByRole("button", { name: `Enquire with ${listing.name}` }).click();
    await expect(area).toHaveValue("");
    const reopened = await previewed();
    await dialog.getByLabel("Your message", { exact: true }).fill(MESSAGE);
    await dialog.getByRole("checkbox", { name: ceremony.name }).check();
    await dialog.getByRole("checkbox", { name: "Send the event name too" }).check();
    await area.fill(AREA);
    await area.blur();
    const chosen = await previewed();
    const always = await preview.getByText(/always go\.$/).innerText();
    await preview.scrollIntoViewIfNeeded();
    await shoot(couple, FLOW, "enquire-details.png");
    return { atFirst, dateAlone, reopened, chosen, always };
  });
  flow.check("nothing is chosen for the couple", "nothing", reads.atFirst);
  flow.check("a ticked event sends its date alone", "Sat, 6 Mar 2027", reads.dateAlone);
  flow.check("a cancelled enquiry's choices are gone", "nothing", reads.reopened);
  flow.check(
    "and what goes whatever they choose",
    "Your message, your wedding's name, its currency, the service and your email address always go.",
    reads.always,
  );
  flow.check("the couple reads all of it before Send", `${NAMED_DAY} | ${AREA}`, reads.chosen);

  const sent = await flow.step("send it", async () => {
    const answered = couple.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === ENQUIRIES_URL,
    );
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    const status = (await answered).status();
    await expect(couple.getByText("Enquiry sent")).toBeVisible();
    return status;
  });
  flow.check("cire-api opens the enquiry", 201, sent);
  flow.check(
    "the enquiry holds a copy of what was chosen, and which words stood at the names tick",
    `[{"date":"${ceremony.day}","name":"${ceremony.name}"}] ${AREA} - 2026-12-23`,
    stored(),
  );

  const mail = (
    await mailFor(listing.email, (message) => message.subject.includes(dated.name))
  ).find((message) => message.subject.includes(dated.name));
  flow.check(
    "the vendor's email prints the same lines",
    true,
    (mail?.text ?? "").includes(`${MESSAGE}\n\nEvent: ${NAMED_DAY}\nArea: ${AREA}\n`),
  );
  flow.check("and nothing that was left out", "", leaked(`${mail?.text}${mail?.html}`));

  const vendor = await flow.newPage(page.context());
  const inbox = await flow.step("vendor portal: the inbox row", async () => {
    const answered = vendor.waitForResponse(
      (r) => r.request().method() === "GET" && r.url() === INBOX_URL,
    );
    await vendor.goto(`${ORIGINS.cireVendor}/#/enquiries`);
    const { enquiries } = (await (await answered).json()) as {
      enquiries: { weddingId: string; details?: unknown }[];
    };
    const mine = enquiries.find((enquiry) => enquiry.weddingId === dated.weddingId);
    const row = vendor.getByRole("button", { name: new RegExp(`^${dated.name}`) });
    await expect(row).toContainText(`${NAMED_DAY} · ${AREA}`);
    await shoot(vendor, FLOW, "vendor-inbox-details.png");
    await row.click();
    return { details: JSON.stringify(mine?.details ?? null), leaked: leaked(JSON.stringify(mine)) };
  });
  flow.check(
    "the vendor's API answer holds exactly what was chosen",
    JSON.stringify({ events: [{ date: ceremony.day, name: ceremony.name }], area: AREA }),
    inbox.details,
  );
  flow.check("and nothing that was left out, by name or by key", "", inbox.leaked);

  const opened = await flow.step("vendor portal: the enquiry itself", async () => {
    const box = vendor.getByRole("region", { name: "From the couple" });
    await expect(box).toBeVisible();
    await expect(vendor.getByText(MESSAGE)).toBeVisible();
    await shoot(vendor, FLOW, "vendor-thread-details.png");
    return (await box.getByRole("definition").allInnerTexts()).join(" | ");
  });
  flow.check("the vendor reads what the couple read", reads.chosen, opened);
  await vendor.close();

  const again = await flow.step("My vendors: enquire with the same vendor again", async () => {
    await couple.goto(`${ORIGINS.cireHost}/#/w/${dated.weddingId}/vendors`);
    const details = await openVendor(couple, listing.name);
    await details
      .getByRole("button", { name: `Enquire with ${listing.name}`, exact: true })
      .click();
    await expect(dialog.getByText(/already enquired with this vendor/)).toBeVisible();
    return dialog.getByRole("button", { name: "Send", exact: true }).isDisabled();
  });
  flow.check("a second send is off: what was sent stays as sent", true, again);
  await couple.close();
}
