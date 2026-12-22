import { expect, setDefaultTimeout, test } from "bun:test";

import { endLoans } from "@musubi/ai/accounts";
import type { AddFundsInput, EndLoansInput } from "@musubi/ai/contract";
import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";

import { DEFAULTS } from "../../src/runner";
import { OK, refused, scenario, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const BAD_REQUEST = refused("bad_request");

const CREDITS = {
  wallet: "wallet_a",
  kind: "credits",
  amount: 1_000,
  source: "purchase_1",
  startsAt: null,
  endsAt: null,
} as const satisfies AddFundsInput;

const PLAN = {
  wallet: "wallet_a",
  kind: "plan",
  amount: 3_000,
  source: "invoice_1",
  startsAt: 1_000,
  endsAt: 4_000_000_000_000,
} as const satisfies AddFundsInput;

const givenOpen = async (s: Scenario, ...wallets: readonly string[]) => {
  for (const wallet of wallets) {
    await s.given(`opening ${wallet}`, s.account.call("openWallet", { wallet }));
  }
};

const givenTwoLoans = async (s: Scenario) => {
  for (const lender of ["one", "two"]) {
    await s.givenLoan({
      wallet: `wallet_${lender}`,
      profile: `profile_${lender}`,
      group: "group_a",
    });
  }
};

const live = async (s: Scenario) =>
  (await s.rows("permissions")).filter(({ ended_at }) => ended_at === null).length;

const money = async (s: Scenario) => ({
  funds: await s.rows("funds"),
  changes: await s.rows("fund_changes"),
});

const whoPays = (s: Scenario, asked: boolean, profile = "profile_a", group = "group_a") =>
  s.cire.call("whoPays", { profile, group, feature: "probe", asked });

test("ending loans for an undefined profile is refused and ends none", () =>
  scenario("refusal: an undefined profile", async (s) => {
    await givenTwoLoans(s);
    const input: EndLoansInput = { group: "group_a", profile: undefined };
    const answer = await Effect.runPromise(endLoans(createD1Db(s.ai.db), "cire", input));
    s.note("ending loans for an undefined profile", answer);
    expect(answer).toEqual(BAD_REQUEST);
    expect(await live(s)).toBe(2);
  }));

test("ending loans with a misspelt key is refused and ends none", () =>
  scenario("refusal: a misspelt key", async (s) => {
    await givenTwoLoans(s);
    const outcome = await s.ai.cire.attempt("endLoans", {
      group: "group_a",
      profileId: "profile_one",
    });
    s.note("ending loans with a misspelt key", outcome);
    expect(outcome).toEqual({ answer: BAD_REQUEST });
    expect(await live(s)).toBe(2);
    expect(await s.cire.call("endLoans", { group: "group_a", profile: "profile_one" })).toEqual(OK);
    expect(await live(s)).toBe(1);
  }));

test("adding or removing nothing, or less, is refused and changes no fund", () =>
  scenario("refusal: a change of nothing or less", async (s) => {
    await givenOpen(s, "wallet_a");
    const added = await s.given("credits", s.addFunds(CREDITS));
    const fund = added.ok ? added.fund : "no fund";
    const before = await money(s);
    for (const amount of [0, -1]) {
      const source = `change of ${amount}`;
      expect(await s.addFunds({ ...CREDITS, amount, source })).toEqual(BAD_REQUEST);
      expect(await s.addFunds({ ...PLAN, amount, source })).toEqual(BAD_REQUEST);
      expect(await s.removeFunds({ fund, amount, source })).toEqual(BAD_REQUEST);
    }
    expect(await money(s)).toEqual(before);
  }));

test("a plan with dates out of order or missing, and credits with a date, are refused and make no fund", () =>
  scenario("refusal: the dates of a fund", async (s) => {
    await givenOpen(s, "wallet_a");
    const malformed: readonly AddFundsInput[] = [
      { ...PLAN, startsAt: PLAN.endsAt, endsAt: PLAN.startsAt },
      { ...PLAN, endsAt: PLAN.startsAt },
      { ...PLAN, startsAt: null },
      { ...PLAN, endsAt: null },
      { ...PLAN, startsAt: null, endsAt: null },
      { ...CREDITS, startsAt: PLAN.startsAt },
      { ...CREDITS, endsAt: PLAN.endsAt },
    ];
    const answers: unknown[] = [];
    for (const input of malformed) answers.push(await s.addFunds(input));
    expect(answers).toEqual(malformed.map(() => BAD_REQUEST));
    expect(await money(s)).toEqual({ funds: [], changes: [] });
  }));

test("a source used again for another amount, wallet, kind, period or fund is refused, and makes no fund", () =>
  scenario("refusal: a source used again", async (s) => {
    await givenOpen(s, "wallet_a", "wallet_b");
    const credits = await s.given("credits", s.addFunds(CREDITS));
    const period = await s.given("a plan", s.addFunds(PLAN));
    const before = await money(s);
    const reused: readonly AddFundsInput[] = [
      { ...CREDITS, amount: 2_000 },
      { ...CREDITS, wallet: "wallet_b" },
      { ...PLAN, source: CREDITS.source },
      { ...PLAN, amount: 4_000 },
      { ...PLAN, wallet: "wallet_b" },
      { ...CREDITS, amount: PLAN.amount, source: PLAN.source },
      { ...PLAN, startsAt: 2_000 },
      { ...PLAN, endsAt: PLAN.endsAt + 1 },
    ];
    const answers: unknown[] = [];
    for (const input of reused) answers.push(await s.addFunds(input));
    expect(answers).toEqual(reused.map(() => BAD_REQUEST));
    const taken = {
      fund: credits.ok ? credits.fund : "no fund",
      amount: CREDITS.amount,
      source: CREDITS.source,
    };
    expect(await s.removeFunds(taken)).toEqual(BAD_REQUEST);
    expect(await money(s)).toEqual(before);
    expect(await s.addFunds(CREDITS)).toEqual(credits);
    expect(await s.addFunds(PLAN)).toEqual(period);
    expect(await money(s)).toEqual(before);

    const refund = { fund: taken.fund, amount: 400, source: "refund_1" };
    expect(await s.removeFunds(refund)).toEqual(credits);
    const refunded = await money(s);
    const plan = period.ok ? period.fund : "no fund";
    expect(await s.removeFunds({ ...refund, fund: plan })).toEqual(BAD_REQUEST);
    expect(await money(s)).toEqual(refunded);
  }));

test("the usage of a wallet that is not open is refused", () =>
  scenario("refusal: a wallet that is not open", async (s) => {
    expect(await s.account.call("usage", { wallet: "wallet_a" })).toEqual(BAD_REQUEST);
    await givenOpen(s, "wallet_a");
    expect(await s.account.call("usage", { wallet: "wallet_a" })).toMatchObject(OK);
  }));

test("who pays answers ai_off with the flag off, or with a limit missing", () =>
  scenario("refusal: who pays while AI is off", async (s) => {
    await s.given(
      "included AI",
      s.cire.call("setIncluded", {
        group: "group_a",
        amount: 5_000,
        owner: "profile_a",
        free: false,
      }),
    );
    expect(await whoPays(s, true)).toEqual({ ok: true, paidBy: "included" });
    for (const off of [
      { AI_ENABLED: "false" },
      { AI_DAILY_CAP: null },
      { AI_FREE_DAILY_CAP: null },
      { AI_FREE_OWNER_CAP: null },
    ]) {
      await s.ai.restart({ ...DEFAULTS, ...off });
      expect(await whoPays(s, true)).toEqual(refused("ai_off"));
    }
  }));

test("a suggestion nobody asked for has no payer where there is only the person's own AI, or a loan", () =>
  scenario("refusal: a suggestion with no included AI", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 10_000 });
    await s.givenLoan({
      wallet: "wallet_b",
      profile: "profile_b",
      group: "group_lent",
      credits: 10_000,
    });
    expect(await whoPays(s, true)).toEqual({ ok: true, paidBy: "own" });
    expect(await whoPays(s, false)).toEqual(refused("no_payer"));
    expect(await whoPays(s, true, "profile_c", "group_lent")).toEqual({
      ok: true,
      paidBy: "shared",
    });
    expect(await whoPays(s, false, "profile_c", "group_lent")).toEqual(refused("no_payer"));
  }));

test("an id over 256 characters is refused, and one of 256 is taken", () =>
  scenario("refusal: an id that is too long", async (s) => {
    const longest = "w".repeat(256);
    const tooLong = "w".repeat(257);
    expect(await s.account.call("openWallet", { wallet: tooLong })).toEqual(BAD_REQUEST);
    expect(await s.rows("wallets")).toEqual([]);
    expect(await s.account.call("openWallet", { wallet: longest })).toEqual(OK);
    expect(await s.rows("wallets")).toHaveLength(1);
    expect(await whoPays(s, true, tooLong)).toEqual(BAD_REQUEST);
    expect(await whoPays(s, true, "profile_a", tooLong)).toEqual(BAD_REQUEST);
    expect(await whoPays(s, true, longest, longest)).toEqual(refused("no_payer"));
  }));
