import { expect, setDefaultTimeout, test } from "bun:test";

import type { ExportRowsAnswer, ExportRowsInput } from "@musubi/ai/contract";

import { givenOpen, PLAN } from "./support/funds";
import {
  COST,
  DAY,
  now,
  OK,
  refused,
  scenario,
  USAGE,
  type Scenario,
  type Table,
} from "./support/scenario";
import { seedCalls } from "./support/seeded-calls";

setDefaultTimeout(120_000);

const NOT_A_METHOD = /does not implement the method/;
const BAD_REQUEST = refused("bad_request");
const MODEL = "claude-haiku-5-5";

const A_DAY = 20_000;
const AT = A_DAY * DAY;

type Exported = Extract<ExportRowsAnswer, { readonly ok: true }>;

const exported = async (s: Scenario, input: Partial<ExportRowsInput> = {}): Promise<Exported> => {
  const answer = await s.ai.account.call("exportRows", {
    wallet: "wallet_a",
    profiles: ["profile_a"],
    after: null,
    ...input,
  });
  if (!answer.ok) throw new Error(`the export was refused: ${answer.error}`);
  return answer;
};

const fundOf = async (s: Scenario, wallet: string): Promise<string> =>
  String((await s.rows("funds")).find(({ wallet_id }) => wallet_id === wallet)?.id);

test("a wallet's funds, changes, permissions, free use and 2,001 calls come back over two pages, each call once and the oldest first", () =>
  scenario("export: two pages", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 50_000 });
    await s.givenLoan({ wallet: "wallet_a", profile: "profile_a", group: "group_lent" });
    await s.given("a plan", s.addFunds(PLAN));
    const included = { group: "group_free", amount: 9_000, owner: "profile_a", free: true };
    await s.given("free AI", s.cire.call("setIncluded", included));
    await s.execute(
      "INSERT INTO free_use (product, profile_id, spent) VALUES ('cire', ?, 700)",
      "profile_a",
    );
    const fund = await fundOf(s, "wallet_a");

    const kinds = [
      { profile_id: "profile_a", fund_id: fund, free_owner: "profile_a" },
      { profile_id: "profile_a", paid_by: "included" },
      { profile_id: "profile_b", fund_id: fund, paid_by: "shared" },
      { profile_id: "profile_b", free_owner: "profile_a", paid_by: "included" },
    ];
    const calls = Array.from({ length: 2_001 }, (_, index) => ({
      call_id: `call_${index}`,
      ...kinds[index % kinds.length],
      charged: index,
      created_at: AT - Math.floor(index / 7),
    }));
    await seedCalls(s, calls);

    const first = await exported(s);
    expect(first.funds).toEqual([
      {
        kind: "credits",
        group: null,
        amount: 50_000,
        startsAt: null,
        endsAt: null,
        createdAt: expect.any(Number),
      },
      {
        kind: "plan",
        group: null,
        amount: PLAN.amount,
        startsAt: PLAN.startsAt,
        endsAt: PLAN.endsAt,
        createdAt: expect.any(Number),
      },
      {
        kind: "included",
        group: "group_free",
        amount: 9_000,
        startsAt: null,
        endsAt: null,
        createdAt: expect.any(Number),
      },
    ]);
    expect(first.changes).toEqual([
      { source: "credits of wallet_a", amount: 50_000, createdAt: expect.any(Number) },
      { source: PLAN.source, amount: PLAN.amount, createdAt: expect.any(Number) },
    ]);
    expect(first.permissions).toMatchObject([
      { product: "cire", loan: false, profile: "profile_a", group: null, endedAt: null },
      { product: "cire", loan: true, profile: "profile_a", group: "group_lent", endedAt: null },
    ]);
    expect(await s.account.call("usage", { wallet: "wallet_a" })).toMatchObject({
      permissions: [...first.permissions],
    });
    expect(first.freeUse).toEqual([{ product: "cire", profile: "profile_a", spent: 700 }]);
    expect(first.calls).toHaveLength(2_000);
    expect(first.next).toEqual({ at: expect.any(Number), row: expect.any(Number) });

    const second = await exported(s, { after: first.next });
    expect(second).toEqual({
      ok: true,
      funds: [],
      changes: [],
      permissions: [],
      freeUse: [],
      calls: [expect.anything()],
      next: null,
    });
    const oldestFirst = calls
      .toSorted((a, b) => a.created_at - b.created_at || a.charged - b.charged)
      .map(({ charged }) => charged);
    expect([...first.calls, ...second.calls].map(({ charged }) => charged)).toEqual(oldestFirst);

    await s.execute("DELETE FROM calls WHERE call_id = 'call_2000'");
    const whole = await exported(s);
    expect(whole.calls).toHaveLength(2_000);
    expect(whole.next).toBeNull();
    s.note(
      "calls on each page",
      [first, second, whole].map((page) => page.calls.length),
    );
  }));

test("a call somebody else ran on the person's money says who paid, its cost and its day, and nobody else's id is in the answer", () =>
  scenario("export: other people", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 50_000 });
    await s.givenLoan({ wallet: "wallet_a", profile: "profile_a", group: "group_lent" });
    await s.givenWallet({ wallet: "wallet_other", profile: "profile_other", credits: 40_000 });
    await s.givenLoan({ wallet: "wallet_other", profile: "profile_other", group: "group_other" });
    const free = (group: string, owner: string) =>
      s.cire.call("setIncluded", { group, amount: 9_000, owner, free: true });
    await s.given("free AI", free("group_free", "profile_a"));
    await s.given("another's free AI", free("group_free_other", "profile_other"));
    await s.execute(
      "INSERT INTO free_use (product, profile_id, spent) VALUES ('cire', ?, 700)",
      "profile_other",
    );
    const fund = await fundOf(s, "wallet_a");
    const theirs = await fundOf(s, "wallet_other");
    await seedCalls(s, [
      {
        call_id: "call_other_1",
        profile_id: "profile_other",
        group_id: "group_lent",
        fund_id: fund,
        permission_id: "permission_other",
        paid_by: "shared",
        charged: 11,
        input_tokens: 123_457,
        created_at: AT + DAY - 1,
      },
      {
        call_id: "call_other_2",
        profile_id: "profile_other",
        group_id: "group_free",
        free_owner: "profile_a",
        paid_by: "included",
        charged: 12,
        created_at: AT + DAY,
      },
      { call_id: "call_other_3", profile_id: "profile_other", fund_id: theirs, charged: 13 },
      {
        call_id: "call_mine",
        profile_id: "profile_a",
        group_id: "group_a",
        fund_id: fund,
        charged: 14,
        input_tokens: 100,
        output_tokens: 20,
        outcome: "declined",
        created_at: AT + 2 * DAY,
      },
    ]);

    const answer = await exported(s);
    expect(answer.calls).toEqual([
      { ranBy: "someone_else", paidBy: "shared", charged: 11, day: A_DAY },
      { ranBy: "someone_else", paidBy: "included", charged: 12, day: A_DAY + 1 },
      {
        ranBy: "you",
        feature: "probe",
        model: MODEL,
        paidBy: "own",
        group: "group_a",
        charged: 14,
        inputTokens: 100,
        outputTokens: 20,
        outcome: "declined",
        at: AT + 2 * DAY,
      },
    ]);
    expect(answer.funds.map(({ group, amount }) => [group, amount])).toEqual([
      [null, 50_000],
      ["group_free", 9_000],
    ]);
    expect(answer.permissions).toHaveLength(2);
    expect(answer.freeUse).toEqual([]);
    const written = JSON.stringify(answer);
    const hidden = ["other", "call_mine", "123457", fund, theirs];
    expect(hidden.filter((held) => written.includes(held))).toEqual([]);
    s.note("the export", answer);
  }));

test("a call whose ids have been cleared after 90 days is one whose runner is no longer known", () =>
  scenario("export: after 90 days", async (s) => {
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a", credits: 50_000 });
    const mine = { profile_id: "profile_a", fund_id: await fundOf(s, "wallet_a") };
    await seedCalls(s, [
      { ...mine, call_id: "call_old", charged: 21, input_tokens: 100, created_at: AT },
      { ...mine, call_id: "call_new", charged: 22, created_at: now() - DAY },
    ]);
    expect((await exported(s)).calls.map(({ ranBy }) => ranBy)).toEqual(["you", "you"]);
    expect(await s.account.call("tidy")).toEqual(OK);
    const { calls } = await exported(s);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      ranBy: "no_longer_known",
      paidBy: "own",
      charged: 21,
      day: A_DAY,
    });
    expect(calls[1]).toMatchObject({ ranBy: "you", charged: 22 });
  }));

test("a call the person ran on another's loan gives no model, cost or token count, and one on their own loan gives them all", () =>
  scenario("export: loans", async (s) => {
    await s.givenLoan({
      wallet: "wallet_lender",
      profile: "profile_lender",
      group: "group_lent",
      credits: 50_000,
    });
    await s.givenLoan({
      wallet: "wallet_a",
      profile: "profile_a",
      group: "group_mine",
      credits: 50_000,
    });
    await s.given("a call on another's loan", s.runAnswered({ group: "group_lent" }));
    await s.backdate("call_auto_1", now() - DAY);
    await s.given("a call on their own loan", s.runAnswered({ group: "group_mine" }));

    const call = { ranBy: "you", feature: "probe", paidBy: "shared", outcome: "ok" } as const;
    const lent = {
      ...call,
      model: null,
      group: "group_lent",
      charged: null,
      inputTokens: null,
      outputTokens: null,
      at: expect.any(Number),
    };
    const own = {
      ...call,
      model: MODEL,
      group: "group_mine",
      charged: COST,
      inputTokens: USAGE.input,
      outputTokens: USAGE.output,
      at: expect.any(Number),
    };
    const answer = await exported(s);
    expect(answer.calls).toEqual([lent, own]);
    expect(JSON.stringify(answer)).not.toContain("lender");
    expect((await exported(s, { wallet: null })).calls[0]).toEqual(lent);
    s.note("the export", answer);
  }));

test("a profile with no wallet gets its free use, the included AI it owns and the calls it ran", () =>
  scenario("export: no wallet", async (s) => {
    const included = { group: "group_a", amount: 100_000, owner: "profile_a", free: true };
    await s.given("free AI", s.cire.call("setIncluded", included));
    await s.given("a call", s.runAnswered());
    await s.givenWallet({ wallet: "wallet_other", profile: "profile_other", credits: 1_000 });
    const input = { wallet: null, profiles: ["profile_unused", "profile_a"] };
    expect(await exported(s, input)).toEqual({
      ok: true,
      funds: [
        {
          kind: "included",
          group: "group_a",
          amount: 100_000,
          startsAt: null,
          endsAt: null,
          createdAt: expect.any(Number),
        },
      ],
      changes: [],
      permissions: [],
      freeUse: [{ product: "cire", profile: "profile_a", spent: COST }],
      calls: [
        {
          ranBy: "you",
          feature: "probe",
          model: MODEL,
          paidBy: "included",
          group: "group_a",
          charged: COST,
          inputTokens: USAGE.input,
          outputTokens: USAGE.output,
          outcome: "ok",
          at: expect.any(Number),
        },
      ],
      next: null,
    });
    expect(await exported(s, { wallet: null, profiles: ["profile_unused"] })).toEqual({
      ok: true,
      funds: [],
      changes: [],
      permissions: [],
      freeUse: [],
      calls: [],
      next: null,
    });
  }));

test("AiAccount has exportRows and forget", () =>
  scenario("export: who may ask", async (s) => {
    const absent = async (method: string) => {
      const outcome = await s.ai.account.attempt(method, {});
      return "threw" in outcome && NOT_A_METHOD.test(outcome.threw);
    };
    const found = [await absent("exportRows"), await absent("forget")];
    s.note("whether AiAccount lacks each method", found);
    expect(found).toEqual([false, false]);
  }));

const many = (count: number) => Array.from({ length: count }, (_, index) => `profile_${index}`);

test("exportRows refuses no profiles, more than 100, a broken cursor, and an empty or missing wallet", () =>
  scenario("export: malformed input", async (s) => {
    const good = { wallet: null, profiles: ["profile_a"], after: null };
    const malformed: readonly unknown[] = [
      { ...good, profiles: [] },
      { ...good, profiles: many(101) },
      { ...good, profiles: ["profile_a", ""] },
      { ...good, after: { at: 1 } },
      { ...good, after: { at: 0.5, row: 1 } },
      { ...good, after: { at: 1, row: -1 } },
      { ...good, wallet: "" },
      { profiles: ["profile_a"], after: null },
      { wallet: null, profiles: ["profile_a"] },
    ];
    const outcomes: unknown[] = [];
    for (const input of malformed) outcomes.push(await s.ai.account.attempt("exportRows", input));
    expect(outcomes).toEqual(malformed.map(() => ({ answer: BAD_REQUEST })));
    expect(
      await s.ai.account.attempt("exportRows", { ...good, profiles: many(100) }),
    ).toMatchObject({ answer: OK });
  }));

const HOLDING: readonly Table[] = [
  "wallets",
  "funds",
  "fund_changes",
  "permissions",
  "free_use",
  "calls",
];

const givenPeople = async (s: Scenario) => {
  for (const name of ["gone_1", "gone_2", "stays"]) {
    const who = { wallet: `wallet_${name}`, profile: `profile_${name}` };
    await s.givenWallet({ ...who, credits: 50_000 });
    await s.givenLoan({ ...who, group: `group_${name}` });
  }
  const kept = { wallet: "wallet_stays", product: "cire", monthlyLimit: 9_000 } as const;
  await s.given(
    "an approval that profile_gone_3 has on a wallet that stays",
    s.account.call("approve", { ...kept, profile: "profile_gone_3" }),
  );
  await s.given(
    "a loan that profile_gone_2 made from a wallet that stays",
    s.account.call("lend", { ...kept, profile: "profile_gone_2", group: "group_lent" }),
  );
  for (const [name, owner] of [
    ["free", "profile_gone_3"],
    ["free_stays", "profile_stays"],
  ] as const) {
    await s.given(
      `free AI for ${owner}`,
      s.cire.call("setIncluded", { group: `group_${name}`, amount: 9_000, owner, free: true }),
    );
    await s.execute(
      "INSERT INTO free_use (product, profile_id, spent) VALUES ('cire', ?, 700)",
      owner,
    );
  }
  await seedCalls(s, [
    { call_id: "call_1", profile_id: "profile_gone_1", fund_id: await fundOf(s, "wallet_gone_1") },
    { call_id: "call_2", profile_id: "profile_gone_2", fund_id: await fundOf(s, "wallet_stays") },
    { call_id: "call_3", profile_id: "profile_stays", free: 1, free_owner: "profile_gone_3" },
    { call_id: "call_4", profile_id: "profile_stays", fund_id: await fundOf(s, "wallet_stays") },
    { call_id: "call_5", profile_id: "profile_stays", free: 1, free_owner: "profile_stays" },
  ]);
};

const everything = async (s: Scenario) => {
  const held: Partial<Record<Table, Awaited<ReturnType<Scenario["rows"]>>>> = {};
  for (const table of HOLDING) held[table] = await s.rows(table);
  return held;
};

test("one forget of two wallets and three profiles leaves none of their ids in any table and touches nobody else's row", () =>
  scenario("forget: many at once", async (s) => {
    await givenPeople(s);
    const before = await everything(s);
    expect(await s.columnsHolding("_gone_")).toEqual([
      "calls.free_owner",
      "calls.profile_id",
      "free_use.profile_id",
      "fund_changes.source",
      "funds.owner_profile",
      "funds.wallet_id",
      "permissions.group_id",
      "permissions.profile_id",
      "permissions.wallet_id",
      "wallets.id",
    ]);
    const gone = {
      wallets: ["wallet_gone_1", "wallet_gone_2"],
      profiles: ["profile_gone_1", "profile_gone_2", "profile_gone_3"],
    };
    expect(await s.account.call("forget", gone)).toEqual(OK);
    for (const id of [...gone.wallets, ...gone.profiles]) {
      expect(await s.columnsHolding(id)).toEqual([]);
    }
    const after = await everything(s);
    for (const table of HOLDING) {
      const others = before[table]?.filter((row) => !JSON.stringify(row).includes("_gone_")) ?? [];
      expect(others.length, table).toBeGreaterThan(0);
      expect(after[table], table).toEqual(expect.arrayContaining(others));
    }
    expect(after.wallets).toHaveLength(1);
    expect(after.permissions).toHaveLength(4);
    const ended = after.permissions?.filter(({ ended_at }) => ended_at !== null);
    const cleared = { wallet_id: "wallet_stays", profile_id: null, group_id: null };
    expect(ended).toMatchObject([cleared, cleared]);
    expect(after.free_use).toHaveLength(1);
    expect(after.calls).toHaveLength(5);
    expect(await s.account.call("forget", gone)).toEqual(OK);
    expect(await everything(s)).toEqual(after);
  }));

test("a forget with one id that does not decode, with none, or with more than 200 of a kind is refused whole", () =>
  scenario("forget: malformed input", async (s) => {
    await givenPeople(s);
    const before = await everything(s);
    const wallets = ["wallet_gone_1"];
    const profiles = ["profile_gone_1"];
    const malformed: readonly unknown[] = [
      { wallets: [...wallets, ""], profiles },
      { wallets, profiles: [...profiles, "p".repeat(257)] },
      { wallets, profiles: [...profiles, null] },
      { wallets: [], profiles: [] },
      { wallets, profiles: [...profiles, ...many(200)] },
      { wallets: [...wallets, ...many(200)], profiles },
      { wallets },
      { profiles },
    ];
    const outcomes: unknown[] = [];
    for (const input of malformed) outcomes.push(await s.ai.account.attempt("forget", input));
    expect(outcomes).toEqual(malformed.map(() => ({ answer: BAD_REQUEST })));
    expect(await everything(s)).toEqual(before);

    expect(
      await s.account.call("forget", {
        wallets: [...many(199), "wallet_gone_1"],
        profiles: [...many(199), "profile_gone_1"],
      }),
    ).toEqual(OK);
    expect(await s.columnsHolding("wallet_gone_1")).toEqual([]);
    expect(await s.columnsHolding("profile_gone_1")).toEqual([]);
  }));

test("a wallet osn-api names but the Worker never opened holds nothing, and the rest still comes", () =>
  scenario("export: a wallet that is not open", async (s) => {
    await givenOpen(s, "wallet_other");
    await seedCalls(s, [{ call_id: "call_1", profile_id: "profile_a", created_at: AT }]);
    expect(await exported(s)).toMatchObject({ funds: [], permissions: [], calls: [{ at: AT }] });
  }));
