/**
 * Musubi: the operator's display-name run applies the rule to names stored
 * before it.
 *
 * The production operator workflow drives `POST
 * /internal/display-names/normalise` on osn-api with its bearer, one page of
 * profiles a call, until the route says the run is finished; this flow makes
 * the same calls against the stack's osn-api. It plants six profiles straight
 * into the database, as names stored before the rule would sit there: one with
 * a right-to-left override, one of 150 letters, one of over 300 bytes, one of
 * spaces, one with a space at either end, and one the rule accepts.
 *
 * Without the bearer the route answers 401. A dry run counts each planted name
 * under its reason and changes no row. Every other profile in the stack was
 * written through a route that applies the rule, or by a seed that refuses a
 * name it would change, so the counts are the planted ones alone. An applied
 * run stores none for the four refused or blank names, trims the padded one,
 * and leaves the accepted one as it was, `updated_at` included. A second
 * applied run writes nothing.
 *
 * Every check is of the planted rows or of counts that do not depend on what
 * earlier flows left, never `scanned` or `kept`, so the results are the same
 * on every run.
 */

import { CHANGE_NOTICE_SECRET, CLOCK_T0, DB_FILES, ORIGINS } from "../../src/config";
import { queryOne, test, writeRow } from "../support/fixtures";

const RUN_URL = `${ORIGINS.osnApi}/internal/display-names/normalise`;

/** The reasons the route counts a name under, besides `kept`. */
const REASONS = [
  "trimmed",
  "blanked",
  "tooLong",
  "unassigned",
  "hidden",
  "marks",
  "invisible",
  "notText",
] as const;

interface Answer {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

/** A day older than the suite clock, so no other write's `updated_at` matches it. */
const DAY_BEFORE = Math.floor(CLOCK_T0 / 1_000) - 86_400;

const PLANTED = [
  { key: "rlo", name: "\u202Enimda", after: null },
  { key: "long", name: "A".repeat(150), after: null },
  { key: "bytes", name: "é".repeat(160), after: null },
  { key: "spaces", name: "   ", after: null },
  { key: "padded", name: "  Grace Padded  ", after: "Grace Padded" },
  { key: "kept", name: "Kai Sørensen", after: "Kai Sørensen" },
] as const;

/** Each reason's count over the planted names, the rest of the stack conforming. */
const EXPECTED: Readonly<Record<(typeof REASONS)[number], number>> = {
  trimmed: 1,
  blanked: 1,
  tooLong: 2,
  unassigned: 0,
  hidden: 1,
  marks: 0,
  invisible: 0,
  notText: 0,
};

const stored = (key: string) =>
  queryOne<{ name: string | null; updated: number }>(
    DB_FILES.osn,
    "SELECT display_name AS name, updated_at AS updated FROM users WHERE id = ?",
    `usr_e2e_dns_${key}`,
  );

test("musubi-display-name-sweep", async ({ flow }) => {
  async function call(body: Record<string, unknown>, bearer = CHANGE_NOTICE_SECRET) {
    const response = await fetch(RUN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
    flow.recordRequest("POST", RUN_URL, response.status);
    return { status: response.status, body: (await response.json()) as Answer["body"] };
  }

  /** Calls until the route says the run is finished; every answer, in order. */
  async function wholeRun(dryRun: boolean): Promise<Answer[]> {
    const answers: Answer[] = [];
    let runId: unknown;
    for (let n = 0; n < 200; n += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from where the last stopped
      const answer = await call(runId === undefined ? { dryRun } : { dryRun, runId });
      answers.push(answer);
      if (answer.status !== 200 || answer.body.finished === true) break;
      runId = answer.body.runId;
    }
    return answers;
  }

  const sum = (answers: readonly Answer[], key: string): number =>
    answers.reduce((total, answer) => total + Number(answer.body[key] ?? 0), 0);

  const checkRun = (label: string, answers: readonly Answer[]) => {
    flow.check(
      `${label}: every call 200`,
      true,
      answers.every((answer) => answer.status === 200),
    );
    flow.check(`${label}: the last call finished`, true, answers.at(-1)?.body.finished === true);
  };

  await flow.step("the planted profiles", async () => {
    for (const planted of PLANTED) {
      writeRow(
        DB_FILES.osn,
        "INSERT INTO accounts (id, email, passkey_user_id, max_profiles, created_at, updated_at) VALUES (?, ?, ?, 5, ?, ?)",
        `acc_e2e_dns_${planted.key}`,
        `dns-${planted.key}@e2e.test`,
        `pk-e2e-dns-${planted.key}`,
        DAY_BEFORE,
        DAY_BEFORE,
      );
      writeRow(
        DB_FILES.osn,
        "INSERT INTO users (id, account_id, handle, display_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
        `usr_e2e_dns_${planted.key}`,
        `acc_e2e_dns_${planted.key}`,
        `e2e_dns_${planted.key}`,
        planted.name,
        DAY_BEFORE,
        DAY_BEFORE,
      );
    }
  });

  const refused = await flow.step("a call without the bearer", () =>
    call({ dryRun: false }, "not-the-change-notice-secret-0123456789"),
  );
  flow.check("without the bearer: 401", 401, refused.status);
  flow.check(
    "without the bearer: nothing changed",
    true,
    PLANTED.every((planted) => stored(planted.key)?.name === planted.name),
  );

  const dry = await flow.step("a dry run to the end", () => wholeRun(true));
  checkRun("dry run", dry);
  for (const reason of REASONS) {
    flow.check(`dry run: ${reason}`, EXPECTED[reason], sum(dry, reason));
  }
  flow.check("dry run: written", 0, sum(dry, "written"));
  flow.check(
    "dry run: no planted row changed",
    true,
    PLANTED.every((planted) => {
      const row = stored(planted.key);
      return row?.name === planted.name && row.updated === DAY_BEFORE;
    }),
  );

  const applied = await flow.step("an applied run to the end", () => wholeRun(false));
  checkRun("applied run", applied);
  flow.check("applied run: written", 5, sum(applied, "written"));
  for (const planted of PLANTED) {
    flow.check(
      `applied run: the ${planted.key} name`,
      String(planted.after),
      String(stored(planted.key)?.name),
    );
  }
  flow.check(
    "applied run: the accepted name's row is untouched",
    DAY_BEFORE,
    stored("kept")?.updated ?? 0,
  );
  flow.check(
    "applied run: each changed row's updated_at moved",
    true,
    PLANTED.filter((planted) => planted.key !== "kept").every(
      (planted) => (stored(planted.key)?.updated ?? 0) > DAY_BEFORE,
    ),
  );

  const again = await flow.step("a second applied run", () => wholeRun(false));
  checkRun("second run", again);
  flow.check("second run: written", 0, sum(again, "written"));
  flow.check(
    "second run: nothing left to change",
    0,
    REASONS.reduce((total, reason) => total + sum(again, reason), 0),
  );
  const run = queryOne<{ runs: number; cursor: string | null }>(
    DB_FILES.osn,
    "SELECT COUNT(*) AS runs, MAX(cursor) AS cursor FROM display_name_sweeps",
  );
  flow.check(
    "one run row, finished, holding no profile id",
    true,
    run?.runs === 1 && run.cursor === null,
  );
});
