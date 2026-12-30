import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import {
  expireCheckoutQuietly,
  payCheckout,
  purchaseEvents,
  workerPurchase,
  type PurchaseEvent,
} from "../../src/billing";
import { ARTIFACT_DIR, CIRE_ORGANISER, DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { STRIPE_CHECKOUT_HOST } from "../../src/stripe";
import { expect, mailFor, queryOne, suiteNow, writeRow, type Flow } from "./fixtures";

const REFUND_SUBJECT = "Your Cire upgrade payment has been refunded";

const GOLD_MINOR = 9900;

const SETTLE_WAIT_MS = 30_000;

interface Purchase {
  readonly id: string;
  readonly status: string;
  readonly billing_shape: string;
}

const purchaseOn = (weddingId: string, sessionId: string): Purchase | undefined =>
  queryOne<Purchase>(
    DB_FILES.cire,
    `SELECT id, status, billing_shape
       FROM wedding_upgrade_purchases WHERE wedding_id = ? AND checkout_session_id = ?`,
    weddingId,
    sessionId,
  );

const purchaseIds = (weddingId: string): string[] => {
  const ids: string[] = [];
  for (let offset = 0; ; offset++) {
    const row = queryOne<{ id: string }>(
      DB_FILES.cire,
      "SELECT id FROM wedding_upgrade_purchases WHERE wedding_id = ? ORDER BY id LIMIT 1 OFFSET ?",
      weddingId,
      offset,
    );
    if (!row) return ids;
    ids.push(row.id);
  }
};

const isGoldPrice = (text: string): boolean =>
  text.includes((GOLD_MINOR / 100).toFixed(2)) && text.includes("paid once");

const tierOf = (weddingId: string): string =>
  queryOne<{ tier: string }>(DB_FILES.cire, "SELECT tier FROM weddings WHERE id = ?", weddingId)
    ?.tier ?? "none";

const MODULE_READING_NO_EXPORT_ALLOWANCE = "events";

const GOLD_ROW_WITHOUT_DOWNLOAD = "Run sheet — locked. Included with Gold.";

const FOOTER_UPGRADE = "Upgrade to the Gold plan";

type CheckoutEntry = "locked row" | "footer";

const checkoutWaiters = new WeakMap<Page, (sessionId: string) => void>();

/** Stands in for Stripe's purchase page in `page`; {@link nextCheckout} hears each one opened. */
export async function routeCheckout(page: Page): Promise<void> {
  if (checkoutWaiters.has(page)) return;
  checkoutWaiters.set(page, () => {});
  await page.route(`${STRIPE_CHECKOUT_HOST}/**`, async (route) => {
    checkoutWaiters.get(page)?.(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    await route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Stripe Checkout stand-in</title><h1>Checkout</h1>",
    });
  });
}

/** Answers the id of the next purchase page `page` opens. Call it before the press that opens it. */
export const nextCheckout = (page: Page): Promise<string> =>
  new Promise<string>((resolveSession) => checkoutWaiters.set(page, resolveSession));

interface Opened {
  readonly sessionId: string;
  readonly price: string;
  readonly catalogue: number;
  readonly module: string;
  readonly tier: string;
}

async function openCheckout(
  flow: Flow,
  page: Page,
  { weddingId, name }: { weddingId: string; name: string },
  label: string,
  entry: CheckoutEntry = "locked row",
): Promise<Opened> {
  return flow.step(`open a Gold checkout for ${weddingId}${label}, from the ${entry}`, async () => {
    await routeCheckout(page);
    const reached = nextCheckout(page);
    const catalogue = page.waitForResponse(
      (res) =>
        res.url() === `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/upgrade/catalogue`,
    );
    const started = page.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        req.url() === `${ORIGINS.cireApi}/api/organiser/weddings/${weddingId}/upgrade/session`,
    );
    await page.goto("about:blank");
    await page.goto(`${ORIGINS.cireHost}/#/w/${weddingId}/${MODULE_READING_NO_EXPORT_ALLOWANCE}`);
    await expect(page.getByRole("button", { name: "Switch wedding" })).toContainText(name);
    const nav = page.getByRole("navigation", { name: "Wedding modules" });
    if (entry === "footer") {
      await nav.getByRole("button", { name: FOOTER_UPGRADE, exact: true }).click();
    } else {
      await nav.getByRole("button", { name: GOLD_ROW_WITHOUT_DOWNLOAD, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Upgrade to Gold" }).click();
    }
    const dialog = page.getByRole("dialog", { name: "Upgrade: Gold" });
    const pay = dialog.getByRole("button", { name: "Continue to payment" });
    await expect(pay).toBeEnabled();
    const price = dialog.locator("p", { hasText: "paid once" });
    await expect(dialog).toContainText("run sheet");
    await expect(dialog).toContainText("One payment for this wedding. No subscription.");
    await screenshot(page, "upgrade-dialog.png");
    const status = (await catalogue).status();
    const priceText = (await price.textContent())?.replace(/\s+/g, " ").trim() ?? "";
    await pay.click();
    const body = ((await started).postDataJSON() ?? {}) as { module?: unknown; tier?: unknown };
    const sessionId = await reached;
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
    return {
      sessionId,
      price: priceText,
      catalogue: status,
      module: typeof body.module === "string" ? body.module : "overview",
      tier: typeof body.tier === "string" ? body.tier : "none",
    };
  });
}

const successUrl = (weddingId: string, module: string, purchaseId: string): string =>
  `${ORIGINS.cireHost}/?${new URLSearchParams({ w: weddingId, m: module, upgrade: purchaseId }).toString()}`;

const screenshot = async (page: Page, name: string): Promise<void> => {
  mkdirSync(resolve(SCREENSHOT_DIR, "cire-checklist-starter"), { recursive: true });
  await page.screenshot({
    path: resolve(SCREENSHOT_DIR, "cire-checklist-starter", name),
    animations: "disabled",
  });
};

interface RefundRecord {
  readonly status: string;
  readonly reason: string;
  readonly billing_shape: string;
  readonly amount_minor: number | null;
  readonly owners_notified_at: number | null;
}

const refundRecord = (purchaseId: string): RefundRecord | undefined =>
  queryOne<RefundRecord>(
    DB_FILES.cire,
    `SELECT status, reason, billing_shape, amount_minor, owners_notified_at
       FROM platform_refunds WHERE purchase_id = ?`,
    purchaseId,
  );

/**
 * The owner opens a Gold page for `CIRE_ORGANISER.upgrade.refunded`, the
 * wedding is deleted while it is open, and the buyer pays: the billing Worker
 * tells cire-api, which has the Worker refund in full and mails the owner,
 * once, and a second delivery of the same change does nothing more.
 */
export async function refundGold(flow: Flow, page: Page): Promise<void> {
  const { weddingId, name } = CIRE_ORGANISER.upgrade.refunded;
  const opened = await openCheckout(flow, page, CIRE_ORGANISER.upgrade.refunded, "");
  flow.check("refund: the dialog shows Gold at 99.00, paid once", true, isGoldPrice(opened.price));
  const opening = purchaseOn(weddingId, opened.sessionId);
  flow.check("refund: the purchase is pending on its page", "pending", opening?.status ?? "");
  flow.check("refund: the billing Worker sold it", "billing_worker", opening?.billing_shape ?? "");
  const purchaseId = opening?.id ?? "";

  await flow.step("delete the wedding while its page is open", async () => {
    writeRow(
      DB_FILES.cire,
      "UPDATE weddings SET deleted_at = ?, deleted_by_osn_profile_id = ? WHERE id = ?",
      Math.floor(suiteNow() / 1000),
      CIRE_ORGANISER.profileId,
      weddingId,
    );
  });

  await flow.step("pay for the deleted wedding at local Stripe", () =>
    payCheckout(opened.sessionId),
  );

  const mail = await flow.step("cire-api has the Worker refund, and mails the owner", async () => {
    await expect
      .poll(() => refundRecord(purchaseId)?.owners_notified_at ?? null, {
        message: "the owners were never marked as mailed",
        timeout: SETTLE_WAIT_MS,
      })
      .not.toBeNull();
    const messages = await mailFor(CIRE_ORGANISER.email, (m) => m.subject === REFUND_SUBJECT);
    await expect
      .poll(async () => (await workerPurchase(purchaseId)).acknowledgedStatus, {
        message: "cire-api never acknowledged the refund",
        timeout: SETTLE_WAIT_MS,
      })
      .toBe("refunded");
    return messages.filter((m) => m.subject === REFUND_SUBJECT);
  });
  const record = refundRecord(purchaseId);
  flow.check("refund: its record is auto_refunded", "auto_refunded", record?.status ?? "");
  flow.check("refund: the record names why", "wedding_not_live", record?.reason ?? "");
  flow.check("refund: the Worker made the refund", "billing_worker", record?.billing_shape ?? "");
  flow.check(
    "refund: the purchase is auto_refunded",
    "auto_refunded",
    purchaseOn(weddingId, opened.sessionId)?.status ?? "",
  );
  flow.check("refund: the wedding stays on Ivory", "ivory", tierOf(weddingId));
  flow.check(
    "refund: the Worker holds the purchase refunded",
    "refunded",
    (await workerPurchase(purchaseId)).status,
  );
  flow.check("refund: the owner is mailed once", 1, mail.length);
  flow.check(
    "refund: the mail names the wedding, the tier and the amount",
    true,
    mail[0]?.text.includes(`We could not upgrade ${name} to Gold`) === true &&
      mail[0]?.text.includes((GOLD_MINOR / 100).toFixed(2)) === true,
  );
  flow.check(
    "refund: the mail links the organiser portal",
    true,
    mail[0]?.text.split("\n").includes(ORIGINS.cireHost) === true,
  );

  const paid = (await purchaseEvents()).find(
    (e) => e.reference === purchaseId && e.status === "paid",
  );
  flow.check("refund: the local Worker posted the paid change", true, paid !== undefined);
  const again = await flow.step("post the same paid change to cire-api again", async () => {
    const response = await fetch(`${ORIGINS.cireApi}/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: paid?.id ?? "",
        attempts: paid?.attempt ?? 1,
        body: { reference: purchaseId, status: "paid" },
      }),
    });
    flow.recordRequest("POST", `${ORIGINS.cireApi}/`, response.status);
    return response.status;
  });
  flow.check("refund: a second delivery answers 204", 204, again);
  flow.check(
    "refund: a second delivery leaves the record as it was",
    "same",
    JSON.stringify(refundRecord(purchaseId)) === JSON.stringify(record) ? "same" : "changed",
  );
  const mailAfter = await mailFor(CIRE_ORGANISER.email);
  flow.check(
    "refund: a second delivery mails nobody",
    1,
    mailAfter.filter((m) => m.subject === REFUND_SUBJECT).length,
  );
}

/**
 * The owner opens a Gold page for `CIRE_ORGANISER.upgrade.bought`, the page
 * closes at Stripe with no word to the Worker, and the owner opens another:
 * cire-api settles the first and opens a fresh one. The buyer pays with the
 * tab closed, and the Worker's change alone grants Gold.
 */
export async function buyGold(flow: Flow, page: Page): Promise<void> {
  const { weddingId } = CIRE_ORGANISER.upgrade.bought;
  const first = await openCheckout(flow, page, CIRE_ORGANISER.upgrade.bought, "");
  flow.check("upgrade: cire-api prices Gold for an Ivory wedding", 200, first.catalogue);
  flow.check("upgrade: the dialog shows Gold at 99.00, paid once", true, isGoldPrice(first.price));
  flow.check(
    "upgrade: the first page is pending",
    "pending",
    purchaseOn(weddingId, first.sessionId)?.status ?? "",
  );

  await flow.step("close the first page at Stripe without telling the Worker", () =>
    expireCheckoutQuietly(first.sessionId),
  );
  const second = await openCheckout(flow, page, CIRE_ORGANISER.upgrade.bought, ", again", "footer");
  flow.check("upgrade: the rail footer's Upgrade asks for Gold", "gold", second.tier);
  flow.check(
    "upgrade: the rail footer's Upgrade returns to the open module",
    MODULE_READING_NO_EXPORT_ALLOWANCE,
    second.module,
  );
  flow.check("upgrade: the second page is a new one", true, second.sessionId !== first.sessionId);
  flow.check(
    "upgrade: the first purchase is expired",
    "expired",
    purchaseOn(weddingId, first.sessionId)?.status ?? "",
  );
  const opening = purchaseOn(weddingId, second.sessionId);
  flow.check("upgrade: the second purchase is pending", "pending", opening?.status ?? "");
  const purchaseId = opening?.id ?? "";

  const delivered = await flow.step("pay with the tab closed", async () => {
    await page.goto("about:blank");
    await payCheckout(second.sessionId);
    let found: PurchaseEvent | undefined;
    await expect
      .poll(
        async () => {
          found = (await purchaseEvents()).find(
            (e) => e.reference === purchaseId && e.status === "paid" && e.answer === 204,
          );
          return found !== undefined;
        },
        { message: "cire-api never took the paid change", timeout: SETTLE_WAIT_MS },
      )
      .toBe(true);
    return found;
  });
  flow.check("upgrade: cire-api took the paid change", 204, delivered?.answer ?? 0);
  flow.check(
    "upgrade: the purchase succeeded",
    "succeeded",
    purchaseOn(weddingId, second.sessionId)?.status ?? "",
  );
  flow.check("upgrade: the wedding is on Gold, with no poll", "gold", tierOf(weddingId));

  await flow.step("come back to the portal", async () => {
    await page.goto(successUrl(weddingId, second.module, purchaseId));
    await expect(page.getByText("Upgrade complete — this wedding is on Gold.")).toBeVisible();
    await screenshot(page, "upgrade-granted.png");
  });
  const sale = queryOne<{ n: number; amount: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n, sum(amount_minor) AS amount FROM platform_sales WHERE purchase_id = ?",
    purchaseId,
  );
  flow.check("upgrade: one sale is recorded", 1, sale?.n ?? 0);
  flow.check("upgrade: the sale is Gold's price", GOLD_MINOR, sale?.amount ?? 0);

  writeEvents(await purchaseEvents());
}

type Scrubbed = { wedding: "bought" | "refunded"; status: string; answer: number | null };

function writeEvents(events: readonly PurchaseEvent[]): void {
  const wedding = new Map<string, Scrubbed["wedding"]>([
    ...purchaseIds(CIRE_ORGANISER.upgrade.bought.weddingId).map((id) => [id, "bought"] as const),
    ...purchaseIds(CIRE_ORGANISER.upgrade.refunded.weddingId).map(
      (id) => [id, "refunded"] as const,
    ),
  ]);
  const scrubbed = new Map<string, Scrubbed>();
  for (const event of events) {
    const which = wedding.get(event.reference);
    if (which === undefined) continue;
    const key = `${which} ${event.status}`;
    const kept = scrubbed.get(key);
    if (kept) kept.answer = event.answer;
    else scrubbed.set(key, { wedding: which, status: event.status, answer: event.answer });
  }
  const dir = resolve(ARTIFACT_DIR, "cire-upgrade");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    resolve(dir, "events.json"),
    `${JSON.stringify([...scrubbed.values()], null, 2)}\n`,
  );
}
