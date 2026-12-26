import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { checkoutReturns, payCheckout } from "../../src/billing";
import {
  CIRE_ORGANISER,
  DB_FILES,
  ORIGINS,
  CIRE_REMOVAL_PERSON,
  SCREENSHOT_DIR,
} from "../../src/config";
import { nextCheckout, routeCheckout } from "../support/cire-upgrade";
import { expect, onSuiteClock, queryOne, suiteNow, test, writeRow } from "../support/fixtures";
import { everyCallAnswered, logApiCalls } from "../support/request-log";

const COUPLE = { first: "Noor", second: "Kit", title: "Noor & Kit" } as const;
const PARTNER = CIRE_REMOVAL_PERSON.keeper;
const SESSION = { id: "oss_e2e_setup", token: "e2e-setup-organiser-session" } as const;
const NOTHING_CHARGED = "The payment was not completed, and nothing was charged.";
const SETTLE_WAIT_MS = 40_000;
const WAVE_WAIT_MS = 30_000;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function holdOrganiserSession(): void {
  const now = Math.floor(suiteNow() / 1000);
  writeRow(
    DB_FILES.cire,
    "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    SESSION.id,
    sha256(SESSION.token),
    CIRE_ORGANISER.profileId,
    `sub_${CIRE_ORGANISER.profileId}`,
    CIRE_ORGANISER.email,
    CIRE_ORGANISER.handle,
    CIRE_ORGANISER.name,
    now + 24 * 60 * 60,
    now,
  );
}

interface SetupRow {
  readonly tier: string;
  readonly step: string | null;
  readonly completed: number | null;
}

const rowOf = (weddingId: string): SetupRow | undefined =>
  queryOne<SetupRow>(
    DB_FILES.cire,
    `SELECT tier, onboarding_step AS step, onboarding_completed_at AS completed
       FROM weddings WHERE id = ?`,
    weddingId,
  );

const stateOf = (weddingId: string): string => {
  const row = rowOf(weddingId);
  if (!row) return "no wedding";
  return `${row.tier}, ${row.step ?? "no step"}, ${row.completed === null ? "open" : "finished"}`;
};

const roleOf = (weddingId: string, profileId: string): string =>
  queryOne<{ role: string }>(
    DB_FILES.cire,
    "SELECT role FROM wedding_hosts WHERE wedding_id = ? AND osn_profile_id = ?",
    weddingId,
    profileId,
  )?.role ?? "no seat";

const parametersOf = (address: string): string =>
  [...new URL(address).searchParams.keys()].join(" ");

test("cire-setup-checkout", async ({ page, context, flow }) => {
  const shots = resolve(SCREENSHOT_DIR, "cire-setup-checkout");
  mkdirSync(shots, { recursive: true });
  const shot = (name: string) =>
    page.screenshot({ path: resolve(shots, `${name}.png`), animations: "disabled" });

  const setup = page.locator("[data-setup]");
  const press = (name: string) => setup.getByRole("button", { name, exact: true }).click();
  const at = (name: string) =>
    expect(setup.getByRole("heading", { level: 1, name, exact: true })).toBeFocused();
  const overview = page.getByRole("heading", { level: 2, name: "Overview", exact: true });
  const answered = async (read: string) => {
    const line = `GET cire-api /api/organiser/weddings/:id/${read} 200`;
    await expect.poll(() => flow.saw(line), { message: `never read ${read}` }).toBe(true);
    await everyCallAnswered(page);
  };
  const pageOf = () => new URL(page.url()).hash.split("/").slice(3).join("/");

  await flow.step("hold an organiser session", async () => {
    await logApiCalls(page, ORIGINS.cireApi);
    holdOrganiserSession();
    await context.addCookies([
      {
        name: "cire_org_session",
        value: SESSION.token,
        url: ORIGINS.cireApi,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await routeCheckout(page);
  });

  const weddingId = await flow.step("name the wedding", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/weddings/new`);
    await at("Whose wedding is it?");
    await setup.getByRole("textbox", { name: "Your name", exact: true }).fill(COUPLE.first);
    await setup
      .getByRole("textbox", { name: "Your partner’s name", exact: true })
      .fill(COUPLE.second);
    await press("Continue");
    await at("Planning together?");
    return /^#\/w\/([^/]+)\//.exec(new URL(page.url()).hash)?.[1] ?? "";
  });

  const asked = await flow.step("add the partner as an owner", async () => {
    const handle = setup.getByRole("combobox", {
      name: `${COUPLE.second}’s Musubi handle`,
      exact: true,
    });
    const connections = page.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/organiser/handle-search",
    );
    await handle.focus();
    await connections;
    await handle.fill(PARTNER.handle);
    await handle.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Confirm adding an owner", exact: true });
    await expect(dialog).toBeVisible();
    const words = (await dialog.locator("p").first().textContent()) ?? "";
    await shot("1-add-partner");
    await dialog.getByRole("button", { name: "Yes, add them as an owner", exact: true }).click();
    await at("Where are you based?");
    return words.trim();
  });
  flow.check("the dialog names who it adds", `Add @${PARTNER.handle} as an owner?`, asked);
  flow.check("the partner holds an owner's seat", "owner", roleOf(weddingId, PARTNER.profileId));
  flow.check(
    "the person who made the wedding holds one too",
    "owner",
    roleOf(weddingId, CIRE_ORGANISER.profileId),
  );

  await flow.step("go on to the size, and finish later", async () => {
    await press("Skip for now");
    await at("When is it?");
    await setup.getByText("We haven’t decided", { exact: true }).click();
    await press("Continue");
    await at("How big, and how much?");
    await press("Finish later");
    await expect(setup).toHaveCount(0);
    await expect(overview).toBeVisible();
    await expect(page.getByRole("link", { name: "Finish setting up", exact: true })).toBeVisible();
    await answered("invite");
    await shot("2-finish-later");
  });
  flow.check("setup waits at the size page", "ivory, size, open", stateOf(weddingId));

  const reopened = await flow.step("open the wedding again from the list", async () => {
    await page.goto(`${ORIGINS.cireHost}/#/weddings`);
    await page.getByRole("button", { name: new RegExp(COUPLE.title) }).click();
    await at("How big, and how much?");
    return pageOf();
  });
  flow.check("it opens at the page they had reached", "setup/size", reopened);

  const buyGold = async (): Promise<string> => {
    const gold = setup.getByRole("radio", { name: /^Gold/ });
    await expect(gold).toBeVisible();
    await gold.check();
    const reached = nextCheckout(page);
    await press("Continue to payment");
    const sessionId = await reached;
    await expect(page.getByRole("heading", { name: "Checkout", exact: true })).toBeVisible();
    return sessionId;
  };

  const cancelled = await flow.step("go to pay for Gold, and turn back", async () => {
    await press("Skip for now");
    await at("Which plan suits you?");
    const { cancelUrl } = await checkoutReturns(await buyGold());
    await page.goto(cancelUrl);
    await at("Which plan suits you?");
    await expect(setup.getByRole("radio", { name: /^Crimson/ })).toBeVisible();
    await expect(setup.getByText(NOTHING_CHARGED, { exact: true })).toBeVisible();
    await shot("3-turned-back");
    return {
      carried: parametersOf(cancelUrl),
      cards: await setup.getByRole("radio").count(),
      search: new URL(page.url()).search,
      page: pageOf(),
    };
  });
  flow.check("turning back names the wedding and setup", "w m", cancelled.carried);
  flow.check("the three plans are still offered, under what happened", 3, cancelled.cards);
  flow.check("the return leaves the address", "", cancelled.search);
  flow.check("turning back opens the plans", "setup/plan", cancelled.page);
  flow.check("the wedding is still on Ivory", "ivory, plan, open", stateOf(weddingId));

  const paid = await flow.step("go to pay for Gold again, and pay", async () => {
    const sessionId = await buyGold();
    const { successUrl } = await checkoutReturns(sessionId);
    await payCheckout(sessionId);
    await expect
      .poll(() => rowOf(weddingId)?.tier, {
        message: "cire-api never granted Gold",
        timeout: SETTLE_WAIT_MS,
      })
      .toBe("gold");
    await page.goto(successUrl);
    await expect(
      setup.getByRole("heading", { level: 1, name: "Your wedding is on Gold", exact: true }),
    ).toBeFocused();
    await shot("4-paid");
    return {
      carried: parametersOf(successUrl),
      search: new URL(page.url()).search,
      page: pageOf(),
    };
  });
  flow.check("a payment names the wedding, setup and the purchase", "w m upgrade", paid.carried);
  flow.check("that return leaves the address too", "", paid.search);
  flow.check("a payment comes back to the plan page", "setup/plan", paid.page);
  flow.check(
    "the wedding is on Gold, its setup still open",
    "gold, plan, open",
    stateOf(weddingId),
  );

  await flow.step("open the dashboard", async () => {
    await press("Open your dashboard");
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/w/${weddingId}`, { timeout: WAVE_WAIT_MS });
    await expect(setup).toHaveCount(0, { timeout: WAVE_WAIT_MS });
    await expect(overview).toBeFocused();
    await answered("budget");
    await answered("tasks");
    await shot("5-dashboard");
  });
  flow.check("setup is finished", "gold, plan, finished", stateOf(weddingId));
  flow.check(
    "finished on the suite's clock",
    true,
    onSuiteClock(rowOf(weddingId)?.completed ?? undefined),
  );
});
