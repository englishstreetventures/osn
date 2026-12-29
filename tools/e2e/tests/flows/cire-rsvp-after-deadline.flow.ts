import {
  CIRE_GUEST,
  CIRE_LATE_GUEST,
  CIRE_RSVP_CLOSED_ISO,
  DB_FILES,
  ORIGINS,
} from "../../src/config";
import { rsvpSaid } from "../support/cire-rsvp-form";
import {
  expect,
  GIFT_LIST_MODULES,
  guestSitePaths,
  onSuiteClock,
  queryOne,
  test,
} from "../support/fixtures";

const CATHOLIC_ID = "9f7a2c14-1b3d-4e5f-8a01-000000000001";

const SUMMARY_URL = `${ORIGINS.cireApi}/api/invite/${CIRE_GUEST.slug}/registry/summary`;

test("cire-rsvp-after-deadline", async ({ page, context, flow }) => {
  const card = (name: string) =>
    page.getByRole("article").filter({ has: page.getByRole("heading", { name }) });
  const catholic = card("Catholic Ceremony");
  const hindu = card("Hindu Ceremony");
  const sheet = page.getByRole("dialog", { name: /^Your RSVP\s*,\s*Catholic Ceremony$/ });

  await flow.step("open the invite", async () => {
    await page.goto(`${ORIGINS.cireInvites}/${CIRE_GUEST.slug}`);
    await expect(page.getByLabel("Invitation code")).toBeVisible();
  });

  await flow.step("decline optional storage", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });

  await flow.step("enter the family code", async () => {
    await page.getByLabel("Invitation code").fill(CIRE_LATE_GUEST.code);
    await page.getByRole("button", { name: "Open invitation" }).click();
    await expect(page.getByText(CIRE_LATE_GUEST.guestName).first()).toBeVisible();
  });

  const tier = queryOne<{ tier: string }>(
    DB_FILES.cire,
    `SELECT tier FROM weddings WHERE slug = ?`,
    CIRE_GUEST.slug,
  );
  flow.check("the sample wedding's plan", "ivory", tier?.tier ?? "missing");

  const second = await flow.step("open the invitation in a second tab, to its foot", async () => {
    const tab = await flow.newPage(context);
    const paths = guestSitePaths(tab);
    const read = tab.waitForResponse(
      (r) => r.url() === SUMMARY_URL && r.request().method() === "GET",
    );
    await tab.goto(`${ORIGINS.cireInvites}/${CIRE_GUEST.slug}`);
    await expect(tab.getByText(CIRE_LATE_GUEST.guestName).first()).toBeVisible({
      timeout: 60_000,
    });
    await tab.keyboard.press("End");
    return { tab, paths, summary: (await read).status() };
  });
  flow.check("gift band's read on an Ivory wedding", 404, second.summary);

  await flow.step("answer the Catholic ceremony while RSVPs are open", async () => {
    await catholic.getByRole("button", { name: "Respond" }).click();
    await page.getByRole("button", { name: "Attending", exact: true }).first().click();
    await page.getByRole("button", { name: "Save" }).click();
    await rsvpSaid(page, "Catholic Ceremony");
    await expect(catholic.getByRole("button", { name: "RSVP given" })).toBeVisible();
  });

  const row = queryOne<{ status: string; created_at: number }>(
    DB_FILES.cire,
    `SELECT r.status, r.created_at FROM rsvps r
       JOIN guests g ON g.id = r.guest_id
       JOIN families f ON f.id = g.family_id
      WHERE f.public_id = ? AND g.first_name = ? AND r.event_id = ?`,
    CIRE_LATE_GUEST.code,
    CIRE_LATE_GUEST.guestName,
    CATHOLIC_ID,
  );
  flow.check("rsvps row for Nori at the Catholic ceremony", "attending", row?.status ?? "missing");
  flow.check("rsvps row written on the suite clock", true, onSuiteClock(row?.created_at));

  await flow.step("move the browser past the deadline and reload", async () => {
    await page.clock.setSystemTime(Date.parse(CIRE_RSVP_CLOSED_ISO));
    await page.reload();
    await expect(catholic).toBeVisible({ timeout: 60_000 });
  });

  await flow.step(
    "the answered event keeps its reply, the other has no answer button",
    async () => {
      await expect(catholic.getByText("RSVPs closed", { exact: true })).toBeVisible();
      await expect(hindu.getByText("RSVPs closed", { exact: true })).toBeVisible();
      await expect(catholic.getByRole("button", { name: "RSVP given" })).toBeVisible();
      await expect(hindu.getByRole("button", { name: "Event details" })).toBeVisible();
    },
  );

  const given = catholic.getByRole("button", { name: "RSVP given" });
  flow.check("answered card offers RSVP given", 1, await given.count());
  flow.check(
    "RSVP given carries no aria-disabled",
    "absent",
    (await given.getAttribute("aria-disabled")) ?? "absent",
  );
  flow.check(
    "unanswered card offers no answer button",
    0,
    await hindu.getByRole("button", { name: /^(Respond|RSVP given)$/ }).count(),
  );

  await flow.step("open the reply read-only", async () => {
    await given.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(/^RSVPs closed on /)).toBeVisible();
    await expect(
      sheet.getByRole("group", { name: /Nori/ }).getByText("Attending", { exact: true }),
    ).toBeVisible();
    await expect(sheet.getByText("Close", { exact: true })).toBeVisible();
  });

  flow.check(
    "closed sheet has no Save",
    0,
    await sheet.getByRole("button", { name: "Save" }).count(),
  );
  flow.check(
    "closed sheet has no answer buttons",
    0,
    await sheet.getByRole("button", { name: /^(Attending|Not attending)$/ }).count(),
  );

  for (const [name, path] of Object.entries(GIFT_LIST_MODULES)) {
    flow.check(
      `the Ivory invitation downloaded the gift list's ${name} module`,
      false,
      second.paths.includes(path),
    );
  }
  flow.check(
    "gift band on the Ivory invitation",
    0,
    await second.tab.locator("[data-gift-teaser]").count(),
  );
});
