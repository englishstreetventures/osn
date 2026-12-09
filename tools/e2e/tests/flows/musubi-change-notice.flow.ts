import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  noticeDigest,
  parseChangeNotices,
} from "../../../../osn/api/src/services/change-notice-registry";
import {
  CHANGE_NOTICE_SECRET,
  CHANGE_NOTICES_FILE,
  CLOCK_T0,
  DB_FILES,
  ORIGINS,
  SCREENSHOT_DIR,
} from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import { queryOne, refuseNextMailTo, refusedMailCount, test, writeRow } from "../support/fixtures";

const NOTICE_ID = "e2e-privacy";
const SUBJECT = "Changes to the Musubi privacy notice";
const SEND_URL = `${ORIGINS.osnApi}/internal/change-notices/${NOTICE_ID}/send`;

interface Answer {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

const MARGIN_SECONDS = 60;

const audience = (cutoff: number): string[] =>
  (
    queryOne<{ emails: string | null }>(
      DB_FILES.osn,
      "SELECT group_concat(email, char(10)) AS emails FROM (SELECT email FROM accounts WHERE created_at <= ? AND processing_restricted_at IS NULL ORDER BY email)",
      cutoff,
    )?.emails ?? ""
  )
    .split("\n")
    .filter((email) => email !== "");

const DAY_BEFORE = Math.floor(CLOCK_T0 / 1_000) - 86_400;
const OWN = [
  {
    id: "acc_e2e_notice_active",
    email: "notice-active@e2e.test",
    deletedAt: null,
    restrictedAt: null,
  },
  {
    id: "acc_e2e_notice_refused",
    email: "notice-refused@e2e.test",
    deletedAt: null,
    restrictedAt: null,
  },
  {
    id: "acc_e2e_notice_deleting",
    email: "notice-deleting@e2e.test",
    deletedAt: DAY_BEFORE,
    restrictedAt: null,
  },
  {
    id: "acc_e2e_notice_restricted",
    email: "notice-restricted@e2e.test",
    deletedAt: null,
    restrictedAt: DAY_BEFORE,
  },
] as const;

test("musubi-change-notice", async ({ page, flow }) => {
  const registry: unknown = JSON.parse(readFileSync(CHANGE_NOTICES_FILE, "utf8"));
  const expectDigest = await noticeDigest(parseChangeNotices(registry).get(NOTICE_ID)!);

  async function send(
    body: Record<string, unknown>,
    bearer = CHANGE_NOTICE_SECRET,
  ): Promise<Answer> {
    const response = await fetch(SEND_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ expect: expectDigest, ...body }),
    });
    flow.recordRequest("POST", SEND_URL, response.status);
    return { status: response.status, body: (await response.json()) as Answer["body"] };
  }

  const refusedWithout = await flow.step("a call without the bearer", () =>
    send({ dryRun: true }, "not-the-change-notice-secret-0123456789"),
  );
  flow.check("without the bearer: 401", 401, refusedWithout.status);

  await flow.step("the flow's own accounts", async () => {
    for (const own of OWN) {
      writeRow(
        DB_FILES.osn,
        "INSERT INTO accounts (id, email, passkey_user_id, max_profiles, created_at, updated_at, deleted_at, processing_restricted_at) VALUES (?, ?, ?, 5, ?, ?, NULLIF(?, -1), NULLIF(?, -1))",
        own.id,
        own.email,
        `pk-${own.id}`,
        DAY_BEFORE,
        DAY_BEFORE,
        own.deletedAt ?? -1,
        own.restrictedAt ?? -1,
      );
    }
  });

  const dry = await flow.step("a dry run counts, and sends nothing", () => send({ dryRun: true }));
  flow.check("dry run: 200", 200, dry.status);
  flow.check("dry run: nothing was started", true, dry.body.sentSoFar === 0);
  flow.check("dry run: skips the restricted account", true, Number(dry.body.skipped) >= 1);

  const first = "notice-refused@e2e.test";
  await refuseNextMailTo(first);

  const answers = await flow.step("calls of two addresses until the run finishes", async () => {
    const got: Answer[] = [];
    for (let call = 0; call < 200; call += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each call resumes where the last stopped
      const answer = await send({ dryRun: false, limit: 2 });
      got.push(answer);
      if (answer.status !== 200 || answer.body.finished === true) break;
    }
    return got;
  });
  flow.check(
    "every call: 200",
    true,
    answers.every((answer) => answer.status === 200),
  );
  flow.check("the last call: finished", true, answers.at(-1)?.body.finished === true);

  const after = await flow.step("a call after the end", () => send({ dryRun: false, limit: 2 }));
  flow.check(
    "after the end: finished, nothing sent",
    true,
    after.body.finished === true && after.body.sent === 0,
  );

  const run = queryOne<{ started_at: number; sent: number; failed: number; cursor: string | null }>(
    DB_FILES.osn,
    "SELECT started_at, sent, failed, cursor FROM change_notice_runs WHERE notice_id = ?",
    NOTICE_ID,
  );
  flow.check("the run's row exists", true, run !== undefined);
  const startedAt = run?.started_at ?? 0;
  const covered = audience(startedAt - MARGIN_SECONDS);
  flow.check(
    "dry run: counted the run's audience",
    true,
    Number(dry.body.toSend) >= audience(startedAt - MARGIN_SECONDS - 5).length &&
      Number(dry.body.toSend) <= audience(startedAt - MARGIN_SECONDS + 5).length,
  );
  const mail = (await (await fetch(`${ORIGINS.mail}/__e2e/mail/all`)).json()) as CapturedMail[];
  const notices = mail.filter((message) => message.subject === SUBJECT);
  const recipients = notices.flatMap((message) => message.to).toSorted();
  const expected = covered.filter((email) => email !== first);

  flow.check(
    "each account the run covers got the notice once, but the refused one",
    true,
    JSON.stringify(recipients) === JSON.stringify(expected),
  );
  flow.check("the refused address got none", true, !recipients.includes(first));
  flow.check(
    "the account in its deletion window got it",
    true,
    recipients.includes("notice-deleting@e2e.test"),
  );
  flow.check(
    "the restricted account got none",
    true,
    !recipients.includes("notice-restricted@e2e.test"),
  );
  flow.check("the active account got it", true, recipients.includes("notice-active@e2e.test"));
  flow.check("the stand-in refused it once", 1, await refusedMailCount(first));
  flow.check("the run counted it failed", true, run?.failed === 1);
  flow.check("the run counted the rest sent", true, run?.sent === expected.length);
  flow.check("the finished run holds no account id", true, run?.cursor === null);
  flow.check(
    "each batch went under a change-notice key, in permissive validation",
    true,
    notices.length > 0 &&
      notices.every(
        (message) =>
          message.idempotencyKey.startsWith(`change-notice/${NOTICE_ID}/`) &&
          message.batchValidation === "permissive",
      ),
  );
  const perKey = new Map<string, number>();
  for (const message of notices) {
    perKey.set(message.idempotencyKey, (perKey.get(message.idempotencyKey) ?? 0) + 1);
  }
  flow.check(
    "no key carried more than one call's two addresses",
    true,
    [...perKey.values()].every((count) => count <= 2),
  );
  flow.check(
    "the email names the page, the day and the link",
    true,
    notices.every(
      (message) =>
        message.text.includes("1 January 2027") &&
        message.text.includes(`${ORIGINS.musubi}/privacy`),
    ),
  );

  await flow.step("the email as the stand-in received it", async () => {
    const html = notices[0]?.html ?? "";
    const dir = resolve(SCREENSHOT_DIR, "musubi-change-notice");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "change-notice.html"), html);
    await page.setContent(html);
    await page.screenshot({ path: resolve(dir, "change-notice.png"), fullPage: true });
  });
});
