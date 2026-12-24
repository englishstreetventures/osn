import { expect, setDefaultTimeout, test } from "bun:test";

import {
  ANSWER,
  COST,
  errorOf,
  HOUR,
  NO_MONEY,
  now,
  OK,
  refused,
  scenario,
  type Scenario,
} from "./support/scenario";

setDefaultTimeout(120_000);

const NOT_A_METHOD = /does not implement the method/;

const CIRE_METHODS = ["run", "whoPays", "setIncluded", "endAccess"];
const ACCOUNT_METHODS = [
  "openWallet",
  "approve",
  "lend",
  "endPermission",
  "usage",
  "exportRows",
  "forget",
  "tidy",
  "health",
];
const ON_NEITHER = ["addFunds", "removeFunds"];

const givenEndedAt = async (s: Scenario, permission: string) => {
  const endedAt = now() - HOUR;
  await s.execute("UPDATE permissions SET ended_at = ? WHERE id = ?", endedAt, permission);
  return endedAt;
};

const endedAtOf = async (s: Scenario, permission: string) =>
  (await s.rows("permissions")).find(({ id }) => id === permission)?.ended_at;

const whoPaysFor = (s: Scenario, profile: string, group = "group_a") =>
  s.cire.call("whoPays", { profile, group, feature: "probe", asked: true });

test("T9: CireAi cannot approve a product, make a loan or read a wallet id, and each wallet reaches its own permissions alone", () =>
  scenario("T9", async (s) => {
    const approval = { wallet: "wallet_a", product: "cire", profile: "profile_a" } as const;
    expect(await s.account.call("openWallet", { wallet: "wallet_a" })).toEqual(OK);
    expect(await s.account.call("openWallet", { wallet: "wallet_a" })).toEqual(OK);
    expect(await s.account.call("openWallet", { wallet: "wallet_b" })).toEqual(OK);
    expect(await s.rows("wallets")).toHaveLength(2);

    const approved = await s.account.call("approve", { ...approval, monthlyLimit: 5_000 });
    expect(approved).toEqual({ ok: true, permission: expect.any(String) });
    expect(await s.account.call("approve", { ...approval, monthlyLimit: 6_000 })).toEqual(approved);
    const loan = { ...approval, group: "group_a" };
    const lent = await s.account.call("lend", { ...loan, monthlyLimit: 5_000 });
    expect(lent).toEqual({ ok: true, permission: expect.any(String) });
    expect(await s.account.call("lend", { ...loan, monthlyLimit: 7_000 })).toEqual(lent);

    const held = await s.rows("permissions");
    expect(held).toMatchObject([
      {
        wallet_id: "wallet_a",
        profile_id: "profile_a",
        loan: 0,
        group_id: null,
        monthly_limit: 6_000,
      },
      {
        wallet_id: "wallet_a",
        profile_id: "profile_a",
        loan: 1,
        group_id: "group_a",
        monthly_limit: 7_000,
      },
    ]);
    expect(
      await s.account.call("approve", { ...approval, wallet: "wallet_b", monthlyLimit: 1 }),
    ).toEqual(refused("bad_request"));
    expect(
      await s.account.call("lend", { ...loan, profile: "profile_other", monthlyLimit: 1 }),
    ).toEqual(refused("bad_request"));
    for (const answer of [approved, lent]) {
      const permission = answer.ok ? answer.permission : "";
      expect(
        await s.account.call("endPermission", { wallet: "wallet_b", permission }),
      ).toMatchObject({ ok: false });
    }
    expect(await s.rows("permissions")).toEqual(held);

    await s.givenCredits("wallet_a", 10_000, "purchase_a");
    const usage = await s.account.call("usage", { wallet: "wallet_b" });
    expect(usage).toEqual({ ok: true, funds: [], permissions: [], calls: [] });
    const own = await whoPaysFor(s, "profile_a");
    expect(own).toEqual({ ok: true, paidBy: "own" });
    const shared = await whoPaysFor(s, "profile_c");
    expect(shared).toEqual({ ok: true, paidBy: "shared" });

    const missing = async (of: "cire" | "account", methods: readonly string[]) => {
      const answers: [string, boolean][] = [];
      for (const method of methods) {
        const outcome = await s.ai[of].attempt(method, { ...loan, monthlyLimit: 9_000 });
        answers.push([method, "threw" in outcome && NOT_A_METHOD.test(outcome.threw)]);
      }
      s.note(`methods ${of} does not have`, answers);
      return answers.filter(([, absent]) => !absent);
    };
    expect(await missing("cire", [...ACCOUNT_METHODS, ...ON_NEITHER])).toEqual([]);
    expect(await missing("account", [...CIRE_METHODS, ...ON_NEITHER])).toEqual([]);
    expect(await s.rows("permissions")).toEqual(held);

    const toCire = [
      own,
      shared,
      await s.run({ callId: "call_1" }),
      await s.cire.call("setIncluded", {
        group: "group_a",
        amount: 5_000,
        owner: "profile_a",
        free: true,
      }),
      await s.cire.call("endAccess", {
        loans: [{ group: "group_a", profile: "profile_a" }],
        groups: [],
      }),
      await s.cire.call("endAccess", { loans: [], groups: ["group_a"] }),
    ];
    expect(JSON.stringify(toCire)).not.toContain("wallet");
    expect(await s.ai.fetchStatus("/")).toBe(404);
  }));

test("T15: a purchase notice adds once, a wallet has one credits fund, and a refund larger than what is left leaves other funds paying", () =>
  scenario("T15", async (s) => {
    const credits = (amount: number, source: string, wallet = "wallet_a") =>
      s.addFunds({ wallet, kind: "credits", amount, source, startsAt: null, endsAt: null });
    const plan = (source: string) =>
      s.addFunds({
        wallet: "wallet_a",
        kind: "plan",
        amount: 3_000,
        source,
        startsAt: 1_000,
        endsAt: 4_000_000_000_000,
      });
    const amounts = async (kind: string) =>
      (await s.rows("funds")).filter((fund) => fund.kind === kind).map(({ amount }) => amount);

    await s.givenWallet({ wallet: "wallet_a", profile: "profile_a" });
    const first = await credits(1_000, "purchase_1");
    expect(first).toEqual({ ok: true, fund: expect.any(String) });
    expect(await credits(1_000, "purchase_1")).toEqual(first);
    expect(await amounts("credits")).toEqual([1_000]);
    expect(await s.rows("fund_changes")).toMatchObject([{ source: "purchase_1", amount: 1_000 }]);
    expect(await whoPaysFor(s, "profile_a")).toEqual({ ok: true, paidBy: "own" });

    const fund = first.ok ? first.fund : "";
    const refund = { fund, amount: 5_000, source: "refund_1" };
    expect(await s.removeFunds(refund)).toEqual(first);
    expect(await s.removeFunds(refund)).toEqual(first);
    expect(await amounts("credits")).toEqual([-4_000]);
    expect(await whoPaysFor(s, "profile_a")).toEqual(refused("limit_reached"));

    const period = await plan("invoice_1");
    expect(period).toEqual({ ok: true, fund: expect.any(String) });
    expect(await plan("invoice_1")).toEqual(period);
    expect(await amounts("plan")).toEqual([3_000]);
    expect(await whoPaysFor(s, "profile_a")).toEqual({ ok: true, paidBy: "own" });
    expect(await plan("invoice_2")).not.toEqual(period);
    expect(await amounts("plan")).toEqual([3_000, 3_000]);
    expect(await credits(4_500, "purchase_2")).toEqual(first);
    expect(await amounts("credits")).toEqual([500]);
    expect(await s.rows("fund_changes")).toHaveLength(5);

    await s.given("opening wallet_b", s.account.call("openWallet", { wallet: "wallet_b" }));
    const together = await Promise.all([
      credits(2_000, "purchase_3", "wallet_b"),
      credits(3_000, "purchase_4", "wallet_b"),
    ]);
    expect(together[0]).toEqual({ ok: true, fund: expect.any(String) });
    expect(together[1]).toEqual(together[0]);
    expect(
      (await s.rows("funds")).filter(({ wallet_id }) => wallet_id === "wallet_b"),
    ).toMatchObject([{ kind: "credits", amount: 5_000 }]);

    expect(
      await s.cire.call("setIncluded", {
        group: "group_a",
        amount: 700,
        owner: "profile_a",
        free: false,
      }),
    ).toEqual(OK);
    const included = (await s.rows("funds")).find(({ kind }) => kind === "included");
    const asIncluded = {
      kind: "included" as "credits",
      amount: 9_000,
      startsAt: null,
      endsAt: null,
    };
    expect(
      await s.addFunds({ ...asIncluded, wallet: "wallet_a", source: "purchase_5" }),
    ).toMatchObject({ ok: false });
    expect(
      await s.removeFunds({ fund: String(included?.id), amount: 100, source: "refund_2" }),
    ).toMatchObject({ ok: false });
    expect(await amounts("included")).toEqual([700]);
    expect(await s.rows("fund_changes")).toHaveLength(7);
  }));

test("T10: deleting a wedding removes its included AI and loans and clears its id, while its running call settles and its owner's free use stays", () =>
  scenario("T10 wedding", async (s) => {
    const free = (group: string) =>
      s.given(
        `free AI for ${group}`,
        s.cire.call("setIncluded", {
          group,
          amount: 100_000,
          owner: "profile_owner",
          free: true,
        }),
      );
    await free("group_a");
    await free("group_b");
    const lend = (lender: string, group: string) =>
      s.givenLoan({ wallet: `wallet_${lender}`, profile: `profile_${lender}`, group });
    const ended = await lend("early", "group_a");
    await s.given(
      "ending a loan before the deletion",
      s.account.call("endPermission", { wallet: "wallet_early", permission: ended }),
    );
    const endedAt = await givenEndedAt(s, ended);
    await lend("lender", "group_a");
    const kept = await lend("lender", "group_b");
    await s.given("a finished call", s.runAnswered({ callId: "call_done" }));
    await s.given("another wedding's call", s.runAnswered({ callId: "call_b", group: "group_b" }));

    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_running" });
    expect(await s.provider.arrived(3), "a call reached the provider").toBe(true);
    expect(await s.columnsHolding("group_a")).not.toEqual([]);
    expect(await s.cire.call("endAccess", { loans: [], groups: ["group_a"] })).toEqual(OK);
    expect(await s.columnsHolding("group_a")).toEqual([]);
    expect(await s.columnsHolding("profile_early")).toEqual([]);
    expect(await endedAtOf(s, ended)).toBe(endedAt);
    answerTheCall();
    expect(await running).toMatchObject({ ok: true, paidBy: "included" });

    expect(await s.columnsHolding("group_a")).toEqual([]);
    expect(await s.callRow("call_running")).toMatchObject({ outcome: "ok", charged: COST });
    expect(await s.totals()).toEqual({
      spent: 3 * COST,
      freeSpent: 3 * COST,
      freeUse: { profile_owner: 3 * COST },
    });
    expect((await s.rows("funds")).map(({ group_id }) => group_id)).toEqual(["group_b"]);
    expect(
      (await s.rows("permissions")).filter(({ ended_at }) => ended_at === null).map(({ id }) => id),
    ).toEqual([kept]);
    expect((await s.callRow("call_b")).group_id).toBe("group_b");
    expect(await s.run({ callId: "call_after" })).toEqual(refused("no_payer"));
    expect(await s.cire.call("endAccess", { loans: [], groups: ["group_a"] })).toEqual(OK);
  }));

test("T10: deleting a profile ends its permissions, removes its free use for good and clears its id, while its running call settles", () =>
  scenario("T10 profile", async (s) => {
    const freeFor = (owner: string) =>
      s.cire.call("setIncluded", { group: "group_a", amount: 100_000, owner, free: true });
    await s.given("free AI", freeFor("profile_gone"));
    await s.givenWallet({ wallet: "wallet_early", profile: "profile_gone" });
    const approval = String((await s.rows("permissions"))[0]?.id);
    await s.given(
      "ending an approval before the deletion",
      s.account.call("endPermission", { wallet: "wallet_early", permission: approval }),
    );
    const approvalEndedAt = await givenEndedAt(s, approval);
    await s.givenWallet({ wallet: "wallet_a", profile: "profile_gone", credits: 50_000 });
    const lend = (group: string) =>
      s.givenLoan({ wallet: "wallet_a", profile: "profile_gone", group });
    const ended = await lend("group_early");
    await s.given(
      "ending a loan before the deletion",
      s.account.call("endPermission", { wallet: "wallet_a", permission: ended }),
    );
    const endedAt = await givenEndedAt(s, ended);
    await lend("group_b");
    await s.givenWallet({ wallet: "wallet_stays", profile: "profile_stays" });
    await s.given(
      "a finished call",
      s.runAnswered({ callId: "call_done", profile: "profile_gone" }),
    );

    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_running", profile: "profile_gone" });
    expect(await s.provider.arrived(2), "a call reached the provider").toBe(true);
    expect(await s.account.call("forget", { wallets: [], profiles: ["profile_gone"] })).toEqual(OK);
    expect(await s.columnsHolding("profile_gone")).toEqual([]);
    expect(
      (await s.rows("permissions"))
        .filter(({ wallet_id }) => wallet_id === "wallet_a")
        .map(({ profile_id, group_id }) => [profile_id, group_id]),
    ).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(await endedAtOf(s, ended)).toBe(endedAt);
    expect(await endedAtOf(s, approval)).toBe(approvalEndedAt);
    answerTheCall();
    expect(await running).toMatchObject({ ok: true, paidBy: "included" });

    expect(await s.columnsHolding("profile_gone")).toEqual([]);
    expect(await s.callRow("call_running")).toMatchObject({ outcome: "ok", charged: COST });
    const settled = { spent: 2 * COST, freeSpent: 2 * COST, freeUse: {} };
    expect(await s.totals()).toEqual(settled);
    expect(
      (await s.rows("permissions"))
        .filter(({ ended_at }) => ended_at === null)
        .map(({ wallet_id }) => wallet_id),
    ).toEqual(["wallet_stays"]);

    const coOwner = { profile: "profile_coowner", callId: "call_coowner" };
    expect(NO_MONEY).toContain(errorOf(await s.run(coOwner)));
    expect(NO_MONEY).toContain(
      errorOf(await s.run({ ...coOwner, callId: "call_loan", group: "group_b" })),
    );
    expect(await s.totals()).toEqual(settled);
    expect(s.provider.requests).toHaveLength(2);

    expect(await freeFor("profile_coowner")).toEqual(OK);
    expect(await s.runAnswered({ ...coOwner, callId: "call_named" })).toMatchObject({
      ok: true,
      paidBy: "included",
    });
    expect(await s.totals()).toEqual({
      spent: 3 * COST,
      freeSpent: 3 * COST,
      freeUse: { profile_coowner: COST },
    });
    expect(await s.account.call("forget", { wallets: [], profiles: ["profile_gone"] })).toEqual(OK);
  }));

test("T10: deleting an account removes its wallet, funds and permissions, while its running call settles", () =>
  scenario("T10 account", async (s) => {
    await s.givenWallet({ wallet: "wallet_gone", profile: "profile_a", credits: 50_000 });
    await s.givenLoan({ wallet: "wallet_gone", profile: "profile_a", group: "group_b" });
    await s.given(
      "a plan",
      s.addFunds({
        wallet: "wallet_gone",
        kind: "plan",
        amount: 5_000,
        source: "invoice_1",
        startsAt: 1_000,
        endsAt: 4_000_000_000_000,
      }),
    );
    await s.givenWallet({ wallet: "wallet_stays", profile: "profile_stays", credits: 50_000 });

    const answerTheCall = s.provider.nextWhenTold(ANSWER);
    const running = s.run({ callId: "call_running" });
    expect(await s.provider.arrived(1), "a call reached the provider").toBe(true);
    expect(await s.account.call("forget", { wallets: ["wallet_gone"], profiles: [] })).toEqual(OK);
    answerTheCall();
    expect(await running).toMatchObject({ ok: true, paidBy: "own" });

    expect(await s.columnsHolding("wallet_gone")).toEqual([]);
    expect(await s.callRow("call_running")).toMatchObject({ outcome: "ok", charged: COST });
    expect((await s.rows("wallets")).map(({ id }) => id)).toEqual(["wallet_stays"]);
    expect((await s.rows("funds")).map(({ wallet_id }) => wallet_id)).toEqual(["wallet_stays"]);
    expect((await s.rows("permissions")).map(({ wallet_id }) => wallet_id)).toEqual([
      "wallet_stays",
    ]);
    expect(await s.rows("fund_changes")).toHaveLength(1);
    expect(await s.totals()).toEqual({ spent: COST, freeSpent: 0, freeUse: {} });
    expect(await s.run({ callId: "call_after" })).toEqual(refused("no_payer"));
    expect(await s.run({ callId: "call_loan", group: "group_b", profile: "profile_c" })).toEqual(
      refused("no_payer"),
    );
    expect(await s.runAnswered({ callId: "call_stays", profile: "profile_stays" })).toMatchObject({
      ok: true,
      paidBy: "own",
    });
    expect(await s.account.call("forget", { wallets: ["wallet_gone"], profiles: [] })).toEqual(OK);
  }));
