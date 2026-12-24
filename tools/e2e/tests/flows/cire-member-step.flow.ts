import { createHash } from "node:crypto";

import type { Request, Route } from "@playwright/test";

import { CIRE_HOUSEHOLD, CIRE_RSVP_CLOSED_ISO, DB_FILES, ORIGINS } from "../../src/config";
import { expect, mailFor, onSuiteClock, queryOne, suiteNow, test } from "../support/fixtures";

const RECEPTION_ID = "9f7a2c14-1b3d-4e5f-8a01-000000000004";
const EMAIL_COMING = "Saved. You should get an email in the next 10 minutes.";
const SAVED_SUBJECT = /^Your email is saved for /;
const CONFIRM_SUBJECT = /^Confirm your email for /;

const linkAfter = (text: string, label: string): string =>
  text
    .split("\n")
    .find((line) => line.startsWith(`${label}: `))
    ?.slice(label.length + 2) ?? "about:blank";

interface MemberStepBody {
  member?: unknown;
  accountLink?: { enabled?: unknown };
}

test("cire-member-step", async ({ page, context, flow }) => {
  await flow.step("open the invite", async () => {
    await page.goto(`${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`);
    await expect(page.getByLabel("Invitation code")).toBeVisible();
  });

  await flow.step("decline optional storage", async () => {
    const prompt = page.getByRole("dialog", { name: "Privacy choices" });
    await expect(prompt).toBeVisible({ timeout: 60_000 });
    await prompt.getByRole("button", { name: "Reject all" }).click();
    await expect(prompt).toBeHidden();
  });

  const claimed = await flow.step("enter the family code", async () => {
    await page.getByLabel("Invitation code").fill(CIRE_HOUSEHOLD.code);
    await expect(page.getByRole("button", { name: "Open invitation" })).toBeEnabled();
    const response = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.cireApi}/api/claim` && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Open invitation" }).click();
    return (await (await response).json()) as MemberStepBody;
  });
  flow.check("claim names no member yet", true, claimed.member === null);
  flow.check("claim offers no musubi link", false, claimed.accountLink?.enabled === true);

  const whoAreYou = page.getByRole("group", { name: "Who are you?" });
  await flow.step("see who can answer", async () => {
    await expect(whoAreYou).toBeVisible();
    for (const name of CIRE_HOUSEHOLD.members) {
      await expect(whoAreYou.getByRole("button", { name, exact: true })).toBeVisible();
    }
  });

  const chosen = await flow.step(`answer as ${CIRE_HOUSEHOLD.member}`, async () => {
    const response = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.cireApi}/api/claim/member` && r.request().method() === "POST",
    );
    await whoAreYou.getByRole("button", { name: CIRE_HOUSEHOLD.member, exact: true }).click();
    const body = (await (await response).json()) as MemberStepBody;
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible();
    return body;
  });
  flow.check("member choice offers no musubi link", false, chosen.accountLink?.enabled === true);

  const reception = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Reception", exact: true }) })
    .getByRole("button", { name: /^(Respond|RSVP given)$/ });
  const sheet = page.getByRole("dialog");

  await flow.step("RSVP attending for both invited members", async () => {
    await reception.click();
    const attending = sheet.getByRole("button", { name: "Attending", exact: true });
    await expect(attending).toHaveCount(2);
    await attending.nth(0).click();
    await attending.nth(1).click();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByRole("button", { name: "Saved" })).toBeVisible();
    await expect(sheet).toBeHidden();
  });

  flow.check(
    "no musubi link box on the page",
    0,
    await page.getByText("Link your musubi account").count(),
  );

  await flow.step("see who answered", async () => {
    await reception.click();
    await expect(sheet.getByText(`Answered by ${CIRE_HOUSEHOLD.member}`)).toHaveCount(2);
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
  });

  await flow.step(`another tab says it is ${CIRE_HOUSEHOLD.otherMember}`, async () => {
    const other = await flow.newPage(context);
    await other.goto(`${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`);
    await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible({
      timeout: 60_000,
    });
    await other.getByRole("button", { name: "Not you?" }).click();
    const group = other.getByRole("group", { name: "Who are you?" });
    await expect(group).toBeVisible();
    await group.getByRole("button", { name: CIRE_HOUSEHOLD.otherMember, exact: true }).click();
    await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.otherMember}`)).toBeVisible();
    await other.close();
  });

  const refused = await flow.step("this tab's next save is refused", async () => {
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible();
    await reception.click();
    await sheet.getByRole("button", { name: "Not attending", exact: true }).first().click();
    const response = page.waitForResponse(
      (r) => r.url() === `${ORIGINS.cireApi}/api/rsvp` && r.request().method() === "POST",
    );
    await sheet.getByRole("button", { name: "Save" }).click();
    const res = await response;
    const body = (await res.json()) as { error?: unknown };
    await expect(
      sheet.getByText("Choose who you are under the welcome above, then reply.").first(),
    ).toBeVisible();
    return `${res.status()} ${String(body.error)}`;
  });
  flow.check("a save under a member the session no longer holds", "409 member_changed", refused);

  await flow.step(`answer as ${CIRE_HOUSEHOLD.member} again and save`, async () => {
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
    await whoAreYou.getByRole("button", { name: CIRE_HOUSEHOLD.member, exact: true }).click();
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible();
    await reception.click();
    await sheet.getByRole("button", { name: "Not attending", exact: true }).first().click();
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByRole("button", { name: "Saved" })).toBeVisible();
    await expect(sheet).toBeHidden();
  });

  const changed = queryOne<{ status: string; sender: string | null }>(
    DB_FILES.cire,
    `SELECT r.status, s.first_name AS sender
       FROM rsvps r
       JOIN guests g ON g.id = r.guest_id
       JOIN families f ON f.id = g.family_id
       LEFT JOIN guests s ON s.id = r.submitted_by_guest_id
      WHERE f.public_id = ? AND g.first_name = ? AND r.event_id = ?`,
    CIRE_HOUSEHOLD.code,
    CIRE_HOUSEHOLD.otherMember,
    RECEPTION_ID,
  );
  flow.check(
    `${CIRE_HOUSEHOLD.otherMember}'s changed reply, sent by ${CIRE_HOUSEHOLD.member}`,
    `declined by ${CIRE_HOUSEHOLD.member}`,
    `${changed?.status ?? "missing"} by ${changed?.sender ?? "nobody"}`,
  );

  const replies = queryOne<{
    replies: number;
    byMember: number;
    viaLink: number;
    createdAt: number;
  }>(
    DB_FILES.cire,
    `SELECT COUNT(*) AS replies,
            SUM(CASE WHEN s.first_name = ? THEN 1 ELSE 0 END) AS byMember,
            SUM(r.submitted_via_link) AS viaLink,
            MIN(r.created_at) AS createdAt
       FROM rsvps r
       JOIN guests g ON g.id = r.guest_id
       JOIN families f ON f.id = g.family_id
       LEFT JOIN guests s ON s.id = r.submitted_by_guest_id
      WHERE f.public_id = ? AND r.event_id = ?`,
    CIRE_HOUSEHOLD.member,
    CIRE_HOUSEHOLD.code,
    RECEPTION_ID,
  );
  flow.check("reception replies written for the household", 2, replies?.replies ?? 0);
  flow.check(
    `reception replies recorded as sent by ${CIRE_HOUSEHOLD.member}`,
    2,
    replies?.byMember ?? 0,
  );
  flow.check("no reply marked as sent through a musubi link", 0, replies?.viaLink ?? -1);
  flow.check(
    "reception replies written on the suite clock",
    true,
    onSuiteClock(replies?.createdAt),
  );

  const emailBox = page.getByRole("region", { name: "Wedding emails" });
  const emailCall = (method: "PUT" | "DELETE") =>
    page.waitForResponse(
      (r) =>
        r.url() === `${ORIGINS.cireApi}/api/claim/member/email` && r.request().method() === method,
    );

  await flow.step(
    `another tab says it is ${CIRE_HOUSEHOLD.otherMember}, and sees the address the hosts added`,
    async () => {
      const other = await flow.newPage(context);
      await other.goto(`${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`);
      await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible({
        timeout: 60_000,
      });
      await other.getByRole("button", { name: "Not you?" }).click();
      const group = other.getByRole("group", { name: "Who are you?" });
      await group.getByRole("button", { name: CIRE_HOUSEHOLD.otherMember, exact: true }).click();
      await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.otherMember}`)).toBeVisible();
      const box = other.getByRole("region", { name: "Wedding emails" });
      await expect(box.getByText(CIRE_HOUSEHOLD.otherMemberEmail)).toBeVisible();
      await expect(box.getByText("Your hosts added this.", { exact: false })).toBeVisible();
      await other.close();
    },
  );

  const staleSave = await flow.step(
    `this tab's address save, still as ${CIRE_HOUSEHOLD.member}, is refused`,
    async () => {
      const field = emailBox.getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`);
      const addEmail = emailBox.getByRole("button", { name: "Add email" });
      let puts = 0;
      const countPut = (r: Request) => {
        if (r.url() === `${ORIGINS.cireApi}/api/claim/member/email` && r.method() === "PUT") {
          puts += 1;
        }
      };
      page.on("request", countPut);
      try {
        await expect(
          emailBox.getByText("Optional. Add your email", { exact: false }),
        ).toBeVisible();
        await expect(addEmail).toHaveAccessibleDescription(
          "To save, enter your email address and tick the box above.",
        );
        const invalidSentence = emailBox.getByText("look like one email address", {
          exact: false,
        });
        await field.fill("cleo@");
        await expect(field).toBeFocused();
        await expect(addEmail).toHaveAccessibleDescription(
          "To save, check your email address and tick the box above.",
        );
        await expect(invalidSentence).toHaveCount(0);
        await expect(field).not.toHaveAttribute("aria-invalid", "true");
        await field.blur();
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(invalidSentence).toBeVisible();
        await expect(field).toHaveAccessibleDescription(/look like one email address/);
        await field.fill(CIRE_HOUSEHOLD.email);
        await expect(field).not.toHaveAttribute("aria-invalid", "true");
        await expect(invalidSentence).toHaveCount(0);
        await expect(addEmail).toHaveAttribute("aria-disabled", "true");
        await expect(addEmail).not.toHaveAttribute("disabled");
        await expect(addEmail).toHaveAccessibleDescription("To save, tick the box above.");
        await addEmail.click({ force: true });
        await field.press("Enter");
        await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
        await field.fill("");
        await expect(addEmail).toHaveAccessibleDescription("To save, enter your email address.");
        await field.fill("cleo@");
        await expect(addEmail).toHaveAccessibleDescription("To save, check your email address.");
        await field.fill(CIRE_HOUSEHOLD.email);
        await expect(addEmail).not.toHaveAttribute("aria-disabled", "true");
        const response = emailCall("PUT");
        await addEmail.click();
        const res = await response;
        const body = (await res.json()) as { error?: unknown };
        await expect(whoAreYou).toBeVisible();
        return { refused: `${res.status()} ${String(body.error)}`, puts };
      } finally {
        page.off("request", countPut);
      }
    },
  );
  flow.check(
    "an address save under a member the session no longer holds",
    "409 member_changed",
    staleSave.refused,
  );
  flow.check("a press on the blocked button sends nothing; the save sends one", 1, staleSave.puts);

  await flow.step(`answer as ${CIRE_HOUSEHOLD.member} once more`, async () => {
    await whoAreYou.getByRole("button", { name: CIRE_HOUSEHOLD.member, exact: true }).click();
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible();
  });

  const saved = await flow.step(`${CIRE_HOUSEHOLD.member} adds an email address`, async () => {
    await emailBox.getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`).fill(CIRE_HOUSEHOLD.email);
    await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
    const response = emailCall("PUT");
    await emailBox.getByRole("button", { name: "Add email" }).click();
    const status = (await response).status();
    await expect(emailBox.getByText(CIRE_HOUSEHOLD.email)).toBeVisible();
    await expect(emailBox.getByText("You added this.", { exact: false })).toBeVisible();
    await expect(emailBox.getByRole("status")).toHaveText(EMAIL_COMING);
    return status;
  });
  flow.check("the address is saved", 200, saved);
  const [firstMail] = await flow.step("the email the page promised arrives", () =>
    mailFor(CIRE_HOUSEHOLD.email),
  );
  flow.check("it says the address is saved", true, SAVED_SUBJECT.test(firstMail?.subject ?? ""));
  flow.check(
    "it links the invitation page",
    `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_HOUSEHOLD.slug}`,
    linkAfter(firstMail?.text ?? "", "Open the invitation"),
  );
  flow.check(
    "it holds no invitation code and no guest's name",
    false,
    [CIRE_HOUSEHOLD.code, ...CIRE_HOUSEHOLD.members].some((word) =>
      new RegExp(`\\b${word}\\b`).test(`${firstMail?.subject}\n${firstMail?.text}`),
    ),
  );

  const stored = queryOne<{
    email: string | null;
    source: string | null;
    version: string | null;
    consentAt: number | undefined;
  }>(
    DB_FILES.cire,
    `SELECT g.email, g.email_source AS source, g.email_consent_version AS version,
            g.email_consent_at AS consentAt
       FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.public_id = ? AND g.first_name = ?`,
    CIRE_HOUSEHOLD.code,
    CIRE_HOUSEHOLD.member,
  );
  flow.check(
    `${CIRE_HOUSEHOLD.member}'s address, given by the guest under the guest's consent`,
    `${CIRE_HOUSEHOLD.email} guest guest-email-`,
    `${stored?.email ?? "none"} ${stored?.source ?? "none"} ${stored?.version?.replace(/\d{4}-\d{2}-\d{2}$/, "") ?? "none"}`,
  );
  flow.check("consent recorded on the suite clock", true, onSuiteClock(stored?.consentAt));

  const storedAddress = () =>
    queryOne<{ email: string | null }>(
      DB_FILES.cire,
      `SELECT g.email FROM guests g JOIN families f ON f.id = g.family_id
        WHERE f.public_id = ? AND g.first_name = ?`,
      CIRE_HOUSEHOLD.code,
      CIRE_HOUSEHOLD.member,
    )?.email ?? "none";
  const emailUrl = `${ORIGINS.cireApi}/api/claim/member/email`;

  const outdated = await flow.step(
    `${CIRE_HOUSEHOLD.member}'s save from a page with older wording is refused`,
    async () => {
      const handler = async (route: Route) => {
        if (route.request().method() !== "PUT") return route.fallback();
        const body = route.request().postDataJSON() as Record<string, unknown>;
        return route.continue({
          postData: JSON.stringify({ ...body, consentVersion: "guest-email-2020-01-01" }),
        });
      };
      await page.route(emailUrl, handler);
      try {
        await emailBox.getByRole("button", { name: "Change email" }).click();
        await emailBox
          .getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`)
          .fill(CIRE_HOUSEHOLD.correctedEmail);
        await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
        const response = emailCall("PUT");
        await emailBox.getByRole("button", { name: "Use this email" }).click();
        const status = (await response).status();
        await expect(
          emailBox.getByText("This page is out of date", { exact: false }),
        ).toBeVisible();
        await emailBox.getByRole("button", { name: "Keep it as it is" }).click();
        return status;
      } finally {
        await page.unroute(emailUrl, handler);
      }
    },
  );
  flow.check("the older wording is refused as out of date", 422, outdated);
  flow.check(
    "the refused save leaves the address as it was",
    CIRE_HOUSEHOLD.email,
    storedAddress(),
  );

  await flow.step(`${CIRE_HOUSEHOLD.member}'s removal fails and says so`, async () => {
    const handler = async (route: Route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      return route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    };
    await page.route(emailUrl, handler);
    try {
      await emailBox.getByRole("button", { name: "Remove email" }).click();
      await expect(
        emailBox.getByRole("alert").filter({ hasText: "Couldn’t remove your email" }),
      ).toBeVisible();
      await expect(emailBox.getByText(CIRE_HOUSEHOLD.email)).toBeVisible();
    } finally {
      await page.unroute(emailUrl, handler);
    }
  });
  flow.check(
    "the failed removal leaves the address as it was",
    CIRE_HOUSEHOLD.email,
    storedAddress(),
  );

  const yourEmail = emailBox.getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`);
  const boxHeading = emailBox.getByRole("heading", { name: "Wedding emails" });
  await flow.step(`${CIRE_HOUSEHOLD.member} opens the address and keeps it`, async () => {
    await emailBox.getByRole("button", { name: "Change email" }).click();
    await expect(yourEmail).toBeFocused();
    await expect(yourEmail).toHaveValue(CIRE_HOUSEHOLD.email);
    await emailBox.getByRole("button", { name: "Keep it as it is" }).click();
    await expect(boxHeading).toBeFocused();
    await expect(emailBox.getByText(CIRE_HOUSEHOLD.email)).toBeVisible();
  });

  const corrected = await flow.step(`${CIRE_HOUSEHOLD.member} corrects the address`, async () => {
    await emailBox.getByRole("button", { name: "Change email" }).click();
    await yourEmail.fill(CIRE_HOUSEHOLD.correctedEmail);
    const useIt = emailBox.getByRole("button", { name: "Use this email" });
    await expect(useIt).toBeDisabled();
    await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
    const response = emailCall("PUT");
    await useIt.click();
    const status = (await response).status();
    await expect(emailBox.getByText(CIRE_HOUSEHOLD.correctedEmail)).toBeVisible();
    await expect(boxHeading).toBeFocused();
    await expect(emailBox.getByRole("status")).toHaveText(EMAIL_COMING);
    return status;
  });
  flow.check("the corrected address is saved", 200, corrected);
  const correctedMail = await flow.step("the corrected address gets its own email at once", () =>
    mailFor(CIRE_HOUSEHOLD.correctedEmail),
  );
  flow.check("one email to the corrected address", 1, correctedMail.length);
  const correctedRow = queryOne<{ email: string | null; source: string | null }>(
    DB_FILES.cire,
    `SELECT g.email, g.email_source AS source
       FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.public_id = ? AND g.first_name = ?`,
    CIRE_HOUSEHOLD.code,
    CIRE_HOUSEHOLD.member,
  );
  flow.check(
    "the correction replaces the address, still the guest's own",
    `${CIRE_HOUSEHOLD.correctedEmail} guest`,
    `${correctedRow?.email ?? "none"} ${correctedRow?.source ?? "none"}`,
  );

  const removed = await flow.step(`${CIRE_HOUSEHOLD.member} removes the address`, async () => {
    const note = emailBox.getByRole("status");
    await expect(note).toHaveText(EMAIL_COMING);
    const response = emailCall("DELETE");
    await emailBox.getByRole("button", { name: "Remove email" }).click();
    const status = (await response).status();
    await expect(note).toHaveText("Removed. We’ve deleted that address from your invitation.");
    await expect(emailBox.getByText("Removed.", { exact: false })).toBeVisible();
    await expect(emailBox.getByText("Optional. Add your email", { exact: false })).toBeHidden();
    await expect(boxHeading).toBeFocused();
    return status;
  });
  flow.check("the address is removed", 200, removed);

  const after = queryOne<{ email: string | null; source: string | null; version: string | null }>(
    DB_FILES.cire,
    `SELECT g.email, g.email_source AS source, g.email_consent_version AS version
       FROM guests g JOIN families f ON f.id = g.family_id
      WHERE f.public_id = ? AND g.first_name = ?`,
    CIRE_HOUSEHOLD.code,
    CIRE_HOUSEHOLD.member,
  );
  flow.check(
    "nothing of the address or its consent is left on the guest",
    "none none none",
    `${after?.email ?? "none"} ${after?.source ?? "none"} ${after?.version ?? "none"}`,
  );
  const optOutsOf = (firstName: string) =>
    queryOne<{
      n: number;
      reason: string | null;
      hash: string | null;
      at: number | null;
      weddingId: string;
    }>(
      DB_FILES.cire,
      `SELECT COUNT(*) AS n, MIN(s.reason) AS reason, MIN(s.email_hash) AS hash,
              MIN(s.created_at) AS at,
              MIN(f.wedding_id) AS weddingId
         FROM email_suppressions s
         JOIN guests g ON g.id = s.guest_id
         JOIN families f ON f.id = g.family_id
        WHERE f.public_id = ? AND g.first_name = ?`,
      CIRE_HOUSEHOLD.code,
      firstName,
    );
  const ownOptOut = optOutsOf(CIRE_HOUSEHOLD.member);
  flow.check(
    "a withdrawal for this seat only, for an address the guest typed",
    "1 guest_removed_own",
    `${ownOptOut?.n ?? 0} ${ownOptOut?.reason ?? "none"}`,
  );

  const givenBack = await flow.step(`${CIRE_HOUSEHOLD.member} gives the address back`, async () => {
    await emailBox
      .getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`)
      .fill(CIRE_HOUSEHOLD.correctedEmail);
    await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
    const response = emailCall("PUT");
    await emailBox.getByRole("button", { name: "Add email" }).click();
    const status = (await response).status();
    await expect(emailBox.getByText(CIRE_HOUSEHOLD.correctedEmail)).toBeVisible();
    await expect(emailBox.getByRole("status")).toHaveText(EMAIL_COMING);
    return status;
  });
  flow.check("the address given back is saved", 200, givenBack);
  flow.check(
    "giving an address back clears the seat's own withdrawal of it",
    0,
    optOutsOf(CIRE_HOUSEHOLD.member)?.n ?? -1,
  );

  await flow.step(`${CIRE_HOUSEHOLD.member} follows an email's stop link`, async () => {
    const link = await flow.newPage(context);
    const mails = await mailFor(CIRE_HOUSEHOLD.correctedEmail);
    await link.goto(linkAfter(mails.at(-1)?.text ?? "", "Stop emails about this wedding"));
    await expect(
      link.getByRole("heading", { name: "Stop emails about this wedding?" }),
    ).toBeVisible();
    await link.getByRole("button", { name: "Stop these emails" }).click();
    await expect(link.getByRole("heading", { name: "Emails stopped" })).toBeVisible();
    await expect(
      link.getByText("We have taken this address off this wedding’s guest list", { exact: false }),
    ).toBeVisible();
    await link.close();
  });
  const stopped = optOutsOf(CIRE_HOUSEHOLD.member);
  flow.check(
    "the stop link deletes the address and keeps one opt-out for the seat",
    "none, 1 unsubscribed",
    `${storedAddress()}, ${stopped?.n ?? 0} ${stopped?.reason ?? "none"}`,
  );

  await flow.step("the second of the opt-out passes, so a request to confirm is newer", () =>
    expect.poll(() => Math.floor(suiteNow() / 1000)).toBeGreaterThan(stopped?.at ?? Infinity),
  );

  const askedAgain = await flow.step(
    `${CIRE_HOUSEHOLD.member} sees why the address is gone, and adds it again`,
    async () => {
      await page.reload();
      await expect(
        emailBox.getByText("These emails were stopped from a link in one", { exact: false }),
      ).toBeVisible({ timeout: 60_000 });
      await yourEmail.fill(CIRE_HOUSEHOLD.correctedEmail);
      await emailBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
      const response = emailCall("PUT");
      await emailBox.getByRole("button", { name: "Add email" }).click();
      const status = (await response).status();
      await expect(emailBox.getByRole("status")).toHaveText(
        "We’ll ask you by email to confirm this address, once a day at most. No other wedding email comes to it until you do.",
      );
      await expect(
        emailBox.getByText("It was unsubscribed from these emails", { exact: false }),
      ).toBeVisible();
      await expect(emailBox.getByRole("button", { name: "Start emails again" })).toBeVisible();
      await expect(boxHeading).toBeFocused();
      return status;
    },
  );
  flow.check("the address added again is saved", 200, askedAgain);
  const stillStopped = optOutsOf(CIRE_HOUSEHOLD.member);
  flow.check(
    "saving the address again lifts nothing",
    `${CIRE_HOUSEHOLD.correctedEmail}, 1 unsubscribed`,
    `${storedAddress()}, ${stillStopped?.n ?? 0} ${stillStopped?.reason ?? "none"}`,
  );

  await flow.step("the link in the email that asks confirms the address", async () => {
    const link = await flow.newPage(context);
    const mails = await mailFor(CIRE_HOUSEHOLD.correctedEmail, (m) =>
      CONFIRM_SUBJECT.test(m.subject),
    );
    const asked = mails.filter((m) => CONFIRM_SUBJECT.test(m.subject));
    expect(asked).toHaveLength(1);
    await link.goto(linkAfter(asked[0]?.text ?? "", "Confirm my email"));
    await expect(link.getByRole("heading", { name: "Confirm your email?" })).toBeVisible();
    await link.getByRole("button", { name: "Confirm my email" }).click();
    await expect(link.getByRole("heading", { name: "Thank you" })).toBeVisible();
    await link.close();
    await page.reload();
    await expect(
      emailBox.getByText("It is for your hosts’ emails about the wedding.", { exact: false }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(emailBox.getByText("unsubscribed", { exact: false })).toHaveCount(0);
  });
  flow.check(
    "confirming the address lifts the opt-out",
    0,
    optOutsOf(CIRE_HOUSEHOLD.member)?.n ?? -1,
  );

  const hostsRemoved = await flow.step(
    `another tab says it is ${CIRE_HOUSEHOLD.otherMember}, and removes the address the hosts added`,
    async () => {
      const other = await flow.newPage(context);
      await other.goto(`${ORIGINS.cireInvites}/${CIRE_HOUSEHOLD.slug}`);
      await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible({
        timeout: 60_000,
      });
      await other.getByRole("button", { name: "Not you?" }).click();
      const group = other.getByRole("group", { name: "Who are you?" });
      await group.getByRole("button", { name: CIRE_HOUSEHOLD.otherMember, exact: true }).click();
      await expect(other.getByText(`Answering as ${CIRE_HOUSEHOLD.otherMember}`)).toBeVisible();
      const box = other.getByRole("region", { name: "Wedding emails" });
      await expect(box.getByText(CIRE_HOUSEHOLD.otherMemberEmail)).toBeVisible();
      await expect(box.getByText("Your hosts added this.", { exact: false })).toBeVisible();
      const response = other.waitForResponse(
        (r) =>
          r.url() === `${ORIGINS.cireApi}/api/claim/member/email` &&
          r.request().method() === "DELETE",
      );
      await box.getByRole("button", { name: "Remove email" }).click();
      const status = (await response).status();
      await expect(box.getByRole("status")).toHaveText(
        "Removed. Your hosts won’t email that address about the wedding unless you add it again.",
      );
      await other.close();
      return status;
    },
  );
  flow.check("the hosts' address is removed", 200, hostsRemoved);
  const hostsOptOut = optOutsOf(CIRE_HOUSEHOLD.otherMember);
  flow.check(
    "one opt-out recorded for the seat whose hosts' address was removed",
    "1 guest_removed",
    `${hostsOptOut?.n ?? 0} ${hostsOptOut?.reason ?? "none"}`,
  );
  flow.check(
    "the opt-out holds the hash of the wedding and the address, not the address",
    createHash("sha256")
      .update(`${hostsOptOut?.weddingId ?? ""}:${CIRE_HOUSEHOLD.otherMemberEmail}`)
      .digest("hex"),
    hostsOptOut?.hash ?? "none",
  );

  await flow.step("move the browser past the deadline and reopen the invite", async () => {
    await page.clock.setSystemTime(Date.parse(CIRE_RSVP_CLOSED_ISO));
    await page.reload();
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.otherMember}`)).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("region", { name: "Wedding emails" })).toHaveCount(0);
    await page.getByRole("button", { name: "Not you?" }).click();
    const group = page.getByRole("group", { name: "Who are you?" });
    await group.getByRole("button", { name: CIRE_HOUSEHOLD.member, exact: true }).click();
    await expect(page.getByText(`Answering as ${CIRE_HOUSEHOLD.member}`)).toBeVisible();
  });

  const closedBox = page.getByRole("region", { name: "Wedding emails" });
  await flow.step("the closed box shows the address and no way to change it", async () => {
    await expect(closedBox.getByText(CIRE_HOUSEHOLD.correctedEmail)).toBeVisible();
    await expect(closedBox.getByRole("status")).toHaveText(/RSVPs have closed/);
    await expect(closedBox.getByRole("button", { name: "Remove email" })).toBeVisible();
    await expect(closedBox.getByRole("button", { name: "Change email" })).toHaveCount(0);
    await expect(closedBox.getByRole("button", { name: /Add email|Use this email/ })).toHaveCount(
      0,
    );
    await expect(closedBox.getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`)).toHaveCount(0);
  });

  const closedRemoval = await flow.step("the guest still removes the address", async () => {
    const response = emailCall("DELETE");
    await closedBox.getByRole("button", { name: "Remove email" }).click();
    const status = (await response).status();
    await expect(closedBox.getByRole("status")).toHaveText(
      "Removed. We’ve deleted that address from your invitation. RSVPs have closed, so we can’t take a new email address.",
    );
    await expect(closedBox.getByRole("heading", { name: "Wedding emails" })).toBeFocused();
    const field = closedBox.getByLabel(`Your email, ${CIRE_HOUSEHOLD.member}`);
    await expect(field).toHaveValue(CIRE_HOUSEHOLD.correctedEmail);
    await expect(field).toHaveJSProperty("readOnly", true);
    return status;
  });
  flow.check("the closed box's removal is saved", 200, closedRemoval);
  flow.check("the closed box's removal clears the stored address", "none", storedAddress());

  const putBack = await flow.step("the guest puts the removed address back", async () => {
    await closedBox.getByRole("checkbox", { name: /emails about this wedding/ }).check();
    const response = emailCall("PUT");
    await closedBox.getByRole("button", { name: "Put it back" }).click();
    const status = (await response).status();
    await expect(closedBox.getByText(CIRE_HOUSEHOLD.correctedEmail)).toBeVisible();
    await expect(closedBox.getByRole("button", { name: "Change email" })).toHaveCount(0);
    await expect(closedBox.getByRole("status")).toHaveText(
      "Saved. RSVPs have closed, so we can’t take a new email address.",
    );
    return status;
  });
  flow.check("a closed box takes back the address the seat removed", 200, putBack);
  flow.check("the address put back is stored", CIRE_HOUSEHOLD.correctedEmail, storedAddress());
});
