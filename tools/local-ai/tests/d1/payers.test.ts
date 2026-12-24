import { expect, setDefaultTimeout, test } from "bun:test";

import type { AiError, PaidBy } from "@musubi/ai/contract";

import { runHere } from "./support/in-process";
import { batchesOf, measuredD1 } from "./support/measured-d1";
import {
  ANSWER,
  answered,
  DAY,
  errorOf,
  monthStart,
  now,
  refused,
  scenario,
  TEXT,
  type Scenario,
} from "./support/scenario";

setDefaultTimeout(120_000);

const WHO = { profile: "profile_a", group: "group_a", feature: "probe", asked: true } as const;

const setIncluded = (s: Scenario, amount: number, free = false) =>
  s.given(
    `included AI of ${amount}`,
    s.cire.call("setIncluded", { group: "group_a", amount, owner: "profile_owner", free }),
  );

const givenPlan = (s: Scenario, wallet: string, startsAt: number, endsAt: number) =>
  s.given(
    `a plan for ${wallet}`,
    s.addFunds({
      wallet,
      kind: "plan",
      amount: 100_000,
      source: `plan of ${wallet}`,
      startsAt,
      endsAt,
    }),
  );

const givenLender = (s: Scenario, lender: string, monthlyLimit?: number) =>
  s.givenLoan({
    wallet: `wallet_${lender}`,
    profile: `profile_${lender}`,
    group: "group_a",
    credits: 100_000,
    ...(monthlyLimit === undefined ? {} : { monthlyLimit }),
  });

const SPENT = `INSERT INTO calls (product, call_id, attempt, paid_by, feature, model, profile_id, group_id, fund_id, permission_id, free, held, charged, input_tokens, output_tokens, outcome, created_at)
  WITH RECURSIVE series(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM series WHERE i < ?)
  SELECT 'cire', p.id || ' ' || i, 'seeded', CASE p.loan WHEN 1 THEN 'shared' ELSE 'own' END, 'probe', 'claude-haiku-5-5', 'profile_seeded', 'group_seeded', f.id, p.id, 0, 700, 1, 10, 1, 'ok', ?
  FROM series, permissions p JOIN funds f ON f.wallet_id = p.wallet_id`;

test("a hold reads the calls of no source after the one that pays, and of none once the day's cap is reached", () =>
  scenario("payers: rows a hold reads", async (s) => {
    await setIncluded(s, 100_000);
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 100_000 });
    await givenLender(s, "one");
    await givenLender(s, "two");
    const reads = async (callId: string, paidBy: PaidBy | null, bindings = {}) => {
      const { db, batches } = measuredD1(s.ai.db);
      s.provider.next(ANSWER);
      const call = { ...WHO, callId, input: { text: TEXT } };
      expect(await runHere(s.ai, call, db, bindings)).toEqual(
        paidBy === null ? refused("ai_off") : answered(paidBy),
      );
      const [hold = []] = batchesOf(batches, "hold");
      return hold.reduce((all, { rowsRead }) => all + rowsRead, 0);
    };
    const alone = await reads("call_alone", "included");
    await s.execute(SPENT, 1_000, Math.max(monthStart(), now() - DAY));
    const read = { included: await reads("call_included", "included"), own: 0, shared: 0 };
    await setIncluded(s, 0);
    read.own = await reads("call_own", "own");
    await s.execute("UPDATE permissions SET monthly_limit = 0 WHERE loan = 0");
    read.shared = await reads("call_shared", "shared");
    const capped = await reads("call_capped", null, { AI_DAILY_CAP: "1" });
    const thousands = (rows: number) => Math.round(rows / 1_000);
    s.note(
      "thousands of rows a hold reads with 1,000 calls on the person's own credits and on each of two loans",
      {
        alone: thousands(alone),
        capped: thousands(capped),
        included: thousands(read.included),
        own: thousands(read.own),
        shared: thousands(read.shared),
      },
    );
    expect(read.included).toBeLessThan(alone + 100);
    expect(capped).toBeLessThan(100);
    expect(read.own).toBeGreaterThan(2_000);
    expect(read.own).toBeLessThan(2_000 + 100);
    expect(read.shared).toBeGreaterThan(5_000);
    expect(read.shared).toBeLessThan(5_000 + 100);
  }));

const CANNOT_PAY: readonly {
  readonly what: string;
  readonly of: "included" | "own";
  readonly make: (s: Scenario) => Promise<unknown>;
}[] = [
  { what: "included AI with nothing in it", of: "included", make: (s) => setIncluded(s, 0) },
  {
    what: "included AI one short of the cost",
    of: "included",
    make: (s) => setIncluded(s, s.hold - 1),
  },
  {
    what: "free included AI with no owner",
    of: "included",
    make: async (s) => {
      await setIncluded(s, 100_000, true);
      await s.execute("UPDATE funds SET owner_profile = NULL WHERE kind = 'included'");
    },
  },
  {
    what: "free included AI whose owner is at their limit",
    of: "included",
    make: async (s) => {
      await setIncluded(s, 100_000, true);
      await s.execute(
        "INSERT INTO free_use (product, profile_id, spent) VALUES ('cire', 'profile_owner', 200000)",
      );
    },
  },
  {
    what: "free included AI on a day whose free use is spent",
    of: "included",
    make: async (s) => {
      await setIncluded(s, 100_000, true);
      await s.execute(
        "INSERT INTO day_spend (day, spent, free_spent) VALUES (?, 1000000, 1000000)",
        Math.floor(now() / DAY),
      );
    },
  },
  {
    what: "an approval whose wallet holds nothing",
    of: "own",
    make: (s) => s.givenWallet({ wallet: "wallet_a", profile: "profile_a" }),
  },
  {
    what: "an approval one short of the cost for its month",
    of: "own",
    make: (s) =>
      s.givenWallet({
        wallet: "wallet_a",
        profile: "profile_a",
        credits: 100_000,
        monthlyLimit: s.hold - 1,
      }),
  },
  {
    what: "a plan that is over",
    of: "own",
    make: async (s) => {
      await s.givenWallet({ wallet: "wallet_a", profile: "profile_a" });
      await givenPlan(s, "wallet_a", now() - 40 * DAY, now() - 10 * DAY);
    },
  },
  {
    what: "a plan to come",
    of: "own",
    make: async (s) => {
      await s.givenWallet({ wallet: "wallet_a", profile: "profile_a" });
      await givenPlan(s, "wallet_a", now() + 10 * DAY, now() + 40 * DAY);
    },
  },
  {
    what: "an approval that has ended",
    of: "own",
    make: async (s) => {
      await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 100_000 });
      await s.execute("UPDATE permissions SET ended_at = ? WHERE loan = 0", now());
    },
  },
];

for (const { what, of, make } of CANNOT_PAY) {
  test(`${what} leaves the call to the next source, and to nobody when there is none`, () =>
    scenario(`payers: ${what}`, async (s) => {
      await make(s);
      const nobody = await s.run({ callId: "call_nobody" });
      expect(nobody.ok).toBe(false);
      expect(await s.cire.call("whoPays", WHO)).toEqual(refused(errorOf(nobody) as AiError));
      await givenLender(s, "one");
      expect(await s.cire.call("whoPays", WHO)).toEqual({ ok: true, paidBy: "shared" });
      expect(await s.runAnswered({ callId: "call_lent" })).toEqual(answered("shared"));
      if (of === "included") {
        await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 100_000 });
        expect(await s.cire.call("whoPays", WHO)).toEqual({ ok: true, paidBy: "own" });
        expect(await s.runAnswered({ callId: "call_own" })).toEqual(answered("own"));
      }
      expect(await s.run({ callId: "call_unasked", asked: false })).toEqual(
        refused(of === "included" ? "limit_reached" : "no_payer"),
      );
    }));
}
