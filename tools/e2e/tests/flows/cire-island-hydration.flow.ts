import type { Locator, Page, Route } from "@playwright/test";

import { CIRE_HOUSEHOLD, ORIGINS } from "../../src/config";
import { expect, test } from "../support/fixtures";

const INVITE = `${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`;
const INVITES_ORIGIN = new URL(ORIGINS.cireInvites).origin;
const PAGE_ISLAND_MODULE = /\/InvitePage(?:\.[\w-]+)?\.(?:tsx|js)$/;
const CODE_FIELD = 'input[aria-label="Invitation code"]';

const islandNamed = (page: Page, name: string): Locator =>
  page.locator(`astro-island[component-url*="/${name}."]`);

const hydrated = (island: Locator): Promise<boolean> =>
  island.evaluate((el) => !el.hasAttribute("ssr"));

test("cire-island-hydration", async ({ page, flow }) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = 0;
  await page.route(
    (url) => url.origin === INVITES_ORIGIN && PAGE_ISLAND_MODULE.test(url.pathname),
    async (route: Route) => {
      held += 1;
      await released;
      await route.continue();
    },
  );

  const header = islandNamed(page, "InviteHeader");
  const body = islandNamed(page, "InvitePage");
  const code = page.locator(CODE_FIELD);

  await flow.step("open the invitation, its page island's module held back", async () => {
    await page.goto(INVITE);
    await expect(code).toBeVisible();
    await expect.poll(() => hydrated(header)).toBe(true);
    await expect.poll(() => held).toBeGreaterThan(0);
  });
  flow.check(
    "the header island is the first on the page",
    0,
    await header.evaluate((el) => {
      return [...document.querySelectorAll("astro-island")].indexOf(el as HTMLElement);
    }),
  );
  flow.check("the code field is inside the page island", 1, await body.locator(CODE_FIELD).count());

  await flow.step("turn down the consent prompt", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });

  await flow.step("type into the page island's code field before it hydrates", async () => {
    await code.focus();
    await page.keyboard.type("abc");
    await expect(code).toHaveValue("abc");
  });
  flow.check(
    "the page island is still the server's while its module is held",
    false,
    await hydrated(body),
  );

  await flow.step("let the page island's module load, and wait for it to hydrate", async () => {
    release();
    await expect.poll(() => hydrated(body)).toBe(true);
  });

  flow.check(
    "one code field on the page after hydration",
    1,
    await page.locator(CODE_FIELD).count(),
  );
  flow.check("the code field keeps what was typed", "abc", await code.first().inputValue());
  flow.check(
    "the code field keeps the focus",
    true,
    await code.first().evaluate((el) => el === document.activeElement),
  );
});
