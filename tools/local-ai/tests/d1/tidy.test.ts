import { expect, setDefaultTimeout, test } from "bun:test";

import { tidy } from "@musubi/ai/accounts";
import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";

import { captureLogs } from "./support/capture-logs";
import { effectHere } from "./support/in-process";
import { DAY, HOUR, now, OK, refused, scenario, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const CHUNK = 500;
const A_RUN = 5 * CHUNK;
const PAST_90_DAYS = 91 * DAY;

const IDS = {
  profile_id: "profile_a",
  group_id: "group_a",
  free_owner: "profile_owner",
  permission_id: "permission_1",
};
const CLEARED = { profile_id: null, group_id: null, free_owner: null, permission_id: null };

interface Seeded {
  readonly name: string;
  readonly count?: number;
  readonly outcome: "open" | "ok";
  readonly age: number;
  readonly owner?: string;
}

const seeded = (s: Scenario, { name, count = 1, outcome, age, owner = IDS.free_owner }: Seeded) =>
  s.execute(
    `INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, profile_id, group_id, fund_id, permission_id, free, free_owner, held, charged, counted, outcome, created_at)
      WITH RECURSIVE series(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM series WHERE i < ?)
      SELECT 'cire', ? || CASE WHEN ? = 1 THEN '' ELSE ' ' || i END, 'attempt_seeded', 'included', 'probe', 'claude-haiku-5-5', ?, ?, 'fund_1', ?, 1, ?, 700, 0, 700, ?, ? + i FROM series`,
    count,
    name,
    count,
    IDS.profile_id,
    IDS.group_id,
    IDS.permission_id,
    owner,
    outcome,
    now() - age,
  );

const freeUse = (s: Scenario, owner: string, spent: number) =>
  s.execute(
    "INSERT INTO free_use (product, profile_id, spent) VALUES ('cire', ?, ?)",
    owner,
    spent,
  );

const named = async (s: Scenario): Promise<number> => {
  const { results } = await s.ai.db
    .prepare("SELECT COUNT(*) AS left FROM calls WHERE profile_id IS NOT NULL")
    .all<{ left: number }>();
  return results[0]?.left ?? Number.NaN;
};

const tidyHere = (s: Scenario) =>
  captureLogs(() => effectHere(s.ai, Effect.orDie(tidy(createD1Db(s.ai.db)))));

test("a call both open and past 90 days is expired, given back once, and loses its ids in one run", () =>
  scenario("tidy: open and old", async (s) => {
    await seeded(s, { name: "call_old", outcome: "open", age: PAST_90_DAYS });
    await freeUse(s, IDS.free_owner, 1_000);
    expect(await s.account.call("tidy")).toEqual(OK);
    expect(await s.callRow("call_old")).toMatchObject({ ...CLEARED, outcome: "expired" });
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 300 });
    expect(await s.account.call("tidy")).toEqual(OK);
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 300 });
  }));

test("every expired free call of an owner is given back, to that owner alone", () =>
  scenario("tidy: several calls of one owner", async (s) => {
    const expired = { outcome: "open", age: 2 * HOUR } as const;
    await seeded(s, { ...expired, name: "call_1" });
    await seeded(s, { ...expired, name: "call_2" });
    await seeded(s, { ...expired, name: "call_3", owner: "profile_other" });
    await seeded(s, { name: "call_running", outcome: "open", age: HOUR / 2 });
    await freeUse(s, IDS.free_owner, 5_000);
    await freeUse(s, "profile_other", 5_000);
    expect(await s.account.call("tidy")).toEqual(OK);
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 3_600, profile_other: 4_300 });
    expect((await s.rows("calls")).map(({ outcome }) => outcome)).toEqual([
      "expired",
      "expired",
      "expired",
      "open",
    ]);
  }));

test("a run that cannot expire a call gives nothing back, and the next gives it back once", () =>
  scenario("tidy: a failed expiry", async (s) => {
    await seeded(s, { name: "call_open", outcome: "open", age: 2 * HOUR });
    await freeUse(s, IDS.free_owner, 1_000);
    await s.execute(
      "CREATE TRIGGER fails BEFORE UPDATE OF outcome ON calls BEGIN SELECT RAISE(ABORT, 'no'); END",
    );
    expect(await s.account.call("tidy")).toEqual(refused("unavailable"));
    expect(await s.callRow("call_open")).toMatchObject({ ...IDS, outcome: "open" });
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 1_000 });
    await s.execute("DROP TRIGGER fails");
    expect(await s.account.call("tidy")).toEqual(OK);
    expect(await s.callRow("call_open")).toMatchObject({ outcome: "expired" });
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 300 });
  }));

test("an open call keeps its ids however old it is", () =>
  scenario("tidy: an open call's ids", async (s) => {
    await seeded(s, { name: "call_open", outcome: "open", age: PAST_90_DAYS });
    await seeded(s, { name: "call_ended", outcome: "ok", age: PAST_90_DAYS });
    await s.execute(
      "CREATE TRIGGER stays_open BEFORE UPDATE OF outcome ON calls BEGIN SELECT RAISE(IGNORE); END",
    );
    expect(await s.account.call("tidy")).toEqual(OK);
    expect(await s.callRow("call_open")).toMatchObject({ ...IDS, outcome: "open" });
    expect(await s.callRow("call_ended")).toMatchObject(CLEARED);
  }));

test("one run clears a backlog larger than a chunk", () =>
  scenario("tidy: a backlog", async (s) => {
    await seeded(s, { name: "call_old", count: CHUNK + 1, outcome: "ok", age: PAST_90_DAYS });
    await seeded(s, { name: "call_young", count: 3, outcome: "ok", age: DAY });
    const { answer, logs } = await tidyHere(s);
    expect(answer).toEqual(OK);
    expect(await named(s)).toBe(3);
    expect(logs).not.toContain("musubi_ai:");
  }));

test("a run stops at its bound and says so, and the next one goes on", () =>
  scenario("tidy: a backlog larger than a run", async (s) => {
    await seeded(s, { name: "call_old", count: A_RUN + 7, outcome: "ok", age: PAST_90_DAYS });
    const { answer, logs } = await tidyHere(s);
    expect(answer).toEqual(OK);
    expect(await named(s)).toBe(7);
    expect(logs).toContain("musubi_ai: tidy left old calls for its next run");
    expect(logs).toContain(`cleared: ${A_RUN}`);
    expect((await tidyHere(s)).logs).not.toContain("musubi_ai:");
    expect(await named(s)).toBe(0);
  }));

test("a chunk that fails undoes nothing before it, and the next run ends the work", () =>
  scenario("tidy: a failed chunk", async (s) => {
    await seeded(s, { name: "call_open", outcome: "open", age: 2 * HOUR });
    await freeUse(s, IDS.free_owner, 700);
    await seeded(s, { name: "call_old", count: CHUNK + 5, outcome: "ok", age: PAST_90_DAYS });
    await s.execute(
      `CREATE TRIGGER fails BEFORE UPDATE OF profile_id ON calls WHEN OLD.call_id = 'call_old ${CHUNK + 1}' BEGIN SELECT RAISE(ABORT, 'no'); END`,
    );
    expect(await s.account.call("tidy")).toEqual(refused("unavailable"));
    expect(await s.callRow("call_open")).toMatchObject({ outcome: "expired" });
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 0 });
    expect(await named(s)).toBe(5 + 1);
    await s.execute("DROP TRIGGER fails");
    expect(await s.account.call("tidy")).toEqual(OK);
    expect(await named(s)).toBe(1);
    expect((await s.totals()).freeUse).toEqual({ profile_owner: 0 });
  }));
