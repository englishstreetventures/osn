import type { Page } from "@playwright/test";

import { DB_FILES, ORIGINS } from "../../src/config";
import { expect, queryOne, suiteNow, writeRow, type Flow } from "./fixtures";
import { accountIdFor, enrolmentNotice, pulseEnrolments } from "./pulse-onboarding";

const WEEK = 7 * 24 * 60 * 60;

export async function restoreBringsPulseBack(
  flow: Flow,
  page: Page,
  person: { readonly handle: string },
): Promise<void> {
  const account = accountIdFor(person.handle) ?? "";
  const profile =
    queryOne<{ id: string }>(DB_FILES.osn, "SELECT id FROM users WHERE handle = ?", person.handle)
      ?.id ?? "";

  await flow.step("guest: leave Pulse, as osn-api confirmed it", async () => {
    const now = Math.floor(suiteNow() / 1_000);
    writeRow(
      DB_FILES.pulse,
      `INSERT INTO pulse_deletion_jobs (profile_id, account_id, soft_deleted_at, hard_delete_at, reason)
       VALUES (?, ?, ?, ?, 'user_request')`,
      profile,
      account,
      now,
      now + WEEK,
    );
    writeRow(
      DB_FILES.osn,
      "UPDATE app_enrollments SET left_at = ? WHERE account_id = ? AND app = 'pulse' AND left_at IS NULL",
      now,
      account,
    );
    writeRow(
      DB_FILES.pulse,
      "UPDATE pulse_enrollment_notices SET state = 'left', requested_at = ?, sent_at = ? WHERE account_id = ?",
      now,
      now,
      account,
    );
  });
  flow.check("leave: osn-api's open pulse enrolments", 0, pulseEnrolments(account).open);

  const restored = await flow.step("guest: restore Pulse", async () => {
    const url = `${ORIGINS.pulseApi}/account/restore`;
    const response = await page.request.fetch(url, {
      method: "POST",
      headers: { Origin: ORIGINS.pulseWeb },
    });
    flow.recordRequest("POST", url, response.status());
    return { status: response.status(), body: (await response.json()) as Record<string, unknown> };
  });
  flow.check("restore: POST /account/restore status", 200, restored.status);
  flow.check("restore: the answer's keys", "cancelled", Object.keys(restored.body).join(","));
  flow.check("restore: cancelled", true, restored.body["cancelled"] === true);
  flow.check(
    "restore: the answer never names the account",
    false,
    JSON.stringify(restored.body).includes(account),
  );
  flow.check(
    "restore: the leave job is gone",
    0,
    queryOne<{ n: number }>(
      DB_FILES.pulse,
      "SELECT count(*) AS n FROM pulse_deletion_jobs WHERE profile_id = ?",
      profile,
    )?.n ?? -1,
  );

  await flow.step("restore: osn-api reopens the account's Pulse enrolment", () =>
    expect.poll(() => pulseEnrolments(account).open, { timeout: 15_000 }).toBe(1),
  );
  const enrolments = pulseEnrolments(account);
  flow.check(
    "restore: osn-api's pulse enrolment rows, all and open",
    "2/1",
    `${enrolments.all}/${enrolments.open}`,
  );
  const notice = enrolmentNotice(account);
  flow.check("restore: enrolment notice state", "joined", notice?.state ?? "missing");
  flow.check("restore: enrolment notice not yet settled", true, notice?.sent_at === null);
}
