import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { YEN_CHAT } from "../../src/zap";
import { shoot } from "./cire-fund-gift";
import { expect, queryOne, type Flow } from "./fixtures";

const { undated: yen, listing } = CIRE_ORGANISER.availability;
const FLOW = "cire-registry-money";
const QUOTE_URL = `${ORIGINS.cireApi}/api/vendor/enquiries/${yen.enquiryId}/quote`;
const VENDORS_URL = `${ORIGINS.cireApi}/api/organiser/weddings/${yen.weddingId}/vendors`;
const BY_HAND = "Kyoto Lanterns";

const storedQuotes = (): string =>
  queryOne<{ quotes: string }>(
    DB_FILES.cire,
    `SELECT e.status || ' ' || coalesce(e.quoted_minor, '-') || ' ' || coalesce(v.quoted_minor, '-') AS quotes
       FROM vendor_enquiries e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.id = ?`,
    yen.enquiryId,
  )?.quotes ?? "none";

/**
 * A vendor quotes a wedding that keeps its money in yen, which has no smaller
 * unit, and the couple read the same figure; then they add a vendor of their
 * own with a quote, on a page that never opened the Budget. Signed in already,
 * as the vendor portal takes the host portal's session.
 */
export async function vendorQuoteSteps(flow: Flow, page: Page): Promise<void> {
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
    const status = (await answered).status();
    await expect(vendor.getByText("Quote: ¥50,000")).toBeVisible();
    return status;
  });
  flow.check("cire-api stores the quote", 201, sent);
  flow.check("the enquiry and the couple's vendor hold yen", "quoted 50000 50000", storedQuotes());
  await vendor.close();

  const added = await flow.step("My vendors: the quote, and one added by hand", async () => {
    const couple = await flow.newPage(page.context());
    await couple.goto(`${ORIGINS.cireHost}/#/w/${yen.weddingId}/vendors`);
    const quoted = couple
      .getByRole("listitem")
      .filter({ hasText: listing.name })
      .getByText(/^JPY\s50,000$/);
    await expect(quoted).toBeVisible({ timeout: 60_000 });
    await couple.getByLabel("Vendor name", { exact: true }).fill(BY_HAND);
    await couple.getByLabel(/^Quote/).fill("30000");
    const answered = couple.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === VENDORS_URL,
    );
    await couple.getByRole("button", { name: "Add vendor", exact: true }).click();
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
}
