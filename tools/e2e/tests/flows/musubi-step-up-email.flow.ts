/**
 * Musubi's dev profile proves it is itself through a link emailed to its own
 * address, and exports its data with the step-up token that link's claim
 * hands over; the export carries cire's section, fetched from cire-api over
 * ARC, with the profile's seat on the seating flow's wedding. Then it moves to
 * a new address from Settings → Security: a link to the new address proves
 * the inbox, a passkey step-up for `email_change` authorises the move, and the
 * account holds the new address, which Settings → Account then shows.
 *
 * The export half drives osn-api as the export button calls it, with the
 * token Musubi's credentialed `POST /token` hands over, so it can read the
 * link's routes and the poll's answers itself. That tab waits at Musubi's
 * origin on an empty page, for the passkey ceremonies, and lists no profiles,
 * since osn-api takes 10 lists a minute per address across the whole run.
 * The email change then loads Musubi's app in the same tab, signed in by the
 * same session, and reaches osn-api from an address of its own
 * (`EMAIL_CHANGE_ADDRESS`), so the app's profile list spends none of the
 * run's. Each link is opened and confirmed in a second browser on Musubi's
 * `/verify` page, as a person does. A step-up link's reader types the number
 * (the link goes to the account's own address at whoever's asking); an email
 * change's reader picks it.
 *
 * The step-up token reaches only the tab holding the claim secret, once: the
 * browser that confirms holds no session, and the poll after the claim reads
 * `expired`.
 *
 * The first complete of the change reaches osn-api carrying the export's
 * step-up token, minted for another ceremony, and is refused there before
 * the request is claimed. The form goes back to the wait with the refusal,
 * its poll finds the request still confirmed, and a new sheet's passkey
 * step-up sends a new token, which completes the change. Each screen of the
 * change is shot at 320 and 768px, light and dark (`changeEmailShots`).
 */

import {
  CIRE_ORGANISER,
  CLOCK_T0,
  DB_FILES,
  EMAIL_CHANGE_ADDRESS,
  ORIGINS,
} from "../../src/config";
import { seededPasskey } from "../../src/passkey";
import {
  addVirtualAuthenticator,
  callOsnApiFrom,
  confirmLinkOnPage,
  cookieNamed,
  expect,
  holdMethod,
  linkFor,
  mailFor,
  queryOne,
  signInToMusubiAsDevWithoutApp,
  test,
  typeNumberOnPage,
  writeRow,
} from "../support/fixtures";
import { changeEmailShots } from "../support/musubi-surfaces";

/** The dev principal `/dev/login` signs in as (`DEV_PRINCIPAL` in osn/api/src/routes/auth/dev-login.ts). */
const DEV = {
  accountId: "acc_dev_bootstrap",
  profileId: "usr_dev_bootstrap_owner",
  email: "dev@seed.osn.dev",
  passkeyUserId: "pku_dev_bootstrap",
  /** A passkey of the dev account's that this flow writes and its authenticator holds. */
  passkeyId: "pk_e2e_dev",
} as const;

/** Long, with no space in it, so the shots check the form's column holds it. */
const NEW_EMAIL = "dev-moved-to-a-longer-mailbox-for-the-wrapping-check@e2e.test";

/** What a step-up or email-change begin answers the tab that began. */
interface Begun {
  readonly requestId: string;
  readonly claimSecret: string;
  readonly pairingCode: string;
}

test("musubi-step-up-email", async ({ page, browser, flow }) => {
  const authenticator = await addVirtualAuthenticator(page);
  const token = await signInToMusubiAsDevWithoutApp(flow, page);

  /** The signed-in tab's call to osn-api, with Musubi's token and cookie. */
  const call = async (path: string, data: unknown) => {
    const url = `${ORIGINS.osnApi}${path}`;
    const response = await page.context().request.post(url, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
      data,
    });
    flow.recordRequest("POST", url, response.status());
    return response;
  };

  // A second browser: the device the email is opened on.
  const phoneContext = await browser.newContext();
  const phone = await flow.newPage(phoneContext);

  // -------------------------------------------------------------------------
  // Step-up for the export, through a link to the account's own address.
  // -------------------------------------------------------------------------
  const stepUp = await flow.step("ask for a step-up link to export the account", async () => {
    const response = await call("/step-up/email/begin", { purpose: "account_export" });
    expect(response.status(), "step-up begin").toBe(200);
    return (await response.json()) as Begun;
  });
  flow.check("the step-up number is two digits", true, /^\d{2}$/.test(stepUp.pairingCode));

  const stepUpLink = await linkFor(DEV.email);
  flow.check("the step-up link is this request's", true, stepUpLink.requestId === stepUp.requestId);
  flow.check(
    "the step-up link opens Musubi",
    true,
    stepUpLink.url.startsWith(`${ORIGINS.musubi}/verify/stepup_`),
  );
  const stepUpMail = (
    await mailFor(DEV.email, (m) => m.subject.startsWith("Confirm it's you"))
  ).find((m) => m.subject.startsWith("Confirm it's you"));
  flow.check("step-up email subject", "Confirm it's you on Musubi", stepUpMail?.subject ?? "");
  flow.check(
    "the step-up email names what it allows",
    true,
    stepUpMail?.text.includes("asked to download a copy of the account's data") ?? false,
  );

  const getStatuses = await flow.step("phone: a GET on the link's routes", async () => {
    const statuses: number[] = [];
    for (const url of [
      `${ORIGINS.osnApi}/email-link/${stepUp.requestId}/confirm`,
      `${ORIGINS.osnApi}/email-link/${stepUp.requestId}/candidates`,
      `${ORIGINS.osnApi}/step-up/email/${stepUp.requestId}/status`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after the other
      const response = await phone.request.get(url);
      flow.recordRequest("GET", url, response.status());
      statuses.push(response.status());
    }
    return statuses;
  });
  flow.check("GETs on the link's routes are not found", "404,404,404", getStatuses.join(","));

  const pending = await flow.step("the tab still waits", async () => {
    const response = await call(`/step-up/email/${stepUp.requestId}/status`, {
      claimSecret: stepUp.claimSecret,
    });
    return ((await response.json()) as { status: string }).status;
  });
  flow.check("the GETs confirmed nothing", "pending", pending);

  await flow.step("phone: type the number and confirm", async () => {
    await phone.goto(stepUpLink.url);
    await typeNumberOnPage(phone, stepUp.pairingCode);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });
  flow.check(
    "the phone holds no session",
    false,
    (await cookieNamed(phoneContext, ORIGINS.osnApi, "osn_session")) !== undefined,
  );

  const claimed = await flow.step("the tab's poll gets the step-up token", async () => {
    const response = await call(`/step-up/email/${stepUp.requestId}/status`, {
      claimSecret: stepUp.claimSecret,
    });
    expect(response.status(), "step-up status").toBe(200);
    return (await response.json()) as { status: string; step_up_token?: string };
  });
  flow.check("the poll completes", "complete", claimed.status);
  const again = await flow.step("the tab polls again", async () => {
    const response = await call(`/step-up/email/${stepUp.requestId}/status`, {
      claimSecret: stepUp.claimSecret,
    });
    return ((await response.json()) as { status: string }).status;
  });
  flow.check("the token is handed over once", "expired", again);

  const exported = await flow.step("export the account with the token", async () => {
    const url = `${ORIGINS.osnApi}/account/export`;
    const response = await page.context().request.get(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Step-Up-Token": claimed.step_up_token ?? "",
        Origin: ORIGINS.musubi,
      },
    });
    flow.recordRequest("GET", url, response.status());
    expect(response.status(), "account export").toBe(200);
    return (await response.text()).trim().split("\n");
  });
  const header = JSON.parse(exported[0] ?? "{}") as { version?: number };
  flow.check("the export opens with its header", 1, header.version ?? 0);
  flow.check(
    "the export holds the account",
    true,
    exported.some((line) => line.startsWith('{"section":"account"')),
  );
  flow.check("the export runs to its end", '{"end":true}', exported.at(-1) ?? "");
  // Pulse verifies osn-api's signed call against the key osn-api publishes,
  // with the kid's MACs checked: a refusal would leave a degraded line here.
  flow.check(
    "Pulse's section arrives undegraded",
    false,
    exported.some((line) => line.includes('"degraded":"pulse"')),
  );
  // cire-api verifies the same signed call, checking the kid's MAC under
  // OSN_ARC_KID_SECRET, and answers the dev profile's seats; it owns the
  // seating flow's wedding.
  flow.check(
    "the export's header lists cire's section",
    true,
    ((JSON.parse(exported[0] ?? "{}") as { sections?: string[] }).sections ?? []).includes(
      "cire.weddings",
    ),
  );
  flow.check(
    "cire's section arrives undegraded",
    false,
    exported.some((line) => line.includes('"degraded":"cire"')),
  );
  const seatingSeat = exported
    .filter((line) => line.startsWith('{"section":"cire.weddings"'))
    .map((line) => (JSON.parse(line) as { record: Record<string, unknown> }).record)
    .find((record) => record.weddingId === CIRE_ORGANISER.seating.weddingId);
  flow.check(
    "cire's section names the dev profile an owner of the seating wedding",
    "owner",
    String(seatingSeat?.role ?? "missing"),
  );
  flow.check(
    "cire's section points the owner at the wedding's download page",
    `${ORIGINS.cireHost}/#/w/${CIRE_ORGANISER.seating.weddingId}/settings/export`,
    String(seatingSeat?.download ?? "missing"),
  );

  // -------------------------------------------------------------------------
  // Email change, through Settings → Security: a link to the new address,
  // then a passkey step-up for `email_change`. osn-api refuses the first
  // complete, and the form steps up again for a new token.
  // -------------------------------------------------------------------------
  // The dev account's own passkey. `/dev/login` gives the account one that no
  // authenticator holds, so another, from Settings, would take a step-up and
  // be stamped by it, which the email change below refuses for 72 hours. The
  // flow writes one as an enrolment stamps an account's first passkey, from a
  // key its authenticator holds (`src/passkey.ts`).
  await flow.step("the browser holds a passkey of the dev account's", async () => {
    const { credentialId, publicKey } = seededPasskey(DEV.passkeyId);
    writeRow(
      DB_FILES.osn,
      "INSERT INTO passkeys (id, account_id, credential_id, public_key, counter, created_at, provenance_amr) VALUES (?, ?, ?, ?, 0, ?, 'webauthn')",
      DEV.passkeyId,
      DEV.accountId,
      credentialId,
      publicKey,
      Math.floor(CLOCK_T0 / 1000),
    );
    await authenticator.hold(DEV.passkeyId, DEV.passkeyUserId);
  });

  // Musubi lists the account's profiles on every signed-in load, and the run
  // has none of osn-api's ten a minute to spare: the app reaches osn-api from
  // an address of its own. The tab's own calls above went from the suite's.
  flow.check("no profile list before Musubi loads", 0, flow.count("GET osn-api /profiles/list "));
  await callOsnApiFrom(page.context(), EMAIL_CHANGE_ADDRESS);

  // By its markup, not its role: with the step-up sheet open the page behind
  // leaves the accessibility tree, and the shots still scroll to the form.
  const form = page.locator("section").filter({
    has: page.locator("h2", { hasText: /^Change email$/ }),
  });

  await flow.step("open Settings → Security", async () => {
    const granted = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/token` && r.request().method() === "POST",
    );
    await page.goto(`${ORIGINS.musubi}/settings#security`);
    expect((await granted).ok(), "POST /token").toBe(true);
    await expect(form).toBeVisible();
  });
  flow.check(
    "Change email is the last section of Security",
    "Change email",
    (await page.getByRole("heading", { level: 2 }).allTextContents()).at(-1) ?? "",
  );

  await flow.step("type the new address", () =>
    form.getByRole("textbox", { name: "New email" }).fill(NEW_EMAIL),
  );
  await changeEmailShots(
    flow,
    page,
    "address",
    form.getByRole("button", { name: "Send a link" }),
    form,
  );

  const change = await flow.step("send a link to the new address", async () => {
    const begun = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/account/email/begin` && r.request().method() === "POST",
    );
    await form.getByRole("button", { name: "Send a link" }).click();
    const response = await begun;
    expect(response.status(), "email change begin").toBe(200);
    return (await response.json()) as Begun;
  });
  const waitHeading = form.getByRole("heading", { name: "Check your email" });
  await expect(waitHeading).toBeVisible();
  flow.check(
    "the wait shows the request's number",
    true,
    await form.getByText(change.pairingCode, { exact: true }).isVisible(),
  );
  await changeEmailShots(flow, page, "wait", waitHeading, form);

  const changeLink = await linkFor(NEW_EMAIL);
  flow.check(
    "the new address's link is this request's",
    true,
    changeLink.requestId === change.requestId,
  );
  const [changeMail] = await mailFor(NEW_EMAIL);
  flow.check("email change subject", "Confirm your new Musubi email", changeMail?.subject ?? "");
  flow.check(
    "the old address got no email-change link",
    0,
    (await mailFor(DEV.email)).filter((m) => m.text.includes("/verify/emailchange_")).length,
  );

  // Each complete the page sends, by the step-up token it carried. The first
  // goes to osn-api with the export's token in place of its own, minted for
  // another ceremony, so osn-api refuses it before it claims the request,
  // which stays confirmed. `continue` skips the context's route, so
  // it carries the address itself. The second waits for `release`.
  const sentTokens: string[] = [];
  let releaseComplete = () => {};
  const completeReleased = new Promise<void>((done) => {
    releaseComplete = done;
  });
  const completeUrl = `${ORIGINS.osnApi}/account/email/${change.requestId}/complete`;
  await page.route(completeUrl, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const body = JSON.parse(request.postData() ?? "{}") as { step_up_token?: string };
    sentTokens.push(body.step_up_token ?? "");
    if (sentTokens.length === 1) {
      return route.continue({
        postData: JSON.stringify({ ...body, step_up_token: claimed.step_up_token ?? "" }),
        headers: { ...(await request.allHeaders()), "cf-connecting-ip": EMAIL_CHANGE_ADDRESS },
      });
    }
    await completeReleased;
    return route.fallback();
  });

  await flow.step("phone: pick the number at the new address", async () => {
    await phone.goto(changeLink.url);
    await confirmLinkOnPage(phone, change.pairingCode);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });
  await phoneContext.close();

  // Back to the tab: the wait polls at once when its window takes focus.
  const sheet = page.getByRole("dialog", { name: "Confirm it's you" });
  await flow.step("the tab opens the step-up once the new address is confirmed", async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("To change your email, confirm it's you.")).toBeVisible();
  });
  flow.check("the account keeps its address until the change completes", DEV.email, accountEmail());
  await changeEmailShots(
    flow,
    page,
    "step-up",
    sheet.getByRole("button", { name: "Use passkey" }),
    form,
  );

  // The wait after the refusal polls again in two seconds; held while it is
  // read and shot, so the sheet does not open over it.
  const statusUrl = `${ORIGINS.osnApi}/account/email/${change.requestId}/status`;
  const heldStatus = holdMethod("POST");
  await page.route(statusUrl, heldStatus.handler);
  const refused = await flow.step("osn-api refuses the first complete", async () => {
    const answered = page.waitForResponse(
      (r) => r.url() === completeUrl && r.request().method() === "POST",
    );
    await sheet.getByRole("button", { name: "Use passkey" }).click();
    const response = await answered;
    await expect(waitHeading).toBeVisible();
    await expect(form.getByText("That didn't work. Try again.")).toBeVisible();
    return response.status();
  });
  flow.check("the first complete is refused", 400, refused);
  flow.check(
    "after the refusal, focus is on the wait's heading",
    "Check your email",
    await page.evaluate(() => document.activeElement?.textContent ?? ""),
  );
  await changeEmailShots(
    flow,
    page,
    "refused",
    form.getByText("That didn't work. Try again."),
    form,
  );
  heldStatus.release();
  await page.unroute(statusUrl, heldStatus.handler);

  const finishing = form.getByText("Changing your email…");
  await flow.step(
    "the step-up opens again, and a new passkey step-up sends the change",
    async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: "Use passkey" }).click();
      await expect(finishing).toBeFocused();
    },
  );
  await changeEmailShots(flow, page, "finishing", finishing, form);

  const done = form.getByText(`Your email is now ${NEW_EMAIL}.`);
  // A change signs every other device out, and the passkey step-up moved its
  // "Last used": the tab reads both lists again.
  const read = (path: string) =>
    page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}${path}` && r.request().method() === "GET",
    );
  const sessionsBefore = flow.count("GET osn-api /sessions ");
  const passkeysBefore = flow.count("GET osn-api /passkeys ");
  const moved = await flow.step("the change is made", async () => {
    const answered = page.waitForResponse(
      (r) => r.url() === completeUrl && r.request().method() === "POST",
    );
    const sessionsRead = read("/sessions");
    const passkeysRead = read("/passkeys");
    releaseComplete();
    const response = await answered;
    await expect(done).toBeFocused();
    await Promise.all([sessionsRead, passkeysRead]);
    return {
      status: response.status(),
      email: ((await response.json()) as { email: string }).email,
    };
  });
  flow.check("the second complete makes the change", 200, moved.status);
  flow.check("the change answers the new address", NEW_EMAIL, moved.email);
  flow.check("the page sent two completes", 2, sentTokens.length);
  flow.check(
    "each complete carried a step-up token",
    true,
    sentTokens.every((sent) => sent.length > 0),
  );
  flow.check(
    "the second complete carried a new step-up token",
    true,
    sentTokens[0] !== sentTokens[1],
  );
  flow.check("the account holds the new address", NEW_EMAIL, accountEmail());
  flow.check(
    "the change reads the sessions again",
    true,
    flow.count("GET osn-api /sessions ") > sessionsBefore,
  );
  flow.check(
    "the change reads the passkeys again",
    true,
    flow.count("GET osn-api /passkeys ") > passkeysBefore,
  );
  await changeEmailShots(flow, page, "done", done, form);

  await flow.step("Settings → Account shows the new address", async () => {
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Account", exact: true })
      .click();
    await expect(page.getByText("Change it in Security.")).toBeVisible();
  });
  flow.check(
    "Account's Email reads the new address",
    NEW_EMAIL,
    await page.getByRole("textbox", { name: "Email", exact: true }).inputValue(),
  );

  // A new load takes a new token, which names the new address itself.
  await flow.step("a new load of Settings → Account shows the new address", async () => {
    const granted = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/token` && r.request().method() === "POST",
    );
    // The tab already reads `#account`; a `goto` there would only move the
    // fragment.
    await page.reload();
    expect((await granted).ok(), "POST /token").toBe(true);
    await expect(page.getByText("Change it in Security.")).toBeVisible();
  });
  flow.check(
    "after a new load, Account's Email reads the new address",
    NEW_EMAIL,
    await page.getByRole("textbox", { name: "Email", exact: true }).inputValue(),
  );
});

/** The dev account's address, read from osn-api's database. */
function accountEmail(): string {
  const row = queryOne<{ email: string }>(
    DB_FILES.osn,
    "SELECT email FROM accounts WHERE id = ?",
    DEV.accountId,
  );
  return row?.email ?? "";
}
