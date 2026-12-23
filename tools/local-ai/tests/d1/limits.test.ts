import { expect, setDefaultTimeout, test } from "bun:test";

import type { ChangeLimitInput } from "@musubi/ai/contract";

import { answered, OK, refused, scenario, type Scenario } from "./support/scenario";

setDefaultTimeout(120_000);

const BAD_REQUEST = refused("bad_request");
const LOAN = {
  wallet: "wallet_b",
  profile: "profile_b",
  group: "group_a",
  credits: 100_000,
} as const;

const changeLimit = (s: Scenario, input: ChangeLimitInput) => s.account.call("changeLimit", input);

const approvalOf = async (s: Scenario) =>
  String((await s.rows("permissions")).find(({ loan }) => loan === 0)?.id);

const limits = async (s: Scenario) =>
  (await s.rows("permissions")).map(({ monthly_limit }) => monthly_limit);

test("a changed limit holds from the next call, for an approval and for a loan", () =>
  scenario("limits: changed", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 100_000 });
    const loan = await s.givenLoan(LOAN);
    const approval = await approvalOf(s);
    expect(await s.runAnswered()).toEqual(answered("own"));
    expect(
      await changeLimit(s, { wallet: "wallet_a", permission: approval, monthlyLimit: 0 }),
    ).toEqual(OK);
    expect(await s.runAnswered()).toEqual(answered("shared"));
    expect(await changeLimit(s, { wallet: "wallet_b", permission: loan, monthlyLimit: 0 })).toEqual(
      OK,
    );
    expect(await s.run()).toEqual(refused("limit_reached"));
    expect(
      await changeLimit(s, { wallet: "wallet_a", permission: approval, monthlyLimit: 50_000 }),
    ).toEqual(OK);
    expect(await s.runAnswered()).toEqual(answered("own"));
    expect(await limits(s)).toEqual([50_000, 0]);
  }));

test("a limit changes for a live permission of that wallet alone, and an ended one stays ended", () =>
  scenario("limits: refused", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", monthlyLimit: 5_000 });
    const live = await approvalOf(s);
    const ended = await s.givenLoan({ ...LOAN, monthlyLimit: 5_000 });
    await s.given(
      "ending the loan",
      s.account.call("endPermission", { wallet: "wallet_b", permission: ended }),
    );
    const before = await s.rows("permissions");
    const change = { wallet: "wallet_a", permission: live, monthlyLimit: 9_000 };
    const refusals: readonly ChangeLimitInput[] = [
      { ...change, wallet: "wallet_b", permission: ended },
      { ...change, wallet: "wallet_b" },
      { ...change, wallet: "wallet_unopened" },
      { ...change, permission: "permission_unknown" },
      { ...change, permission: "" },
      { ...change, monthlyLimit: -1 },
      { ...change, monthlyLimit: 0.5 },
    ];
    const answers: unknown[] = [];
    for (const input of refusals) answers.push(await changeLimit(s, input));
    expect(answers).toEqual(refusals.map(() => BAD_REQUEST));
    expect(await s.rows("permissions")).toEqual(before);
    expect(await s.run()).toEqual(refused("limit_reached"));
    expect(await changeLimit(s, change)).toEqual(OK);
    expect(await limits(s)).toEqual([9_000, 5_000]);
  }));

test("CireAi cannot change a limit", () =>
  scenario("limits: not Cire's", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", monthlyLimit: 5_000 });
    const permission = await approvalOf(s);
    const outcome = await s.ai.cire.attempt("changeLimit", {
      wallet: "wallet_a",
      permission,
      monthlyLimit: 9_000,
    });
    expect(outcome).toEqual({ threw: expect.stringMatching(/does not implement the method/) });
    expect(await limits(s)).toEqual([5_000]);
  }));
