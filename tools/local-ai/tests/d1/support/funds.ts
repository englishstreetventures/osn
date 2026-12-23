import type { AddFundsInput } from "@musubi/ai/contract";

import type { Scenario } from "./scenario";

/** A first purchase of credits for `wallet_a`. */
export const CREDITS = {
  wallet: "wallet_a",
  kind: "credits",
  amount: 1_000,
  source: "purchase_1",
  startsAt: null,
  endsAt: null,
} as const satisfies AddFundsInput;

/** A plan period for `wallet_a` that is running now. */
export const PLAN = {
  wallet: "wallet_a",
  kind: "plan",
  amount: 3_000,
  source: "invoice_1",
  startsAt: 1_000,
  endsAt: 4_000_000_000_000,
} as const satisfies AddFundsInput;

/** Opens each wallet as a step of the set-up. */
export const givenOpen = async (s: Scenario, ...wallets: readonly string[]): Promise<void> => {
  for (const wallet of wallets) {
    await s.given(`opening ${wallet}`, s.account.call("openWallet", { wallet }));
  }
};

/** Every fund and every change to one. */
export const money = async (s: Scenario) => ({
  funds: await s.rows("funds"),
  changes: await s.rows("fund_changes"),
});
