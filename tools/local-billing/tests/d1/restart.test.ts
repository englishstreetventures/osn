import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";

import { readConfig } from "../../src/config";
import { startLocalBilling, stripeStatePath, type LocalBilling } from "../../src/runner";
import { HOST_ORIGIN, removeStateDirs, testEnv } from "./support/boot";

setDefaultTimeout(60_000);

afterAll(removeStateDirs);

type Answer = Record<string, unknown>;

const call = async (billing: LocalBilling, method: string, ...args: unknown[]) => {
  const answer = await fetch(`${billing.url}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  expect(answer.status).toBe(200);
  return (await answer.json()) as Answer;
};

describe("a restart on the same state directory", () => {
  test("keeps local Stripe's objects beside the D1, so a purchase paid before it refunds after it", async () => {
    const env = await testEnv();
    const state = env.BILLING_LOCAL_STATE ?? "";
    const before = await startLocalBilling(readConfig(env));
    try {
      const started = await call(before, "purchase", {
        reference: "upg_restart",
        product: "wedding_gold",
        successUrl: `${HOST_ORIGIN}/upgrade/done`,
        cancelUrl: `${HOST_ORIGIN}/upgrade`,
      });
      const session = String(started.url).split("/").at(-1) ?? "";
      const paid = await fetch(`${before.url}/__local/stripe/sessions/${session}/complete`, {
        method: "POST",
      });
      expect(paid.status).toBe(200);
      expect(await call(before, "purchaseStatus", { reference: "upg_restart" })).toMatchObject({
        status: "paid",
      });
    } finally {
      await before.stop();
    }
    expect(existsSync(stripeStatePath(state))).toBe(true);

    const after = await startLocalBilling(readConfig(env));
    try {
      expect(after.applied).toEqual([]);
      expect(await call(after, "refundPurchase", { reference: "upg_restart" })).toEqual({
        ok: true,
        status: "refunded",
      });
    } finally {
      await after.stop();
    }
  });
});
