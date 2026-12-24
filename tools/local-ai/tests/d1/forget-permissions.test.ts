import { expect, setDefaultTimeout, test } from "bun:test";

import { OK, scenario } from "./support/scenario";

setDefaultTimeout(120_000);

test("a forgotten profile's approval and another's loan, on a wallet that stays, end and name nobody", () =>
  scenario("forget: permissions on a wallet that stays", async (s) => {
    const kept = { wallet: "wallet_stays", product: "cire", monthlyLimit: 9_000 } as const;
    await s.givenWallet({ wallet: "wallet_stays", profile: "profile_stays", credits: 50_000 });
    await s.givenLoan({ wallet: "wallet_stays", profile: "profile_stays", group: "group_stays" });
    const [approval, loan] = await s.rows("permissions");
    await s.given(
      "an approval that profile_gone_1 has",
      s.account.call("approve", { ...kept, profile: "profile_gone_1" }),
    );
    await s.given(
      "a loan that profile_gone_2 made",
      s.account.call("lend", { ...kept, profile: "profile_gone_2", group: "group_lent" }),
    );

    const profiles = ["profile_gone_1", "profile_gone_2"];
    expect(await s.account.call("forget", { wallets: [], profiles })).toEqual(OK);

    const cleared = {
      wallet_id: "wallet_stays",
      profile_id: null,
      group_id: null,
      ended_at: expect.any(Number),
    };
    expect(await s.rows("permissions")).toEqual([
      approval,
      loan,
      expect.objectContaining({ ...cleared, loan: 0 }),
      expect.objectContaining({ ...cleared, loan: 1 }),
    ]);
  }));
