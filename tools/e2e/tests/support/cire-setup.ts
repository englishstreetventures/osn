import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import { productPrice } from "../../src/billing";
import { DB_FILES, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, onSuiteClock, queryOne, type Flow } from "./fixtures";

/** Where a sign-in from a landing-page link with the couple's names ends. */
export const SETUP_ARRIVAL = "/#/weddings/new";

const COUPLE = { first: "Amara", second: "Sam", title: "Amara & Sam" } as const;
const MONTH = { tile: "Jun", name: "June", year: "2027", stored: "2027-06" } as const;
const SIZE = { guests: "120", budget: "40000", budgetMinor: 4_000_000 } as const;
const NOT_A_COUNTRY = "atlantis";
const WEDDINGS = `${ORIGINS.cireApi}/api/organiser/weddings`;
const WAVE_WAIT_MS = 30_000;

interface WeddingRow {
  readonly display_name: string;
  readonly country: string | null;
  readonly wedding_month: string | null;
  readonly currency: string;
  readonly budget_total_minor: number | null;
  readonly guest_count_estimate: number | null;
  readonly tier: string;
  readonly onboarding_step: string | null;
  readonly onboarding_completed_at: number | null;
}

const rowOf = (weddingId: string): WeddingRow | undefined =>
  queryOne<WeddingRow>(
    DB_FILES.cire,
    `SELECT display_name, country, wedding_month, currency, budget_total_minor,
            guest_count_estimate, tier, onboarding_step, onboarding_completed_at
       FROM weddings WHERE id = ?`,
    weddingId,
  );

const words = (text: string | null): string => (text ?? "").replace(/\s+/g, " ").trim();

const dollars = (minor: number): string =>
  `$${(minor / 100).toLocaleString("en-AU", { maximumFractionDigits: 0 })}`;

const hideDevToolbar = (page: Page) =>
  page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });

/**
 * A couple sets a wedding up, from the names a landing-page link brought to the
 * dashboard: `page` is at `SETUP_ARRIVAL`, signed in. They skip the partner,
 * keep the country the browser's language names (the suite runs in UTC, a zone in
 * no country), choose a month, reload, give the size and a budget, read the
 * plans, go back and forward, and start on Ivory. Setup's wave then leaves the
 * wedding's Overview. Leaves `page` there, with every call it made answered.
 */
export async function setUpWedding(flow: Flow, page: Page): Promise<void> {
  const shots = resolve(SCREENSHOT_DIR, "cire-checklist-starter");
  mkdirSync(shots, { recursive: true });
  const shot = (name: string) =>
    page.screenshot({ path: resolve(shots, `setup-${name}.png`), animations: "disabled" });

  const setup = page.locator("[data-setup]");
  const question = (name: string) => setup.getByRole("heading", { level: 1, name, exact: true });
  const press = (name: string) => setup.getByRole("button", { name, exact: true }).click();
  const at = async (name: string): Promise<string> => {
    await expect(question(name)).toBeFocused();
    return words(await setup.locator("#setup-step").textContent());
  };
  const facts = async (): Promise<string> =>
    (
      await setup
        .getByRole("list", { name: "Your wedding so far" })
        .getByRole("listitem")
        .allTextContents()
    )
      .map(words)
      .join(" · ");
  const writes = (weddingId: string, path: string) =>
    page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url() === `${WEDDINGS}/${weddingId}/${path}`,
    );

  const names = await flow.step("setup: find the names from the link", async () => {
    await at("Whose wedding is it?");
    await hideDevToolbar(page);
    await expect(setup.locator(".sc-stage")).toHaveAttribute("data-opening", "done");
    await shot("1-names");
    const field = (name: string) => setup.getByRole("textbox", { name, exact: true }).inputValue();
    return {
      first: await field("Your name"),
      second: await field("Your partner’s name"),
      search: await page.evaluate(() => window.location.search),
    };
  });
  flow.check("setup: the first name is the link's", COUPLE.first, names.first);
  flow.check("setup: the second name is the link's", COUPLE.second, names.second);
  flow.check("setup: the names leave the address once read", "", names.search);

  const made = await flow.step("setup: make the wedding from its names", async () => {
    const created = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url() === WEDDINGS,
    );
    await press("Continue");
    const status = (await created).status();
    await at("Planning together?");
    await expect(setup.locator("#setup-step")).toHaveText("Step 2 of 6");
    await shot("2-partner");
    const [, weddingId = "", rest = ""] =
      /^#\/w\/([^/]+)\/(.+)$/.exec(new URL(page.url()).hash) ?? [];
    return { status, weddingId, rest };
  });
  const { weddingId } = made;
  flow.check("setup: cire-api makes the wedding", 201, made.status);
  flow.check("setup: the address is the partner page's", "setup/partner", made.rest);
  flow.check(
    "setup: a wedding just made is at the partner step",
    "partner",
    rowOf(weddingId)?.onboarding_step ?? "none",
  );

  const country = setup.getByRole("combobox", { name: "Country", exact: true });
  const money = setup.locator("#setup-money");
  const guessed = await flow.step(
    "setup: skip the partner, and find a country guessed",
    async () => {
      await press("Skip for now");
      const step = await at("Where are you based?");
      await expect(country).not.toHaveValue("");
      await shot("3-country");
      return { step, country: await country.inputValue(), money: words(await money.textContent()) };
    },
  );
  flow.check("setup: the country is the third of six pages", "Step 3 of 6", guessed.step);
  flow.check("setup: the browser's language names the country", "Australia", guessed.country);
  flow.check(
    "setup: the page says it guessed, and the currency that follows",
    "We guessed from your device’s language, so change it if it is wrong. Your budget will be in Australian dollars (AUD).",
    guessed.money,
  );

  const refused = await flow.step(`setup: send “${NOT_A_COUNTRY}” as the country`, async () => {
    const saves = () => flow.count("PUT cire-api /api/organiser/weddings/");
    const before = saves();
    await country.fill(NOT_A_COUNTRY);
    await press("Continue");
    const alert = setup.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(country).toBeFocused();
    await shot("3-country-refused");
    return { says: words(await alert.textContent()), saves: saves() - before };
  });
  flow.check(
    "setup: a country not on the list is refused at its field",
    "Choose a country from the list.",
    refused.says,
  );
  flow.check("setup: and nothing is sent", 0, refused.saves);
  flow.check("setup: and no country is saved", "none", rowOf(weddingId)?.country ?? "none");

  const countrySaved = await flow.step("setup: put the country right", async () => {
    await country.fill("Australia");
    await expect(setup.getByRole("alert")).toHaveCount(0);
    const saved = writes(weddingId, "settings");
    await press("Continue");
    const status = (await saved).status();
    await at("When is it?");
    return status;
  });
  flow.check("setup: cire-api saves the country", 200, countrySaved);

  const month = await flow.step(`setup: choose ${MONTH.name} ${MONTH.year}`, async () => {
    const year = setup.getByRole("combobox", { name: "Year", exact: true });
    const offered = await year.inputValue();
    await setup
      .locator("label")
      .filter({ hasText: new RegExp(`^${MONTH.tile}$`) })
      .click();
    await expect(setup.getByRole("radio", { name: MONTH.name, exact: true })).toBeChecked();
    const line = setup.getByText(/months to go\.$/);
    await expect(line).toBeVisible();
    const says = words(await line.textContent());
    await shot("4-month");
    const saved = writes(weddingId, "settings");
    await press("Continue");
    const status = (await saved).status();
    await at("How big, and how much?");
    return { offered, says, status };
  });
  flow.check(
    "setup: from August the months of the next year come first",
    MONTH.year,
    month.offered,
  );
  flow.check(
    "setup: the season is the one the country names for that month",
    "Winter in Australia, 8 months to go.",
    month.says,
  );
  flow.check("setup: cire-api saves the month", 200, month.status);

  const resumed = await flow.step("setup: reload, and be where they were", async () => {
    await page.reload();
    await hideDevToolbar(page);
    await at("How big, and how much?");
    await expect(setup.getByRole("spinbutton", { name: /^Guests expected/ })).toBeVisible();
    await expect(setup.locator("#setup-step")).toHaveText("Step 5 of 6");
    return {
      hash: new URL(page.url()).hash.split("/").slice(3).join("/"),
      facts: await facts(),
      opening: (await setup.locator(".sc-stage").getAttribute("data-opening")) ?? "",
    };
  });
  flow.check("setup: a reload opens the size page", "setup/size", resumed.hash);
  flow.check("setup: the dark opening does not play again", "done", resumed.opening);
  flow.check(
    "setup: the names, the country and the month are kept",
    `${COUPLE.title} · Based in Australia · ${MONTH.name} ${MONTH.year}, 8 months to go`,
    resumed.facts,
  );

  const guests = setup.getByRole("spinbutton", { name: /^Guests expected/ });
  const budget = setup.getByRole("spinbutton", { name: /^Budget/ });
  const gold = setup.getByRole("radio", { name: /^Gold/ });
  const plans = await flow.step(
    "setup: give the size and a budget, and read the plans",
    async () => {
      await guests.fill(SIZE.guests);
      await budget.fill(SIZE.budget);
      await shot("5-size");
      const saved = writes(weddingId, "settings");
      await press("Continue");
      const status = (await saved).status();
      await at("Which plan suits you?");
      await expect(gold).toBeVisible();
      await expect(setup.getByRole("radio", { name: /^Ivory/ })).toBeChecked();
      await shot("6-plan");
      const price = async (plan: string) =>
        words(await setup.locator(`#plan-${plan}-price`).textContent());
      return {
        status,
        cards: (await setup.locator("[data-plan-press]").allTextContents()).map(words).join(" · "),
        ivory: await price("ivory"),
        gold: await price("gold"),
        crimson: await price("crimson"),
        over: words(await setup.locator("#plan-ivory-over").textContent()).endsWith(
          "You expect 120 guests. Ivory holds 100.",
        ),
        keeps: await setup
          .getByText("We’ll keep your budget of $40,000. The Budget page comes with Gold.")
          .isVisible(),
      };
    },
  );
  flow.check("setup: cire-api saves the size and the budget", 200, plans.status);
  flow.check(
    "setup: the plans are offered, the free one first",
    "Ivory · Gold · Crimson",
    plans.cards,
  );
  flow.check("setup: Ivory is free", "Free", plans.ivory);
  flow.check(
    "setup: Gold is at the billing Worker's price",
    `${dollars(await productPrice("wedding_gold"))} paid once`,
    plans.gold,
  );
  flow.check(
    "setup: Crimson is at the billing Worker's price",
    `${dollars(await productPrice("wedding_crimson"))} paid once`,
    plans.crimson,
  );
  flow.check("setup: the Ivory card says it holds fewer guests than they expect", true, plans.over);
  flow.check("setup: Ivory keeps the budget for later", true, plans.keeps);

  const returned = await flow.step("setup: go back a page, and forward again", async () => {
    await press("Back");
    await at("How big, and how much?");
    await expect(guests).toHaveValue(SIZE.guests);
    const kept = `${await guests.inputValue()} · ${await budget.inputValue()}`;
    await page.goForward();
    await at("Which plan suits you?");
    await expect(gold).toBeVisible();
    return kept;
  });
  flow.check("setup: back, the size page holds what was saved", "120 · 40000", returned);

  const finished = await flow.step("setup: start with Ivory, and let the wave run", async () => {
    await page.evaluate(() => {
      const start = document.startViewTransition;
      let waves = 0;
      Reflect.set(document, "startViewTransition", (...given: Parameters<typeof start>) => {
        waves += 1;
        return start.apply(document, given);
      });
      Object.defineProperty(globalThis, "__e2eSetupWaves", { get: () => waves });
    });
    const completed = writes(weddingId, "onboarding");
    await press("Start with Ivory for free");
    const status = (await completed).status();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/w/${weddingId}`, { timeout: WAVE_WAIT_MS });
    await expect(setup).toHaveCount(0, { timeout: WAVE_WAIT_MS });
    await expect(
      page.getByRole("heading", { level: 2, name: "Overview", exact: true }),
    ).toBeFocused();
    await expect
      .poll(() =>
        page.evaluate(() =>
          (Reflect.get(globalThis, "__e2eApiCalls") as { settled: boolean }[]).every(
            (call) => call.settled,
          ),
        ),
      )
      .toBe(true);
    await shot("7-dashboard");
    return {
      status,
      waves: await page.evaluate(() => Number(Reflect.get(globalThis, "__e2eSetupWaves"))),
      unfinished: await page.getByRole("link", { name: "Finish setting up" }).count(),
    };
  });
  flow.check("setup: cire-api records that it is finished", 200, finished.status);
  flow.check("setup: one wave takes setup off the dashboard", 1, finished.waves);
  flow.check("setup: the dashboard offers no way back into it", 0, finished.unfinished);

  const row = rowOf(weddingId);
  flow.check("setup's row: the title", COUPLE.title, row?.display_name ?? "missing");
  flow.check("setup's row: the country", "AU", row?.country ?? "none");
  flow.check("setup's row: the month", MONTH.stored, row?.wedding_month ?? "none");
  flow.check("setup's row: the currency", "AUD", row?.currency ?? "none");
  flow.check("setup's row: the budget", SIZE.budgetMinor, row?.budget_total_minor ?? -1);
  flow.check("setup's row: the guests", Number(SIZE.guests), row?.guest_count_estimate ?? -1);
  flow.check("setup's row: the plan", "ivory", row?.tier ?? "none");
  flow.check("setup's row: the last step reached", "plan", row?.onboarding_step ?? "none");
  flow.check(
    "setup's row: finished on the suite's clock",
    true,
    onSuiteClock(row?.onboarding_completed_at ?? undefined),
  );
}
