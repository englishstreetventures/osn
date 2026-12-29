import type { Locator, Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { shoot } from "./cire-fund-gift";
import { expect, queryOne, type Flow } from "./fixtures";

const { weddingId, quoted } = CIRE_ORGANISER.enquiries;
const FLOW = "cire-registry-money";
const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}`;
const ADD_URL = `${WEDDING_API}/enquiries/${quoted.enquiryId}/add-to-budget`;
const UNDO_WINDOW_MS = 5_000;
const FURTHER_LINE = "Arch hire";
const HALL = "Rosewood Hall";
const VENUE_LINE = "Venue hire";
const VENUE_FREE = `${VENUE_LINE} - with nobody`;

const linked = (): string =>
  queryOne<{ lines: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(line, '; ') AS lines FROM (
       SELECT b.name || ' ' || coalesce(b.quoted_minor, '-') || ' with ' || coalesce(v.name, 'nobody') AS line
         FROM budget_items b LEFT JOIN vendors v ON v.id = b.vendor_id
        WHERE b.wedding_id = ? ORDER BY b.name)`,
    weddingId,
  )?.lines ?? "";

const payments = (): string =>
  queryOne<{ held: string | null }>(
    DB_FILES.cire,
    `SELECT group_concat(p.label || ' ' || p.amount_minor, '; ') AS held
       FROM payments p JOIN budget_items b ON b.id = p.budget_item_id
      WHERE b.wedding_id = ?`,
    weddingId,
  )?.held ?? "";

const task = (item: "book-key-suppliers" | "book-venues"): string =>
  queryOne<{ status: string }>(
    DB_FILES.cire,
    "SELECT status FROM tasks WHERE wedding_id = ? AND template_item = ?",
    weddingId,
    item,
  )?.status ?? "none";

const standing = (name: string): string =>
  queryOne<{ status: string }>(
    DB_FILES.cire,
    "SELECT status FROM vendors WHERE wedding_id = ? AND name = ?",
    weddingId,
    name,
  )?.status ?? "none";

const vendorId = (): string =>
  queryOne<{ id: string }>(
    DB_FILES.cire,
    "SELECT vendor_id AS id FROM vendor_enquiries WHERE id = ?",
    quoted.enquiryId,
  )?.id ?? "none";

/** The Budget's side column: payments due, or the details of the open item. */
export const budgetSide = (page: Page) =>
  page.getByRole("complementary", { name: "Payments and details" });

/** Opens a vendor's details on My vendors, and answers them. */
export async function openVendor(page: Page, name: string): Promise<Locator> {
  const row = page.getByRole("button", { name, exact: true });
  await expect(row).toBeVisible({ timeout: 60_000 });
  if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  const details = page.getByTestId("vendor-details");
  await expect(
    details.getByRole("combobox", { name: `Status for ${name}`, exact: true }),
  ).toBeVisible();
  return details;
}

/** The Budget's three figures, as they are read out. */
export async function budgetFigures(page: Page): Promise<string> {
  const card = page.getByRole("region", { name: "Budget so far" });
  const said = await Promise.all(
    ["paid", "agreed", "estimated"].map(
      async (part) => `${part} ${await card.getByTestId(`budget-${part}`).textContent()}`,
    ),
  );
  return said.join(", ");
}

/**
 * The quoted vendor's budget line, made from their enquiry in the step before,
 * followed from both views: asked for again, a payment made, their quote
 * changed, then booked and taken back, their new quote taken by hand, and booked
 * again. A venue is added and booked, which takes the free venue line a co-host
 * has just put in the budget and ticks a task, and taken back too. Then a further line is named, unlinked and linked again, and
 * the vendor deleted with both lines and the payment left. `page` is signed in
 * as the owner.
 */
export async function vendorBudgetSteps(flow: Flow, page: Page): Promise<void> {
  const again = await flow.step("cire-api: add the same quote to the budget again", async () => {
    const response = await page
      .context()
      .request.post(ADD_URL, { headers: { origin: ORIGINS.cireHost } });
    flow.recordRequest("POST", ADD_URL, response.status());
    const { created } = (await response.json()) as { created?: boolean };
    return `${response.status()} created ${created}`;
  });
  flow.check("a second add answers the line that is there", "200 created false", again);
  flow.check(
    "the vendor still has one line, linked to them",
    `${quoted.name} ${quoted.quotedMinor} with ${quoted.name}`,
    linked(),
  );

  await flow.step("apply the starter checklist", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/checklist`);
    await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
    await page.getByRole("button", { name: "Preview the starter checklist" }).click();
    const dialog = page.getByRole("dialog", { name: "Starter checklist" });
    await dialog.getByRole("button", { name: /^Add \d+ tasks$/ }).click();
    await expect(dialog).toBeHidden();
  });
  flow.check("booking the venue is still to do", "open", task("book-venues"));

  const lineOf = (name: string) =>
    page
      .getByTestId(`budget-${quoted.category}`)
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name, exact: true }) });
  const line = lineOf(quoted.name);
  const further = lineOf(FURTHER_LINE);
  const side = budgetSide(page);
  const openLine = async (name: string) => {
    const row = page.getByRole("button", { name, exact: true });
    if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
    await expect(side.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  const vendor = page.getByTestId("vendor-details");
  const figures = vendor.getByTestId("vendor-budget-line");
  const difference = vendor.getByTestId("quote-difference");

  await flow.step("the Budget: schedule the vendor's deposit", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await openLine(quoted.name);
    await expect(side.getByLabel("Vendor", { exact: true })).toHaveValue(vendorId());
    await side.getByLabel("Payment", { exact: true }).fill("Deposit");
    await side.getByLabel("Amount", { exact: true }).fill("1000");
    await side.getByRole("button", { name: "Add payment" }).click();
    await side.getByRole("checkbox", { name: "Deposit paid" }).check();
    await expect(page.getByTestId("budget-paid")).toHaveText("$1,000");
  });
  flow.check(
    "a quote is an estimate until its vendor is booked",
    "paid $1,000, agreed $0, estimated $3,800",
    await budgetFigures(page),
  );

  const raised = await flow.step("My vendors: the same figures, then a new quote", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
    await openVendor(page, quoted.name);
    await expect(figures).toBeVisible();
    const before = (await figures.textContent()) ?? "";
    await vendor.getByRole("button", { name: `Edit ${quoted.name}`, exact: true }).click();
    const form = page.getByRole("form", { name: `Edit ${quoted.name}`, exact: true });
    await form.getByLabel(/^Quote/).fill("5000");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(difference).toBeVisible();
    return { before, said: (await difference.textContent()) ?? "", stored: linked() };
  });
  flow.check(
    "My vendors shows the line's quote and what is paid",
    `In the budget: ${quoted.name} · quote $4,800 · $1,000 paid of $1,000`,
    raised.before,
  );
  flow.check(
    "both quotes are said",
    "Their quote is $5,000. This line's is $4,800. Use $5,000",
    raised.said,
  );
  flow.check(
    "the line keeps its own quote until the couple press",
    `${quoted.name} 480000 with ${quoted.name}`,
    raised.stored,
  );

  const heading = page.getByRole("heading", { name: /services booked$/ });
  const railRow = page.getByRole("navigation").getByRole("button", { name: /^Vendors, / });
  const toBook = async () =>
    `${await heading.textContent()}; ${await railRow.getAttribute("aria-label")}`;
  flow.check(
    "the page and the menu count the services still to book",
    "0 of 3 services booked; Vendors, 3 services to book",
    await toBook(),
  );

  const booking = (name: string) => page.getByText(new RegExp(`^Booked ${name}\\.`));
  const bookingSaid = async (name: string) => {
    await expect(booking(name)).toBeVisible();
    return (await booking(name).textContent()) ?? "";
  };
  const pressBook = async (name: string) => {
    await page.getByRole("button", { name: `Book ${name}`, exact: true }).click();
    return bookingSaid(name);
  };
  const pressUndo = async (name: string) => {
    await page.getByRole("button", { name: `Undo booking ${name}`, exact: true }).click();
    await expect(page.getByText(`${name} is no longer booked.`)).toBeVisible();
    await expect(booking(name)).toHaveCount(0);
  };

  const first = await flow.step("My vendors: book them at the new quote", async () => {
    await shoot(page, FLOW, "host-vendor-budget.png");
    const said = await pressBook(quoted.name);
    await expect(difference).toHaveCount(0);
    await shoot(page, FLOW, "host-vendor-booked.png");
    return { said, counts: await toBook() };
  });
  flow.check(
    "the message says what changed in the budget",
    `Booked ${quoted.name}. “${quoted.name}” in your budget is now $5,000.`,
    first.said,
  );
  flow.check(
    "booking takes the line to the new quote, and makes no other",
    `${quoted.name} 500000 with ${quoted.name}`,
    linked(),
  );
  flow.check("they are booked", "booked", standing(quoted.name));
  flow.check("no task about other suppliers is ticked", "open", task("book-key-suppliers"));
  flow.check(
    "one service fewer is still to book",
    "1 of 3 services booked; Vendors, 2 services to book",
    first.counts,
  );

  await flow.step("My vendors: undo the booking", async () => {
    await pressUndo(quoted.name);
    await expect(difference).toBeVisible();
  });
  flow.check(
    "undo puts the line and the vendor back",
    `${quoted.name} 480000 with ${quoted.name}, quoted`,
    `${linked()}, ${standing(quoted.name)}`,
  );

  await flow.step("My vendors: take the new quote", async () => {
    await difference.getByRole("button", { name: /^Use / }).click();
    await expect(difference).toHaveCount(0);
    await expect(figures).toContainText("quote $5,000");
  });
  flow.check("the line holds the new quote", `${quoted.name} 500000 with ${quoted.name}`, linked());

  await flow.step("My vendors: book them from their status", async () => {
    await vendor.getByLabel(`Status for ${quoted.name}`).selectOption({ label: "Booked" });
    await bookingSaid(quoted.name);
  });
  flow.check(
    "a booking with nothing to change leaves the line as it was",
    `${quoted.name} 500000 with ${quoted.name}, booked`,
    `${linked()}, ${standing(quoted.name)}`,
  );

  const venueLine = await flow.step("cire-api: a co-host puts a venue in the budget", async () => {
    const url = `${WEDDING_API}/budget/items`;
    const response = await page.context().request.post(url, {
      headers: { origin: ORIGINS.cireHost },
      data: { category: "venue", name: VENUE_LINE, estimateMinor: 800_000 },
    });
    flow.recordRequest("POST", url, response.status());
    return response.status();
  });
  flow.check("cire-api adds the venue's line", 200, venueLine);

  const hall = await flow.step("My vendors: add a venue, and book it", async () => {
    await page.getByRole("button", { name: "Add vendor", exact: true }).click();
    await page.getByLabel("Vendor name", { exact: true }).fill(HALL);
    await page.getByLabel("Service", { exact: true }).selectOption({ label: "Venue" });
    await page.getByLabel(/^Quote/).fill("9000");
    await shoot(page, FLOW, "host-vendor-add.png");
    await page.getByRole("button", { name: "Add to your vendors", exact: true }).click();
    await expect(vendor.getByLabel(`Status for ${HALL}`)).toHaveValue("quoted");
    const said = await pressBook(HALL);
    await shoot(page, FLOW, "host-vendor-booked-venue.png");
    return said;
  });
  flow.check(
    "one message names the budget and the checklist",
    `Booked ${HALL}. “${VENUE_LINE}” in your budget is now theirs, at $9,000, and ticked “Visit and book your venues”.`,
    hall,
  );
  flow.check(
    "the free venue line is theirs, with no other made, and the task is done",
    `${quoted.name} 500000 with ${quoted.name}; ${VENUE_LINE} 900000 with ${HALL}, done`,
    `${linked()}, ${task("book-venues")}`,
  );

  await flow.step("My vendors: undo the venue's booking", () => pressUndo(HALL));
  flow.check(
    "one undo takes back the booking, the line and the tick",
    `${quoted.name} 500000 with ${quoted.name}; ${VENUE_FREE}, quoted, open`,
    `${linked()}, ${standing(HALL)}, ${task("book-venues")}`,
  );

  const agreed = await flow.step("the Budget: the same line, now agreed", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await openLine(quoted.name);
    await expect(side.getByLabel("Vendor", { exact: true })).toHaveValue(vendorId());
    await expect(side.getByLabel("Quote", { exact: true })).toHaveValue("5000");
    await expect(line).toContainText("agreed");
    await shoot(page, FLOW, "host-budget-linked.png");
    return budgetFigures(page);
  });
  flow.check(
    "booking the vendor turns their quote into what is agreed",
    "paid $1,000, agreed $4,000, estimated $8,000",
    agreed,
  );

  await flow.step("My vendors: name a further line", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
    await openVendor(page, quoted.name);
    await vendor.getByRole("button", { name: `Budget for ${quoted.name}`, exact: true }).click();
    const panel = vendor.getByRole("group", { name: `${quoted.name} in the budget`, exact: true });
    await panel.getByLabel("Budget line", { exact: true }).selectOption({ label: "A new line" });
    await panel.getByLabel("Name", { exact: true }).fill(FURTHER_LINE);
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(figures).toHaveCount(2);
  });
  flow.check(
    "the further line has its own name and no quote",
    `${FURTHER_LINE} - with ${quoted.name}; ${quoted.name} 500000 with ${quoted.name}; ${VENUE_FREE}`,
    linked(),
  );

  const pickVendor = async (label: string) => {
    await openLine(FURTHER_LINE);
    const form = side.getByRole("form", { name: `Vendor for ${FURTHER_LINE}`, exact: true });
    await form.getByRole("combobox", { name: "Vendor", exact: true }).selectOption({ label });
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  };

  await flow.step("the Budget: unlink the further line", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await expect(further).toContainText(quoted.name);
    await pickVendor("No vendor");
    await expect(further).not.toContainText(quoted.name);
  });
  flow.check(
    "the unlinked line stays, with nobody",
    `${FURTHER_LINE} - with nobody; ${quoted.name} 500000 with ${quoted.name}; ${VENUE_FREE}`,
    linked(),
  );

  await flow.step("the Budget: link it again", async () => {
    await pickVendor(quoted.name);
    await expect(further).toContainText(quoted.name);
  });
  flow.check(
    "the line is linked again",
    `${FURTHER_LINE} - with ${quoted.name}; ${quoted.name} 500000 with ${quoted.name}; ${VENUE_FREE}`,
    linked(),
  );

  const removed = await flow.step("My vendors: delete them, toast run out", async () => {
    const id = vendorId();
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
    await openVendor(page, quoted.name);
    await page.getByRole("button", { name: `Delete ${quoted.name}`, exact: true }).click();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url() === `${WEDDING_API}/vendors/${id}`,
    );
    await page.mouse.move(0, 0);
    await page.clock.runFor(UNDO_WINDOW_MS + 1_000);
    const status = (await answered).status();
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await openLine(quoted.name);
    const choice = side
      .getByRole("form", { name: `Vendor for ${quoted.name}`, exact: true })
      .getByRole("combobox", { name: "Vendor", exact: true });
    await expect(choice).toHaveValue("");
    return { status, offered: (await choice.locator("option").allTextContents()).join(", ") };
  });
  flow.check("cire-api deletes the vendor", 200, removed.status);
  flow.check(
    "the line names nobody, and offers only the vendors who are left",
    `No vendor, ${CIRE_ORGANISER.enquiries.open.name}, ${CIRE_ORGANISER.enquiries.waiting.name}, ${HALL}`,
    removed.offered,
  );
  flow.check(
    "both lines stay, with nobody",
    `${FURTHER_LINE} - with nobody; ${quoted.name} 500000 with nobody; ${VENUE_FREE}`,
    linked(),
  );
  flow.check("its payment stays", "Deposit 100000", payments());
}
