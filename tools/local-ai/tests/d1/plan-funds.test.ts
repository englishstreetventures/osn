import { expect, setDefaultTimeout, test } from "bun:test";

import { givenOpen, money, PLAN } from "./support/funds";
import { OK, scenario } from "./support/scenario";

setDefaultTimeout(120_000);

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

test("a plan's notice sent again after a refund names the same fund and adds nothing back", () =>
  scenario("plan funds: a notice after a refund", async (s) => {
    await givenOpen(s, "wallet_a");
    const added = await s.given("a plan", s.addFunds(PLAN));
    const fund = added.ok ? added.fund : "no fund";
    expect(await s.removeFunds({ fund, amount: 1_000, source: "refund_1" })).toEqual(added);
    const refunded = await money(s);
    expect(refunded.funds).toMatchObject([{ id: fund, amount: 2_000 }]);
    expect(await s.addFunds(PLAN)).toEqual(added);
    expect(await money(s)).toEqual(refunded);
  }));

test("a plan fund's id does not follow from its purchase: the same notice, after the wallet is deleted and opened again, makes a fund with another id", () =>
  scenario("plan funds: an id from nothing", async (s) => {
    await givenOpen(s, "wallet_a");
    const first = await s.given("a plan", s.addFunds(PLAN));
    expect(await s.account.call("forget", { wallets: ["wallet_a"], profiles: [] })).toEqual(OK);
    expect(await money(s)).toEqual({ funds: [], changes: [] });
    await givenOpen(s, "wallet_a");
    const second = await s.given("the same plan again", s.addFunds(PLAN));
    expect(second).toEqual({ ok: true, fund: expect.any(String) });
    expect(second).not.toEqual(first);
  }));
