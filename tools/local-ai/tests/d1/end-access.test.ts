import { expect, setDefaultTimeout, test } from "bun:test";

import { endAccess } from "@musubi/ai/accounts";
import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";

import { measuredD1 } from "./support/measured-d1";
import { OK, refused, scenario, type Scenario } from "./support/scenario";
import { seedCalls } from "./support/seeded-calls";

setDefaultTimeout(120_000);

const loanOf = (group: string, lender: string) => ({ group, profile: `profile_${lender}` });

const given = (s: Scenario, group: string, lender: string) =>
  s.givenLoan({ wallet: `wallet_${lender}`, profile: `profile_${lender}`, group });

const liveLoans = async (s: Scenario) =>
  (await s.rows("permissions"))
    .filter(({ loan, ended_at }) => loan === 1 && ended_at === null)
    .map(({ product, group_id, profile_id }) => [product, group_id, profile_id]);

test("one call ends each loan it names and no other pairing of the same people and weddings, and leaves their own approvals", () =>
  scenario("end access: pairs", async (s) => {
    for (const lender of ["one", "two"]) {
      await s.givenWallet({ wallet: `wallet_${lender}`, profile: `profile_${lender}` });
      for (const group of ["group_a", "group_b"]) await given(s, group, lender);
    }
    const loans = [loanOf("group_a", "one"), loanOf("group_b", "two")];
    expect(await s.cire.call("endAccess", { loans, groups: [] })).toEqual(OK);
    expect(await liveLoans(s)).toEqual([
      ["cire", "group_b", "profile_one"],
      ["cire", "group_a", "profile_two"],
    ]);
    const approvals = (await s.rows("permissions")).filter(({ loan }) => loan === 0);
    expect(approvals.map(({ ended_at }) => ended_at)).toEqual([null, null]);
  }));

test("one call ends a loan to one wedding and forgets another, and leaves a third wedding's rows and another product's as they were", () =>
  scenario("end access: what stays", async (s) => {
    const other = "product_other";
    for (const group of ["group_left", "group_gone", "group_stays"]) {
      await given(s, group, "one");
      await s.given(
        `included AI for ${group}`,
        s.cire.call("setIncluded", { group, amount: 5_000, owner: "profile_owner", free: true }),
      );
      await s.execute(
        "INSERT INTO permissions (id, wallet_id, product, loan, profile_id, group_id, monthly_limit, created_at) VALUES (?, 'wallet_one', ?, 1, 'profile_one', ?, 1, 1)",
        `other ${group}`,
        other,
        group,
      );
      await s.execute(
        "INSERT INTO funds (id, kind, product, group_id, amount, free, owner_profile, created_at) VALUES (?, 'included', ?, ?, 1, 0, 'profile_owner', 1)",
        `other ${group}`,
        other,
        group,
      );
      await seedCalls(s, [
        { call_id: `cire ${group}`, group_id: group, profile_id: "profile_one" },
        { call_id: `other ${group}`, group_id: group, profile_id: "profile_one", product: other },
      ]);
    }
    const of = async (table: "permissions" | "funds" | "calls", kept: string) =>
      (await s.rows(table)).filter(({ product, group_id }) =>
        kept === other ? product === other : product === "cire" && group_id === kept,
      );
    const held = async () => ({
      stays: [await of("permissions", "group_stays"), await of("funds", "group_stays")],
      staysCalls: await of("calls", "group_stays"),
      others: [await of("permissions", other), await of("funds", other), await of("calls", other)],
      leftFunds: await of("funds", "group_left"),
      leftCalls: await of("calls", "group_left"),
    });
    const before = await held();
    expect(before.others.map((rows) => rows.length)).toEqual([3, 3, 3]);

    const loans = [loanOf("group_left", "one")];
    expect(await s.cire.call("endAccess", { loans, groups: ["group_gone"] })).toEqual(OK);
    expect(await held()).toEqual(before);
    expect(await liveLoans(s)).toEqual([
      ...["group_left", "group_gone"].map((group) => [other, group, "profile_one"]),
      ["cire", "group_stays", "profile_one"],
      [other, "group_stays", "profile_one"],
    ]);
    for (const table of ["permissions", "funds", "calls"] as const) {
      expect(await of(table, "group_gone"), table).toEqual([]);
    }
  }));

const MANY = 200;

const lenders = Array.from({ length: MANY }, (_, i) => `profile_${i}`);

const givenMany = async (s: Scenario) => {
  await s.execute(
    "INSERT INTO wallets (id, created_at) SELECT 'wallet of ' || value, 1 FROM json_each(?)",
    JSON.stringify(lenders),
  );
  for (const group of ["left", "gone"]) {
    await s.execute(
      `INSERT INTO permissions (id, wallet_id, product, loan, profile_id, group_id, monthly_limit, created_at)
        SELECT ?1 || ' ' || value, 'wallet of ' || value, 'cire', 1, value, ?1 || ' ' || key, 1, 1 FROM json_each(?2)`,
      group,
      JSON.stringify(lenders),
    );
  }
};

test("200 loans and 200 weddings go in one batch of five statements, and 201 of either are refused and end none", () =>
  scenario("end access: the most a call takes", async (s) => {
    await givenMany(s);
    const loans = lenders.map((profile, i) => ({ group: `left ${i}`, profile }));
    const groups = lenders.map((_, i) => `gone ${i}`);
    const over = { group: "left 200", profile: "profile_200" };
    expect(await liveLoans(s)).toHaveLength(2 * MANY);
    expect(await s.cire.call("endAccess", { loans: [...loans, over], groups: [] })).toEqual(
      refused("bad_request"),
    );
    expect(await s.cire.call("endAccess", { loans: [], groups: [...groups, "gone 200"] })).toEqual(
      refused("bad_request"),
    );
    expect(await liveLoans(s)).toHaveLength(2 * MANY);

    const { db, batches } = measuredD1(s.ai.db);
    const answer = await Effect.runPromise(endAccess(createD1Db(db), "cire", { loans, groups }));
    expect(answer).toEqual(OK);
    expect(batches.map((batch) => batch.length)).toEqual([5]);
    s.note(
      "parameters each statement bound",
      batches.flat().map(({ parameters }) => parameters),
    );
    expect(await liveLoans(s)).toEqual([]);
    const permissions = await s.rows("permissions");
    expect(permissions.filter(({ group_id }) => group_id === null)).toHaveLength(MANY);
    expect(permissions.filter(({ profile_id }) => profile_id !== null)).toHaveLength(MANY);
  }));
