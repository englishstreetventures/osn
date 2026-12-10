import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { main } from "../../scripts/sync-plans";
import { createFakeStripe } from "../support/fake-stripe";

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function plansModule(extra = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "billing-plans-"));
  dirs.push(dir);
  const file = join(dir, "plans.ts");
  const src = join(import.meta.dirname, "../../src/index.ts");
  writeFileSync(
    file,
    `import { defineFeature, definePlan, defineProduct } from ${JSON.stringify(src)};
const f = defineFeature({ id: "workspace" });
export const plans = [definePlan({ id: "monthly", name: "Monthly", group: "g", lookupKey: "k_monthly", features: [f],
  price: { interval: "month", defaultCurrency: "AUD", amounts: { AUD: 4900 }, taxBehavior: "exclusive" } })];
${extra}`,
  );
  return file;
}

const PRODUCTS_EXPORT = `export const products = [defineProduct({ kind: "one_time", id: "gold", name: "Gold",
  consumer: "cire", lookupKey: "k_gold", price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
  returnOrigins: ["https://host.example.test"], tax: { automatic: true }, paymentMethods: ["card"] })];
`;

const io = (stripe: ReturnType<typeof createFakeStripe>) => {
  const out: string[] = [];
  return {
    out,
    io: { write: (line: string) => void out.push(line), fetchImpl: stripe.fetchImpl, cwd: "/" },
  };
};

describe("sync-plans script", () => {
  it("is a dry run unless told to apply", async () => {
    const stripe = createFakeStripe();
    const { out, io: deps } = io(stripe);
    const code = await main(["--plans", plansModule()], { STRIPE_SECRET_KEY: "sk_test_x" }, deps);
    expect(code).toBe(0);
    expect(stripe.calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(out.join("\n")).toContain("dry run");
  });

  it("syncs the module's products export beside its plans", async () => {
    const stripe = createFakeStripe();
    const { out, io: deps } = io(stripe);
    const code = await main(
      ["--plans", plansModule(PRODUCTS_EXPORT), "--apply"],
      { STRIPE_SECRET_KEY: "sk_test_x" },
      deps,
    );
    expect(code).toBe(0);
    const prices = stripe.callsTo("POST", "/v1/prices").map((c) => c.form);
    expect(prices.map((form) => [form.lookup_key, form["metadata[product_id]"]])).toEqual([
      ["k_monthly", undefined],
      ["k_gold", "gold"],
    ]);
    expect(out.join("\n")).toContain("gold: product create, price create");
  });

  it("refuses a products export that is not a list, calling no Stripe", async () => {
    const stripe = createFakeStripe();
    const { out, io: deps } = io(stripe);
    const code = await main(
      ["--plans", plansModule("export const products = {};\n"), "--apply"],
      { STRIPE_SECRET_KEY: "sk_test_x" },
      deps,
    );
    expect(code).toBe(2);
    expect(out.join("\n")).toContain("`products` export");
    expect(stripe.calls).toEqual([]);
  });

  it("refuses to run without a key", async () => {
    const stripe = createFakeStripe();
    const { io: deps } = io(stripe);
    expect(await main(["--plans", plansModule()], {}, deps)).toBe(2);
    expect(stripe.calls).toEqual([]);
  });

  it.each(["sk_live_x", "rk_live_x", "sk_x", "ek_live_x"])(
    "refuses to apply the key %s without --live",
    async (key) => {
      const stripe = createFakeStripe();
      const { out, io: deps } = io(stripe);
      expect(
        await main(["--plans", plansModule(), "--apply"], { STRIPE_SECRET_KEY: key }, deps),
      ).toBe(2);
      expect(out.join("\n")).toContain("without --live");
      expect(stripe.calls).toEqual([]);
    },
  );

  it.each(["sk_test_x", "rk_test_x"])("applies with the test key %s alone", async (key) => {
    const stripe = createFakeStripe();
    const { io: deps } = io(stripe);
    expect(
      await main(["--plans", plansModule(), "--apply"], { STRIPE_SECRET_KEY: key }, deps),
    ).toBe(0);
    expect(stripe.calls.some((c) => c.method === "POST")).toBe(true);
  });
});
