import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { YEN_CHAT } from "../../src/zap";
import { shoot } from "./cire-fund-gift";
import { openVendor } from "./cire-vendor-budget";
import { colleagueReplySteps, coupleReadsColleagueSteps, keyOf } from "./cire-vendor-replies";
import { expect, mailFor, queryOne, type Flow } from "./fixtures";

const { undated: yen, listing } = CIRE_ORGANISER.availability;
const FLOW = "cire-registry-money";
const QUOTE_URL = `${ORIGINS.cireApi}/api/vendor/enquiries/${yen.enquiryId}/quote`;
const VENDORS_URL = `${ORIGINS.cireApi}/api/organiser/weddings/${yen.weddingId}/vendors`;
const BY_HAND = "Kyoto Lanterns";
const FIRST_ADDRESS = "lantern@kyoto.e2e.test";
const RIGHT_ADDRESS = "lanterns@kyoto.e2e.test";
const UNDO_WINDOW_MS = 5_000;

const storedQuotes = (): string =>
  queryOne<{ quotes: string }>(
    DB_FILES.cire,
    `SELECT e.status || ' ' || coalesce(e.quoted_minor, '-') || ' ' || coalesce(v.quoted_minor, '-') AS quotes
       FROM vendor_enquiries e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.id = ?`,
    yen.enquiryId,
  )?.quotes ?? "none";

const rowsIn = (table: "vendors" | "vendor_enquiries", id: string): number =>
  queryOne<{ n: number }>(DB_FILES.cire, `SELECT count(*) AS n FROM ${table} WHERE id = ?`, id)
    ?.n ?? -1;

const byHand = (): string =>
  queryOne<{ held: string }>(
    DB_FILES.cire,
    `SELECT quoted_minor || ' ' || coalesce(phone, '-') || ' ' || coalesce(notes, '-') AS held
       FROM vendors WHERE wedding_id = ? AND name = ?`,
    yen.weddingId,
    BY_HAND,
  )?.held ?? "none";

const listingHeld = (): string =>
  queryOne<{ held: string }>(
    DB_FILES.cire,
    `SELECT d.listed || ' ' || d.email AS held
       FROM directory_vendors d JOIN vendors v ON v.directory_vendor_id = d.id
      WHERE v.wedding_id = ? AND v.name = ?`,
    yen.weddingId,
    BY_HAND,
  )?.held ?? "none";

const linksHeld = (): string =>
  queryOne<{ held: string }>(
    DB_FILES.cire,
    `SELECT group_concat(link, ', ') AS held FROM (
       SELECT c.email || CASE WHEN c.expires_at - c.created_at = 604800 THEN ' for 7 days' ELSE ' stopped' END AS link
         FROM vendor_claims c JOIN vendors v ON v.directory_vendor_id = c.directory_vendor_id
        WHERE v.wedding_id = ? AND v.name = ?
        ORDER BY c.email)`,
    yen.weddingId,
    BY_HAND,
  )?.held ?? "none";

const vendorUrl = (id: string): string => `${VENDORS_URL}/${encodeURIComponent(id)}`;

async function vendorInviteSteps(flow: Flow, couple: Page, id: string): Promise<void> {
  const opener = (name: string) => couple.getByRole("button", { name, exact: true });
  const address = couple.getByLabel("Vendor email (for claim invite)", { exact: true });
  const sendTo = async (path: string, email: string, submit: string): Promise<number> => {
    await address.fill(email);
    const answered = couple.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === `${vendorUrl(id)}/${path}`,
    );
    await opener(submit).click();
    return (await answered).status();
  };

  const listed = await flow.step("My vendors: list a vendor, at a wrong address", async () => {
    await opener(`List in directory: ${BY_HAND}`).click();
    await expect(address).toHaveValue("");
    await expect(address).toBeInViewport({ ratio: 1 });
    await shoot(couple, FLOW, "host-vendor-list.png");
    const status = await sendTo("list-in-directory", FIRST_ADDRESS, "List + invite");
    await expect(couple.getByText(`Listed! We emailed ${BY_HAND} a link`)).toBeVisible();
    await opener("Done").click();
    return status;
  });
  flow.check("cire-api lists the vendor", 200, listed);
  flow.check("the listing waits, unclaimed", `draft ${FIRST_ADDRESS}`, listingHeld());
  flow.check("one link went out", `${FIRST_ADDRESS} for 7 days`, linksHeld());

  const again = await flow.step("My vendors: send the invite again, to the right one", async () => {
    await expect(opener(`Send invite again to ${BY_HAND}`)).toBeFocused();
    await opener(`Send invite again to ${BY_HAND}`).click();
    await expect(address).toHaveValue(FIRST_ADDRESS);
    await address.fill(RIGHT_ADDRESS);
    for (const colorScheme of ["dark", "light"] as const) {
      await couple.emulateMedia({ colorScheme });
      await expect(couple.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await shoot(couple, FLOW, `host-vendor-invite-again-${colorScheme}.png`);
    }
    const status = await sendTo("invite", RIGHT_ADDRESS, "Send invite");
    await expect(couple.getByText(`We emailed ${BY_HAND} a new link`)).toBeVisible();
    await shoot(couple, FLOW, "host-vendor-invite-sent.png");
    await opener("Done").click();
    return status;
  });
  flow.check("cire-api sends the invite", 200, again);
  flow.check("the listing holds the new address", `draft ${RIGHT_ADDRESS}`, listingHeld());
  flow.check(
    "the wrong address's link has stopped, the right one's works",
    `${FIRST_ADDRESS} stopped, ${RIGHT_ADDRESS} for 7 days`,
    linksHeld(),
  );
  const invites = await flow.step(
    "mail: the right address has its claim link",
    async () =>
      (await mailFor(RIGHT_ADDRESS)).filter((message) => message.text.includes("/claim/?token="))
        .length,
  );
  flow.check("one invite reached it", 1, invites);
}

async function vendorEditSteps(flow: Flow, page: Page): Promise<void> {
  const couple = await flow.newPage(page.context());
  await couple.goto(`${ORIGINS.cireHost}/#/w/${yen.weddingId}/vendors`);
  const named = (name: string) => couple.getByRole("button", { name, exact: true });
  const details = couple.getByTestId("vendor-details");
  const form = couple.getByRole("form", { name: `Edit ${BY_HAND}`, exact: true });
  const id =
    queryOne<{ id: string }>(
      DB_FILES.cire,
      "SELECT id FROM vendors WHERE wedding_id = ? AND name = ?",
      yen.weddingId,
      BY_HAND,
    )?.id ?? "none";
  const save = async (): Promise<unknown> => {
    const answered = couple.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url() === vendorUrl(id),
    );
    await form.getByRole("button", { name: "Save", exact: true }).click();
    const sent = (await answered).request().postDataJSON();
    await expect(form).toHaveCount(0);
    return sent;
  };

  const changed = await flow.step(
    "My vendors: change a vendor's quote, phone and notes",
    async () => {
      await openVendor(couple, BY_HAND);
      await couple.getByRole("button", { name: `Edit ${BY_HAND}`, exact: true }).click();
      await expect(form.getByLabel(/^Quote/)).toHaveValue("30000");
      await form.getByLabel(/^Quote/).fill("42000");
      await form.getByLabel(/^Phone/).fill("075 000 0000");
      await form.getByLabel(/^Notes/).fill("Sixty paper lanterns.");
      await shoot(couple, FLOW, "host-vendor-edit.png");
      const sent = await save();
      await expect(details.getByText(/^JPY\s42,000/)).toBeVisible();
      await expect(details.getByText("Sixty paper lanterns.")).toBeVisible();
      return JSON.stringify(sent);
    },
  );
  flow.check(
    "the edit sends the changed fields alone",
    '{"phone":"075 000 0000","notes":"Sixty paper lanterns.","quotedMinor":42000}',
    changed,
  );
  flow.check(
    "the vendor holds them, its quote in yen",
    "42000 075 000 0000 Sixty paper lanterns.",
    byHand(),
  );

  const cleared = await flow.step("My vendors: clear the phone number", async () => {
    await couple.getByRole("button", { name: `Edit ${BY_HAND}`, exact: true }).click();
    await form.getByLabel(/^Phone/).fill("");
    return JSON.stringify(await save());
  });
  flow.check("a cleared field is sent as null", '{"phone":null}', cleared);
  flow.check("the phone number is gone", "42000 - Sixty paper lanterns.", byHand());

  await vendorInviteSteps(flow, couple, id);

  const remove = couple.getByRole("button", { name: `Delete ${listing.name}`, exact: true });
  const undone = await flow.step("My vendors: delete a vendor and take it back", async () => {
    await openVendor(couple, listing.name);
    await remove.click();
    await expect(named(listing.name)).toHaveCount(0);
    await expect(couple.getByText(new RegExp(`^Deleted “${listing.name}”.*enquiry`))).toBeVisible();
    await shoot(couple, FLOW, "host-vendor-deleted.png");
    await couple.getByRole("button", { name: `Undo deleting “${listing.name}”` }).click();
    await expect(named(listing.name)).toHaveCount(1);
    await couple.mouse.move(0, 0);
    return storedQuotes();
  });
  flow.check("undo: the vendor and its enquiry never left cire-api", "quoted 50000 50000", undone);

  const gone = await flow.step("My vendors: delete it and let the toast run out", async () => {
    await openVendor(couple, listing.name);
    await remove.click();
    await expect(named(listing.name)).toHaveCount(0);
    await couple.mouse.move(0, 0);
    const during = storedQuotes();
    const vendorId = queryOne<{ id: string }>(
      DB_FILES.cire,
      "SELECT vendor_id AS id FROM vendor_enquiries WHERE id = ?",
      yen.enquiryId,
    )!.id;
    const answered = couple.waitForResponse((r) => r.request().method() === "DELETE");
    await couple.clock.runFor(UNDO_WINDOW_MS + 1_000);
    const status = (await answered).status();
    await couple.close();
    return { during, status, vendorId };
  });
  flow.check("toast up: the vendor is still in cire-api", "quoted 50000 50000", gone.during);
  flow.check("toast gone: cire-api answered the DELETE", 200, gone.status);
  flow.check("toast gone: the vendor has left cire-api", 0, rowsIn("vendors", gone.vendorId));
  flow.check(
    "toast gone: the vendor's enquiry went with it",
    0,
    rowsIn("vendor_enquiries", yen.enquiryId),
  );
}

/**
 * Someone at a vendor who is not in the chat replies to a wedding that keeps
 * its money in yen, which has no smaller unit, then quotes it, and the couple
 * read both under that person's name and the same figure. Then the couple add
 * a vendor of their own with a quote, on a page that never opened the Budget,
 * change that vendor's details, list it in the directory, send its invite again
 * to another address, and delete the one who quoted. Signed in already, as the
 * vendor portal takes the host portal's session.
 */
export async function vendorQuoteSteps(flow: Flow, page: Page): Promise<void> {
  await colleagueReplySteps(flow, page);

  const vendor = await flow.newPage(page.context());
  const sent = await flow.step("vendor portal: quote a wedding in yen", async () => {
    await vendor.goto(`${ORIGINS.cireVendor}/#/enquiries`);
    await vendor
      .getByRole("button", { name: new RegExp(`^${yen.name}`) })
      .click({ timeout: 60_000 });
    await expect(vendor.getByText(YEN_CHAT.message)).toBeVisible();
    const amount = vendor.getByLabel("Quote amount (JPY)", { exact: true });
    await amount.fill("50000");
    await expect(amount).toHaveAccessibleDescription(/^JPY\s50,000$/);
    await shoot(vendor, FLOW, "vendor-quote-yen.png");
    const answered = vendor.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === QUOTE_URL,
    );
    await vendor.getByRole("button", { name: "Send quote", exact: true }).click();
    const response = await answered;
    await expect(vendor.getByText("Quote: ¥50,000")).toBeVisible();
    return `${response.status()} ${keyOf(response.request().postDataJSON())}`;
  });
  flow.check("cire-api stores the quote", "201 under a key", sent);
  flow.check("the enquiry and the couple's vendor hold yen", "quoted 50000 50000", storedQuotes());
  await vendor.close();

  await coupleReadsColleagueSteps(flow, page, "Quote: ¥50,000");

  const added = await flow.step("My vendors: the quote, and one added by hand", async () => {
    const couple = await flow.newPage(page.context());
    await couple.goto(`${ORIGINS.cireHost}/#/w/${yen.weddingId}/vendors`);
    const quoted = couple
      .getByRole("listitem")
      .filter({ hasText: listing.name })
      .getByText(/^JPY\s50,000$/);
    await expect(quoted).toBeVisible({ timeout: 60_000 });
    await couple.getByRole("button", { name: "Add vendor", exact: true }).click();
    await couple.getByLabel("Vendor name", { exact: true }).fill(BY_HAND);
    await couple.getByLabel(/^Quote/).fill("30000");
    const answered = couple.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === VENDORS_URL,
    );
    await couple.getByRole("button", { name: "Add to your vendors", exact: true }).click();
    const status = (await answered).status();
    await expect(
      couple
        .getByRole("listitem")
        .filter({ hasText: BY_HAND })
        .getByText(/^JPY\s30,000$/),
    ).toBeVisible();
    await expect(quoted).toBeInViewport({ ratio: 1 });
    await shoot(couple, FLOW, "host-vendors-yen.png");
    await couple.close();
    return status;
  });
  flow.check("cire-api adds the vendor", 200, added);
  flow.check(
    "its quote is stored in yen",
    30_000,
    queryOne<{ quoted: number }>(
      DB_FILES.cire,
      "SELECT quoted_minor AS quoted FROM vendors WHERE wedding_id = ? AND name = ?",
      yen.weddingId,
      BY_HAND,
    )?.quoted ?? -1,
  );

  await vendorEditSteps(flow, page);
}
