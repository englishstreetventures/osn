/**
 * Musubi: get a recovery session through an emailed link, then leave it
 * without adding a passkey. Leave ends the session on osn-api by its own
 * token: the browser's session cookie goes, and the cookie it held before
 * renews nothing when it is put back. `/logout` is never sent.
 *
 * The link is confirmed as another device would confirm it, through osn-api's
 * confirm route with the number the laptop shows, so the restricted session
 * reaches only the laptop.
 */

import { ORIGINS, RECOVERY_LEAVE_PERSON } from "../../src/config";
import { cookieNamed, expect, linkFor, test, waitingScreenNumber } from "../support/fixtures";

// Musubi's forms load Turnstile, which the fixtures stand in for.
test.use({ turnstile: true });

const person = RECOVERY_LEAVE_PERSON;

test("musubi-recovery-leave", async ({ page, context, browser, flow }) => {
  // No passkey autofill runs in the background, as in `musubi-recovery`.
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });

  await flow.step("open Musubi and ask for a link", async () => {
    await page.goto(ORIGINS.musubi);
    await page.getByRole("button", { name: "Sign in" }).first().click();
    await page.getByRole("button", { name: "Lost your passkey?" }).click();
    await page.getByRole("button", { name: "Email me a link" }).click();
    await page.getByLabel("Email address on the account").fill(person.email);
    await page.getByRole("button", { name: "Send the link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });
  const shown = await waitingScreenNumber(page);
  const link = await linkFor(person.email);

  // Another device: a context of its own, which never holds the session.
  const phone = await browser.newContext();
  const confirmUrl = `${ORIGINS.osnApi}/email-link/${link.requestId}/confirm`;
  const confirmed = await flow.step("phone: confirm the link with the number shown", async () => {
    const response = await phone.request.post(confirmUrl, {
      headers: { Origin: ORIGINS.musubi },
      data: { linkSecret: link.linkSecret, pairingPick: shown },
    });
    flow.recordRequest("POST", confirmUrl, response.status());
    return response.status();
  });
  flow.check("the link is confirmed", 200, confirmed);
  await phone.close();

  await flow.step("laptop: gets the recovery session", async () => {
    await expect(page.getByRole("heading", { name: "Add a passkey to get back in" })).toBeVisible({
      timeout: 20_000,
    });
  });
  const held = await cookieNamed(context, ORIGINS.osnApi, "osn_session");
  flow.check("the laptop holds the session cookie", true, held !== undefined);

  await flow.step("laptop: Cancel asks, and Leave leaves", async () => {
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "Leave without a passkey?" })).toBeVisible();
    await page.getByRole("button", { name: "Leave" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(() => flow.saw("POST osn-api /login/recovery/end 204"), { timeout: 10_000 })
      .toBe(true);
  });
  flow.check(
    "Leave ended the session by its token",
    1,
    flow.count("POST osn-api /login/recovery/end "),
  );
  flow.check("Leave sent no /logout", 0, flow.count("POST osn-api /logout "));
  flow.check(
    "the session cookie is gone",
    false,
    (await cookieNamed(context, ORIGINS.osnApi, "osn_session")) !== undefined,
  );

  // Put the cookie Leave cleared back, as someone at the browser could, and
  // ask osn-api to renew it.
  const renewal = await flow.step("the cleared cookie renews nothing", async () => {
    await context.addCookies([held!]);
    const tokenUrl = `${ORIGINS.osnApi}/token`;
    const response = await context.request.post(tokenUrl, {
      headers: { Origin: ORIGINS.musubi },
      data: { grant_type: "refresh_token" },
    });
    flow.recordRequest("POST", tokenUrl, response.status());
    await context.clearCookies({ name: "osn_session" });
    return response.status();
  });
  flow.check("osn-api refuses the left session's cookie", 400, renewal);
});
