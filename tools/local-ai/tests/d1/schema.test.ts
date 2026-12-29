import { expect, setDefaultTimeout, test } from "bun:test";

import * as accounts from "@musubi/ai/accounts";
import { exportRows } from "@musubi/ai/export";
import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";

import type { D1Handle } from "../../src/runner";
import { CREDITS } from "./support/funds";
import { runHere } from "./support/in-process";
import { ANSWER, answered, scenario, TEXT, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

type Values = Readonly<Record<string, string | number | null>>;

const GOOD = {
  calls: {
    product: "cire",
    call_id: "call_1",
    attempt: "attempt_1",
    paid_by: "own",
    feature: "probe",
    model: "claude-haiku-5-5",
    fund_id: "fund_1",
    free: 0,
    held: 700,
    outcome: "ok",
    created_at: 1,
  },
  funds: {
    id: "fund_1",
    kind: "plan",
    wallet_id: "wallet_a",
    product: null,
    group_id: null,
    amount: 1,
    starts_at: 1,
    ends_at: 2,
    free: 0,
    created_at: 1,
  },
  permissions: {
    id: "permission_1",
    wallet_id: "wallet_a",
    product: "cire",
    loan: 1,
    profile_id: "profile_a",
    group_id: "group_a",
    monthly_limit: 1,
    created_at: 1,
    ended_at: null,
  },
} as const satisfies Record<string, Values>;

const CREDITS_FUND = { kind: "credits", starts_at: null, ends_at: null };
const INCLUDED_FUND = {
  ...CREDITS_FUND,
  kind: "included",
  wallet_id: null,
  product: "cire",
  group_id: "group_a",
};

const TAKEN: readonly (readonly [keyof typeof GOOD, Values])[] = [
  ...["included", "own", "shared"].map((paid_by) => ["calls", { paid_by }] as const),
  ...["open", "ok", "declined", "unavailable", "expired"].map(
    (outcome) => ["calls", { outcome }] as const,
  ),
  ["calls", { free: 1 }],
  ["funds", {}],
  ["funds", CREDITS_FUND],
  ["funds", INCLUDED_FUND],
  ["funds", { ...INCLUDED_FUND, free: 1 }],
  ["permissions", {}],
  ["permissions", { loan: 0, group_id: null }],
  ["permissions", { profile_id: null, group_id: null, ended_at: 2 }],
];

const REFUSED: readonly (readonly [string, keyof typeof GOOD, Values])[] = [
  ["calls_paid_by_check", "calls", { paid_by: "somebody" }],
  ["calls_free_check", "calls", { free: 2 }],
  ["calls_outcome_check", "calls", { outcome: "finished" }],
  ["funds_kind_check", "funds", { ...CREDITS_FUND, kind: "gift" }],
  ["funds_free_check", "funds", { ...INCLUDED_FUND, free: 2 }],
  ["funds_holder_check", "funds", { wallet_id: null }],
  ["funds_holder_check", "funds", { group_id: "group_a" }],
  ["funds_holder_check", "funds", { ...INCLUDED_FUND, wallet_id: "wallet_a" }],
  ["funds_holder_check", "funds", { ...INCLUDED_FUND, group_id: null }],
  ["funds_holder_check", "funds", { ...INCLUDED_FUND, product: null }],
  ["funds_dates_check", "funds", { starts_at: null, ends_at: null }],
  ["funds_dates_check", "funds", { starts_at: null }],
  ["funds_dates_check", "funds", { ends_at: null }],
  ["funds_dates_check", "funds", { ends_at: 1 }],
  ["funds_dates_check", "funds", { ...CREDITS_FUND, starts_at: 1, ends_at: 2 }],
  ["funds_dates_check", "funds", { ...CREDITS_FUND, ends_at: 2 }],
  ["funds_dates_check", "funds", { ...INCLUDED_FUND, starts_at: 1 }],
  ["permissions_loan_check", "permissions", { loan: 2 }],
  ["permissions_live_ids_check", "permissions", { group_id: null }],
  ["permissions_live_ids_check", "permissions", { profile_id: null }],
  ["permissions_live_ids_check", "permissions", { loan: 0, profile_id: null }],
];

const write = async (db: D1Handle, table: keyof typeof GOOD, over: Values): Promise<string> => {
  const row = Object.entries({ ...GOOD[table], ...over });
  const names = row.map(([name]) => name).join(", ");
  try {
    await db
      .prepare(`INSERT INTO ${table} (${names}) VALUES (${row.map(() => "?").join(", ")})`)
      .bind(...row.map(([, value]) => value))
      .run();
    await db.prepare(`DELETE FROM ${table}`).run();
    return "taken";
  } catch (error) {
    return /CHECK constraint failed: (\w+)/.exec(String(error))?.[1] ?? String(error);
  }
};

test("the database takes each value a column may hold, and its checks refuse every other", () =>
  scenario("schema: checks", async (s) => {
    await s.execute("INSERT INTO wallets (id, created_at) VALUES ('wallet_a', 1)");
    const taken: string[] = [];
    for (const [table, over] of TAKEN) taken.push(await write(s.ai.db, table, over));
    expect(taken).toEqual(TAKEN.map(() => "taken"));
    const refused: (readonly [string, Values])[] = [];
    for (const [, table, over] of REFUSED) refused.push([await write(s.ai.db, table, over), over]);
    s.note("the check that refused each row", refused);
    expect(refused).toEqual(REFUSED.map(([check, , over]) => [check, over]));
    const { results } = await s.ai.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table'")
      .all<{ sql: string }>();
    const declared = results.flatMap(({ sql }) =>
      [...sql.matchAll(/CONSTRAINT "(\w+_check)"/g)].map(([, name = ""]) => name),
    );
    expect([...new Set(REFUSED.map(([check]) => check))].toSorted()).toEqual(declared.toSorted());
  }));

const recorded = (db: D1Handle) => {
  const statements = new Set<string>();
  const handle = new Proxy(db, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name);
      if (name === "prepare") {
        return (sql: string) => {
          statements.add(sql);
          return target.prepare(sql);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { handle, statements };
};

const planOf = async (s: Scenario, sql: string): Promise<readonly string[]> => {
  const { results } = await s.ai.db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...Array.from({ length: sql.split("?").length - 1 }, () => null))
    .all<{ detail: string }>();
  return results.map(({ detail }) => detail);
};

const TABLE = "(?:c|calls|f|funds|p|permissions|w|wallets|u|free_use|d|day_spend|s|x|fund_changes)";

test("every statement finds its rows by an index, and none reads a whole table", () =>
  scenario("schema: query plans", async (s) => {
    const { handle, statements } = recorded(s.ai.db);
    const db = createD1Db(handle);
    const wallet = "wallet_a";
    const who = { wallet, product: "cire", profile: "profile_a", monthlyLimit: 5_000 } as const;
    const made = async (answer: Effect.Effect<unknown, unknown>) =>
      expect(await Effect.runPromise(answer)).toMatchObject({ ok: true });
    await made(accounts.openWallet(db, { wallet }));
    await made(accounts.approve(db, who));
    await made(accounts.lend(db, { ...who, group: "group_b" }));
    await made(accounts.addFunds(db, CREDITS));
    await made(
      accounts.setIncluded(db, "cire", {
        group: "group_a",
        amount: 0,
        owner: "profile_a",
        free: true,
      }),
    );
    s.provider.next(ANSWER);
    const call = {
      callId: "call_1",
      profile: "profile_a",
      group: "group_a",
      feature: "probe",
      input: { text: TEXT },
      asked: true,
    };
    expect(await runHere(s.ai, call, handle)).toEqual(answered("own"));
    expect(await runHere(s.ai, call, handle)).toMatchObject({ ok: false, error: "duplicate" });
    await made(accounts.usage(db, { wallet }));
    const exported = { wallet, profiles: ["profile_a"] };
    await made(exportRows(db, { ...exported, after: null }));
    await made(exportRows(db, { ...exported, after: { at: 1, row: 1 } }));
    await made(accounts.tidy(db));
    const loans = [{ group: "group_b", profile: "profile_a" }];
    await made(accounts.endAccess(db, "cire", { loans, groups: ["group_a"] }));
    await made(accounts.forget(db, { wallets: [wallet], profiles: ["profile_a"] }));

    const plans: Record<string, readonly string[]> = {};
    for (const sql of statements) plans[sql.replaceAll(/\s+/g, " ")] = await planOf(s, sql);
    s.note("the plan of each statement", plans);
    const whole = new RegExp(`^(?:SCAN ${TABLE}\\b|SEARCH ${TABLE} .*\\(product=\\?\\)$)`);
    expect(
      Object.entries(plans).filter(([, plan]) => plan.some((step) => whole.test(step))),
    ).toEqual([]);
    const used = JSON.stringify(plans);
    for (const index of [
      "calls_fund_idx",
      "calls_permission_idx",
      "calls_open_idx",
      "calls_named_idx",
      "calls_group_idx",
      "calls_profile_idx",
      "calls_free_owner_idx",
    ]) {
      expect(used, index).toContain(index);
    }
    const last = Object.entries(plans).find(([sql]) => sql.includes("ORDER BY c.created_at DESC"));
    expect(last?.[1].join("\n")).toContain("calls_fund_idx (fund_id=?)");
    const page = Object.entries(plans).find(([sql]) => sql.includes("UNION SELECT"));
    for (const arm of [
      "calls_profile_idx (profile_id=? AND created_at>?)",
      "calls_free_owner_idx (free_owner=? AND created_at>?)",
      "calls_fund_idx (fund_id=? AND created_at>?)",
    ]) {
      expect(page?.[1].join("\n")).toContain(arm);
    }
  }));
