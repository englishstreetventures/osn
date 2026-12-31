import {
  CIRE_ORGANISER,
  CLOCK_T0,
  DB_FILES,
  EMAIL_CHANGE_ADDRESS,
  ORIGINS,
} from "../../src/config";
import { seededPasskey } from "../../src/passkey";
import { sendTicket } from "../../src/support";
import { deleteInInbox } from "../support/cire-help";
import {
  addVirtualAuthenticator,
  callOsnApiFrom,
  confirmLinkOnPage,
  cookieNamed,
  expect,
  linkFor,
  mailFor,
  offeredNumbers,
  queryOne,
  signInToMusubiAsDevWithoutApp,
  suiteNow,
  test,
  typeNumberOnPage,
  waitingScreenNumber,
  writeRow,
} from "../support/fixtures";
import { changeEmailShots } from "../support/musubi-surfaces";
import { pulseSessionEndedSteps, signInToPulseInDb } from "../support/pulse-sessions";

const DEV = {
  accountId: "acc_dev_bootstrap",
  profileId: "usr_dev_bootstrap_owner",
  email: "dev@seed.osn.dev",
  passkeyUserId: "pku_dev_bootstrap",
  passkeyId: "pk_e2e_dev",
} as const;

const NEW_EMAIL = "dev-moved-to-a-longer-mailbox-for-the-wrapping-check@e2e.test";

const ASKED = "Can I move a guest from one household to another?";

const CIRE_SESSION = "oss_e2e_email_change";
const CIRE_LINK = "gal_e2e_email_change";

interface Begun {
  readonly requestId: string;
  readonly claimSecret: string;
  readonly pairingCode: string;
}

test("musubi-step-up-email", async ({ page, browser, flow }) => {
  const authenticator = await addVirtualAuthenticator(page);
  const token = await signInToMusubiAsDevWithoutApp(flow, page);

  const call = async (path: string, data: unknown) => {
    const url = `${ORIGINS.osnApi}${path}`;
    const response = await page.context().request.post(url, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
      data,
    });
    flow.recordRequest("POST", url, response.status());
    return response;
  };

  const phoneContext = await browser.newContext();
  await callOsnApiFrom(phoneContext, EMAIL_CHANGE_ADDRESS);
  const phone = await flow.newPage(phoneContext);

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

  const ticket = await flow.step("the account's profile has asked for help in Cire", () =>
    sendTicket({ profile: DEV.profileId, text: ASKED, page: "host/guests" }),
  );
  const deleteTicket = async () => {
    const ownerContext = await browser.newContext();
    await deleteInInbox(await flow.newPage(ownerContext), ticket.id);
    await ownerContext.close();
  };
  const exported = await flow.step("export the account with the token", async () => {
    const url = `${ORIGINS.osnApi}/account/export`;
    const response = await page
      .context()
      .request.get(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Step-Up-Token": claimed.step_up_token ?? "",
          Origin: ORIGINS.musubi,
        },
      })
      .finally(deleteTicket);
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
  flow.check(
    "Pulse's section arrives undegraded",
    false,
    exported.some((line) => line.includes('"degraded":"pulse"')),
  );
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
  const tickets = exported
    .filter((line) => line.startsWith('{"section":"musubi_support.tickets"'))
    .map((line) => (JSON.parse(line) as { record: { reference?: string } }).record);
  flow.check(
    "the export holds the ticket",
    true,
    tickets.some((record) => record.reference === ticket.reference),
  );
  flow.check(
    "support's section arrives undegraded",
    false,
    exported.some((line) => line.includes('"degraded":"musubi_support"')),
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

  flow.check("no profile list before Musubi loads", 0, flow.count("GET osn-api /profiles/list "));
  await callOsnApiFrom(page.context(), EMAIL_CHANGE_ADDRESS);

  const reloadTab = async () => {
    const granted = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/token` && r.request().method() === "POST",
    );
    await page.reload();
    expect((await granted).ok(), "POST /token").toBe(true);
  };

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

  await flow.step("reload the tab while it waits on the new address", async () => {
    await reloadTab();
    await expect(waitHeading).toBeVisible();
  });
  const numberAfterReload = await waitingScreenNumber(page);
  expect.soft(numberAfterReload, "the number on the reloaded wait").toBe(change.pairingCode);
  flow.check(
    "the wait is back, with the request's number",
    true,
    numberAfterReload === change.pairingCode,
  );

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
    await expect(offeredNumbers(phone)).toBeVisible();
    await phone.reload();
    await confirmLinkOnPage(phone, change.pairingCode);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });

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

  const confirmedLine = form.getByText(
    `We've confirmed ${NEW_EMAIL}. Confirm it's you to finish changing your email.`,
  );
  const refused = await flow.step("osn-api refuses the first complete", async () => {
    const answered = page.waitForResponse(
      (r) => r.url() === completeUrl && r.request().method() === "POST",
    );
    await sheet.getByRole("button", { name: "Use passkey" }).click();
    const response = await answered;
    await expect(confirmedLine).toBeVisible();
    await expect(form.getByText("That didn't work. Try again.")).toBeVisible();
    return response.status();
  });
  flow.check("the first complete is refused", 400, refused);
  flow.check(
    "after the refusal, focus is on the confirmed line",
    `We've confirmed ${NEW_EMAIL}. Confirm it's you to finish changing your email.`,
    await page.evaluate(() => document.activeElement?.textContent ?? ""),
  );
  await changeEmailShots(
    flow,
    page,
    "refused",
    form.getByText("That didn't work. Try again."),
    form,
  );

  const sheetWait = sheet.getByRole("heading", { name: "Check your email" });
  const mailBefore = (await mailFor(DEV.email)).length;
  await flow.step("Try again opens the step-up, which emails a link this time", async () => {
    await form.getByRole("button", { name: "Try again" }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Email a link to my current address" }).click();
    await expect(sheetWait).toBeVisible();
  });
  const sheetNumber = await waitingScreenNumber(page);
  const sheetLink = await linkFor(DEV.email, mailBefore);

  await flow.step("reload the tab while the step-up waits", async () => {
    await reloadTab();
    await expect(sheetWait).toBeVisible();
  });
  const sheetNumberAfterReload = await waitingScreenNumber(page);
  expect.soft(sheetNumberAfterReload, "the number on the reloaded step-up wait").toBe(sheetNumber);
  flow.check(
    "the step-up's wait is back, with its number",
    true,
    sheetNumberAfterReload === sheetNumber,
  );

  await flow.step("phone: type the step-up's number", async () => {
    await phone.goto(sheetLink.url);
    await typeNumberOnPage(phone, sheetNumber);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });
  await phoneContext.close();

  const goOn = sheet.getByRole("button", { name: "Continue" });
  await flow.step("the tab says the link is confirmed, and waits for Continue", async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      sheet.getByText("You've confirmed it's you. Choose Continue to go on."),
    ).toBeVisible();
  });
  await changeEmailShots(flow, page, "step-up-confirmed", goOn, form);
  flow.check("nothing is sent before Continue", 1, sentTokens.length);

  const finishing = form.getByText("Changing your email…");
  await flow.step("Continue sends the change", async () => {
    await goOn.click();
    await expect(finishing).toBeFocused();
  });
  await changeEmailShots(flow, page, "finishing", finishing, form);

  await flow.step("cire holds the old address: a session, and a linked guest seat", async () => {
    signInToCireInDb();
  });
  flow.check(
    "cire holds the session, the guest link and its address",
    `1 1 ${DEV.email}`,
    heldByCire(),
  );
  await signInToPulseInDb(flow, "email_changed", DEV.profileId);

  const done = form.getByText(`Your email is now ${NEW_EMAIL}.`);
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

  await flow.step("the change reaches cire", async () => {
    await expect.poll(heldByCire, { timeout: 15_000 }).toBe("0 1 none");
  });
  flow.check("cire holds no session, and the guest link with no address", "0 1 none", heldByCire());
  await pulseSessionEndedSteps(flow, "email_changed");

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

  await flow.step("a new load of Settings → Account shows the new address", async () => {
    await reloadTab();
    await expect(page.getByText("Change it in Security.")).toBeVisible();
  });
  flow.check(
    "after a new load, Account's Email reads the new address",
    NEW_EMAIL,
    await page.getByRole("textbox", { name: "Email", exact: true }).inputValue(),
  );
});

function accountEmail(): string {
  const row = queryOne<{ email: string }>(
    DB_FILES.osn,
    "SELECT email FROM accounts WHERE id = ?",
    DEV.accountId,
  );
  return row?.email ?? "";
}

function signInToCireInDb(): void {
  const now = Math.floor(suiteNow() / 1000);
  const seat = queryOne<{ guestId: string; familyId: string; weddingId: string }>(
    DB_FILES.cire,
    `SELECT g.id AS guestId, f.id AS familyId, f.wedding_id AS weddingId
     FROM guests g JOIN families f ON f.id = g.family_id
     WHERE f.kind = 'guest' AND f.id NOT IN (SELECT family_id FROM guest_account_links)
     ORDER BY g.id LIMIT 1`,
  );
  if (!seat) throw new Error("no guest household without a linked seat");
  writeRow(
    DB_FILES.osn,
    `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at)
     VALUES ('pap_e2e_email_change', ?, 'cire', 'openid profile email', ?)
     ON CONFLICT (profile_id, app) DO UPDATE SET enabled_at = excluded.enabled_at, disabled_at = NULL`,
    DEV.profileId,
    now,
  );
  writeRow(
    DB_FILES.cire,
    `INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, expires_at, created_at)
     VALUES (?, 'e2e-email-change-session-hash', ?, 'pw_e2e_email_change', ?, ?, ?)`,
    CIRE_SESSION,
    DEV.profileId,
    DEV.email,
    now + 24 * 60 * 60,
    now,
  );
  writeRow(
    DB_FILES.cire,
    `INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id,
       osn_profile_id, account_email, email_notice_version, linked_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'e2e', ?, ?)`,
    CIRE_LINK,
    seat.guestId,
    seat.familyId,
    seat.weddingId,
    DEV.accountId,
    DEV.profileId,
    DEV.email,
    now,
    now,
  );
}

function heldByCire(): string {
  const row = queryOne<{ sessions: number; links: number; address: string | null }>(
    DB_FILES.cire,
    `SELECT (SELECT count(*) FROM organiser_sessions WHERE id = ?) AS sessions,
       (SELECT count(*) FROM guest_account_links WHERE id = ?) AS links,
       (SELECT account_email FROM guest_account_links WHERE id = ?) AS address`,
    CIRE_SESSION,
    CIRE_LINK,
    CIRE_LINK,
  );
  return `${row?.sessions ?? "missing"} ${row?.links ?? "missing"} ${row?.address ?? "none"}`;
}
