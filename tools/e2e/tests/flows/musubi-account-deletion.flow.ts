import { organisationInviteExpiresAt } from "@osn/db/organisation-invites";

import {
  ACCOUNT_DELETION_ADDRESS,
  CIRE_OIDC,
  DB_FILES,
  DELETION_PERSON as P,
  MUSUBI_ORG,
  ORIGINS,
} from "../../src/config";
import {
  addVirtualAuthenticator,
  callOsnApiFrom,
  cookieNamed,
  expect,
  mailFor,
  queryOne,
  routeOidcLegsFrom,
  suiteNow,
  test,
  writeRow,
} from "../support/fixtures";
import { AUTHORIZE_TITLES } from "../support/musubi-surfaces";

test.use({ turnstile: true });

const WINDOW_HEADING = "Your account is set to be deleted";

const LEAVER_HOUSEHOLD = "fam_e2e_leaver";

const CIRE_SESSIONS = { kept: "oss_e2e_leaver_kept", side: "oss_e2e_leaver_side" };
const CIRE_LINK = "gal_e2e_leaver_side";

test("musubi-account-deletion", async ({ page, context, browser, flow }) => {
  test.slow();
  await callOsnApiFrom(context, ACCOUNT_DELETION_ADDRESS);
  const authenticator = await addVirtualAuthenticator(page);

  let boxCorner: string | undefined;

  const deleteEverything = (name: string) =>
    flow.step(name, async () => {
      await page.goto(`${ORIGINS.musubi}/settings/delete-account`);
      await page.getByRole("button", { name: "Continue" }).click();
      const everything = page.getByRole("checkbox", { name: "Delete everything" });
      await page.locator("label").filter({ has: everything }).click();
      await expect(everything).toBeChecked();
      boxCorner ??= await everything.evaluate(
        (input) => getComputedStyle(input.nextElementSibling!).borderTopLeftRadius,
      );
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("textbox", { name: "Your handle" }).fill(P.handle);
      await page.getByRole("button", { name: "Delete my account" }).click();
      await page.getByRole("button", { name: "Use passkey" }).click();
      await expect(page.getByRole("heading", { level: 1, name: WINDOW_HEADING })).toBeVisible();
    });

  await flow.step("hold the seeded session's cookie, as a sign-in leaves it", async () => {
    await context.addCookies([
      {
        name: "osn_session",
        value: P.session.token,
        url: ORIGINS.osnApi,
        httpOnly: true,
        sameSite: "Lax",
      },
      { name: "osn_has_session", value: "1", url: ORIGINS.osnApi, sameSite: "Lax" },
    ]);
  });

  await flow.step("open Musubi signed in", async () => {
    const granted = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/token` && r.request().method() === "POST",
    );
    await page.goto(`${ORIGINS.musubi}/settings#account`);
    expect((await granted).ok(), "POST /token").toBe(true);
    await expect(page.getByRole("link", { name: "Delete account…" })).toBeVisible();
  });

  await flow.step("the browser holds the account's passkey", () =>
    authenticator.hold(P.passkeyId, P.passkeyUserId),
  );
  flow.check("the authenticator holds one passkey", 1, (await authenticator.credentials()).length);

  await flow.step("ask for a link to the data by email", async () => {
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(
      page.getByText("Check your email for a link to download your data."),
    ).toBeVisible();
  });
  const linkMail = (await mailFor(P.email, (m) => m.subject === "Download your Musubi data")).find(
    (m) => m.subject === "Download your Musubi data",
  );
  flow.check(
    "the link email carries the download page's address",
    true,
    linkMail?.text.includes(`${ORIGINS.musubi}/settings#account`) ?? false,
  );

  const sideHandle = "e2e_leaver_side";
  const toast = (text: string) => page.locator("[data-toast-id]").getByText(text, { exact: true });
  const accountProfiles = () =>
    queryOne<{ handles: string }>(
      DB_FILES.osn,
      `SELECT group_concat(handle, ' ') AS handles FROM (
         SELECT handle FROM users WHERE account_id = ? ORDER BY handle
       )`,
      P.accountId,
    )?.handles ?? "";
  await flow.step("add a second profile from the account menu", async () => {
    await page.locator("aside").getByRole("button", { name: /@/ }).click();
    await page.getByRole("menuitem", { name: "Add a profile" }).click();
    const sheet = page.getByRole("dialog", { name: "Create a new profile" });
    await sheet.getByLabel("Handle").fill(sideHandle);
    const create = sheet.getByRole("button", { name: "Create profile" });
    await expect(create).toBeEnabled();
    await create.click();
    await expect(toast(`Profile @${sideHandle} created`)).toBeVisible();
    await expect(sheet).toHaveCount(0);
  });
  flow.check("the account holds both profiles", `${P.handle} ${sideHandle}`, accountProfiles());
  const sideId = profileIdOf(sideHandle);
  await flow.step(
    "cire holds a session for each profile, and a guest link of the second",
    async () => {
      signBothProfilesInToCireInDb(sideId);
    },
  );
  flow.check(
    "cire's guest link: the profile that holds it, its address",
    `the second ${P.email}`,
    guestLink(sideId),
  );
  flow.check("cire's sessions: the person's profile, the second", "1 1", sessionsHeldByCire());
  const deleteSide = page.getByRole("button", { name: `Delete @${sideHandle}` });
  await flow.step("delete it from Settings → Profile, after the sheet asks", async () => {
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Profile", exact: true })
      .click();
    await deleteSide.click();
    const confirm = page.getByRole("dialog", { name: `Delete @${sideHandle}?` });
    await confirm.getByRole("button", { name: "Delete profile" }).click();
    await expect(toast(`Deleted @${sideHandle}`)).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(deleteSide).toHaveCount(0);
  });
  flow.check("the deleted profile is gone from the account", P.handle, accountProfiles());
  await flow.step("cire ends the deleted profile's session", () =>
    expect.poll(sessionsHeldByCire, { timeout: 15_000 }).toBe("1 0"),
  );
  flow.check("cire keeps the session of the profile that stays", "1 0", sessionsHeldByCire());
  flow.check(
    "the guest link goes to the profile that stays, with its address",
    `the person's ${P.email}`,
    guestLink(sideId),
  );
  writeRow(DB_FILES.cire, "DELETE FROM organiser_sessions WHERE id = ?", CIRE_SESSIONS.kept);
  writeRow(DB_FILES.cire, "DELETE FROM guest_account_links WHERE id = ?", CIRE_LINK);
  await flow.step("back to Settings → Account", async () => {
    await page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Account", exact: true })
      .click();
    await expect(page.getByRole("link", { name: "Delete account…" })).toBeVisible();
  });

  await flow.step("the person invites a profile to their organisation", async () => {
    const at = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.osn,
      "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES (?, ?, ?, ?, 'member', 'member', ?, ?)",
      P.sentInviteId,
      P.organisation.id,
      MUSUBI_ORG.member.profileId,
      P.profileId,
      at,
      organisationInviteExpiresAt(at),
    );
  });

  const weddingAnswer = page.getByRole("checkbox", { name: /^Deleted with its guests/ });
  const previewed = await flow.step("open the deletion flow", async () => {
    const answered = page.waitForResponse(
      (response) =>
        response.url() === `${ORIGINS.osnApi}/account/deletion-preview` &&
        response.request().method() === "GET",
    );
    await page.getByRole("link", { name: "Delete account…" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Delete your account" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "What needs an answer" })).toBeVisible();
    await expect(weddingAnswer).toBeVisible();
    return ((await (await answered).json()) as { pending_invites?: number }).pending_invites;
  });
  flow.check("the preview counts the invite the person sent", 1, previewed ?? -1);
  flow.check(
    "cire's apps heading is shown",
    true,
    await page.getByRole("heading", { level: 3, name: "Cire" }).isVisible(),
  );
  flow.check(
    "cire's open action names the wedding",
    true,
    await page.getByText(`You are the only owner of "${P.wedding.name}"`).isVisible(),
  );
  flow.check("the wedding's answer offers its deletion", true, await weddingAnswer.isVisible());
  flow.check(
    "cire's action links the wedding's download page",
    `${ORIGINS.cireHost}/#/w/${P.wedding.id}/settings/export`,
    (await page
      .locator(`[data-action="cire:wedding:${P.wedding.id}"]`)
      .getByRole("link", { name: "Open in Cire" })
      .getAttribute("href")) ?? "no link",
  );
  const payoutCard = page.locator(`[data-action="cire:payout:${P.payoutWedding.id}"]`);
  flow.check(
    "cire's payout line names the wedding whose Stripe account the person connected",
    true,
    (await payoutCard.textContent())?.includes(
      `You connected the Stripe account for money gifts on "${P.payoutWedding.name}".`,
    ) ?? false,
  );
  flow.check(
    "cire's payout line asks for no answer",
    0,
    await payoutCard.getByRole("checkbox").count(),
  );
  flow.check(
    "cire's payout line names the Express Dashboard sign-in",
    true,
    (await payoutCard.textContent())?.includes("connect.stripe.com/express_login") ?? false,
  );
  flow.check(
    "cire's payout line links the wedding's Money gifts",
    `${ORIGINS.cireHost}/#/w/${P.payoutWedding.id}/registry/settings`,
    (await payoutCard.getByRole("link", { name: "Open in Cire" }).getAttribute("href")) ??
      "no link",
  );

  await flow.step("answer the wedding: delete it with the account", async () => {
    await page.locator("label").filter({ has: weddingAnswer }).click();
    await expect(weddingAnswer).toBeChecked();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("textbox", { name: "Your handle" }).fill(P.handle);
  });
  flow.check(
    "the confirm step offers the keep for the 7 days alone",
    true,
    await page
      .getByText(
        "We sign you out on your other devices now, and delete your account once 7 days have passed. Until then, you can sign in and keep it.",
      )
      .isVisible(),
  );

  flow.check(
    "the confirm step says the invite is cancelled now, for good",
    true,
    await page
      .getByText(
        "We also cancel 1 open organisation invite or ownership offer to or from your profiles now. Keeping your account won't bring it back.",
        { exact: true },
      )
      .isVisible(),
  );

  await flow.step("delete, stepping up with the passkey", async () => {
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.getByRole("heading", { level: 1, name: WINDOW_HEADING })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep my account" })).toBeVisible();
  });
  flow.check("the deletion request dropped the invite", 0, sentInvites());
  flow.check(
    "the window screen offers to keep the account",
    true,
    await page.getByRole("button", { name: "Keep my account" }).isVisible(),
  );
  const deletesAt = hardDeleteAt();
  flow.check(
    "the window screen gives the day the window ends on, with no clock time",
    true,
    await page.locator("main p:has(time)").evaluate((line, at) => {
      const end = new Date(at * 1_000);
      const pad = (n: number) => String(n).padStart(2, "0");
      const words = new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(end);
      const date = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
      return (
        line.textContent === `We delete it on or shortly after ${words}.` &&
        line.querySelector("time")?.getAttribute("datetime") === date
      );
    }, deletesAt),
  );
  flow.check(
    "the window screen offers the keep before that day",
    true,
    await page.getByText(/^Before that day, you can keep it\./).isVisible(),
  );
  flow.check("the shell gave way to it", 0, await page.locator("aside").count());
  flow.check("the account is tombstoned", true, deletedAt() !== null);
  flow.check(
    "the profile's handle is redacted",
    true,
    handleNow()?.startsWith("deleted_") ?? false,
  );
  flow.check(
    "the deletion's choice for the wedding is stored",
    true,
    (storedChoices() ?? "").includes(`cire:wedding:${P.wedding.id}`),
  );

  const scheduled = await mailFor(
    P.email,
    (m) => m.subject === "Your Musubi account is scheduled for deletion",
  );
  const scheduledMail = scheduled.find(
    (m) => m.subject === "Your Musubi account is scheduled for deletion",
  );
  flow.check(
    "the scheduled email names the wedding",
    true,
    scheduledMail?.text.includes(`"${P.wedding.name}"`) ?? false,
  );
  flow.check(
    "the scheduled email says how to keep the account",
    true,
    scheduledMail?.text.includes('"Keep my account"') ?? false,
  );
  flow.check(
    "the scheduled email gives the day in UTC, with no clock time",
    true,
    (scheduledMail?.text.includes(
      `It will be deleted on or shortly after ${utcDay(deletesAt)} (UTC).`,
    ) ??
      false) &&
      !/\bat \d{2}:\d{2} UTC\b/.test(scheduledMail?.text ?? ""),
  );
  flow.check(
    "the scheduled email says what happens to the wedding, in cire's words",
    true,
    scheduledMail?.text.includes("Deleted with its guests, replies and invite") ?? false,
  );
  flow.check(
    "the scheduled email says the organisation passes to its other admin",
    true,
    scheduledMail?.text.includes(`@${P.heir.handle} becomes the owner.`) ?? false,
  );

  const exported = await flow.step("download the data from the window screen", async () => {
    const answered = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.osnApi}/account/export` && r.request().method() === "GET",
    );
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download my data" }).click();
    await page.getByRole("button", { name: "Use passkey" }).click();
    const response = await answered;
    return {
      status: response.status(),
      exposed: (await response.headerValue("access-control-expose-headers")) ?? "",
      file: (await download).suggestedFilename(),
    };
  });
  flow.check("the export answers the pending session", 200, exported.status);
  flow.check(
    "the export's file name is readable across the origin",
    true,
    exported.exposed.toLowerCase().includes("content-disposition"),
  );
  flow.check("the file is saved as the export", "musubi-account-export.ndjson", exported.file);

  await flow.step("sign out from the window screen", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(
      page.locator("aside, header").getByRole("button", { name: "Sign in" }),
    ).toBeVisible();
  });

  const pulseLegs = await routeOidcLegsFrom(context, ORIGINS.pulseApi, ACCOUNT_DELETION_ADDRESS);
  const cireLegs = await routeOidcLegsFrom(context, ORIGINS.cireApi, ACCOUNT_DELETION_ADDRESS);
  const consentsBefore = consents();

  const profileListsBefore = flow.count("GET osn-api /profiles/list");
  await flow.step("Pulse: start a sign-in, and sign in on Musubi with the passkey", async () => {
    await page.goto(ORIGINS.pulseWeb);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    await expect(page.getByRole("heading", { name: WINDOW_HEADING })).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep my account" })).toBeVisible();
  });
  flow.check(
    "Pulse's sign-in lands on Musubi's /authorize",
    `${ORIGINS.musubi}/authorize`,
    new URL(page.url()).origin + new URL(page.url()).pathname,
  );
  flow.check(
    "the window screen on /authorize names its tab",
    AUTHORIZE_TITLES.deletion,
    await page.title(),
  );
  flow.check(
    "the window screen on /authorize says the person is not signed in to Pulse",
    true,
    await page.getByText("You're not signed in to Pulse.", { exact: false }).isVisible(),
  );
  flow.check(
    "the window screen on /authorize gives the day the window ends on",
    true,
    await page.locator("main p:has(time)").evaluate((line, at) => {
      const end = new Date(at * 1_000);
      const words = new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(end);
      return line.textContent === `We delete it on or shortly after ${words}.`;
    }, hardDeleteAt()),
  );
  flow.check(
    "the window screen on /authorize offers to keep the account",
    true,
    await page.getByRole("button", { name: "Keep my account" }).isVisible(),
  );
  flow.check("no code was issued for the account", 0, codes());
  flow.check("no consent was recorded for the account", consentsBefore, consents());
  flow.check(
    "Pulse holds no session for the person",
    false,
    (await cookieNamed(context, ORIGINS.pulseApi, "pulse_web_session")) !== undefined,
  );
  flow.check(
    "signed in during the window, the pending session lists no profiles",
    0,
    flow.count("GET osn-api /profiles/list") - profileListsBefore,
  );

  await flow.step("go back to Pulse", async () => {
    await page.getByRole("button", { name: "Back to Pulse" }).click();
    await page.waitForURL(
      (url) =>
        url.origin === ORIGINS.pulseWeb &&
        url.searchParams.get("auth_error") === "sign_in_declined",
    );
  });
  flow.check("Pulse's two legs went from the flow's own address", 2, pulseLegs.sent());
  flow.check(
    "Pulse still holds no session for the person",
    false,
    (await cookieNamed(context, ORIGINS.pulseApi, "pulse_web_session")) !== undefined,
  );
  flow.check("still no code for the account", 0, codes());

  await flow.step("open Musubi: the window screen", async () => {
    await page.goto(`${ORIGINS.musubi}/settings`);
    await expect(page.getByRole("heading", { level: 1, name: WINDOW_HEADING })).toBeVisible();
  });

  await flow.step("keep the account, stepping up with the passkey", async () => {
    await page.getByRole("button", { name: "Keep my account" }).click();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.getByRole("button", { name: `@${P.handle}` })).toBeVisible();
  });
  await mailFor(P.email, (m) => m.subject === "Your Musubi account will not be deleted");
  flow.check("the account is live again", true, deletedAt() === null);
  flow.check("the handle is back", P.handle, handleNow() ?? "");
  flow.check("the passkey stayed", 1, passkeys());
  flow.check("the Pulse enrolment is open again", true, enrolmentOpen());
  flow.check("the wedding is untouched", true, weddingDeletedAt() === null);
  flow.check("the wedding keeps its owner seat", 1, ownerSeats());
  flow.check("keeping the account brings no invite back", 0, sentInvites());

  await deleteEverything("delete again, choosing to delete everything");
  flow.check("delete everything: the drawn box keeps the 6px small corner", "6px", boxCorner ?? "");
  flow.check("delete everything stores no answers", true, storedChoices() === null);
  const second = (
    await mailFor(P.email, (m) => m.text.includes("so Cire deletes this as soon as it can"))
  ).find((m) => m.text.includes("so Cire deletes this as soon as it can"));
  flow.check(
    "the second scheduled email says cire deletes the wedding as soon as it can",
    "Your Musubi account is scheduled for deletion",
    second?.subject ?? "",
  );
  flow.check(
    "the second scheduled email gives the payout line its own words, not a deletion",
    true,
    second?.text.includes(
      `You connected the Stripe account for money gifts on "${P.payoutWedding.name}". Hand money gifts to another owner in Cire to keep them open, or they close when your account is deleted.\n  Guests cannot give money on this wedding until another owner connects an account`,
    ) ?? false,
  );

  await flow.step("cire has ended the person's sessions, in a second now past", () =>
    expect.poll(cireTakesSignInsAgain, { timeout: 10_000 }).toBe(true),
  );
  await flow.step("cire: start a sign-in while signed in to Musubi", async () => {
    await page.goto(`${ORIGINS.cireHost}/login/`);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    await expect(page.getByRole("heading", { name: WINDOW_HEADING })).toBeVisible();
  });
  flow.check(
    "the window screen on /authorize says the person is not signed in to Cire",
    true,
    await page.getByText("You're not signed in to Cire.", { exact: false }).isVisible(),
  );
  flow.check("no code was issued for the account in the second window", 0, codes());
  flow.check(
    "cire holds no organiser session for the person",
    false,
    (await cookieNamed(context, ORIGINS.cireApi, "cire_org_session")) !== undefined,
  );

  const listsBeforeKeep = flow.count("GET osn-api /profiles/list");
  await flow.step("keep the account on /authorize, then allow cire", async () => {
    await page.getByRole("button", { name: "Keep my account" }).click();
    await page.getByRole("button", { name: "Use passkey" }).click();
    const listRead = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        r.url().startsWith(ORIGINS.cireApi) &&
        new URL(r.url()).pathname === "/api/organiser/weddings",
    );
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}/#/weddings`);
    await listRead;
  });
  await mailFor(P.email, (m) => m.subject === "Your Musubi account will not be deleted");
  flow.check("kept on /authorize, the account is live again", true, deletedAt() === null);
  flow.check(
    "the keep on /authorize lists no profiles",
    0,
    flow.count("GET osn-api /profiles/list") - listsBeforeKeep,
  );
  flow.check("cire's two legs went from the flow's own address", 2, cireLegs.sent());
  const organiserCookie = await cookieNamed(context, ORIGINS.cireApi, "cire_org_session");
  flow.check("signed in to cire after the keep", true, organiserCookie !== undefined);
  flow.check("cire holds one organiser session for the person", 1, leaverOrganiserSessions());

  await deleteEverything("delete a third time, choosing to delete everything");
  flow.check("the third deletion stores no answers either", true, storedChoices() === null);
  await flow.step("cire ends the person's organiser session", () =>
    expect.poll(leaverOrganiserSessions, { timeout: 10_000 }).toBe(0),
  );
  flow.check("cire holds no organiser session for the person now", 0, leaverOrganiserSessions());

  await flow.step("a gift on the wedding is disputed", async () => {
    const now = Math.floor(suiteNow() / 1000);
    writeRow(
      DB_FILES.cire,
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      LEAVER_HOUSEHOLD,
      P.wedding.id,
      "E2E-LEAVER-HOUSEHOLD",
      "Household",
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES (?, ?, ?, 'disputed', 5000, 'AUD', ?, ?)",
      "rcon_e2e_leaver_disputed",
      P.wedding.id,
      LEAVER_HOUSEHOLD,
      now,
      now,
    );
  });

  await flow.step("move the job past its window", async () =>
    writeRow(
      DB_FILES.osn,
      "UPDATE deletion_jobs SET hard_delete_at = ? WHERE account_id = ?",
      Math.floor(suiteNow() / 1000) - 1,
      P.accountId,
    ),
  );

  const deleted = await flow.step("the sweeps erase the account", async () => {
    const mail = await mailFor(
      P.email,
      (m) => m.subject === "Your Musubi account has been deleted",
    );
    return mail.find((m) => m.subject === "Your Musubi account has been deleted");
  });
  flow.check(
    "the deleted email says it cannot be brought back",
    true,
    deleted?.text.includes("cannot be brought back") ?? false,
  );
  flow.check(
    "the deleted email names the held handle",
    true,
    deleted?.text.includes(`@${P.handle} is released on`) ?? false,
  );
  flow.check(
    "the deleted email lists the wedding cire holds while its gift settles",
    true,
    deleted?.text.includes(
      "- Cire: A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up.",
    ) ?? false,
  );
  flow.check("the account is gone", false, accountExists());
  flow.check("the wedding is deleted", true, weddingDeletedAt() !== null);
  flow.check("the wedding has no seat of theirs", 0, ownerSeats());
  flow.check(
    "the wedding names no profile of theirs as its deleter",
    "none",
    weddingDeleter() ?? "none",
  );

  const payoutSubject = `Money gifts on ${P.payoutWedding.name} need a new Stripe account`;
  const payoutMails = (await mailFor(P.heir.email, (m) => m.subject === payoutSubject)).filter(
    (m) => m.subject === payoutSubject,
  );
  flow.check("the heir is told once that money gifts need a new account", 1, payoutMails.length);
  flow.check(
    "the heir's payout email names no one",
    true,
    !payoutMails.some((m) => m.text.includes(`@${P.handle}`) || m.text.includes(P.name)),
  );
  flow.check(
    "the heir's payout email links the wedding's Money gifts",
    true,
    payoutMails[0]?.text.includes(
      `${ORIGINS.cireHost}/#/w/${P.payoutWedding.id}/registry/settings`,
    ) ?? false,
  );
  flow.check(
    "the person was sent no payout email",
    0,
    (await mailFor(P.email)).filter((m) => m.subject === payoutSubject).length,
  );
  const payout = payoutWedding();
  flow.check("the payout wedding stays live", true, payout.deletedAt === null);
  flow.check("the heir is the payout wedding's one owner", P.heir.profileId, payout.owners);
  flow.check("the payout wedding's account is held by no one", "none", payout.holder ?? "none");

  const heirMail = (
    await mailFor(P.heir.email, (m) => m.subject === "You now own an organisation on Musubi")
  ).find((m) => m.subject === "You now own an organisation on Musubi");
  const declineUrl = `${ORIGINS.musubi}/organisations/${P.organisation.handle}?decline=1`;
  flow.check(
    "the heir's email carries the link to decline it",
    true,
    heirMail?.text.includes(declineUrl) ?? false,
  );
  flow.check("the organisation passed to the heir", P.heir.profileId, ownerOfOrganisation());

  const heirContext = await browser.newContext();
  await callOsnApiFrom(heirContext, ACCOUNT_DELETION_ADDRESS);
  const heirPage = await flow.newPage(heirContext);
  await flow.step("heir: decline it from the email's link", async () => {
    await heirContext.addCookies([
      {
        name: "osn_session",
        value: P.heir.session.token,
        url: ORIGINS.osnApi,
        httpOnly: true,
        sameSite: "Lax",
      },
      { name: "osn_has_session", value: "1", url: ORIGINS.osnApi, sameSite: "Lax" },
    ]);
    await heirPage.goto(declineUrl);
    await expect(
      heirPage.getByRole("heading", { name: "This organisation passed to you" }),
    ).toBeVisible();
    const listed = heirPage.waitForResponse((r) => {
      const url = new URL(r.url());
      return (
        url.origin === ORIGINS.osnApi &&
        url.pathname === "/organisations" &&
        r.request().method() === "GET"
      );
    });
    await heirPage.getByRole("button", { name: "Decline" }).click();
    await expect(heirPage).toHaveURL(`${ORIGINS.musubi}/organisations`);
    await listed;
  });
  await heirContext.close();
  flow.check(
    "the organisation passed on to the next member",
    P.member.profileId,
    ownerOfOrganisation(),
  );
  const nextMail = (
    await mailFor(P.member.email, (m) => m.subject === "You now own an organisation on Musubi")
  ).find((m) => m.subject === "You now own an organisation on Musubi");
  flow.check(
    "the next member's email says the one before declined it",
    true,
    nextMail?.text.includes("declined it") ?? false,
  );

  const handleFree = await flow.step("the handle is held", async () => {
    const url = `${ORIGINS.osnApi}/handle/${P.handle}`;
    const response = await page.context().request.get(url, { headers: { Origin: ORIGINS.musubi } });
    flow.recordRequest("GET", url, response.status());
    return ((await response.json()) as { available?: boolean }).available;
  });
  flow.check("nobody can register the handle", false, handleFree ?? true);
});

function sentInvites(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT count(*) AS n FROM organisation_invites WHERE id = ?",
      P.sentInviteId,
    )?.n ?? -1
  );
}

function deletedAt(): number | null {
  return (
    queryOne<{ deleted_at: number | null }>(
      DB_FILES.osn,
      "SELECT deleted_at FROM accounts WHERE id = ?",
      P.accountId,
    )?.deleted_at ?? null
  );
}

function hardDeleteAt(): number {
  return (
    queryOne<{ hard_delete_at: number }>(
      DB_FILES.osn,
      "SELECT hard_delete_at FROM deletion_jobs WHERE account_id = ?",
      P.accountId,
    )?.hard_delete_at ?? 0
  );
}

function utcDay(unixSeconds: number): string {
  const at = new Date(unixSeconds * 1_000);
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(at);
  return `${at.getUTCDate()} ${month} ${at.getUTCFullYear()}`;
}

function ownerOfOrganisation(): string {
  return (
    queryOne<{ owner_id: string }>(
      DB_FILES.osn,
      "SELECT owner_id FROM organisations WHERE id = ?",
      P.organisation.id,
    )?.owner_id ?? ""
  );
}

function accountExists(): boolean {
  return queryOne(DB_FILES.osn, "SELECT id FROM accounts WHERE id = ?", P.accountId) !== undefined;
}

function handleNow(): string | undefined {
  return queryOne<{ handle: string }>(
    DB_FILES.osn,
    "SELECT handle FROM users WHERE id = ?",
    P.profileId,
  )?.handle;
}

function storedChoices(): string | null {
  return (
    queryOne<{ choices: string | null }>(
      DB_FILES.osn,
      "SELECT choices FROM deletion_jobs WHERE account_id = ?",
      P.accountId,
    )?.choices ?? null
  );
}

function passkeys(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM passkeys WHERE account_id = ?",
      P.accountId,
    )?.n ?? 0
  );
}

function enrolmentOpen(): boolean {
  const row = queryOne<{ left_at: number | null }>(
    DB_FILES.osn,
    "SELECT left_at FROM app_enrollments WHERE id = ?",
    P.enrolmentId,
  );
  return row !== undefined && row.left_at === null;
}

function weddingDeletedAt(): number | null {
  return (
    queryOne<{ deleted_at: number | null }>(
      DB_FILES.cire,
      "SELECT deleted_at FROM weddings WHERE id = ?",
      P.wedding.id,
    )?.deleted_at ?? null
  );
}

function weddingDeleter(): string | null {
  return (
    queryOne<{ deleted_by: string | null }>(
      DB_FILES.cire,
      "SELECT deleted_by_osn_profile_id AS deleted_by FROM weddings WHERE id = ?",
      P.wedding.id,
    )?.deleted_by ?? null
  );
}

function codes(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM oauth_authorization_codes WHERE account_id = ?",
      P.accountId,
    )?.n ?? 0
  );
}

function consents(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM oauth_consents WHERE account_id = ?",
      P.accountId,
    )?.n ?? 0
  );
}

function profileIdOf(handle: string): string {
  const row = queryOne<{ id: string }>(
    DB_FILES.osn,
    "SELECT id FROM users WHERE handle = ?",
    handle,
  );
  if (!row) throw new Error(`no profile @${handle}`);
  return row.id;
}

function signBothProfilesInToCireInDb(sideProfileId: string): void {
  const now = Math.floor(suiteNow() / 1000);
  writeRow(
    DB_FILES.osn,
    `INSERT INTO oauth_consents (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
     VALUES ('ocs_e2e_leaver_cire', ?, ?, ?, 'openid profile email', ?, ?)`,
    P.accountId,
    CIRE_OIDC.clientId,
    P.profileId,
    now,
    now,
  );
  for (const [id, profileId] of [
    [CIRE_SESSIONS.kept, P.profileId],
    [CIRE_SESSIONS.side, sideProfileId],
  ] as const) {
    writeRow(
      DB_FILES.cire,
      `INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, expires_at, created_at)
       VALUES (?, ?, ?, 'pw_e2e_leaver', ?, ?, ?)`,
      id,
      `${id}-hash`,
      profileId,
      P.email,
      now + 24 * 60 * 60,
      now,
    );
  }
  const seat = queryOne<{ guestId: string; familyId: string; weddingId: string }>(
    DB_FILES.cire,
    `SELECT g.id AS guestId, f.id AS familyId, f.wedding_id AS weddingId
     FROM guests g JOIN families f ON f.id = g.family_id
     WHERE f.kind = 'guest' AND f.id NOT IN (SELECT family_id FROM guest_account_links)
     ORDER BY g.id LIMIT 1`,
  );
  if (!seat) throw new Error("no guest household without a linked seat");
  writeRow(
    DB_FILES.cire,
    `INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id,
       osn_profile_id, account_email, email_notice_version, linked_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'e2e', ?, ?)`,
    CIRE_LINK,
    seat.guestId,
    seat.familyId,
    seat.weddingId,
    P.accountId,
    sideProfileId,
    P.email,
    now,
    now,
  );
}

function guestLink(sideProfileId: string): string {
  const row = queryOne<{ profile: string; address: string | null }>(
    DB_FILES.cire,
    "SELECT osn_profile_id AS profile, account_email AS address FROM guest_account_links WHERE id = ?",
    CIRE_LINK,
  );
  const holder =
    row?.profile === sideProfileId
      ? "the second"
      : row?.profile === P.profileId
        ? "the person's"
        : "another";
  return `${holder} ${row?.address ?? "none"}`;
}

function sessionsHeldByCire(): string {
  const row = queryOne<{ kept: number; side: number }>(
    DB_FILES.cire,
    `SELECT (SELECT count(*) FROM organiser_sessions WHERE id = ?) AS kept,
       (SELECT count(*) FROM organiser_sessions WHERE id = ?) AS side`,
    CIRE_SESSIONS.kept,
    CIRE_SESSIONS.side,
  );
  return `${row?.kept ?? "missing"} ${row?.side ?? "missing"}`;
}

function cireTakesSignInsAgain(): boolean {
  const asked = deletedAt();
  const ended = queryOne<{ at: number }>(
    DB_FILES.cire,
    "SELECT created_at AS at FROM organiser_sessions WHERE id = ?",
    `osr_${P.profileId}`,
  )?.at;
  if (asked === null || ended === undefined) return false;
  return ended >= asked && Math.floor(suiteNow() / 1000) > ended;
}

function leaverOrganiserSessions(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT COUNT(*) AS n FROM organiser_sessions WHERE osn_profile_id = ? AND id NOT LIKE 'osr%'",
      P.profileId,
    )?.n ?? 0
  );
}

function payoutWedding(): { deletedAt: number | null; owners: string; holder: string | null } {
  const row = queryOne<{ deletedAt: number | null; owners: string; holder: string | null }>(
    DB_FILES.cire,
    `SELECT w.deleted_at AS deletedAt,
            (SELECT group_concat(osn_profile_id) FROM wedding_hosts WHERE wedding_id = w.id AND role = 'owner') AS owners,
            (SELECT stripe_connected_by_osn_profile_id FROM registry_settings WHERE wedding_id = w.id) AS holder
       FROM weddings w WHERE w.id = ?`,
    P.payoutWedding.id,
  );
  return row ?? { deletedAt: -1, owners: "", holder: "missing" };
}

function ownerSeats(): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT COUNT(*) AS n FROM wedding_hosts WHERE wedding_id = ? AND osn_profile_id = ? AND role = 'owner'",
      P.wedding.id,
      P.profileId,
    )?.n ?? 0
  );
}
