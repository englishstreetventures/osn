import { expect, setDefaultTimeout, test } from "bun:test";

import { run, wranglerCommand, type Runner } from "../../../../musubi/ai/scripts/dev-ledger";
import { CREDITS, givenOpen, money } from "./support/funds";
import { COST, scenario, USAGE, type Scenario } from "./support/scenario";
import { seedCalls } from "./support/seeded-calls";

setDefaultTimeout(120_000);

const ledger = async (s: Scenario, ...argv: readonly string[]) => {
  const printed: string[] = [];
  const sent: string[] = [];
  const onMiniflare: Runner = async (sql) => {
    sent.push(sql);
    return [await s.ai.db.prepare(sql).all()];
  };
  const exit = await run(argv, onMiniflare, (line) => void printed.push(line));
  return { exit, printed: printed.join("\n"), sent };
};

const add = (s: Scenario, wallet: string, amount: string, source: string) =>
  ledger(s, "add-funds", "--wallet", wallet, "--amount", amount, "--source", source);

const plain = ({ funds, changes }: Awaited<ReturnType<typeof money>>, wallet: string) => {
  const its = funds.filter(({ wallet_id }) => wallet_id === wallet);
  const ids = new Set(its.map(({ id }) => id));
  return {
    funds: its.map(({ id: _id, wallet_id: _wallet, created_at: _at, ...fund }) => fund),
    changes: changes.filter(({ fund_id }) => ids.has(String(fund_id))).map(({ amount }) => amount),
  };
};

test("the SQL add-funds prints leaves what addFunds leaves, and addFunds with the same source then adds nothing", () =>
  scenario("dev funds: the same rows", async (s) => {
    await givenOpen(s, "wallet_a", "wallet_b");
    const { exit, printed, sent } = await add(s, "wallet_a", "1000", CREDITS.source);
    expect(exit).toBe(0);
    expect(sent).toHaveLength(1);
    expect(printed).toContain(String(sent[0]));
    await s.given("credits", s.addFunds({ ...CREDITS, wallet: "wallet_b", source: "purchase_2" }));

    const held = await money(s);
    expect(plain(held, "wallet_a")).toEqual(plain(held, "wallet_b"));
    expect(held.funds).toHaveLength(2);
    expect(held.changes).toHaveLength(2);
    const fund = String(held.funds.find(({ wallet_id }) => wallet_id === "wallet_a")?.id);
    expect(fund).toMatch(/^credits_[0-9a-f-]{36}$/);
    expect(await s.addFunds(CREDITS)).toEqual({ ok: true, fund });
    expect((await add(s, "wallet_a", "1000", CREDITS.source)).exit).toBe(0);
    expect(await money(s)).toEqual(held);

    expect((await add(s, "wallet_a", "500", "purchase_3")).exit).toBe(0);
    expect((await money(s)).funds).toMatchObject([{ id: fund, amount: 1_500 }, {}]);
  }));

test("add-funds says that nothing was added for a wallet that is not open, or a source already used for another amount", () =>
  scenario("dev funds: refused", async (s) => {
    await givenOpen(s, "wallet_a");
    expect((await add(s, "wallet_unopened", "1000", "purchase_1")).exit).toBe(1);
    expect(await money(s)).toEqual({ funds: [], changes: [] });
    expect((await add(s, "wallet_a", "1000", "purchase_1")).exit).toBe(0);
    const held = await money(s);
    expect((await add(s, "wallet_a", "2000", "purchase_1")).exit).toBe(1);
    expect(await money(s)).toEqual(held);
  }));

test("a wallet or a source with a quote in it is written as it is, and runs nothing", () =>
  scenario("dev funds: a quote in an id", async (s) => {
    const wallet = "wallet_o'a";
    const source = "purchase'); DELETE FROM wallets; --";
    await givenOpen(s, wallet, "wallet_b");
    expect((await add(s, wallet, "1000", source)).exit).toBe(0);
    expect((await s.rows("wallets")).map(({ id }) => id)).toEqual([wallet, "wallet_b"]);
    expect(await money(s)).toMatchObject({
      funds: [{ wallet_id: wallet, amount: 1_000 }],
      changes: [{ source, amount: 1_000 }],
    });
    await seedCalls(s, [{ call_id: "call_ok" }]);
    expect((await ledger(s, "check-call", "--call", "call_ok")).exit).toBe(0);
    expect((await ledger(s, "check-call", "--call", "' OR 1 = 1 --")).exit).toBe(1);
  }));

test("check-call prints what a call was charged, and exits 1 for one that failed or is not there", () =>
  scenario("dev funds: checking a call", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 50_000 });
    await s.given("a call", s.runAnswered({ callId: "call_ok" }));
    s.provider.next({ kind: "error", status: 500, type: "api_error", message: "no" });
    await s.run({ callId: "call_failed" });

    const checked = await ledger(s, "check-call", "--call", "call_ok");
    expect(checked.exit).toBe(0);
    expect(JSON.parse(checked.printed)).toEqual({
      charged: COST,
      inputTokens: USAGE.input,
      outputTokens: USAGE.output,
      model: "claude-haiku-5-5",
      outcome: "ok",
    });
    const failed = await ledger(s, "check-call", "--call", "call_failed");
    expect(failed.exit).toBe(1);
    expect(JSON.parse(failed.printed)).toMatchObject({ charged: 0, outcome: "unavailable" });
    expect((await ledger(s, "check-call", "--call", "call_missing")).exit).toBe(1);
  }));

const ADD = ["add-funds", "--wallet", "wallet_a", "--amount", "1000", "--source", "purchase_1"];

const REFUSED: readonly (readonly string[])[] = [
  [],
  ["drop-funds"],
  ["add-funds"],
  [...ADD, "--env", "dev"],
  [...ADD, "--env=production"],
  [...ADD, "-e", "production"],
  [...ADD, "--remote"],
  [...ADD, "musubi-ai-db-prod"],
  [...ADD, "--amount", "0"],
  [...ADD, "--amount=-5"],
  [...ADD, "--amount", "1.5"],
  [...ADD, "--amount", "1e3"],
  [...ADD, "--amount", ""],
  [...ADD, "--source", ""],
  [...ADD, "--wallet", "w".repeat(257)],
  [...ADD, "--call", "call_1"],
  ["check-call"],
  ["check-call", "--call", ""],
  ["check-call", "--call", "call_1", "--env", "dev"],
  ["check-call", "--call", "call_1", "--wallet", "wallet_a"],
  ["check-call", "--call", "call_1", "musubi-ai-db-prod"],
];

test("a database name, an environment, or an amount that is not a whole number above zero is refused before anything is sent", async () => {
  const reached: string[] = [];
  const never: Runner = (sql) => {
    reached.push(sql);
    return Promise.resolve([]);
  };
  const exits: number[] = [];
  for (const argv of REFUSED) exits.push(await run(argv, never, () => {}));
  expect(exits).toEqual(REFUSED.map(() => 2));
  expect(reached).toEqual([]);
});

test("the ledger runs on the dev database and names no environment", () => {
  expect(wranglerCommand("SELECT 1")).toEqual([
    "bunx",
    "--bun",
    "wrangler",
    "d1",
    "execute",
    "musubi-ai-db-dev",
    "--remote",
    "--json",
    "--command",
    "SELECT 1",
  ]);
});
