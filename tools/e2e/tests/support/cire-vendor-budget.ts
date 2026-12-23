import type { Page } from "@playwright/test";

import { CIRE_ORGANISER, DB_FILES, ORIGINS } from "../../src/config";
import { shoot } from "./cire-fund-gift";
import { expect, queryOne, type Flow } from "./fixtures";

const { weddingId, quoted } = CIRE_ORGANISER.enquiries;
const FLOW = "cire-registry-money";
const WEDDING_API = `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}`;
const ADD_URL = `${WEDDING_API}/enquiries/${quoted.enquiryId}/add-to-budget`;
const UNDO_WINDOW_MS = 5_000;
const FURTHER_LINE = "Arch hire";
const SUPPLIERS_TASK = "Book the suppliers you most want";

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

const suppliersTask = (): string =>
  queryOne<{ status: string }>(
    DB_FILES.cire,
    "SELECT status FROM tasks WHERE wedding_id = ? AND template_item = 'book-key-suppliers'",
    weddingId,
  )?.status ?? "none";

const vendorId = (): string =>
  queryOne<{ id: string }>(
    DB_FILES.cire,
    "SELECT vendor_id AS id FROM vendor_enquiries WHERE id = ?",
    quoted.enquiryId,
  )?.id ?? "none";

/**
 * The quoted vendor's budget line, made from their enquiry in the step before,
 * followed from both views: asked for again, their quote changed and taken, a
 * payment made, booked with a checklist task finished, a further line named,
 * unlinked and linked again, and the vendor deleted with both lines and the
 * payment left. `page` is signed in as the owner.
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
  flow.check("booking the suppliers is still to do", "open", suppliersTask());

  const lineOf = (name: string) =>
    page
      .getByTestId(`budget-${quoted.category}`)
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: `Vendor for ${name}`, exact: true }) });
  const line = lineOf(quoted.name);
  const further = lineOf(FURTHER_LINE);
  const vendor = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: `Delete ${quoted.name}`, exact: true }),
  });
  const figures = vendor.getByTestId("vendor-budget-line");
  const difference = vendor.getByTestId("quote-difference");

  await flow.step("the Budget: schedule the vendor's deposit", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await expect(line.getByTestId("line-vendor")).toContainText(quoted.name);
    await line.getByRole("button", { name: "payments (0)" }).click();
    await line.getByLabel("Payment label", { exact: true }).fill("Deposit");
    await line.getByLabel("Amount", { exact: true }).fill("1000");
    await line.getByRole("button", { name: "Add payment" }).click();
    await line.getByRole("checkbox", { name: "Deposit paid" }).check();
    await expect(line.getByText("Deposit · $1,000.00", { exact: false })).toContainText("paid");
  });

  const raised = await flow.step("My vendors: the same figures, then a new quote", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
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
    `In the budget: ${quoted.name} · quote $4,800.00 · $1,000.00 paid of $1,000.00`,
    raised.before,
  );
  flow.check(
    "both quotes are said",
    "Their quote is $5,000.00. This line's is $4,800.00. Use $5,000.00",
    raised.said,
  );
  flow.check(
    "the line keeps its own quote until the couple press",
    `${quoted.name} 480000 with ${quoted.name}`,
    raised.stored,
  );

  await flow.step("My vendors: take the new quote", async () => {
    await shoot(page, FLOW, "host-vendor-budget.png");
    await difference.getByRole("button", { name: /^Use / }).click();
    await expect(difference).toHaveCount(0);
    await expect(figures).toContainText("quote $5,000.00");
  });
  flow.check("the line holds the new quote", `${quoted.name} 500000 with ${quoted.name}`, linked());

  const booked = await flow.step("My vendors: book them, and finish a task", async () => {
    await vendor.getByLabel(`Status for ${quoted.name}`).selectOption({ label: "Booked" });
    const task = vendor.getByRole("checkbox", { name: SUPPLIERS_TASK });
    await expect(task).toBeVisible();
    const offered = `${(await task.isChecked()) ? "ticked" : "unticked"} ${suppliersTask()}`;
    const saved = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().startsWith(`${WEDDING_API}/tasks/`),
    );
    await task.check();
    await saved;
    await expect(vendor.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    return offered;
  });
  flow.check("booking alone finishes no task", "unticked open", booked);
  flow.check("the ticked task is done", "done", suppliersTask());

  await flow.step("the Budget: the same line, with its vendor", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await expect(line.getByTestId("line-vendor")).toContainText(quoted.name);
    await expect(line.getByLabel("Quote", { exact: true })).toHaveValue("5000.00");
    await shoot(page, FLOW, "host-budget-linked.png");
  });

  await flow.step("My vendors: name a further line", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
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
    `${FURTHER_LINE} - with ${quoted.name}; ${quoted.name} 500000 with ${quoted.name}`,
    linked(),
  );

  const pickVendor = async (label: string) => {
    await further.getByRole("button", { name: `Vendor for ${FURTHER_LINE}`, exact: true }).click();
    const form = further.getByRole("form", { name: `Vendor for ${FURTHER_LINE}`, exact: true });
    await form.getByLabel("Vendor", { exact: true }).selectOption({ label });
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toHaveCount(0);
  };

  await flow.step("the Budget: unlink the further line", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await expect(further.getByTestId("line-vendor")).toContainText(quoted.name);
    await pickVendor("No vendor");
    await expect(further.getByTestId("line-vendor")).toHaveCount(0);
  });
  flow.check(
    "the unlinked line stays, with nobody",
    `${FURTHER_LINE} - with nobody; ${quoted.name} 500000 with ${quoted.name}`,
    linked(),
  );

  await flow.step("the Budget: link it again", async () => {
    await pickVendor(quoted.name);
    await expect(further.getByTestId("line-vendor")).toContainText(quoted.name);
  });
  flow.check(
    "the line is linked again",
    `${FURTHER_LINE} - with ${quoted.name}; ${quoted.name} 500000 with ${quoted.name}`,
    linked(),
  );

  const removed = await flow.step("My vendors: delete them, toast run out", async () => {
    const id = vendorId();
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/vendors`);
    await page.getByRole("button", { name: `Delete ${quoted.name}`, exact: true }).click();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url() === `${WEDDING_API}/vendors/${id}`,
    );
    await page.mouse.move(0, 0);
    await page.clock.runFor(UNDO_WINDOW_MS + 1_000);
    const status = (await answered).status();
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/budget`);
    await expect(line).toBeVisible();
    return { status, named: await line.getByTestId("line-vendor").count() };
  });
  flow.check("cire-api deletes the vendor", 200, removed.status);
  flow.check("the line names no vendor", 0, removed.named);
  flow.check(
    "both lines stay, with nobody",
    `${FURTHER_LINE} - with nobody; ${quoted.name} 500000 with nobody`,
    linked(),
  );
  flow.check("its payment stays", "Deposit 100000", payments());
}
