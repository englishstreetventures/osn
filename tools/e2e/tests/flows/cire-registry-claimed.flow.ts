import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { CIRE_GIFT_LIST, DB_FILES, LOG_DIR, ORIGINS, REPO_ROOT } from "../../src/config";
import {
  expect,
  GIFT_LIST_MODULES,
  giftListTextIn,
  guestSitePaths,
  onSuiteClock,
  queryOne,
  test,
  throughKeyOnlyCireApi,
} from "../support/fixtures";

const API = ORIGINS.cireApiKeyOnly;
const LIST_URL = `${API}/api/invite/${CIRE_GIFT_LIST.slug}/registry`;
const SUMMARY_URL = `${LIST_URL}/summary`;
const MINE_URL = `${LIST_URL}/mine`;
const CLAIM_URL = `${API}/api/claim`;
const LIST_ASKED = `${ORIGINS.cireApi}${new URL(LIST_URL).pathname}`;
const MINE_ASKED = `${ORIGINS.cireApi}${new URL(MINE_URL).pathname}`;
const MONEY_PANEL_MODULE = "/src/components/gift-registry/GiftMoneyPanel.tsx";

function responseTo(page: Page, method: string, url: string) {
  return page.waitForResponse((r) => r.url() === url && r.request().method() === method);
}

test("cire-registry-claimed", async ({ page, context, flow }) => {
  await throughKeyOnlyCireApi(context);
  const paths = guestSitePaths(page);
  let atInvitation = 0;

  const before = await flow.step("open the gift list without a code", async () => {
    const read = responseTo(page, "GET", LIST_URL);
    await page.goto(`${ORIGINS.cireInvites}/cire/registry?slug=${CIRE_GIFT_LIST.slug}`);
    const response = await read;
    await expect(page.getByText("This gift list is for the couple’s guests.")).toBeVisible();
    return response.status();
  });
  flow.check("list read before the claim", 401, before);

  await flow.step("decline optional storage", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });

  await flow.step("follow the page to the invitation", async () => {
    atInvitation = paths.length;
    await page.getByRole("link", { name: "Open the invitation" }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_GIFT_LIST.slug}`);
    await expect(page.getByLabel("Invitation code")).toBeVisible();
  });

  const claim = await flow.step("enter the household code", async () => {
    await expect(async () => {
      await page.getByLabel("Invitation code").fill(CIRE_GIFT_LIST.code);
      await expect(page.getByRole("button", { name: "Open invitation" })).toBeEnabled({
        timeout: 1_000,
      });
    }).toPass({ timeout: 60_000 });
    const response = responseTo(page, "POST", CLAIM_URL);
    const bandRead = responseTo(page, "GET", SUMMARY_URL);
    await page.getByRole("button", { name: "Open invitation" }).click();
    const status = (await response).status();
    await expect(page.getByText(CIRE_GIFT_LIST.guestName).first()).toBeVisible();
    return { status, bandRead };
  });
  flow.check("claim with the household code", 200, claim.status);

  const band = page.locator("[data-gift-teaser]");
  const summary = await flow.step("the invitation shows the gift band", async () => {
    await page.keyboard.press("End");
    await expect(band.getByRole("link", { name: "See the gift list" })).toBeVisible();
    await expect(band.getByRole("heading", { name: CIRE_GIFT_LIST.headline })).toBeVisible();
    await expect(band.getByText(CIRE_GIFT_LIST.intro)).toBeVisible();
    return (await claim.bandRead).json();
  });
  flow.check(
    "band's read holds the couple's words, no picture and no item",
    JSON.stringify({
      headline: CIRE_GIFT_LIST.headline,
      message: CIRE_GIFT_LIST.message,
      intro: CIRE_GIFT_LIST.intro,
      previewImageNames: [],
    }),
    JSON.stringify(summary),
  );
  flow.check(
    "the invitation read the whole list",
    false,
    flow.saw(`GET cire-api-key-only /api/invite/${CIRE_GIFT_LIST.slug}/registry 200`),
  );
  const tier = queryOne<{ tier: string }>(
    DB_FILES.cireKeyOnly,
    `SELECT tier FROM weddings WHERE slug = ?`,
    CIRE_GIFT_LIST.slug,
  );
  flow.check("the gift-list wedding's plan", "gold", tier?.tier ?? "missing");
  const invitationPaths = new Set(paths.slice(atInvitation));
  flow.check(
    "the invitation downloaded the band",
    true,
    invitationPaths.has(GIFT_LIST_MODULES.band),
  );
  flow.check(
    "the invitation downloaded the band's display helpers",
    true,
    invitationPaths.has(GIFT_LIST_MODULES.display),
  );
  flow.check(
    "the invitation downloaded the gift list's write client",
    false,
    invitationPaths.has(GIFT_LIST_MODULES.client),
  );

  const after = await flow.step("open the gift list", async () => {
    const list = responseTo(page, "GET", LIST_URL);
    const mine = responseTo(page, "GET", MINE_URL);
    let listReads = 0;
    let householdReads = 0;
    page.on("request", (request) => {
      if (request.url() === LIST_ASKED) listReads += 1;
      if (request.url() === MINE_ASKED) householdReads += 1;
    });
    await band.getByRole("link", { name: "See the gift list" }).click();
    const [listResponse, mineResponse] = await Promise.all([list, mine]);
    for (const gift of CIRE_GIFT_LIST.gifts) {
      await expect(page.getByRole("heading", { name: gift })).toBeVisible();
    }
    await expect(page.getByText(CIRE_GIFT_LIST.intro)).toBeVisible();
    const body = (await listResponse.json()) as {
      message?: string;
      cashGiftsEnabled?: boolean;
      funds?: unknown[];
    };
    const html = await page.content();
    return {
      list: listResponse.status(),
      mine: mineResponse.status(),
      listReads,
      householdReads,
      reserveControls: await page.getByRole("button", { name: "Reserve", exact: true }).count(),
      sessionNotices: await page
        .locator("[data-gift-signed-out], [data-gift-household-failed]")
        .count(),
      message: body.message ?? "absent",
      messageShown: await page.getByText(CIRE_GIFT_LIST.message).count(),
      moneyOffered: body.cashGiftsEnabled ?? true,
      fundsOffered: body.funds?.length ?? -1,
      moneyForm: await page.locator("[data-gift-money]").count(),
      fundOnPage:
        [CIRE_GIFT_LIST.fund.title, CIRE_GIFT_LIST.fund.description]
          .filter((s) => html.includes(s))
          .join(", ") || "none",
    };
  });
  flow.check("list read after the claim", 200, after.list);
  flow.check("list reads the gift page sent", 1, after.listReads);
  flow.check("household read after the claim", 200, after.mine);
  flow.check("household reads the gift page sent", 1, after.householdReads);
  flow.check("gifts the household may reserve", CIRE_GIFT_LIST.gifts.length, after.reserveControls);
  flow.check("notes that the household is not signed in", 0, after.sessionNotices);
  flow.check("the couple's message in the list answer", CIRE_GIFT_LIST.message, after.message);
  flow.check("the message beside the section's intro on the page", 0, after.messageShown);

  const fund = queryOne<{ title: string; description: string; kind: string }>(
    DB_FILES.cireKeyOnly,
    `SELECT title, description, kind FROM registry_items WHERE id = ?`,
    CIRE_GIFT_LIST.fund.id,
  );
  flow.check("the couple's fund is on their list", CIRE_GIFT_LIST.fund.title, fund?.title ?? "");
  flow.check("the fund's words", CIRE_GIFT_LIST.fund.description, fund?.description ?? "");
  flow.check("the fund is a cash fund", "cash_fund", fund?.kind ?? "");
  const money = queryOne<{ ready: number }>(
    DB_FILES.cireKeyOnly,
    `SELECT (s.cash_gifts_enabled = 1 AND s.stripe_charges_enabled = 1
             AND s.stripe_account_id IS NOT NULL
             AND upper(s.stripe_default_currency) = upper(w.currency)
             AND EXISTS (SELECT 1 FROM wedding_hosts h
                          WHERE h.wedding_id = s.wedding_id
                            AND h.osn_profile_id = s.stripe_connected_by_osn_profile_id
                            AND h.role = 'owner')) AS ready
       FROM registry_settings s JOIN weddings w ON w.id = s.wedding_id
      WHERE w.slug = ?`,
    CIRE_GIFT_LIST.slug,
  );
  flow.check("the couple's settings take money", 1, money?.ready ?? 0);
  flow.check("money offered on a stack with no Stripe webhook secret", false, after.moneyOffered);
  flow.check("funds offered on a stack with no Stripe webhook secret", 0, after.fundsOffered);
  flow.check("money form on the page", 0, after.moneyForm);
  flow.check("fund on the page", "none", after.fundOnPage);
  const cireApiLog = readFileSync(resolve(LOG_DIR, "cireApiKeyOnly.log"), "utf8");
  flow.check(
    "cire-api warned once of a Stripe key with no webhook secret",
    1,
    cireApiLog.split("money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET")
      .length - 1,
  );

  const sessions = queryOne<{ n: number; created_at: number }>(
    DB_FILES.cireKeyOnly,
    `SELECT count(*) AS n, max(s.created_at) AS created_at FROM sessions s
       JOIN families f ON f.id = s.family_id
      WHERE f.public_id = ?`,
    CIRE_GIFT_LIST.code,
  );
  flow.check("one session for the household", 1, sessions?.n ?? 0);
  flow.check("session written on the suite clock", true, onSuiteClock(sessions?.created_at));

  const signedOut = await flow.step("sign out and reopen the gift list", async () => {
    const other = await flow.newPage(context);
    await other.goto(`${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_GIFT_LIST.slug}`);
    const signOut = other.getByRole("button", { name: /Sign out$/ });
    await expect(signOut).toBeVisible({ timeout: 60_000 });
    const out = responseTo(other, "POST", `${API}/api/claim/signout`);
    await signOut.click();
    const outStatus = (await out).status();
    await expect(other.getByLabel("Invitation code")).toBeVisible();

    const read = responseTo(other, "GET", LIST_URL);
    await other.goto(`${ORIGINS.cireInvites}/cire/registry?slug=${CIRE_GIFT_LIST.slug}`);
    const listStatus = (await read).status();
    await expect(other.getByText("This gift list is for the couple’s guests.")).toBeVisible();
    return { outStatus, listStatus, leaked: giftListTextIn(await other.content()) };
  });
  flow.check("sign-out answered", 204, signedOut.outStatus);
  flow.check("list read after sign-out", 401, signedOut.listStatus);
  flow.check("gift data on the page after sign-out", "none", signedOut.leaked);

  const left = queryOne<{ n: number }>(
    DB_FILES.cireKeyOnly,
    `SELECT count(*) AS n FROM sessions s
       JOIN families f ON f.id = s.family_id
      WHERE f.public_id = ?`,
    CIRE_GIFT_LIST.code,
  );
  flow.check("no session left for the household", 0, left?.n ?? -1);

  flow.check(
    "the money panel's module is where this check looks",
    true,
    existsSync(resolve(REPO_ROOT, "cire/invites", MONEY_PANEL_MODULE.slice(1))),
  );
  flow.check(
    "the gift page never asked for the money panel",
    false,
    paths.includes(MONEY_PANEL_MODULE),
  );
});
