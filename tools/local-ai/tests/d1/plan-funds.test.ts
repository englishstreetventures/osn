import { expect, setDefaultTimeout, test } from "bun:test";

import type { AddFundsInput } from "@musubi/ai/contract";

import { OK, scenario, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const PLAN = {
  wallet: "wallet_a",
  kind: "plan",
  amount: 3_000,
  source: "invoice_1",
  startsAt: 1_000,
  endsAt: 4_000_000_000_000,
} as const satisfies AddFundsInput;

const givenOpen = (s: Scenario, wallet: string) =>
  s.given(`opening ${wallet}`, s.account.call("openWallet", { wallet }));

const money = async (s: Scenario) => ({
  funds: await s.rows("funds"),
  changes: await s.rows("fund_changes"),
});

test("a plan's notice sent four times at once, then once more, makes one fund with one change, and every answer names it", () =>
  scenario("plan funds: a notice sent many times", async (s) => {
    await givenOpen(s, "wallet_a");
    const together = await Promise.all([1, 2, 3, 4].map(() => s.addFunds(PLAN)));
    const { funds, changes } = await money(s);
    expect(funds).toMatchObject([{ kind: "plan", wallet_id: "wallet_a", amount: PLAN.amount }]);
    const fund = String(funds[0]?.id);
    expect(changes).toMatchObject([{ source: PLAN.source, fund_id: fund, amount: PLAN.amount }]);
    expect(together).toEqual([1, 2, 3, 4].map(() => ({ ok: true, fund })));
    expect(await s.addFunds(PLAN)).toEqual({ ok: true, fund });
    expect(await money(s)).toEqual({ funds, changes });
  }));

test("a plan fund's id does not follow from its purchase: the same notice, after the wallet is deleted and opened again, makes a fund with another id", () =>
  scenario("plan funds: an id from nothing", async (s) => {
    await givenOpen(s, "wallet_a");
    const first = await s.given("a plan", s.addFunds(PLAN));
    expect(await s.account.call("forgetWallet", { wallet: "wallet_a" })).toEqual(OK);
    expect(await money(s)).toEqual({ funds: [], changes: [] });
    await givenOpen(s, "wallet_a");
    const second = await s.given("the same plan again", s.addFunds(PLAN));
    expect(second).toEqual({ ok: true, fund: expect.any(String) });
    expect(second).not.toEqual(first);
  }));
